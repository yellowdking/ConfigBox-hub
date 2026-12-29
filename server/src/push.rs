use crate::auth::{json_err, json_ok, require_unlocked, SessionStore};
use crate::crypto;
use crate::db::{PushInboxRecord, SETTING_GLOBAL_PUSH_ENABLED};
use crate::engine;
use crate::models::{new_short_id, now_millis, ConfigTemplate, OutputSubscription, ProxyNode};
use crate::tenant::TenantHub;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::Response,
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const MAX_INBOX_ITEMS: usize = 50;
const MAX_PUSH_PER_MINUTE: usize = 10;
const MAX_PUSH_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushPayload {
    pub kind: String, // "output" | "nodes"
    pub title: String,
    #[serde(default)]
    pub output: Option<OutputSubscription>,
    #[serde(default)]
    pub template: Option<ConfigTemplate>,
    #[serde(default)]
    pub nodes: Vec<ProxyNode>,
}

#[derive(Clone)]
struct PushAppState {
    hub: Arc<TenantHub>,
    sessions: Arc<SessionStore>,
    rate_limiter: Arc<Mutex<HashMap<String, Vec<i64>>>>,
}

fn check_and_record_push_rate(
    limiter: &Mutex<HashMap<String, Vec<i64>>>,
    user_id: &str,
) -> Result<(), String> {
    let mut map = limiter.lock().expect("push limiter poisoned");
    let now = now_millis();
    let cutoff = now - 60_000;
    let list = map.entry(user_id.to_string()).or_default();
    list.retain(|&t| t > cutoff);
    if list.len() >= MAX_PUSH_PER_MINUTE {
        return Err("推送过于频繁，请稍后再试".to_string());
    }
    list.push(now);
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendPushArgs {
    to_username: String,
    kind: String,
    #[serde(default)]
    output_id: Option<String>,
    #[serde(default)]
    include_nodes: bool,
    #[serde(default)]
    node_ids: Vec<String>,
}

async fn handle_send(
    State(state): State<PushAppState>,
    headers: HeaderMap,
    Json(args): Json<SendPushArgs>,
) -> Response {
    let (_sid, sender, ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };

    if !state
        .hub
        .db
        .get_bool_setting(SETTING_GLOBAL_PUSH_ENABLED, true)
        .unwrap_or(false)
    {
        return json_err(StatusCode::FORBIDDEN, "全局推送已关闭");
    }
    if !sender.can_push {
        return json_err(StatusCode::FORBIDDEN, "未开启推送权限");
    }
    if let Err(e) = check_and_record_push_rate(&state.rate_limiter, &sender.id) {
        return json_err(StatusCode::TOO_MANY_REQUESTS, e);
    }

    let recipient = match state.hub.db.find_user_by_username(&args.to_username) {
        Ok(Some(u)) => u,
        Ok(None) => return json_err(StatusCode::NOT_FOUND, "目标用户不存在"),
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    if recipient.is_disabled || !recipient.allow_receive_push {
        return json_err(StatusCode::FORBIDDEN, "对方未开启接收推送");
    }
    if recipient.id == sender.id {
        return json_err(StatusCode::BAD_REQUEST, "不能推送给自己");
    }
    if state.hub.db.count_push_inbox(&recipient.id).unwrap_or(0) >= MAX_INBOX_ITEMS {
        return json_err(StatusCode::BAD_REQUEST, "对方收件箱已满");
    }

    let payload = match state.hub.with_vault_read(&ctx, |vault| {
        if args.kind == "output" {
            let oid = args
                .output_id
                .as_deref()
                .ok_or_else(|| "请选择配置".to_string())?;
            let out = vault
                .workspace
                .outputs
                .iter()
                .find(|o| o.id == oid)
                .cloned()
                .ok_or_else(|| "配置不存在".to_string())?;
            let tpl = vault
                .workspace
                .templates
                .iter()
                .find(|t| t.id == out.template_id)
                .cloned();
            let nodes = if args.include_nodes {
                engine::resolve_output_nodes(&out, &vault.workspace.nodes)
            } else {
                Vec::new()
            };
            Ok(PushPayload {
                kind: "output".to_string(),
                title: out.name.clone(),
                output: Some(out),
                template: tpl,
                nodes,
            })
        } else {
            let id_set: std::collections::HashSet<&str> =
                args.node_ids.iter().map(String::as_str).collect();
            let nodes: Vec<ProxyNode> = vault
                .workspace
                .nodes
                .iter()
                .filter(|n| id_set.contains(n.id.as_str()))
                .cloned()
                .collect();
            if nodes.is_empty() {
                return Err("请至少选择一个节点".to_string());
            }
            let title = if nodes.len() == 1 {
                nodes[0].name.clone()
            } else {
                format!("{} 个节点", nodes.len())
            };
            Ok(PushPayload {
                kind: "nodes".to_string(),
                title,
                output: None,
                template: None,
                nodes,
            })
        }
    }) {
        Ok(p) => p,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };

    let plaintext = match serde_json::to_vec(&payload) {
        Ok(b) => b,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, format!("序列化失败: {e}")),
    };
    if plaintext.len() > MAX_PUSH_BYTES {
        return json_err(StatusCode::BAD_REQUEST, "推送内容过大");
    }

    let item_id = format!("msg_{}", new_short_id());
    let aad = format!("push:{}:{}:{}", item_id, sender.id, recipient.id);
    let sealed = match crypto::seal_for_recipient(&recipient.x25519_pub, aad.as_bytes(), &plaintext) {
        Ok(s) => s,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    let record = PushInboxRecord {
        id: item_id.clone(),
        to_user_id: recipient.id.clone(),
        from_user_id: sender.id.clone(),
        from_username: sender.username.clone(),
        eph_pub: sealed.eph_pub,
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
        created_at: now_millis(),
    };
    if let Err(e) = state.hub.db.insert_push_item(&record) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }

    state.hub.emit_user_event(
        &recipient.id,
        "push-inbox-updated",
        json!({ "itemId": item_id }),
    );
    json_ok(json!({ "sent": true, "id": item_id }))
}

fn decrypt_push_record(
    rec: &PushInboxRecord,
    x25519_priv: &[u8; 32],
) -> Result<PushPayload, String> {
    let aad = format!("push:{}:{}:{}", rec.id, rec.from_user_id, rec.to_user_id);
    let pt = crypto::open_sealed(
        x25519_priv,
        &rec.eph_pub,
        &rec.nonce,
        aad.as_bytes(),
        &rec.ciphertext,
    )?;
    serde_json::from_slice(&pt).map_err(|e| format!("解析推送失败: {e}"))
}

async fn handle_inbox(State(state): State<PushAppState>, headers: HeaderMap) -> Response {
    let (_sid, user, _ctx, x_priv) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let records = state.hub.db.list_push_inbox(&user.id).unwrap_or_default();
    let mut items = Vec::new();
    for rec in records {
        if let Ok(payload) = decrypt_push_record(&rec, &x_priv) {
            items.push(json!({
                "id": rec.id,
                "fromUsername": rec.from_username,
                "kind": payload.kind,
                "title": payload.title,
                "nodeCount": payload.nodes.len(),
                "hasOutput": payload.output.is_some(),
                "createdAt": rec.created_at,
            }));
        }
    }
    json_ok(json!({ "items": items }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ItemIdArgs {
    item_id: String,
}

async fn handle_import(
    State(state): State<PushAppState>,
    headers: HeaderMap,
    Json(args): Json<ItemIdArgs>,
) -> Response {
    let (_sid, user, ctx, x_priv) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let rec = match state.hub.db.find_push_item(&user.id, &args.item_id) {
        Ok(Some(r)) => r,
        Ok(None) => return json_err(StatusCode::NOT_FOUND, "推送记录不存在"),
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let payload = match decrypt_push_record(&rec, &x_priv) {
        Ok(p) => p,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };

    let res = state.hub.with_vault_mut(&ctx, |vault| {
        let sender_tag = format!("来自 {}", rec.from_username);
        let mut imported_node_ids = Vec::new();
        if !payload.nodes.is_empty() {
            let before_len = vault.workspace.nodes.len();
            engine::add_nodes_to_workspace(
                &mut vault.workspace,
                payload.nodes.clone(),
                &[sender_tag],
            );
            for n in &vault.workspace.nodes[before_len..] {
                imported_node_ids.push(n.id.clone());
            }
        }
        if let Some(mut out) = payload.output {
            let now = now_millis();
            if let Some(mut tpl) = payload.template {
                let new_tpl_id = new_short_id();
                tpl.id = new_tpl_id.clone();
                tpl.name = format!("{} ({})", tpl.name, rec.from_username);
                tpl.created_at = now;
                tpl.updated_at = now;
                vault.workspace.templates.push(tpl);
                out.template_id = new_tpl_id;
            } else {
                out.template_id = vault
                    .workspace
                    .templates
                    .first()
                    .map(|t| t.id.clone())
                    .unwrap_or_default();
            }
            out.id = new_short_id();
            out.alias = String::new();
            out.name = format!("{} ({})", out.name, rec.from_username);
            out.created_at = now;
            out.updated_at = now;
            if !imported_node_ids.is_empty() {
                out.node_selection_mode = crate::models::NodeSelectionMode::Manual;
                out.selected_node_ids = imported_node_ids;
            }
            vault.workspace.outputs.push(out);
        }
        Ok(())
    });

    if let Err(e) = res {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    let _ = state.hub.db.delete_push_item(&user.id, &rec.id);
    match state.hub.build_snapshot(&ctx) {
        Ok(snapshot) => json_ok(json!({ "snapshot": snapshot })),
        Err(e) => json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn handle_dismiss(
    State(state): State<PushAppState>,
    headers: HeaderMap,
    Json(args): Json<ItemIdArgs>,
) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let _ = state.hub.db.delete_push_item(&user.id, &args.item_id);
    json_ok(json!({ "deleted": true }))
}

pub fn push_routes(hub: Arc<TenantHub>, sessions: Arc<SessionStore>) -> Router {
    let state = PushAppState {
        hub,
        sessions,
        rate_limiter: Arc::new(Mutex::new(HashMap::new())),
    };
    Router::new()
        .route("/api/push/send", post(handle_send))
        .route("/api/push/inbox", get(handle_inbox))
        .route("/api/push/import", post(handle_import))
        .route("/api/push/dismiss", post(handle_dismiss))
        .with_state(state)
}
