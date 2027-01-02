use crate::auth::{
    build_session_cookie, decrypt_x25519_priv, is_passkey_allowed, json_err, json_ok,
    require_unlocked, AuthUserDto, SessionState, SessionStore, UnlockReason,
};
use crate::crypto;
use crate::db::PasskeyRecord;
use crate::models::{new_short_id, now_millis};
use crate::tenant::TenantHub;
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::Response,
    routing::{delete, get, post},
    Json, Router,
};
use data_encoding::BASE64URL_NOPAD;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use uuid::Uuid;
use webauthn_rs::prelude::*;

const CHALLENGE_TTL_MS: i64 = 5 * 60 * 1000;
const SESSION_TTL_MS: i64 = 7 * 24 * 3600 * 1000;

struct PendingReg {
    user_id: String,
    name: String,
    state: PasskeyRegistration,
    expires_at: i64,
}

enum PendingAuthKind {
    Discoverable(DiscoverableAuthentication),
    Targeted {
        user_id: String,
        state: PasskeyAuthentication,
    },
    BindPrf {
        user_id: String,
        passkey_id: String,
        state: PasskeyAuthentication,
    },
}

struct PendingAuth {
    kind: PendingAuthKind,
    expires_at: i64,
}

pub struct PasskeyStateStore {
    regs: Mutex<HashMap<String, PendingReg>>,
    auths: Mutex<HashMap<String, PendingAuth>>,
}

impl Default for PasskeyStateStore {
    fn default() -> Self {
        Self::new()
    }
}

impl PasskeyStateStore {
    pub fn new() -> Self {
        Self {
            regs: Mutex::new(HashMap::new()),
            auths: Mutex::new(HashMap::new()),
        }
    }
}

#[derive(Clone)]
struct PasskeyAppState {
    hub: Arc<TenantHub>,
    sessions: Arc<SessionStore>,
    pending: Arc<PasskeyStateStore>,
}

fn resolve_webauthn(headers: &HeaderMap) -> Result<Webauthn, String> {
    if !is_passkey_allowed(headers) {
        return Err("Passkey 需要通过 HTTPS 域名访问".to_string());
    }
    let origin_str = std::env::var("CONFIGBOX_PUBLIC_ORIGIN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            headers
                .get(header::ORIGIN)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.trim().to_string())
        })
        .or_else(|| {
            let host = headers
                .get("x-forwarded-host")
                .or_else(|| headers.get(header::HOST))
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.split(',').next())
                .map(str::trim)
                .filter(|s| !s.is_empty())?;
            Some(format!("https://{host}"))
        })
        .ok_or_else(|| "无法解析域名".to_string())?;

    let origin = Url::parse(&origin_str).map_err(|_| "无效的站点域名".to_string())?;
    let rp_id = origin
        .host_str()
        .ok_or_else(|| "无法解析域名".to_string())?
        .trim_matches(|c| c == '[' || c == ']')
        .to_string();
    if rp_id.parse::<IpAddr>().is_ok() || rp_id == "localhost" || origin.scheme() != "https" {
        return Err("Passkey 需要通过 HTTPS 域名访问".to_string());
    }

    WebauthnBuilder::new(&rp_id, &origin)
        .map_err(|e| format!("初始化 Passkey 失败: {e}"))?
        .rp_name("ConfigBox Hub")
        .build()
        .map_err(|e| format!("构建 Passkey 失败: {e}"))
}

fn user_uuid_from_id(user_id: &str) -> Uuid {
    let hash = crypto::sha256_hex(format!("cb-user:{user_id}").as_bytes());
    let mut bytes = [0u8; 16];
    if let Ok(decoded) = data_encoding::HEXLOWER.decode(hash[..32].as_bytes()) {
        bytes.copy_from_slice(&decoded);
    }
    Uuid::from_bytes(bytes)
}

fn prf_salt_b64() -> String {
    BASE64URL_NOPAD.encode(&crypto::passkey_prf_salt())
}

async fn handle_list(State(state): State<PasskeyAppState>, headers: HeaderMap) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let list = state.hub.db.list_passkeys_for_user(&user.id).unwrap_or_default();
    let items: Vec<_> = list
        .into_iter()
        .map(|p| {
            json!({
                "id": p.id,
                "name": p.name,
                "hasPrf": p.prf_wrapped_dek.is_some(),
                "createdAt": p.created_at,
                "lastUsedAt": p.last_used_at,
            })
        })
        .collect();
    json_ok(json!({ "passkeys": items, "allowed": is_passkey_allowed(&headers) }))
}

