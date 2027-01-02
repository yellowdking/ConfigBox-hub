use crate::crypto;
use crate::db::{DbStore, SubSnapshotRecord};
use crate::engine;
use crate::models::{
    new_short_id, now_millis, ConfigTemplate, ExternalSubscription, GroupOrchestrationMode,
    HubSettings, NodeSelectionMode, NodeSource, OutputSubscription, ProxyNode, RuleEntry,
    WorkspaceData, WorkspaceSnapshot,
};
use crate::network;
use crate::speedtest::{self, SpeedtestController};
use crate::storage::write_bytes_atomic;
use crate::sub_server::{ResolvedSubscription, SubscriptionProvider};
use crate::uri_parser;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use tokio::sync::{broadcast, Semaphore};
use tokio::task::JoinSet;
use zeroize::Zeroizing;

#[derive(Debug, Clone, serde::Serialize)]
pub struct RuntimeEvent {
    pub event: String,
    pub payload: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct UserVaultPayload {
    pub schema_version: u32,
    pub workspace: WorkspaceData,
    pub active_output_id: String,
    pub sub_secret: String,
}

impl Default for UserVaultPayload {
    fn default() -> Self {
        let workspace = engine::default_workspace_data();
        let active_output_id = workspace
            .outputs
            .first()
            .map(|o| o.id.clone())
            .unwrap_or_default();
        Self {
            schema_version: 3,
            workspace,
            active_output_id,
            sub_secret: crypto::generate_sub_secret(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubSnapshotPlain {
    profile_name: String,
    yaml_content: String,
    subscription_userinfo: String,
}

#[derive(Clone)]
pub struct TenantContext {
    pub user_id: String,
    pub dek: Zeroizing<[u8; 32]>,
}

pub struct TenantHub {
    pub data_root: PathBuf,
    pub vaults_dir: PathBuf,
    pub db: Arc<DbStore>,
    pub server_port: u16,
    user_locks: RwLock<HashMap<String, Arc<Mutex<()>>>>,
    speedtests: RwLock<HashMap<String, Arc<SpeedtestController>>>,
    user_events: RwLock<HashMap<String, broadcast::Sender<RuntimeEvent>>>,
}

impl TenantHub {
    pub fn new(data_root: PathBuf, db: Arc<DbStore>, server_port: u16) -> Self {
        let vaults_dir = data_root.join("vaults");
        let _ = std::fs::create_dir_all(&vaults_dir);
        Self {
            data_root,
            vaults_dir,
            db,
            server_port,
            user_locks: RwLock::new(HashMap::new()),
            speedtests: RwLock::new(HashMap::new()),
            user_events: RwLock::new(HashMap::new()),
        }
    }

    pub fn vault_path(&self, user_id: &str) -> PathBuf {
        self.vaults_dir.join(format!("{user_id}.vault"))
    }

    pub fn delete_vault_file(&self, user_id: &str) {
        let path = self.vault_path(user_id);
        let _ = std::fs::remove_file(path);
    }

    fn user_lock(&self, user_id: &str) -> Arc<Mutex<()>> {
        if let Ok(map) = self.user_locks.read() {
            if let Some(lock) = map.get(user_id) {
                return lock.clone();
            }
        }
        let mut map = self.user_locks.write().expect("user_locks write poisoned");
        map.entry(user_id.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    fn speedtest_for_user(&self, user_id: &str) -> Arc<SpeedtestController> {
        if let Ok(map) = self.speedtests.read() {
            if let Some(ctrl) = map.get(user_id) {
                return ctrl.clone();
            }
        }
        let mut map = self.speedtests.write().expect("speedtests write poisoned");
        map.entry(user_id.to_string())
            .or_insert_with(|| Arc::new(SpeedtestController::new()))
            .clone()
    }

    pub fn subscribe_user_events(&self, user_id: &str) -> broadcast::Receiver<RuntimeEvent> {
        if let Ok(map) = self.user_events.read() {
            if let Some(tx) = map.get(user_id) {
                return tx.subscribe();
            }
        }
        let mut map = self.user_events.write().expect("user_events write poisoned");
        let tx = map
            .entry(user_id.to_string())
            .or_insert_with(|| broadcast::channel(128).0)
            .clone();
        tx.subscribe()
    }

    pub fn emit_user_event(&self, user_id: &str, event: &str, payload: serde_json::Value) {
        if let Ok(map) = self.user_events.read() {
            if let Some(tx) = map.get(user_id) {
                let _ = tx.send(RuntimeEvent {
                    event: event.to_string(),
                    payload,
                });
            }
        }
    }

    pub fn cleanup_user_runtime(&self, user_id: &str) {
        if let Ok(mut map) = self.speedtests.write() {
            if let Some(ctrl) = map.remove(user_id) {
                ctrl.cancel();
            }
        }
        if let Ok(mut map) = self.user_events.write() {
            map.remove(user_id);
        }
        if let Ok(mut map) = self.user_locks.write() {
            map.remove(user_id);
        }
        let _ = std::fs::remove_dir_all(
            self.data_root
                .join("runtime")
                .join("speedtest")
                .join(user_id),
        );
    }

    pub fn shutdown(&self) {
        if let Ok(map) = self.speedtests.read() {
            for ctrl in map.values() {
                ctrl.cancel();
            }
        }
    }

    pub fn data_dir_path(&self) -> PathBuf {
        self.data_root.clone()
    }

    fn template_content_matches(a: &ConfigTemplate, b: &ConfigTemplate) -> bool {
        if a.name.trim() != b.name.trim()
            || a.base_config_yaml.trim() != b.base_config_yaml.trim()
            || a.rule_providers_yaml.trim() != b.rule_providers_yaml.trim()
            || a.proxy_groups.len() != b.proxy_groups.len()
            || a.rules.len() != b.rules.len()
        {
            return false;
        }
        let groups_eq = a
            .proxy_groups
            .iter()
            .zip(b.proxy_groups.iter())
            .all(|(ga, gb)| {
                ga.name == gb.name
                    && ga.group_type == gb.group_type
                    && ga.proxies == gb.proxies
                    && ga.enabled == gb.enabled
            });
        if !groups_eq {
            return false;
        }
        a.rules.iter().zip(b.rules.iter()).all(|(ra, rb)| {
            ra.enabled == rb.enabled && ra.to_clash_rule_string() == rb.to_clash_rule_string()
        })
    }

    fn cleanup_vault_templates(ws: &mut WorkspaceData) {
        // 1. Remove legacy built-in starter templates (均衡分流 / 极简分流)
        ws.templates
            .retain(|t| t.id != "tpl_balanced" && t.id != "tpl_minimal");
        let valid_tpl_ids: HashSet<String> = ws.templates.iter().map(|t| t.id.clone()).collect();
        for out in &mut ws.outputs {
            if !out.template_id.is_empty() && !valid_tpl_ids.contains(&out.template_id) {
                out.template_id.clear();
            }
        }

        // 2. Sync template name with owner config when exclusively owned by 1 config
        let mut owners_by_tpl: HashMap<String, Vec<String>> = HashMap::new();
        for out in &ws.outputs {
            if !out.template_id.trim().is_empty() {
                owners_by_tpl
                    .entry(out.template_id.clone())
                    .or_default()
                    .push(out.name.clone());
            }
        }
        for tpl in &mut ws.templates {
            if let Some(owners) = owners_by_tpl.get(&tpl.id) {
                if owners.len() == 1 {
                    let owner_name = owners[0].trim();
                    if !owner_name.is_empty() && tpl.name != owner_name {
                        tpl.name = owner_name.to_string();
                    }
                }
            }
        }

        // 3. Deduplicate redundant unreferenced (orphan) templates with identical content
        let mut kept: Vec<ConfigTemplate> = Vec::with_capacity(ws.templates.len());
        let owned_templates: Vec<&ConfigTemplate> = ws
            .templates
            .iter()
            .filter(|t| owners_by_tpl.contains_key(&t.id))
            .collect();
        for tpl in &ws.templates {
            if owners_by_tpl.contains_key(&tpl.id) {
                kept.push(tpl.clone());
            } else {
                let dup_of_owned = owned_templates
                    .iter()
                    .any(|other| Self::template_content_matches(tpl, other));
                let dup_of_kept = kept
                    .iter()
                    .any(|other| Self::template_content_matches(tpl, other));
                if !dup_of_owned && !dup_of_kept {
                    kept.push(tpl.clone());
                }
            }
        }
        ws.templates = kept;
    }

    fn normalize_vault(vault: &mut UserVaultPayload) {
        vault.schema_version = 3;
        vault.workspace.schema_version = 2;
        if vault.workspace.outputs.is_empty() {
            vault.workspace.outputs = engine::default_workspace_data().outputs;
        }
        Self::cleanup_vault_templates(&mut vault.workspace);
        if vault.active_output_id.is_empty()
            || !vault
                .workspace
                .outputs
                .iter()
                .any(|o| o.id == vault.active_output_id)
        {
            vault.active_output_id = vault
                .workspace
                .outputs
                .first()
                .map(|o| o.id.clone())
                .unwrap_or_default();
        }
        if crypto::decode_sub_secret(&vault.sub_secret).is_err() {
            vault.sub_secret = crypto::generate_sub_secret();
        }
    }

    pub fn load_vault(&self, user_id: &str, dek: &[u8; 32]) -> Result<UserVaultPayload, String> {
        let path = self.vault_path(user_id);
        if !path.is_file() {
            return Err("用户加密库不存在".to_string());
        }
        let raw = std::fs::read(&path).map_err(|e| format!("读取加密库失败: {e}"))?;
        let plaintext = crypto::unwrap_vault_blob(dek, user_id, &raw)?;
        let mut vault: UserVaultPayload =
            serde_json::from_slice(&plaintext).map_err(|e| format!("解析加密库失败: {e}"))?;
        Self::normalize_vault(&mut vault);
        Ok(vault)
    }

    fn save_vault_inner(
        &self,
        user_id: &str,
        dek: &[u8; 32],
        vault: &mut UserVaultPayload,
        rebuild_snapshots: bool,
    ) -> Result<Option<String>, String> {
        Self::normalize_vault(vault);
        let json_bytes = Zeroizing::new(
            serde_json::to_vec(vault).map_err(|e| format!("序列化加密库失败: {e}"))?,
        );
        let blob = crypto::wrap_vault_blob(dek, user_id, &json_bytes)?;
        write_bytes_atomic(&self.vault_path(user_id), &blob)?;
        if rebuild_snapshots {
            let active_yaml = self.rebuild_encrypted_snapshots(vault)?;
            Ok(Some(active_yaml))
        } else {
            Ok(None)
        }
    }

    pub fn save_vault(&self, user_id: &str, dek: &[u8; 32], vault: &UserVaultPayload) -> Result<(), String> {
        let mut normalized = vault.clone();
        self.save_vault_inner(user_id, dek, &mut normalized, true)?;
        Ok(())
    }

    pub fn init_user_vault(&self, user_id: &str, dek: &[u8; 32], sub_secret: String) -> Result<UserVaultPayload, String> {
        let mut vault = UserVaultPayload::default();
        vault.sub_secret = sub_secret;
        self.save_vault_inner(user_id, dek, &mut vault, true)?;
        Ok(vault)
    }

    pub fn with_vault_read<R, F>(&self, ctx: &TenantContext, f: F) -> Result<R, String>
    where
        F: FnOnce(&UserVaultPayload) -> Result<R, String>,
    {
        let lock = self.user_lock(&ctx.user_id);
        let _guard = lock.lock().map_err(|_| "存储锁异常".to_string())?;
        let vault = self.load_vault(&ctx.user_id, &ctx.dek)?;
        f(&vault)
    }

    pub fn with_vault_mut<R, F>(&self, ctx: &TenantContext, f: F) -> Result<R, String>
    where
        F: FnOnce(&mut UserVaultPayload) -> Result<R, String>,
    {
        let lock = self.user_lock(&ctx.user_id);
        let _guard = lock.lock().map_err(|_| "存储锁异常".to_string())?;
        let mut vault = self.load_vault(&ctx.user_id, &ctx.dek)?;
        let res = f(&mut vault)?;
        self.save_vault_inner(&ctx.user_id, &ctx.dek, &mut vault, true)?;
        Ok(res)
    }

    fn with_vault_mut_snapshot<F>(
        &self,
        ctx: &TenantContext,
        rebuild_snapshots: bool,
        f: F,
    ) -> Result<WorkspaceSnapshot, String>
    where
        F: FnOnce(&mut UserVaultPayload) -> Result<(), String>,
    {
        let lock = self.user_lock(&ctx.user_id);
        let _guard = lock.lock().map_err(|_| "存储锁异常".to_string())?;
        let mut vault = self.load_vault(&ctx.user_id, &ctx.dek)?;
        f(&mut vault)?;
        let cached_active_yaml =
            self.save_vault_inner(&ctx.user_id, &ctx.dek, &mut vault, rebuild_snapshots)?;
        self.build_snapshot_from_vault(&ctx.user_id, &vault, cached_active_yaml)
    }

    pub fn reset_subscription_token(&self, ctx: &TenantContext) -> Result<(String, bool), String> {
        let lock = self.user_lock(&ctx.user_id);
        let _guard = lock.lock().map_err(|_| "存储锁异常".to_string())?;
        let mut vault = self.load_vault(&ctx.user_id, &ctx.dek)?;
        let old_secret = crypto::decode_sub_secret(&vault.sub_secret)?;
        let old_sub_id = crypto::derive_sub_id(&old_secret);
        let new_secret_str = crypto::generate_sub_secret();
        let new_secret = crypto::decode_sub_secret(&new_secret_str)?;
        let new_sub_id = crypto::derive_sub_id(&new_secret);

        vault.sub_secret = new_secret_str.clone();
        self.save_vault_inner(&ctx.user_id, &ctx.dek, &mut vault, true)?;
        self.db.set_user_sub_id(&ctx.user_id, &new_sub_id)?;
        let _ = self.db.delete_sub_snapshots(&old_sub_id);
        let enabled = self
            .db
            .find_user_by_id(&ctx.user_id)?
            .map(|u| u.sub_enabled)
            .unwrap_or(false);
        Ok((new_secret_str, enabled))
    }

    fn resolve_userinfo(ws: &WorkspaceData, output: &OutputSubscription) -> String {
        let eligible = engine::resolve_output_nodes(output, &ws.nodes);
        let sub_ids: HashSet<&str> = eligible
            .iter()
            .filter_map(|n| n.subscription_id.as_deref())
            .collect();
        if sub_ids.len() == 1 {
            let sid = *sub_ids.iter().next().unwrap();
            ws.external_subscriptions
                .iter()
                .find(|s| s.id == sid)
                .map(|s| s.userinfo.clone())
                .unwrap_or_default()
        } else {
            String::new()
        }
    }

    fn compile_snapshot_plain(ws: &WorkspaceData, output: &OutputSubscription) -> SubSnapshotPlain {
        let yaml_content =
            engine::compile_output_subscription_with_templates(output, &ws.templates, &ws.nodes);
        let subscription_userinfo = Self::resolve_userinfo(ws, output);
        SubSnapshotPlain {
            profile_name: output.name.clone(),
            yaml_content,
            subscription_userinfo,
        }
    }

    pub fn rebuild_encrypted_snapshots(&self, vault: &UserVaultPayload) -> Result<String, String> {
        let sub_secret = crypto::decode_sub_secret(&vault.sub_secret)?;
        let sub_id = crypto::derive_sub_id(&sub_secret);
        let enc_key = crypto::derive_sub_enc_key(&sub_secret);

        let active_id = vault
            .workspace
            .outputs
            .iter()
            .find(|o| o.id == vault.active_output_id)
            .or_else(|| vault.workspace.outputs.first())
            .map(|o| o.id.as_str());

        let mut snapshots = Vec::new();
        let mut seen_hashes = HashSet::new();
        let mut active_yaml = String::new();

        for out in &vault.workspace.outputs {
            let plain = Self::compile_snapshot_plain(&vault.workspace, out);
            let is_active = active_id == Some(out.id.as_str());
            if is_active {
                active_yaml = plain.yaml_content.clone();
            }
            let json = Zeroizing::new(
                serde_json::to_vec(&plain).map_err(|e| format!("序列化快照失败: {e}"))?,
            );

            let mut keys: Vec<&str> = Vec::with_capacity(3);
            if is_active {
                keys.push("active");
            }
            keys.push(out.id.as_str());
            let alias = out.alias.trim();
            if !alias.is_empty() {
                keys.push(alias);
            }
            for k in keys {
                let key_hash = crypto::derive_sub_key_hash(&sub_secret, k);
                if seen_hashes.insert(key_hash.clone()) {
                    let blob = crypto::aes_gcm_encrypt(&enc_key, key_hash.as_bytes(), &json)?;
                    snapshots.push(SubSnapshotRecord { key_hash, blob });
                }
            }
        }

        self.db.replace_sub_snapshots(&sub_id, &snapshots)?;
        Ok(active_yaml)
    }

    fn build_snapshot_from_vault(
        &self,
        user_id: &str,
        vault: &UserVaultPayload,
        cached_active_yaml: Option<String>,
    ) -> Result<WorkspaceSnapshot, String> {
        let user_sub_enabled = self
            .db
            .find_user_by_id(user_id)?
            .map(|u| u.sub_enabled)
            .unwrap_or(false);
        let active_out = vault
            .workspace
            .outputs
            .iter()
            .find(|o| o.id == vault.active_output_id)
            .or_else(|| vault.workspace.outputs.first());
        let active_output_id = active_out.map(|o| o.id.clone()).unwrap_or_default();
        let compiled_yaml = match cached_active_yaml {
            Some(yaml) => yaml,
            None => active_out
                .map(|o| {
                    engine::compile_output_subscription_with_templates(
                        o,
                        &vault.workspace.templates,
                        &vault.workspace.nodes,
                    )
                })
                .unwrap_or_default(),
        };

        let mut compiled_node_counts = HashMap::new();
        for out in &vault.workspace.outputs {
            compiled_node_counts.insert(
                out.id.clone(),
                engine::resolve_output_nodes(out, &vault.workspace.nodes).len(),
            );
        }

        let settings = HubSettings {
            sub_port: self.server_port,
            sub_running: user_sub_enabled,
            active_profile_id: active_output_id.clone(),
            active_output_id: active_output_id.clone(),
        };

        Ok(WorkspaceSnapshot {
            nodes: vault.workspace.nodes.clone(),
            external_subscriptions: vault.workspace.external_subscriptions.clone(),
            templates: vault.workspace.templates.clone(),
            outputs: vault.workspace.outputs.clone(),
            active_output_id,
            compiled_yaml,
            compiled_node_counts,
            settings,
            sub_enabled: user_sub_enabled,
            sub_token: vault.sub_secret.clone(),
            sub_server_running: user_sub_enabled,
            sub_port: self.server_port,
            data_dir: String::new(),
        })
    }

    pub fn build_snapshot(&self, ctx: &TenantContext) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_read(ctx, |vault| {
            self.build_snapshot_from_vault(&ctx.user_id, vault, None)
        })
    }

    pub fn cmd_select_output(&self, ctx: &TenantContext, output_id: String) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            if !vault.workspace.outputs.iter().any(|o| o.id == output_id) {
                return Err("配置不存在".to_string());
            }
            vault.active_output_id = output_id;
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_clone_output(
        &self,
        ctx: &TenantContext,
        output_id: String,
        new_name: String,
        clear_nodes: bool,
    ) -> Result<serde_json::Value, String> {
        let cloned_id = self.with_vault_mut(ctx, |vault| {
            let orig = vault
                .workspace
                .outputs
                .iter()
                .find(|o| o.id == output_id)
                .cloned()
                .ok_or_else(|| "配置不存在".to_string())?;
            let now = now_millis();
            let clean_name = new_name.trim();
            let desired = if clean_name.is_empty() {
                default_clone_base_name(&orig.name)
            } else {
                clean_name.to_string()
            };
            let final_name = dedupe_output_name(&vault.workspace.outputs, &desired, None);
            let mut copy = orig;
            copy.id = new_short_id();
            copy.name = final_name;
            copy.alias = String::new();
            copy.created_at = now;
            copy.updated_at = now;
            if clear_nodes {
                copy.node_selection_mode = NodeSelectionMode::Manual;
                copy.selected_tags = Vec::new();
                copy.selected_node_ids = Vec::new();
            }
            let id = copy.id.clone();
            vault.workspace.outputs.push(copy);
            Ok(id)
        })?;
        let snapshot = self.build_snapshot(ctx)?;
        Ok(serde_json::json!({
            "snapshot": snapshot,
            "clonedOutputId": cloned_id,
        }))
    }

    pub fn cmd_import_nodes_raw(
        &self,
        ctx: &TenantContext,
        raw_text: String,
        tags: Vec<String>,
    ) -> Result<WorkspaceSnapshot, String> {
        let trimmed = raw_text.trim();
        if trimmed.is_empty() {
            return Err("请输入节点内容".to_string());
        }
        let mut nodes = if uri_parser::looks_like_uri_list(trimmed) {
            let (list, _) = uri_parser::parse_batch_lenient(trimmed);
            list
        } else if let Some(decoded) = uri_parser::try_decode_base64_subscription(trimmed) {
            let (list, _) = uri_parser::parse_batch_lenient(&decoded);
            if !list.is_empty() {
                list
            } else {
                engine::parse_nodes_from_yaml(&decoded, NodeSource::Custom, None)?
            }
        } else {
            engine::parse_nodes_from_yaml(trimmed, NodeSource::Custom, None)?
        };
        if nodes.is_empty() {
            return Err("未解析到有效节点".to_string());
        }
        for n in &mut nodes {
            n.source = NodeSource::Custom;
        }
        let clean_tags: Vec<String> = tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        self.with_vault_mut(ctx, |vault| {
            engine::add_nodes_to_workspace(&mut vault.workspace, nodes, &clean_tags);
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_update_global_node(&self, ctx: &TenantContext, node: ProxyNode) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            let idx = vault
                .workspace
                .nodes
                .iter()
                .position(|n| n.id == node.id)
                .ok_or_else(|| "目标节点不存在".to_string())?;
            let old_id = vault.workspace.nodes[idx].id.clone();
            let old_name = vault.workspace.nodes[idx].name.clone();
            let new_name = node.name.trim().to_string();
            if new_name.is_empty() {
                return Err("节点名称不能为空".to_string());
            }
            if new_name != old_name
                && vault
                    .workspace
                    .nodes
                    .iter()
                    .enumerate()
                    .any(|(i, n)| i != idx && n.name == new_name)
            {
                return Err(format!("节点名称「{new_name}」已存在"));
            }
            let new_id = engine::deterministic_node_id(&new_name);
            let mut updated = node;
            updated.id = new_id.clone();
            updated.name = new_name.clone();
            vault.workspace.nodes[idx] = updated;
            if old_name != new_name || old_id != new_id {
                engine::cascade_rename_node_references(
                    &mut vault.workspace,
                    &old_id,
                    &old_name,
                    &new_id,
                    &new_name,
                );
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_rename_global_node(
        &self,
        ctx: &TenantContext,
        node_id: String,
        new_name: String,
    ) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            engine::rename_global_node_cascade(&mut vault.workspace, &node_id, &new_name)
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_delete_global_nodes(&self, ctx: &TenantContext, node_ids: Vec<String>) -> Result<WorkspaceSnapshot, String> {
        if node_ids.is_empty() {
            return self.build_snapshot(ctx);
        }
        self.with_vault_mut(ctx, |vault| {
            engine::delete_global_nodes_cascade(&mut vault.workspace, &node_ids);
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_reorder_global_nodes(&self, ctx: &TenantContext, ordered_ids: Vec<String>) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            let rank: HashMap<&str, usize> = ordered_ids
                .iter()
                .enumerate()
                .map(|(i, id)| (id.as_str(), i))
                .collect();
            let mut indexed: Vec<(usize, usize, ProxyNode)> = vault
                .workspace
                .nodes
                .drain(..)
                .enumerate()
                .map(|(orig, n)| (rank.get(n.id.as_str()).copied().unwrap_or(usize::MAX), orig, n))
                .collect();
            indexed.sort_by_key(|(r, orig, _)| (*r, *orig));
            vault.workspace.nodes = indexed.into_iter().map(|(_, _, n)| n).collect();
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_reorder_nodes_by_tags(&self, ctx: &TenantContext, tag_order: Vec<String>) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            engine::reorder_nodes_by_tag_order(&mut vault.workspace, &tag_order);
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_batch_tag_nodes(
        &self,
        ctx: &TenantContext,
        node_ids: Vec<String>,
        tags: Vec<String>,
        mode: String,
    ) -> Result<WorkspaceSnapshot, String> {
        let target_ids: HashSet<&str> = node_ids.iter().map(String::as_str).collect();
        let clean_tags: Vec<String> = tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        self.with_vault_mut(ctx, |vault| {
            for n in &mut vault.workspace.nodes {
                if !target_ids.contains(n.id.as_str()) {
                    continue;
                }
                match mode.as_str() {
                    "replace" => n.tags = clean_tags.clone(),
                    "remove" => {
                        let rm: HashSet<&str> = clean_tags.iter().map(String::as_str).collect();
                        n.tags.retain(|t| !rm.contains(t.as_str()));
                    }
                    _ => {
                        let mut seen: HashSet<String> = n.tags.iter().cloned().collect();
                        for t in &clean_tags {
                            if seen.insert(t.clone()) {
                                n.tags.push(t.clone());
                            }
                        }
                    }
                }
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_batch_rename_nodes(
        &self,
        ctx: &TenantContext,
        node_ids: Vec<String>,
        prefix: String,
        find_text: String,
        replace_text: String,
    ) -> Result<WorkspaceSnapshot, String> {
        let target_ids: HashSet<String> = node_ids.into_iter().collect();
        self.with_vault_mut(ctx, |vault| {
            let ids_in_order: Vec<String> = vault
                .workspace
                .nodes
                .iter()
                .filter(|n| target_ids.contains(&n.id))
                .map(|n| n.id.clone())
                .collect();
            for id in ids_in_order {
                let Some(cur_name) = vault
                    .workspace
                    .nodes
                    .iter()
                    .find(|n| n.id == id)
                    .map(|n| n.name.clone())
                else {
                    continue;
                };
                let mut next_name = cur_name.clone();
                if !find_text.is_empty() {
                    next_name = next_name.replace(&find_text, &replace_text);
                }
                if !prefix.is_empty() && !next_name.starts_with(&prefix) {
                    next_name = format!("{prefix}{next_name}");
                }
                next_name = next_name.trim().to_string();
                if !next_name.is_empty() && next_name != cur_name {
                    let _ = engine::rename_global_node_cascade(&mut vault.workspace, &id, &next_name);
                }
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_batch_bind_relay(
        &self,
        ctx: &TenantContext,
        node_ids: Vec<String>,
        entry_proxy: Option<String>,
    ) -> Result<WorkspaceSnapshot, String> {
        let exit_ids: HashSet<String> = node_ids.into_iter().collect();
        self.with_vault_mut(ctx, |vault| {
            vault.workspace.nodes = engine::apply_dialer_proxy(
                &vault.workspace.nodes,
                &exit_ids,
                entry_proxy.as_deref(),
            );
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub async fn cmd_resolve_domain_ips(&self, domain: String) -> Result<Vec<String>, String> {
        network::resolve_domain_ips(&domain, network::DEFAULT_DOH_URL).await
    }

    pub async fn cmd_convert_nodes_domain_to_ip(
        &self,
        ctx: &TenantContext,
        node_ids: Vec<String>,
        chosen_ip: Option<String>,
    ) -> Result<WorkspaceSnapshot, String> {
        let snapshot_nodes = self.with_vault_read(ctx, |v| Ok(v.workspace.nodes.clone()))?;
        let updated_opt = crate::convert_nodes_domains_with_resolver(
            &snapshot_nodes,
            &node_ids,
            chosen_ip.as_deref(),
            |dom| async move { network::resolve_domain_ips(&dom, network::DEFAULT_DOH_URL).await },
        )
        .await?;
        if let Some(next_nodes) = updated_opt {
            let target_ids: HashSet<String> = node_ids.into_iter().collect();
            return self.with_vault_mut_snapshot(ctx, true, |vault| {
                let by_id: HashMap<String, ProxyNode> =
                    next_nodes.into_iter().map(|n| (n.id.clone(), n)).collect();
                for node in &mut vault.workspace.nodes {
                    if target_ids.contains(&node.id) {
                        if let Some(updated) = by_id.get(&node.id) {
                            *node = updated.clone();
                        }
                    }
                }
                Ok(())
            });
        }
        self.build_snapshot(ctx)
    }

    pub fn cmd_restore_nodes_domain(&self, ctx: &TenantContext, node_ids: Vec<String>) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            if let Some(next_nodes) =
                crate::restore_nodes_domain_in_slice(&vault.workspace.nodes, &node_ids)?
            {
                vault.workspace.nodes = next_nodes;
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_parse_raw_node_yaml(&self, raw_yaml: String) -> Result<Vec<ProxyNode>, String> {
        let trimmed = raw_yaml.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        if uri_parser::looks_like_uri_list(trimmed) {
            let (mut list, _) = uri_parser::parse_batch_lenient(trimmed);
            for n in &mut list {
                n.source = NodeSource::Custom;
            }
            if !list.is_empty() {
                return Ok(engine::deduplicate_nodes(&list));
            }
        }
        if let Some(decoded) = uri_parser::try_decode_base64_subscription(trimmed) {
            let (mut list, _) = uri_parser::parse_batch_lenient(&decoded);
            for n in &mut list {
                n.source = NodeSource::Custom;
            }
            if !list.is_empty() {
                return Ok(engine::deduplicate_nodes(&list));
            }
            if let Ok(yaml_nodes) = engine::parse_nodes_from_yaml(&decoded, NodeSource::Custom, None)
            {
                if !yaml_nodes.is_empty() {
                    return Ok(engine::deduplicate_nodes(&yaml_nodes));
                }
            }
        }
        engine::parse_nodes_from_yaml(trimmed, NodeSource::Custom, None)
    }

    pub fn cmd_export_nodes_uris(&self, nodes: Vec<ProxyNode>) -> Result<Vec<String>, String> {
        Ok(uri_parser::nodes_to_uri_list(&nodes))
    }

    pub fn cmd_patch_node_raw_yaml(
        &self,
        node: ProxyNode,
        name: String,
        server: String,
        port: u16,
        udp: bool,
        dialer_proxy: Option<String>,
    ) -> Result<ProxyNode, String> {
        if name.trim().is_empty() {
            return Err("节点名称不能为空".to_string());
        }
        if server.trim().is_empty() {
            return Err("服务器地址不能为空".to_string());
        }
        if port == 0 {
            return Err("端口号无效".to_string());
        }
        let mut patched = engine::update_node_basic_fields(&node, &name, &server, port, udp, dialer_proxy);
        patched.id = node.id;
        Ok(patched)
    }

    pub async fn cmd_upsert_external_subscription(
        &self,
        ctx: &TenantContext,
        mut sub: ExternalSubscription,
        fetch_now: Option<bool>,
    ) -> Result<WorkspaceSnapshot, String> {
        let clean_url = sub.url.trim().to_string();
        if clean_url.is_empty() {
            return Err("请输入订阅链接".to_string());
        }
        sub.url = clean_url.clone();
        if sub.id.trim().is_empty() {
            let existing = self.with_vault_read(ctx, |v| {
                Ok(v.workspace
                    .external_subscriptions
                    .iter()
                    .find(|s| s.url.trim() == clean_url)
                    .cloned())
            })?;
            if let Some(prev) = existing {
                sub.id = prev.id;
                if sub.name.trim().is_empty() {
                    sub.name = prev.name;
                }
                if sub.tag.trim().is_empty() {
                    sub.tag = prev.tag;
                }
                if sub.name_prefix.is_empty() {
                    sub.name_prefix = prev.name_prefix;
                }
            } else {
                sub.id = new_short_id();
            }
        }
        if sub.name.trim().is_empty() {
            sub.name = url::Url::parse(&clean_url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_string))
                .unwrap_or_else(|| "外部订阅".to_string());
        }
        if sub.tag.trim().is_empty() {
            sub.tag = sub.name.clone();
        }
        let fetched = if fetch_now.unwrap_or(true) {
            Some(network::fetch_subscription(&clean_url).await?)
        } else {
            None
        };
        self.with_vault_mut(ctx, |vault| {
            if let Some((raw_content, userinfo_opt)) = fetched {
                if let Some(ui) = userinfo_opt {
                    sub.userinfo = ui;
                }
                engine::apply_external_subscription(&mut vault.workspace, &sub, &raw_content)?;
            } else if let Some(slot) = vault
                .workspace
                .external_subscriptions
                .iter_mut()
                .find(|s| s.id == sub.id)
            {
                *slot = sub;
            } else {
                vault.workspace.external_subscriptions.push(sub);
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub async fn cmd_refresh_external_subscription(
        &self,
        ctx: &TenantContext,
        sub_id: String,
    ) -> Result<WorkspaceSnapshot, String> {
        let sub_url = self.with_vault_read(ctx, |v| {
            v.workspace
                .external_subscriptions
                .iter()
                .find(|s| s.id == sub_id)
                .map(|s| s.url.clone())
                .ok_or_else(|| "外部订阅不存在".to_string())
        })?;
        let (raw_content, userinfo_opt) = network::fetch_subscription(&sub_url).await?;
        self.with_vault_mut_snapshot(ctx, true, |vault| {
            let mut latest = vault
                .workspace
                .external_subscriptions
                .iter()
                .find(|s| s.id == sub_id)
                .cloned()
                .ok_or_else(|| "外部订阅已被删除".to_string())?;
            if let Some(ui) = userinfo_opt {
                latest.userinfo = ui;
            }
            engine::apply_external_subscription(&mut vault.workspace, &latest, &raw_content)
                .map(|_| ())
        })
    }

    pub async fn cmd_refresh_all_external_subscriptions(
        &self,
        ctx: &TenantContext,
    ) -> Result<WorkspaceSnapshot, String> {
        let raw_subs = self.with_vault_read(ctx, |v| Ok(v.workspace.external_subscriptions.clone()))?;
        if raw_subs.is_empty() {
            return self.build_snapshot(ctx);
        }
        let mut seen_urls: HashSet<String> = HashSet::new();
        let mut subs = Vec::with_capacity(raw_subs.len());
        for s in raw_subs {
            let key = s.url.trim().to_string();
            if key.is_empty() || seen_urls.insert(key) {
                subs.push(s);
            }
        }

        let mut join_set = JoinSet::new();
        for sub in subs {
            join_set.spawn(async move {
                let res = network::fetch_subscription(&sub.url).await;
                (sub.id, sub.name, res)
            });
        }

        let mut fetched_list: Vec<(String, String, String, Option<String>)> = Vec::new();
        let mut failures: Vec<String> = Vec::new();
        while let Some(joined) = join_set.join_next().await {
            match joined {
                Ok((id, name, Ok((raw_content, userinfo_opt)))) => {
                    fetched_list.push((id, name, raw_content, userinfo_opt));
                }
                Ok((_, name, Err(err))) => {
                    failures.push(format!("{name}: {err}"));
                }
                Err(_) => {
                    failures.push("拉取任务中断".to_string());
                }
            }
        }

        let mut ok_count = 0usize;
        let snapshot = if !fetched_list.is_empty() {
            self.with_vault_mut_snapshot(ctx, true, |vault| {
                for (id, name, raw_content, userinfo_opt) in fetched_list {
                    let Some(mut latest) = vault
                        .workspace
                        .external_subscriptions
                        .iter()
                        .find(|s| s.id == id)
                        .cloned()
                    else {
                        continue;
                    };
                    if let Some(ui) = userinfo_opt {
                        latest.userinfo = ui;
                    }
                    match engine::apply_external_subscription(
                        &mut vault.workspace,
                        &latest,
                        &raw_content,
                    ) {
                        Ok(_) => ok_count += 1,
                        Err(e) => failures.push(format!("{name}: {e}")),
                    }
                }
                Ok(())
            })?
        } else {
            self.build_snapshot(ctx)?
        };

        if !failures.is_empty() {
            let preview = failures.iter().take(2).cloned().collect::<Vec<_>>().join("；");
            if ok_count > 0 {
                return Err(format!(
                    "已更新 {ok_count} 个，{} 个失败（{preview}）",
                    failures.len()
                ));
            }
            return Err(format!("全部更新失败（{preview}）"));
        }
        Ok(snapshot)
    }

    pub fn cmd_delete_external_subscription(
        &self,
        ctx: &TenantContext,
        sub_id: String,
        remove_nodes: bool,
    ) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            engine::remove_external_subscription(&mut vault.workspace, &sub_id, remove_nodes);
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_create_template_from_preset(
        &self,
        ctx: &TenantContext,
        preset_id: String,
        name: Option<String>,
    ) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            let now = now_millis();
            let mut tpl = if preset_id == "blank" {
                ConfigTemplate {
                    id: new_short_id(),
                    name: "空白模板".to_string(),
                    base_config_yaml: "mixed-port: 7890\nallow-lan: false\nmode: rule\nlog-level: info\nipv6: true\n".to_string(),
                    proxy_groups: vec![engine::build_proxy_group(
                        None,
                        "🚀 节点选择",
                        "select",
                        vec!["DIRECT".to_string()],
                        None,
                        None,
                        None,
                        true,
                    )],
                    rules: vec![
                        RuleEntry::new("GEOIP", "LAN", "DIRECT", true),
                        RuleEntry::new("GEOIP", "CN", "DIRECT", false),
                        RuleEntry::new("MATCH", "", "🚀 节点选择", false),
                    ],
                    rule_providers_yaml: String::new(),
                    created_at: now,
                    updated_at: now,
                }
            } else {
                let starters = engine::default_starter_templates();
                let mut found = starters
                    .iter()
                    .find(|t| t.id == preset_id)
                    .cloned()
                    .unwrap_or_else(|| starters[0].clone());
                found.id = new_short_id();
                found.created_at = now;
                found.updated_at = now;
                found
            };
            if let Some(custom_name) = name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                tpl.name = custom_name.to_string();
            }
            vault.workspace.templates.push(tpl);
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_import_template_yaml(
        &self,
        ctx: &TenantContext,
        name: String,
        raw_yaml: String,
        also_import_nodes: bool,
        node_tag: Option<String>,
        also_create_output: bool,
    ) -> Result<WorkspaceSnapshot, String> {
        let clean_name = if name.trim().is_empty() { "导入配置" } else { name.trim() };
        let (mut tpl, nodes) = engine::parse_yaml_as_template(clean_name, &raw_yaml)?;
        self.with_vault_mut(ctx, |vault| {
            let tag = node_tag
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(clean_name)
                .to_string();
            let imported_nodes = also_import_nodes && !nodes.is_empty();
            if imported_nodes {
                engine::add_nodes_to_workspace(&mut vault.workspace, nodes, &[tag.clone()]);
            }
            let output_name = if also_create_output {
                let unique = dedupe_output_name(&vault.workspace.outputs, clean_name, None);
                tpl.name = unique.clone();
                Some(unique)
            } else {
                None
            };
            let referenced_tpl_ids: HashSet<String> = vault
                .workspace
                .outputs
                .iter()
                .map(|o| o.template_id.clone())
                .collect();
            let tpl_id = if let Some(existing) = vault.workspace.templates.iter().find(|t| {
                !referenced_tpl_ids.contains(&t.id) && Self::template_content_matches(t, &tpl)
            }) {
                existing.id.clone()
            } else {
                let id = tpl.id.clone();
                vault.workspace.templates.push(tpl);
                id
            };
            if let Some(unique_name) = output_name {
                let now = now_millis();
                let out = OutputSubscription {
                    id: new_short_id(),
                    name: unique_name,
                    alias: String::new(),
                    template_id: tpl_id,
                    node_selection_mode: if imported_nodes {
                        NodeSelectionMode::Tags
                    } else {
                        NodeSelectionMode::All
                    },
                    selected_tags: if imported_nodes { vec![tag] } else { Vec::new() },
                    selected_node_ids: Vec::new(),
                    group_mode: GroupOrchestrationMode::Auto,
                    custom_groups: Vec::new(),
                    override_base_yaml: String::new(),
                    replace_base_yaml: false,
                    extra_rules: Vec::new(),
                    created_at: now,
                    updated_at: now,
                };
                vault.active_output_id = out.id.clone();
                vault.workspace.outputs.push(out);
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_save_template(&self, ctx: &TenantContext, mut template: ConfigTemplate) -> Result<WorkspaceSnapshot, String> {
        if template.name.trim().is_empty() {
            return Err("模板名称不能为空".to_string());
        }
        template.name = template.name.trim().to_string();
        template.updated_at = now_millis();
        if template.id.trim().is_empty() {
            template.id = new_short_id();
        }
        if template.created_at <= 0 {
            template.created_at = template.updated_at;
        }
        template.proxy_groups = engine::normalize_proxy_groups(&template.proxy_groups);
        self.with_vault_mut(ctx, |vault| {
            if let Some(slot) = vault.workspace.templates.iter_mut().find(|t| t.id == template.id) {
                *slot = template;
            } else {
                vault.workspace.templates.push(template);
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_duplicate_template(
        &self,
        ctx: &TenantContext,
        template_id: String,
        new_name: Option<String>,
    ) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            let orig = vault
                .workspace
                .templates
                .iter()
                .find(|t| t.id == template_id)
                .cloned()
                .ok_or_else(|| "模板不存在".to_string())?;
            let now = now_millis();
            let copy_name = new_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| format!("{} 副本", orig.name));
            let copy = ConfigTemplate {
                id: new_short_id(),
                name: copy_name,
                created_at: now,
                updated_at: now,
                ..orig
            };
            vault.workspace.templates.push(copy);
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_delete_template(&self, ctx: &TenantContext, template_id: String) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            vault.workspace.templates.retain(|t| t.id != template_id);
            for out in &mut vault.workspace.outputs {
                if out.template_id == template_id {
                    out.template_id.clear();
                }
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub async fn cmd_import_full_clash_url(
        &self,
        ctx: &TenantContext,
        url: String,
        name: Option<String>,
        also_create_template: bool,
        also_create_output: bool,
    ) -> Result<WorkspaceSnapshot, String> {
        let clean_url = url.trim().to_string();
        if clean_url.is_empty() {
            return Err("请输入订阅链接".to_string());
        }
        let (raw_body, userinfo_opt) = network::fetch_subscription(&clean_url).await?;
        let existing_sub = self.with_vault_read(ctx, |v| {
            Ok(v.workspace
                .external_subscriptions
                .iter()
                .find(|s| s.url.trim() == clean_url)
                .cloned())
        })?;
        let explicit_name = name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let derived_name = explicit_name
            .clone()
            .or_else(|| {
                existing_sub
                    .as_ref()
                    .map(|s| s.name.trim().to_string())
                    .filter(|s| !s.is_empty())
            })
            .or_else(|| {
                url::Url::parse(&clean_url)
                    .ok()
                    .and_then(|u| u.host_str().map(str::to_string))
            })
            .unwrap_or_else(|| "订阅配置".to_string());

        let sub = ExternalSubscription {
            id: existing_sub
                .as_ref()
                .map(|s| s.id.clone())
                .unwrap_or_else(new_short_id),
            name: derived_name.clone(),
            url: clean_url,
            name_prefix: existing_sub
                .as_ref()
                .map(|s| s.name_prefix.clone())
                .unwrap_or_default(),
            tag: if explicit_name.is_some() {
                derived_name.clone()
            } else {
                existing_sub
                    .as_ref()
                    .map(|s| s.tag.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| derived_name.clone())
            },
            last_updated_at: now_millis(),
            node_count: 0,
            userinfo: userinfo_opt.unwrap_or_default(),
        };

        self.with_vault_mut(ctx, |vault| {
            engine::apply_external_subscription(&mut vault.workspace, &sub, &raw_body)?;
            let output_name = if also_create_output {
                Some(dedupe_output_name(
                    &vault.workspace.outputs,
                    &derived_name,
                    None,
                ))
            } else {
                None
            };
            let mut bound_tpl_id = String::new();
            if also_create_template {
                if let Ok((mut tpl, _)) = engine::parse_yaml_as_template(&derived_name, &raw_body) {
                    if !tpl.proxy_groups.is_empty() || !tpl.rules.is_empty() {
                        tpl.name = output_name
                            .clone()
                            .unwrap_or_else(|| derived_name.clone());
                        let referenced_tpl_ids: HashSet<String> = vault
                            .workspace
                            .outputs
                            .iter()
                            .map(|o| o.template_id.clone())
                            .collect();
                        if let Some(existing) = vault.workspace.templates.iter().find(|t| {
                            !referenced_tpl_ids.contains(&t.id)
                                && Self::template_content_matches(t, &tpl)
                        }) {
                            bound_tpl_id = existing.id.clone();
                        } else {
                            bound_tpl_id = tpl.id.clone();
                            vault.workspace.templates.push(tpl);
                        }
                    }
                }
            }
            if let Some(unique_name) = output_name {
                let now = now_millis();
                let out = OutputSubscription {
                    id: new_short_id(),
                    name: unique_name,
                    alias: String::new(),
                    template_id: bound_tpl_id,
                    node_selection_mode: NodeSelectionMode::Tags,
                    selected_tags: vec![sub.tag.clone()],
                    selected_node_ids: Vec::new(),
                    group_mode: GroupOrchestrationMode::Auto,
                    custom_groups: Vec::new(),
                    override_base_yaml: String::new(),
                    replace_base_yaml: false,
                    extra_rules: Vec::new(),
                    created_at: now,
                    updated_at: now,
                };
                vault.active_output_id = out.id.clone();
                vault.workspace.outputs.push(out);
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_create_output(&self, ctx: &TenantContext, mut output: OutputSubscription) -> Result<WorkspaceSnapshot, String> {
        engine::validate_base_yaml(&output.override_base_yaml)?;
        let now = now_millis();
        if output.id.trim().is_empty() {
            output.id = new_short_id();
        }
        output.name = if output.name.trim().is_empty() {
            "新建订阅".to_string()
        } else {
            output.name.trim().to_string()
        };
        output.alias = output
            .alias
            .trim()
            .trim_end_matches(".yaml")
            .trim_end_matches(".yml")
            .to_string();
        output.created_at = now;
        output.updated_at = now;
        self.with_vault_mut_snapshot(ctx, true, |vault| {
            validate_output_alias(&vault.workspace.outputs, &output.alias, None)?;
            output.name = dedupe_output_name(&vault.workspace.outputs, &output.name, None);
            vault.active_output_id = output.id.clone();
            vault.workspace.outputs.push(output);
            Ok(())
        })
    }

    pub fn cmd_update_output(&self, ctx: &TenantContext, mut output: OutputSubscription) -> Result<WorkspaceSnapshot, String> {
        if output.name.trim().is_empty() {
            return Err("订阅名称不能为空".to_string());
        }
        engine::validate_base_yaml(&output.override_base_yaml)?;
        output.name = output.name.trim().to_string();
        output.alias = output
            .alias
            .trim()
            .trim_end_matches(".yaml")
            .trim_end_matches(".yml")
            .to_string();
        output.updated_at = now_millis();
        output.custom_groups = engine::normalize_proxy_groups(&output.custom_groups);
        self.with_vault_mut_snapshot(ctx, true, |vault| {
            validate_output_alias(&vault.workspace.outputs, &output.alias, Some(&output.id))?;
            output.name = dedupe_output_name(&vault.workspace.outputs, &output.name, Some(&output.id));
            let tpl_id = output.template_id.trim().to_string();
            let updated_name = output.name.clone();
            if let Some(slot) = vault.workspace.outputs.iter_mut().find(|o| o.id == output.id) {
                *slot = output;
            } else {
                vault.workspace.outputs.push(output);
            }
            if !tpl_id.is_empty() {
                let ref_count = vault
                    .workspace
                    .outputs
                    .iter()
                    .filter(|o| o.template_id == tpl_id)
                    .count();
                if ref_count == 1 {
                    if let Some(tpl) = vault
                        .workspace
                        .templates
                        .iter_mut()
                        .find(|t| t.id == tpl_id)
                    {
                        tpl.name = updated_name;
                        tpl.updated_at = now_millis();
                    }
                }
            }
            Ok(())
        })
    }

    pub fn cmd_delete_output(&self, ctx: &TenantContext, output_id: String) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            if vault.workspace.outputs.len() <= 1 {
                return Err("至少保留一个输出订阅".to_string());
            }
            let deleted_tpl_id = vault
                .workspace
                .outputs
                .iter()
                .find(|o| o.id == output_id)
                .map(|o| o.template_id.clone())
                .unwrap_or_default();
            vault.workspace.outputs.retain(|o| o.id != output_id);
            if !deleted_tpl_id.is_empty()
                && !vault
                    .workspace
                    .outputs
                    .iter()
                    .any(|o| o.template_id == deleted_tpl_id)
            {
                vault.workspace.templates.retain(|t| t.id != deleted_tpl_id);
            }
            if vault.active_output_id == output_id {
                vault.active_output_id = vault
                    .workspace
                    .outputs
                    .first()
                    .map(|o| o.id.clone())
                    .unwrap_or_default();
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_reorder_outputs(&self, ctx: &TenantContext, ordered_ids: Vec<String>) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut_snapshot(ctx, false, |vault| {
            let rank: HashMap<&str, usize> = ordered_ids
                .iter()
                .enumerate()
                .map(|(i, id)| (id.as_str(), i))
                .collect();
            let mut indexed: Vec<(usize, usize, OutputSubscription)> = vault
                .workspace
                .outputs
                .drain(..)
                .enumerate()
                .map(|(orig, o)| (rank.get(o.id.as_str()).copied().unwrap_or(usize::MAX), orig, o))
                .collect();
            indexed.sort_by_key(|(r, orig, _)| (*r, *orig));
            vault.workspace.outputs = indexed.into_iter().map(|(_, _, o)| o).collect();
            Ok(())
        })
    }

    pub fn cmd_compile_output_preview(&self, ctx: &TenantContext, output_id: String) -> Result<String, String> {
        self.with_vault_read(ctx, |vault| {
            let output = vault
                .workspace
                .outputs
                .iter()
                .find(|o| o.id == output_id)
                .ok_or_else(|| "订阅不存在".to_string())?;
            Ok(engine::compile_output_subscription_with_templates(
                output,
                &vault.workspace.templates,
                &vault.workspace.nodes,
            ))
        })
    }

    pub fn cmd_preview_compiled_output(&self, ctx: &TenantContext, output: OutputSubscription) -> Result<String, String> {
        engine::validate_base_yaml(&output.override_base_yaml)?;
        self.with_vault_read(ctx, |vault| {
            Ok(engine::compile_output_subscription_with_templates(
                &output,
                &vault.workspace.templates,
                &vault.workspace.nodes,
            ))
        })
    }

    pub fn cmd_reset_output_board_from_template(
        &self,
        ctx: &TenantContext,
        output_id: String,
    ) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            let output = vault
                .workspace
                .outputs
                .iter()
                .find(|o| o.id == output_id)
                .cloned()
                .ok_or_else(|| "订阅不存在".to_string())?;
            let tpl = vault
                .workspace
                .templates
                .iter()
                .find(|t| t.id == output.template_id)
                .cloned();
            let eligible = engine::resolve_output_nodes(&output, &vault.workspace.nodes);
            let expanded = if let Some(ref t) = tpl {
                engine::expand_template_groups(&t.proxy_groups, &eligible)
            } else {
                engine::resolve_output_groups(&output, None, &eligible)
            };
            if let Some(slot) = vault.workspace.outputs.iter_mut().find(|o| o.id == output_id) {
                slot.group_mode = GroupOrchestrationMode::Board;
                slot.custom_groups = expanded;
                slot.updated_at = now_millis();
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub fn cmd_auto_group_output_by_region(
        &self,
        ctx: &TenantContext,
        output_id: String,
    ) -> Result<WorkspaceSnapshot, String> {
        self.with_vault_mut(ctx, |vault| {
            let output = vault
                .workspace
                .outputs
                .iter()
                .find(|o| o.id == output_id)
                .cloned()
                .ok_or_else(|| "订阅不存在".to_string())?;
            let eligible = engine::resolve_output_nodes(&output, &vault.workspace.nodes);
            let region_groups = engine::auto_group_nodes_by_region(&eligible);
            let region_names: Vec<String> = region_groups.iter().map(|g| g.name.clone()).collect();
            let mut base_groups =
                if output.group_mode == GroupOrchestrationMode::Board && !output.custom_groups.is_empty() {
                    output.custom_groups.clone()
                } else {
                    let tpl = vault.workspace.templates.iter().find(|t| t.id == output.template_id);
                    engine::resolve_output_groups(&output, tpl, &eligible)
                };
            for rg in region_groups {
                if let Some(existing) = base_groups.iter_mut().find(|g| g.name == rg.name) {
                    let enabled = existing.enabled;
                    let dialer = existing.dialer_proxy_group.clone();
                    let mut rebuilt = engine::build_proxy_group(
                        Some(existing.id.clone()),
                        &existing.name,
                        &existing.group_type,
                        rg.proxies,
                        existing.url.clone(),
                        existing.interval,
                        Some(&existing.raw_yaml),
                        enabled,
                    );
                    rebuilt.dialer_proxy_group = dialer;
                    *existing = rebuilt;
                } else {
                    base_groups.push(rg);
                }
            }
            if let Some(first) = base_groups.first_mut() {
                let mut changed = false;
                for rname in &region_names {
                    if !first.proxies.contains(rname) && first.name != *rname {
                        first.proxies.insert(0, rname.clone());
                        changed = true;
                    }
                }
                if changed {
                    let enabled = first.enabled;
                    let dialer = first.dialer_proxy_group.clone();
                    let mut rebuilt = engine::build_proxy_group(
                        Some(first.id.clone()),
                        &first.name,
                        &first.group_type,
                        first.proxies.clone(),
                        first.url.clone(),
                        first.interval,
                        Some(&first.raw_yaml),
                        enabled,
                    );
                    rebuilt.dialer_proxy_group = dialer;
                    *first = rebuilt;
                }
            }
            if let Some(slot) = vault.workspace.outputs.iter_mut().find(|o| o.id == output_id) {
                slot.group_mode = GroupOrchestrationMode::Board;
                slot.custom_groups = engine::normalize_proxy_groups(&base_groups);
                slot.updated_at = now_millis();
            }
            Ok(())
        })?;
        self.build_snapshot(ctx)
    }

    pub async fn cmd_test_nodes_latency(
        &self,
        nodes: Vec<ProxyNode>,
    ) -> Result<HashMap<String, Option<u64>>, String> {
        if nodes.is_empty() {
            return Ok(HashMap::new());
        }
        let sem = Arc::new(Semaphore::new(32));
        let mut join_set = JoinSet::new();
        for node in nodes {
            let sem_clone = sem.clone();
            join_set.spawn(async move {
                let _permit = sem_clone.acquire_owned().await.ok();
                let tcp = network::test_tcp_latency(&node.server, node.port, 3000, network::DEFAULT_DOH_URL).await;
                (node.id, tcp)
            });
        }
        let mut results = HashMap::new();
        while let Some(res) = join_set.join_next().await {
            if let Ok((id, latency)) = res {
                results.insert(id, latency);
            }
        }
        Ok(results)
    }

    pub async fn cmd_run_nodes_speedtest(
        self: &Arc<Self>,
        ctx: &TenantContext,
        mut req: speedtest::SpeedtestRequest,
    ) -> Result<HashMap<String, speedtest::SpeedtestNodeResult>, String> {
        if req.context_proxies.is_empty() && req.context_groups.is_empty() {
            self.with_vault_read(ctx, |vault| {
                req.context_proxies = vault.workspace.nodes.clone();
                if let Some(active_out) = vault
                    .workspace
                    .outputs
                    .iter()
                    .find(|o| o.id == vault.active_output_id)
                    .or_else(|| vault.workspace.outputs.first())
                {
                    let tpl = vault
                        .workspace
                        .templates
                        .iter()
                        .find(|t| t.id == active_out.template_id);
                    let eligible = engine::resolve_output_nodes(active_out, &vault.workspace.nodes);
                    let groups = engine::resolve_output_groups(active_out, tpl, &eligible);
                    let mut group_relay_for_node: HashMap<String, String> = HashMap::new();
                    for g in &groups {
                        if !g.enabled {
                            continue;
                        }
                        if let Some(dp) = g
                            .dialer_proxy_group
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty() && *s != g.name)
                        {
                            for member in &g.proxies {
                                let m = member.trim();
                                if !m.is_empty() && m != dp {
                                    group_relay_for_node
                                        .entry(m.to_string())
                                        .or_insert_with(|| dp.to_string());
                                }
                            }
                        }
                    }
                    if !group_relay_for_node.is_empty() {
                        for n in &mut req.nodes {
                            if n.dialer_proxy.as_deref().map(|s| s.trim().is_empty()).unwrap_or(true) {
                                if let Some(dp) = group_relay_for_node.get(&n.name) {
                                    n.dialer_proxy = Some(dp.clone());
                                }
                            }
                        }
                        for n in &mut req.context_proxies {
                            if n.dialer_proxy.as_deref().map(|s| s.trim().is_empty()).unwrap_or(true) {
                                if let Some(dp) = group_relay_for_node.get(&n.name) {
                                    n.dialer_proxy = Some(dp.clone());
                                }
                            }
                        }
                    }
                    req.context_groups = groups;
                }
                Ok(())
            })?;
        }
        let hub = self.clone();
        let uid = ctx.user_id.clone();
        let ctrl = self.speedtest_for_user(&ctx.user_id);
        ctrl.run(&self.data_root, req, move |ev| {
            if let Ok(payload) = serde_json::to_value(&ev) {
                hub.emit_user_event(&uid, "speedtest-progress", payload);
            }
        })
        .await
    }

    pub fn cmd_cancel_nodes_speedtest(&self, ctx: &TenantContext) -> Result<(), String> {
        self.speedtest_for_user(&ctx.user_id).cancel();
        Ok(())
    }
}

impl SubscriptionProvider for TenantHub {
    fn resolve_by_token_and_key(&self, token: &str, key: &str) -> Option<ResolvedSubscription> {
        let sub_secret = crypto::decode_sub_secret(token).ok()?;
        let sub_id = crypto::derive_sub_id(&sub_secret);
        if !self.db.is_sub_enabled_by_sub_id(&sub_id).ok()? {
            return None;
        }
        let normalized = key
            .trim()
            .trim_end_matches(".yaml")
            .trim_end_matches(".yml");
        let lookup_key = if normalized.is_empty() { "active" } else { normalized };
        let key_hash = crypto::derive_sub_key_hash(&sub_secret, lookup_key);
        let blob = self.db.get_sub_snapshot_blob(&sub_id, &key_hash).ok()??;
        let enc_key = crypto::derive_sub_enc_key(&sub_secret);
        let plaintext = crypto::aes_gcm_decrypt(&enc_key, key_hash.as_bytes(), &blob).ok()?;
        let plain: SubSnapshotPlain = serde_json::from_slice(&plaintext).ok()?;
        let etag = crypto::sha256_hex(plain.yaml_content.as_bytes())[..32].to_string();
        Some(ResolvedSubscription {
            profile_name: plain.profile_name,
            yaml_content: plain.yaml_content,
            subscription_userinfo: plain.subscription_userinfo,
            etag,
        })
    }
}

fn validate_output_alias(
    outputs: &[OutputSubscription],
    alias: &str,
    exclude_id: Option<&str>,
) -> Result<(), String> {
    let clean = alias.trim();
    if clean.is_empty() {
        return Ok(());
    }
    if clean.eq_ignore_ascii_case("active") {
        return Err("路径别名不能为保留字 active".to_string());
    }
    if clean.contains('/') || clean.contains('\\') || clean.contains("..") {
        return Err("路径别名不能包含斜杠或 ..".to_string());
    }
    let collision = outputs.iter().any(|o| {
        if exclude_id.is_some_and(|ex| ex == o.id) {
            return false;
        }
        o.alias.trim().eq_ignore_ascii_case(clean) || o.id.eq_ignore_ascii_case(clean)
    });
    if collision {
        return Err(format!("路径别名「{clean}」已被其他配置占用"));
    }
    Ok(())
}

fn default_clone_base_name(orig_name: &str) -> String {
    let trimmed = orig_name.trim();
    if trimmed.is_empty() {
        return "新配置 副本".to_string();
    }
    let stem = if let Some(prefix) = trimmed.strip_suffix(" 副本") {
        prefix.trim()
    } else if let Some(idx) = trimmed.rfind(" 副本 ") {
        let suffix = &trimmed[idx + " 副本 ".len()..];
        if !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()) {
            trimmed[..idx].trim()
        } else {
            trimmed
        }
    } else {
        trimmed
    };
    let clean_stem = if stem.is_empty() { trimmed } else { stem };
    format!("{clean_stem} 副本")
}

fn dedupe_output_name(
    existing: &[OutputSubscription],
    desired: &str,
    exclude_id: Option<&str>,
) -> String {
    let base = {
        let trimmed = desired.trim();
        if trimmed.is_empty() {
            "新配置"
        } else {
            trimmed
        }
    };
    let is_taken = |candidate: &str| {
        existing.iter().any(|o| {
            if let Some(ex) = exclude_id {
                if o.id == ex {
                    return false;
                }
            }
            o.name.trim() == candidate
        })
    };
    if !is_taken(base) {
        return base.to_string();
    }
    for n in 2.. {
        let candidate = format!("{base} {n}");
        if !is_taken(&candidate) {
            return candidate;
        }
    }
    base.to_string()
}

pub fn cleanup_runtime_tmp(data_root: &Path) {
    speedtest::cleanup_stale_helpers(data_root);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_dedupe_output_name_for_clones_and_updates() {
        let mut list = vec![OutputSubscription {
            id: "o1".to_string(),
            name: "主力配置".to_string(),
            ..Default::default()
        }];

        let n1 = dedupe_output_name(&list, &default_clone_base_name("主力配置"), None);
        assert_eq!(n1, "主力配置 副本");
        list.push(OutputSubscription {
            id: "o2".to_string(),
            name: n1,
            ..Default::default()
        });

        let n2 = dedupe_output_name(&list, &default_clone_base_name("主力配置"), None);
        assert_eq!(n2, "主力配置 副本 2");
        list.push(OutputSubscription {
            id: "o3".to_string(),
            name: n2,
            ..Default::default()
        });

        // Cloning an existing copy should increment cleanly without "副本 副本"
        let n3 = dedupe_output_name(&list, &default_clone_base_name("主力配置 副本 2"), None);
        assert_eq!(n3, "主力配置 副本 3");

        // Updating own name without change keeps the exact name
        assert_eq!(dedupe_output_name(&list, "主力配置", Some("o1")), "主力配置");

        // Renaming o2 to collide with o1 auto-renames
        assert_eq!(dedupe_output_name(&list, "主力配置", Some("o2")), "主力配置 2");
    }

    #[test]
    fn test_resolve_userinfo_only_when_output_uses_that_subscription() {
        let mut ws = WorkspaceData::default();
        ws.external_subscriptions.push(ExternalSubscription {
            id: "ext1".to_string(),
            name: "AirportA".to_string(),
            userinfo: "upload=1; download=2; total=100; expire=1800000000".to_string(),
            ..Default::default()
        });
        ws.nodes.push(ProxyNode {
            id: "n_custom".to_string(),
            name: "CustomNode".to_string(),
            source: NodeSource::Custom,
            subscription_id: None,
            ..Default::default()
        });
        ws.nodes.push(ProxyNode {
            id: "n_ext".to_string(),
            name: "AirportNode".to_string(),
            source: NodeSource::Subscription,
            subscription_id: Some("ext1".to_string()),
            ..Default::default()
        });

        let custom_only_out = OutputSubscription {
            id: "o1".to_string(),
            name: "me".to_string(),
            node_selection_mode: NodeSelectionMode::Manual,
            selected_node_ids: vec!["n_custom".to_string()],
            ..Default::default()
        };
        assert_eq!(TenantHub::resolve_userinfo(&ws, &custom_only_out), "");

        let ext_out = OutputSubscription {
            id: "o2".to_string(),
            name: "airport".to_string(),
            node_selection_mode: NodeSelectionMode::Manual,
            selected_node_ids: vec!["n_ext".to_string()],
            ..Default::default()
        };
        assert!(TenantHub::resolve_userinfo(&ws, &ext_out).contains("total=100"));
    }

    #[test]
    fn test_subscription_refresh_rebuilds_encrypted_active_snapshot() {
        let tmp_dir = std::env::temp_dir().join(format!("cb_sub_refresh_test_{}", new_short_id()));
        std::fs::create_dir_all(&tmp_dir).unwrap();
        let db = Arc::new(DbStore::open(&tmp_dir.join("configbox.db")).unwrap());
        let hub = TenantHub::new(tmp_dir.clone(), db.clone(), 17890);

        let user_id = "u_test".to_string();
        let dek = [7u8; 32];
        let sub_secret = crypto::generate_sub_secret();
        let sub_secret_bytes = crypto::decode_sub_secret(&sub_secret).unwrap();
        let sub_id = crypto::derive_sub_id(&sub_secret_bytes);
        let (x_priv, x_pub) = crypto::generate_x25519_keypair();
        let _ = x_priv;
        db.insert_user(&crate::db::NewUser {
            id: user_id.clone(),
            username: "tester".to_string(),
            role: "user".to_string(),
            can_push: false,
            sub_id,
            auth_hash: "hash".to_string(),
            kdf_salt: vec![],
            pw_wrapped_dek: vec![],
            rec_wrapped_dek: vec![],
            x25519_pub: x_pub,
            enc_x25519_priv: vec![],
        })
        .unwrap();
        hub.init_user_vault(&user_id, &dek, sub_secret.clone()).unwrap();

        let ctx = TenantContext {
            user_id: user_id.clone(),
            dek: Zeroizing::new(dek),
        };
        let ext_sub = ExternalSubscription {
            id: "ext_snap".to_string(),
            name: "测试订阅".to_string(),
            url: "https://example.com/snap.yaml".to_string(),
            name_prefix: String::new(),
            tag: "测试订阅".to_string(),
            last_updated_at: 0,
            node_count: 0,
            userinfo: String::new(),
        };
        let raw_v1 = "proxies:\n  - name: Snap-HK\n    type: trojan\n    server: 1.1.1.1\n    port: 443\n    password: p1\n";
        hub.with_vault_mut(&ctx, |vault| {
            engine::apply_external_subscription(&mut vault.workspace, &ext_sub, raw_v1)?;
            let nid = vault.workspace.nodes[0].id.clone();
            vault.workspace.outputs[0].node_selection_mode = NodeSelectionMode::Manual;
            vault.workspace.outputs[0].selected_node_ids = vec![nid];
            vault.workspace.outputs[0].group_mode = GroupOrchestrationMode::Board;
            vault.workspace.outputs[0].custom_groups = vec![engine::build_proxy_group(
                None,
                "🚀 节点选择",
                "select",
                vec!["Snap-HK".to_string(), "DIRECT".to_string()],
                None,
                None,
                None,
                true,
            )];
            Ok(())
        })
        .unwrap();

        let snap_v1 = hub
            .resolve_by_token_and_key(&sub_secret, "active")
            .expect("active snapshot v1");
        assert!(snap_v1.yaml_content.contains("1.1.1.1"));
        assert!(snap_v1.yaml_content.contains("443"));

        let raw_v2 = "proxies:\n  - name: Snap-HK\n    type: trojan\n    server: 2.2.2.2\n    port: 8443\n    password: p2\n";
        hub.with_vault_mut(&ctx, |vault| {
            engine::apply_external_subscription(&mut vault.workspace, &ext_sub, raw_v2)?;
            assert_eq!(vault.workspace.nodes.len(), 1);
            Ok(())
        })
        .unwrap();

        let snap_v2 = hub
            .resolve_by_token_and_key(&sub_secret, "active")
            .expect("active snapshot v2");
        assert!(snap_v2.yaml_content.contains("2.2.2.2"));
        assert!(snap_v2.yaml_content.contains("8443"));
        assert!(snap_v2.yaml_content.contains("p2"));
        assert!(!snap_v2.yaml_content.contains("1.1.1.1"));

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_template_lifecycle_no_starters_rename_sync_and_orphan_cleanup() {
        let tmp_dir = std::env::temp_dir().join(format!("cb_tpl_lifecycle_{}", new_short_id()));
        std::fs::create_dir_all(&tmp_dir).unwrap();
        let db = Arc::new(DbStore::open(&tmp_dir.join("configbox.db")).unwrap());
        let hub = TenantHub::new(tmp_dir.clone(), db.clone(), 17890);

        let user_id = "u_tpl".to_string();
        let dek = [9u8; 32];
        let sub_secret = crypto::generate_sub_secret();
        let sub_secret_bytes = crypto::decode_sub_secret(&sub_secret).unwrap();
        let sub_id = crypto::derive_sub_id(&sub_secret_bytes);
        let (_, x_pub) = crypto::generate_x25519_keypair();
        db.insert_user(&crate::db::NewUser {
            id: user_id.clone(),
            username: "tpl_tester".to_string(),
            role: "user".to_string(),
            can_push: false,
            sub_id,
            auth_hash: "hash".to_string(),
            kdf_salt: vec![],
            pw_wrapped_dek: vec![],
            rec_wrapped_dek: vec![],
            x25519_pub: x_pub,
            enc_x25519_priv: vec![],
        })
        .unwrap();
        let init_vault = hub.init_user_vault(&user_id, &dek, sub_secret).unwrap();
        // New vault has zero starter templates (no 均衡分流 / 极简分流)
        assert!(init_vault.workspace.templates.is_empty());

        let ctx = TenantContext {
            user_id: user_id.clone(),
            dek: Zeroizing::new(dek),
        };

        // Legacy starter templates & duplicate orphan templates get cleaned up on normalize
        let sample_yaml = r#"proxies:
  - name: "Node1"
    type: trojan
    server: n1.example.com
    port: 443
    password: p1
proxy-groups:
  - name: "🚀 节点选择"
    type: select
    proxies:
      - "Node1"
      - DIRECT
rules:
  - MATCH,🚀 节点选择
"#;
        let snap1 = hub
            .cmd_import_template_yaml(&ctx, "config".to_string(), sample_yaml.to_string(), true, None, true)
            .unwrap();
        assert_eq!(snap1.templates.len(), 1);
        let imported_out = snap1.outputs.iter().find(|o| o.name == "config").unwrap().clone();
        assert_eq!(snap1.templates[0].name, "config");

        // Rename config -> me syncs template name automatically
        let mut renamed = imported_out.clone();
        renamed.name = "me".to_string();
        let snap2 = hub.cmd_update_output(&ctx, renamed).unwrap();
        let me_tpl = snap2
            .templates
            .iter()
            .find(|t| t.id == imported_out.template_id)
            .unwrap();
        assert_eq!(me_tpl.name, "me");

        // Inject legacy starter templates and an identical orphan copy -> normalize cleans them up
        hub.with_vault_mut(&ctx, |vault| {
            vault
                .workspace
                .templates
                .extend(engine::default_starter_templates());
            let mut orphan_dup = vault.workspace.templates[0].clone();
            orphan_dup.id = new_short_id();
            vault.workspace.templates.push(orphan_dup);
            Ok(())
        })
        .unwrap();
        let snap3 = hub.build_snapshot(&ctx).unwrap();
        assert_eq!(snap3.templates.len(), 1);
        assert_eq!(snap3.templates[0].name, "me");

        // Deleting config automatically cleans up its now-orphaned template
        let snap4 = hub.cmd_delete_output(&ctx, imported_out.id.clone()).unwrap();
        assert!(snap4.templates.is_empty());

        // Standalone template can also be deleted down to 0
        let snap5 = hub
            .cmd_import_template_yaml(&ctx, "solo".to_string(), sample_yaml.to_string(), false, None, false)
            .unwrap();
        assert_eq!(snap5.templates.len(), 1);
        let snap6 = hub
            .cmd_delete_template(&ctx, snap5.templates[0].id.clone())
            .unwrap();
        assert!(snap6.templates.is_empty());

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_validate_output_alias_rejects_reserved_and_duplicates() {
        let outputs = vec![
            OutputSubscription {
                id: "o1".into(),
                name: "A".into(),
                alias: "router".into(),
                ..Default::default()
            },
            OutputSubscription {
                id: "o2".into(),
                name: "B".into(),
                alias: String::new(),
                ..Default::default()
            },
        ];
        assert!(validate_output_alias(&outputs, "", None).is_ok());
        assert!(validate_output_alias(&outputs, "router", Some("o1")).is_ok());
        assert!(validate_output_alias(&outputs, "router", Some("o2")).is_err());
        assert!(validate_output_alias(&outputs, "ROUTER", None).is_err());
        assert!(validate_output_alias(&outputs, "active", None).is_err());
        assert!(validate_output_alias(&outputs, "a/b", None).is_err());
        assert!(validate_output_alias(&outputs, "o2", Some("o1")).is_err());
    }
}