async fn handle_delete(
    State(state): State<PasskeyAppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let _ = state.hub.db.delete_passkey_for_user(&user.id, &id);
    json_ok(json!({ "deleted": true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegStartArgs {
    #[serde(default)]
    name: String,
}

async fn handle_register_start(
    State(state): State<PasskeyAppState>,
    headers: HeaderMap,
    Json(args): Json<RegStartArgs>,
) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let webauthn = match resolve_webauthn(&headers) {
        Ok(w) => w,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };
    let existing = state.hub.db.list_passkeys_for_user(&user.id).unwrap_or_default();
    let exclude: Vec<CredentialID> = existing
        .iter()
        .map(|p| CredentialID::from(p.cred_id.clone()))
        .collect();

    let (ccr, reg_state) = match webauthn.start_passkey_registration(
        user_uuid_from_id(&user.id),
        &user.username,
        &user.username,
        if exclude.is_empty() { None } else { Some(exclude) },
    ) {
        Ok(res) => res,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, format!("创建 Passkey 请求失败: {e}")),
    };

    let flow_id = format!("pr_{}", new_short_id());
    let name = if args.name.trim().is_empty() {
        "Passkey".to_string()
    } else {
        args.name.trim().chars().take(40).collect()
    };
    {
        let mut map = state.pending.regs.lock().expect("regs poisoned");
        let now = now_millis();
        map.retain(|_, v| v.expires_at > now);
        map.insert(
            flow_id.clone(),
            PendingReg {
                user_id: user.id.clone(),
                name,
                state: reg_state,
                expires_at: now + CHALLENGE_TTL_MS,
            },
        );
    }

    json_ok(json!({
        "flowId": flow_id,
        "options": ccr,
        "prfSalt": prf_salt_b64(),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegFinishArgs {
    flow_id: String,
    credential: RegisterPublicKeyCredential,
    #[serde(default)]
    prf_output: Option<String>,
}

async fn handle_register_finish(
    State(state): State<PasskeyAppState>,
    headers: HeaderMap,
    Json(args): Json<RegFinishArgs>,
) -> Response {
    let (_sid, user, ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let webauthn = match resolve_webauthn(&headers) {
        Ok(w) => w,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };
    let pending = {
        let mut map = state.pending.regs.lock().expect("regs poisoned");
        map.remove(&args.flow_id)
    };
    let Some(pending) = pending else {
        return json_err(StatusCode::BAD_REQUEST, "Passkey 请求已过期");
    };
    if pending.user_id != user.id || pending.expires_at <= now_millis() {
        return json_err(StatusCode::BAD_REQUEST, "Passkey 请求无效");
    }

    let passkey = match webauthn.finish_passkey_registration(&args.credential, &pending.state) {
        Ok(p) => p,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, format!("Passkey 注册失败: {e}")),
    };

    let prf_wrapped_dek = if let Some(prf_b64) = args.prf_output.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(prf_raw) = BASE64URL_NOPAD.decode(prf_b64.as_bytes()) {
            if prf_raw.len() >= 16 {
                let kek = crypto::derive_prf_kek(&prf_raw);
                crypto::wrap_key_with_kek(&kek, &format!("dek:prf:{}", user.id), &*ctx.dek).ok()
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };

    let cred_json = serde_json::to_string(&passkey).unwrap_or_default();
    let now = now_millis();
    let record = PasskeyRecord {
        id: format!("pk_{}", new_short_id()),
        user_id: user.id.clone(),
        name: pending.name,
        cred_id: passkey.cred_id().to_vec(),
        cred_json,
        prf_wrapped_dek,
        created_at: now,
        last_used_at: now,
    };
    if let Err(e) = state.hub.db.insert_passkey(&record) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }

    json_ok(json!({
        "id": record.id,
        "name": record.name,
        "hasPrf": record.prf_wrapped_dek.is_some(),
    }))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct LoginStartArgs {
    #[serde(default)]
    username: Option<String>,
}

async fn handle_login_start(
    State(state): State<PasskeyAppState>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    let args: LoginStartArgs = if body.is_empty() {
        LoginStartArgs::default()
    } else {
        serde_json::from_slice(&body).unwrap_or_default()
    };
    let webauthn = match resolve_webauthn(&headers) {
        Ok(w) => w,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };

    let mut targeted_res = None;
    if let Some(uname) = args.username.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(Some(user)) = state.hub.db.find_user_by_username(uname) {
            if !user.is_disabled {
                let records = state
                    .hub
                    .db
                    .list_passkeys_for_user(&user.id)
                    .unwrap_or_default();
                let creds: Vec<Passkey> = records
                    .iter()
                    .filter_map(|r| serde_json::from_str::<Passkey>(&r.cred_json).ok())
                    .collect();
                if !creds.is_empty() {
                    if let Ok((rcr, auth_state)) = webauthn.start_passkey_authentication(&creds) {
                        let use_prf = records.iter().any(|r| r.prf_wrapped_dek.is_some());
                        targeted_res = Some((
                            rcr,
                            PendingAuthKind::Targeted {
                                user_id: user.id,
                                state: auth_state,
                            },
                            use_prf,
                        ));
                    }
                }
            }
        }
    }

    let (rcr, kind, use_prf) = if let Some(t) = targeted_res {
        t
    } else {
        let (rcr, auth_state) = match webauthn.start_discoverable_authentication() {
            Ok(res) => res,
            Err(e) => {
                return json_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("发起 Passkey 登录失败: {e}"),
                )
            }
        };
        let use_prf = state.hub.db.has_any_prf_passkey().unwrap_or(false);
        (rcr, PendingAuthKind::Discoverable(auth_state), use_prf)
    };

    let flow_id = format!("pa_{}", new_short_id());
    {
        let mut map = state.pending.auths.lock().expect("auths poisoned");
        let now = now_millis();
        map.retain(|_, v| v.expires_at > now);
        map.insert(
            flow_id.clone(),
            PendingAuth {
                kind,
                expires_at: now + CHALLENGE_TTL_MS,
            },
        );
    }
    json_ok(json!({
        "flowId": flow_id,
        "options": rcr,
        "prfSalt": prf_salt_b64(),
        "usePrf": use_prf,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginFinishArgs {
    flow_id: String,
    credential: PublicKeyCredential,
    #[serde(default)]
    prf_output: Option<String>,
}

async fn handle_login_finish(
    State(state): State<PasskeyAppState>,
    headers: HeaderMap,
    Json(args): Json<LoginFinishArgs>,
) -> Response {
    let webauthn = match resolve_webauthn(&headers) {
        Ok(w) => w,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };
    let pending = {
        let mut map = state.pending.auths.lock().expect("auths poisoned");
        map.remove(&args.flow_id)
    };
    let Some(pending) = pending else {
        return json_err(StatusCode::BAD_REQUEST, "Passkey 请求已过期");
    };
    if pending.expires_at <= now_millis() {
        return json_err(StatusCode::BAD_REQUEST, "Passkey 请求已过期");
    }

    let (mut record, user, mut passkey, auth_result) = match pending.kind {
        PendingAuthKind::Discoverable(disc_state) => {
            let (_user_uuid, cred_id) =
                match webauthn.identify_discoverable_authentication(&args.credential) {
                    Ok(v) => v,
                    Err(_) => return json_err(StatusCode::UNAUTHORIZED, "Passkey 识别失败"),
                };
            let Some(record) = state.hub.db.find_passkey_by_cred_id(cred_id).ok().flatten() else {
                return json_err(StatusCode::UNAUTHORIZED, "未找到对应的 Passkey");
            };
            let Some(user) = state.hub.db.find_user_by_id(&record.user_id).ok().flatten() else {
                return json_err(StatusCode::UNAUTHORIZED, "账号不存在");
            };
            if user.is_disabled {
                return json_err(StatusCode::FORBIDDEN, "账号已停用");
            }
            let passkey: Passkey = match serde_json::from_str(&record.cred_json) {
                Ok(p) => p,
                Err(_) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, "Passkey 数据异常"),
            };
            let disc_cred = DiscoverableKey::from(passkey.clone());
            let auth_result = match webauthn.finish_discoverable_authentication(
                &args.credential,
                disc_state,
                &[disc_cred],
            ) {
                Ok(res) => res,
                Err(_) => return json_err(StatusCode::UNAUTHORIZED, "Passkey 验证失败"),
            };
            (record, user, passkey, auth_result)
        }
        PendingAuthKind::Targeted {
            user_id,
            state: auth_state,
        } => {
            let auth_result =
                match webauthn.finish_passkey_authentication(&args.credential, &auth_state) {
                    Ok(res) => res,
                    Err(_) => return json_err(StatusCode::UNAUTHORIZED, "Passkey 验证失败"),
                };
            let Some(record) = state
                .hub
                .db
                .find_passkey_by_cred_id(auth_result.cred_id())
                .ok()
                .flatten()
            else {
                return json_err(StatusCode::UNAUTHORIZED, "未找到对应的 Passkey");
            };
            if record.user_id != user_id {
                return json_err(StatusCode::UNAUTHORIZED, "Passkey 账号不匹配");
            }
            let Some(user) = state.hub.db.find_user_by_id(&user_id).ok().flatten() else {
                return json_err(StatusCode::UNAUTHORIZED, "账号不存在");
            };
            if user.is_disabled {
                return json_err(StatusCode::FORBIDDEN, "账号已停用");
            }
            let passkey: Passkey = match serde_json::from_str(&record.cred_json) {
                Ok(p) => p,
                Err(_) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, "Passkey 数据异常"),
            };
            (record, user, passkey, auth_result)
        }
        PendingAuthKind::BindPrf { .. } => {
            return json_err(StatusCode::BAD_REQUEST, "Passkey 请求类型无效");
        }
    };
    let _ = passkey.update_credential(&auth_result);
    record.cred_json = serde_json::to_string(&passkey).unwrap_or(record.cred_json);
    let _ = state.hub.db.update_passkey_after_auth(&record.id, &record.cred_json);

    // Try zero-knowledge unlock via WebAuthn PRF output when available
    if !user.vault_reset_pending {
        if let (Some(prf_b64), Some(wrapped)) = (
            args.prf_output.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            record.prf_wrapped_dek.as_deref(),
        ) {
            if let Ok(prf_raw) = BASE64URL_NOPAD.decode(prf_b64.as_bytes()) {
                let kek = crypto::derive_prf_kek(&prf_raw);
                if let Ok(dek) = crypto::unwrap_key_with_kek(&kek, &format!("dek:prf:{}", user.id), wrapped) {
                    if let Ok(x_priv) = decrypt_x25519_priv(&user, &dek) {
                        let _ = state.hub.db.touch_last_login(&user.id);
                        let sid = state.sessions.create(SessionState::Unlocked {
                            user_id: user.id.clone(),
                            dek,
                            x25519_priv: x_priv,
                            expires_at: now_millis() + SESSION_TTL_MS,
                        });
                        let mut resp = json_ok(json!({
                            "state": "unlocked",
                            "user": AuthUserDto::from(&user),
                        }));
                        resp.headers_mut().insert(
                            header::SET_COOKIE,
                            build_session_cookie(&sid, &headers, SESSION_TTL_MS / 1000),
                        );
                        return resp;
                    }
                }
            }
        }
    }

    let reason = if user.vault_reset_pending || user.pw_wrapped_dek.is_none() {
        UnlockReason::AdminPasswordReset
    } else {
        UnlockReason::PasskeyNoPrf
    };
    let sid = state.sessions.create(SessionState::PendingVaultUnlock {
        user_id: user.id.clone(),
        reason: reason.clone(),
        expires_at: now_millis() + CHALLENGE_TTL_MS,
    });
    let mut resp = json_ok(json!({
        "state": "pending_unlock",
        "unlockReason": reason.as_str(),
        "user": AuthUserDto::from(&user),
    }));
    resp.headers_mut().insert(
        header::SET_COOKIE,
        build_session_cookie(&sid, &headers, CHALLENGE_TTL_MS / 1000),
    );
    resp
}

async fn handle_bind_prf_start(
    State(state): State<PasskeyAppState>,
    Path(passkey_id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let webauthn = match resolve_webauthn(&headers) {
        Ok(w) => w,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };
    let records = state
        .hub
        .db
        .list_passkeys_for_user(&user.id)
        .unwrap_or_default();
    let Some(record) = records.into_iter().find(|r| r.id == passkey_id) else {
        return json_err(StatusCode::NOT_FOUND, "Passkey 不存在");
    };
    let passkey: Passkey = match serde_json::from_str(&record.cred_json) {
        Ok(p) => p,
        Err(_) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, "Passkey 数据异常"),
    };
    let (rcr, auth_state) = match webauthn.start_passkey_authentication(&[passkey]) {
        Ok(res) => res,
        Err(e) => {
            return json_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("发起验证失败: {e}"),
            )
        }
    };
    let flow_id = format!("pp_{}", new_short_id());
    {
        let mut map = state.pending.auths.lock().expect("auths poisoned");
        let now = now_millis();
        map.retain(|_, v| v.expires_at > now);
        map.insert(
            flow_id.clone(),
            PendingAuth {
                kind: PendingAuthKind::BindPrf {
                    user_id: user.id,
                    passkey_id,
                    state: auth_state,
                },
                expires_at: now + CHALLENGE_TTL_MS,
            },
        );
    }
    json_ok(json!({
        "flowId": flow_id,
        "options": rcr,
        "prfSalt": prf_salt_b64(),
    }))
}

async fn handle_bind_prf_finish(
    State(state): State<PasskeyAppState>,
    Path(passkey_id): Path<String>,
    headers: HeaderMap,
    Json(args): Json<LoginFinishArgs>,
) -> Response {
    let (_sid, user, ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let webauthn = match resolve_webauthn(&headers) {
        Ok(w) => w,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };
    let pending = {
        let mut map = state.pending.auths.lock().expect("auths poisoned");
        map.remove(&args.flow_id)
    };
    let Some(pending) = pending else {
        return json_err(StatusCode::BAD_REQUEST, "验证请求已过期");
    };
    if pending.expires_at <= now_millis() {
        return json_err(StatusCode::BAD_REQUEST, "验证请求已过期");
    }
    let PendingAuthKind::BindPrf {
        user_id,
        passkey_id: expected_pk_id,
        state: auth_state,
    } = pending.kind
    else {
        return json_err(StatusCode::BAD_REQUEST, "验证请求无效");
    };
    if user_id != user.id || expected_pk_id != passkey_id {
        return json_err(StatusCode::FORBIDDEN, "Passkey 归属不匹配");
    }

    let auth_result = match webauthn.finish_passkey_authentication(&args.credential, &auth_state) {
        Ok(res) => res,
        Err(_) => return json_err(StatusCode::UNAUTHORIZED, "Passkey 验证失败"),
    };
    let Some(mut record) = state
        .hub
        .db
        .find_passkey_by_cred_id(auth_result.cred_id())
        .ok()
        .flatten()
    else {
        return json_err(StatusCode::NOT_FOUND, "Passkey 不存在");
    };
    if record.id != passkey_id || record.user_id != user.id {
        return json_err(StatusCode::FORBIDDEN, "Passkey 不匹配");
    }
    if let Ok(mut passkey) = serde_json::from_str::<Passkey>(&record.cred_json) {
        let _ = passkey.update_credential(&auth_result);
        record.cred_json = serde_json::to_string(&passkey).unwrap_or(record.cred_json);
        let _ = state
            .hub
            .db
            .update_passkey_after_auth(&record.id, &record.cred_json);
    }

    let Some(prf_b64) = args
        .prf_output
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return json_err(
            StatusCode::BAD_REQUEST,
            "当前浏览器或密码管理器不支持免密解锁（未返回 PRF）",
        );
    };
    let Ok(prf_raw) = BASE64URL_NOPAD.decode(prf_b64.as_bytes()) else {
        return json_err(StatusCode::BAD_REQUEST, "免密密钥格式无效");
    };
    if prf_raw.len() < 16 {
        return json_err(StatusCode::BAD_REQUEST, "免密密钥长度不足");
    }
    let kek = crypto::derive_prf_kek(&prf_raw);
    let wrapped = match crypto::wrap_key_with_kek(&kek, &format!("dek:prf:{}", user.id), &*ctx.dek) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    if let Err(e) = state
        .hub
        .db
        .set_passkey_prf_wrapped_dek(&user.id, &passkey_id, &wrapped)
    {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({ "id": passkey_id, "hasPrf": true }))
}

pub fn passkey_routes(hub: Arc<TenantHub>, sessions: Arc<SessionStore>) -> Router {
    let state = PasskeyAppState {
        hub,
        sessions,
        pending: Arc::new(PasskeyStateStore::new()),
    };
    Router::new()
        .route("/api/passkey/list", get(handle_list))
        .route("/api/passkey/:id", delete(handle_delete))
        .route("/api/passkey/:id/prf/start", post(handle_bind_prf_start))
        .route("/api/passkey/:id/prf/finish", post(handle_bind_prf_finish))
        .route("/api/passkey/register/start", post(handle_register_start))
        .route("/api/passkey/register/finish", post(handle_register_finish))
        .route("/api/passkey/login/start", post(handle_login_start))
        .route("/api/passkey/login/finish", post(handle_login_finish))
        .with_state(state)
}
