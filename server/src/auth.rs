use crate::crypto;
use crate::db::{NewUser, UserRecord, SETTING_REGISTRATION_ENABLED};
use crate::models::{new_short_id, now_millis};
use crate::tenant::{TenantContext, TenantHub};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use cookie::{Cookie, SameSite};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use totp_rs::{Algorithm, Secret, TOTP};
use zeroize::Zeroizing;

pub const SESSION_COOKIE_NAME: &str = "cb_session";
const SESSION_TTL_MS: i64 = 7 * 24 * 3600 * 1000;
const PENDING_TTL_MS: i64 = 10 * 60 * 1000;
const MAX_AUTH_FAILURES: usize = 8;
const RATE_WINDOW_MS: i64 = 5 * 60 * 1000;

#[derive(Clone)]
pub enum UnlockReason {
    PasskeyNoPrf,
    AdminPasswordReset,
}

impl UnlockReason {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::PasskeyNoPrf => "passkey_no_prf",
            Self::AdminPasswordReset => "admin_password_reset",
        }
    }
}

#[derive(Clone)]
pub enum SessionState {
    PendingTotp {
        user_id: String,
        dek: Zeroizing<[u8; 32]>,
        x25519_priv: Zeroizing<[u8; 32]>,
        expires_at: i64,
    },
    PendingVaultUnlock {
        user_id: String,
        reason: UnlockReason,
        expires_at: i64,
    },
    Unlocked {
        user_id: String,
        dek: Zeroizing<[u8; 32]>,
        x25519_priv: Zeroizing<[u8; 32]>,
        expires_at: i64,
    },
}

impl SessionState {
    fn user_id(&self) -> &str {
        match self {
            Self::PendingTotp { user_id, .. }
            | Self::PendingVaultUnlock { user_id, .. }
            | Self::Unlocked { user_id, .. } => user_id,
        }
    }

    fn expires_at(&self) -> i64 {
        match self {
            Self::PendingTotp { expires_at, .. }
            | Self::PendingVaultUnlock { expires_at, .. }
            | Self::Unlocked { expires_at, .. } => *expires_at,
        }
    }
}

#[derive(Clone)]
pub struct PendingTotpSetup {
    pub secret_raw: Vec<u8>,
    pub secret_base32: String,
    pub expires_at: i64,
}

pub struct SessionStore {
    sessions: Mutex<HashMap<String, SessionState>>,
    totp_setups: Mutex<HashMap<String, PendingTotpSetup>>,
    failures: Mutex<HashMap<String, Vec<i64>>>,
}

impl Default for SessionStore {
    fn default() -> Self {
        Self::new()
    }
}

impl SessionStore {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            totp_setups: Mutex::new(HashMap::new()),
            failures: Mutex::new(HashMap::new()),
        }
    }

    pub fn create(&self, state: SessionState) -> String {
        let sid = crypto::generate_session_id();
        let mut map = self.sessions.lock().expect("sessions poisoned");
        let now = now_millis();
        map.retain(|_, v| v.expires_at() > now);
        map.insert(sid.clone(), state);
        sid
    }

    pub fn replace(&self, sid: &str, state: SessionState) {
        let mut map = self.sessions.lock().expect("sessions poisoned");
        map.insert(sid.to_string(), state);
    }

    pub fn get(&self, sid: &str) -> Option<SessionState> {
        let mut map = self.sessions.lock().expect("sessions poisoned");
        let now = now_millis();
        let entry = map.get(sid)?;
        if entry.expires_at() <= now {
            map.remove(sid);
            return None;
        }
        Some(entry.clone())
    }

    pub fn remove(&self, sid: &str) {
        let mut map = self.sessions.lock().expect("sessions poisoned");
        map.remove(sid);
    }

    pub fn revoke_user_sessions(&self, user_id: &str) {
        let mut map = self.sessions.lock().expect("sessions poisoned");
        map.retain(|_, v| v.user_id() != user_id);
        let mut setups = self.totp_setups.lock().expect("totp_setups poisoned");
        setups.remove(user_id);
    }

    pub fn revoke_other_user_sessions(&self, user_id: &str, keep_sid: &str) {
        let mut map = self.sessions.lock().expect("sessions poisoned");
        map.retain(|k, v| v.user_id() != user_id || k == keep_sid);
    }

    pub fn put_totp_setup(&self, user_id: &str, setup: PendingTotpSetup) {
        let mut setups = self.totp_setups.lock().expect("totp_setups poisoned");
        setups.insert(user_id.to_string(), setup);
    }

    pub fn take_totp_setup(&self, user_id: &str) -> Option<PendingTotpSetup> {
        let mut setups = self.totp_setups.lock().expect("totp_setups poisoned");
        let setup = setups.remove(user_id)?;
        if setup.expires_at <= now_millis() {
            return None;
        }
        Some(setup)
    }

    pub fn check_rate_limit(&self, key: &str) -> Result<(), String> {
        let mut map = self.failures.lock().expect("failures poisoned");
        let cutoff = now_millis() - RATE_WINDOW_MS;
        if map.len() > 256 {
            map.retain(|_, v| {
                v.retain(|&t| t > cutoff);
                !v.is_empty()
            });
        }
        let list = map.entry(key.to_string()).or_default();
        list.retain(|&t| t > cutoff);
        if list.len() >= MAX_AUTH_FAILURES {
            return Err("尝试过于频繁，请稍后再试".to_string());
        }
        Ok(())
    }

    pub fn record_failure(&self, key: &str) {
        let mut map = self.failures.lock().expect("failures poisoned");
        let cutoff = now_millis() - RATE_WINDOW_MS;
        if map.len() > 256 {
            map.retain(|_, v| {
                v.retain(|&t| t > cutoff);
                !v.is_empty()
            });
        }
        let list = map.entry(key.to_string()).or_default();
        list.retain(|&t| t > cutoff);
        list.push(now_millis());
    }

    pub fn clear_failures(&self, key: &str) {
        let mut map = self.failures.lock().expect("failures poisoned");
        map.remove(key);
    }
}

#[derive(Clone)]
pub struct AuthAppState {
    pub hub: Arc<TenantHub>,
    pub sessions: Arc<SessionStore>,
}

pub fn extract_session_id(headers: &HeaderMap) -> Option<String> {
    let cookie_header = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in cookie_header.split(';') {
        let trimmed = part.trim();
        if let Some(val) = trimmed.strip_prefix(&format!("{SESSION_COOKIE_NAME}=")) {
            let v = val.trim();
            if !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    None
}

pub fn is_https_request(headers: &HeaderMap) -> bool {
    if let Some(proto) = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
    {
        if proto
            .split(',')
            .next()
            .is_some_and(|p| p.trim().eq_ignore_ascii_case("https"))
        {
            return true;
        }
    }
    if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        if origin.trim().starts_with("https://") {
            return true;
        }
    }
    std::env::var("CONFIGBOX_PUBLIC_ORIGIN")
        .ok()
        .is_some_and(|v| v.trim().starts_with("https://"))
}

pub fn is_passkey_allowed(headers: &HeaderMap) -> bool {
    let candidate = std::env::var("CONFIGBOX_PUBLIC_ORIGIN")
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
            if !is_https_request(headers) {
                return None;
            }
            let host = headers
                .get("x-forwarded-host")
                .or_else(|| headers.get(header::HOST))
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.split(',').next())
                .map(str::trim)
                .filter(|s| !s.is_empty())?;
            Some(format!("https://{}", host.trim()))
        });
    let Some(origin) = candidate else {
        return false;
    };
    let Ok(parsed) = url::Url::parse(&origin) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let clean = host.trim_matches(|c| c == '[' || c == ']');
    clean.parse::<IpAddr>().is_err() && clean != "localhost"
}

pub fn build_session_cookie(sid: &str, headers: &HeaderMap, max_age_secs: i64) -> HeaderValue {
    let mut builder = Cookie::build((SESSION_COOKIE_NAME, sid.to_string()))
        .path("/")
        .http_only(true)
        .same_site(SameSite::Lax)
        .max_age(cookie::time::Duration::seconds(max_age_secs));
    if is_https_request(headers) {
        builder = builder.secure(true);
    }
    HeaderValue::from_str(&builder.build().to_string()).expect("valid session cookie header")
}

pub fn clear_session_cookie(headers: &HeaderMap) -> HeaderValue {
    build_session_cookie("", headers, 0)
}

pub fn require_unlocked(
    hub: &TenantHub,
    sessions: &SessionStore,
    headers: &HeaderMap,
) -> Result<(String, UserRecord, TenantContext, Zeroizing<[u8; 32]>), Response> {
    let sid = extract_session_id(headers).ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "error": "请先登录" })),
        )
            .into_response()
    })?;
    let Some(SessionState::Unlocked {
        user_id,
        dek,
        x25519_priv,
        ..
    }) = sessions.get(&sid)
    else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "error": "请先登录" })),
        )
            .into_response());
    };
    let user = hub
        .db
        .find_user_by_id(&user_id)
        .ok()
        .flatten()
        .ok_or_else(|| {
            sessions.remove(&sid);
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "ok": false, "error": "账号不存在" })),
            )
                .into_response()
        })?;
    if user.is_disabled {
        sessions.revoke_user_sessions(&user.id);
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "error": "账号已停用" })),
        )
            .into_response());
    }
    Ok((
        sid,
        user,
        TenantContext { user_id, dek },
        x25519_priv,
    ))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUserDto {
    pub id: String,
    pub username: String,
    pub role: String,
    pub can_push: bool,
    pub allow_receive_push: bool,
    pub sub_enabled: bool,
    pub totp_enabled: bool,
    pub vault_reset_pending: bool,
}

impl From<&UserRecord> for AuthUserDto {
    fn from(u: &UserRecord) -> Self {
        Self {
            id: u.id.clone(),
            username: u.username.clone(),
            role: u.role.clone(),
            can_push: u.can_push,
            allow_receive_push: u.allow_receive_push,
            sub_enabled: u.sub_enabled,
            totp_enabled: u.totp_enabled,
            vault_reset_pending: u.vault_reset_pending,
        }
    }
}

pub fn json_ok(result: Value) -> Response {
    (
        StatusCode::OK,
        [(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        )],
        Json(json!({ "ok": true, "result": result })),
    )
        .into_response()
}

pub fn json_err(status: StatusCode, msg: impl Into<String>) -> Response {
    (
        status,
        [(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        )],
        Json(json!({ "ok": false, "error": msg.into() })),
    )
        .into_response()
}

pub fn validate_username(raw: &str) -> Result<String, String> {
    let clean = raw.trim();
    if clean.len() < 2 || clean.len() > 32 {
        return Err("用户名长度需在 2 到 32 字符之间".to_string());
    }
    if !clean
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
    {
        return Err("用户名仅支持字母、数字、点、下划线和连字符".to_string());
    }
    Ok(clean.to_string())
}

pub fn validate_password(pw: &str) -> Result<(), String> {
    if pw.chars().count() < 6 || pw.len() > 128 {
        return Err("密码长度需在 6 到 128 字符之间".to_string());
    }
    Ok(())
}

pub fn decrypt_x25519_priv(user: &UserRecord, dek: &[u8; 32]) -> Result<Zeroizing<[u8; 32]>, String> {
    let aad = format!("x25519:{}", user.id);
    crypto::unwrap_key_with_kek(dek, &aad, &user.enc_x25519_priv)
}

pub fn decrypt_totp_secret(user: &UserRecord, dek: &[u8; 32]) -> Result<Vec<u8>, String> {
    let enc = user
        .totp_secret_enc
        .as_deref()
        .ok_or_else(|| "未绑定 2FA".to_string())?;
    let aad = format!("totp:{}", user.id);
    let plain = crypto::aes_gcm_decrypt(dek, aad.as_bytes(), enc)?;
    Ok(plain.to_vec())
}

fn build_totp(username: &str, secret_raw: Vec<u8>) -> Result<TOTP, String> {
    TOTP::new(
        Algorithm::SHA1,
        6,
        1,
        30,
        secret_raw,
        Some("ConfigBox Hub".to_string()),
        username.to_string(),
    )
    .map_err(|e| format!("2FA 初始化失败: {e}"))
}

async fn handle_status(State(state): State<AuthAppState>, headers: HeaderMap) -> Response {
    let user_count = state.hub.db.count_users().unwrap_or(0);
    let initialized = user_count > 0;
    let registration_enabled = if !initialized {
        true
    } else {
        state
            .hub
            .db
            .get_bool_setting(SETTING_REGISTRATION_ENABLED, true)
            .unwrap_or(true)
    };
    let global_push_enabled = state
        .hub
        .db
        .get_bool_setting(crate::db::SETTING_GLOBAL_PUSH_ENABLED, true)
        .unwrap_or(true);
    let passkey_allowed = is_passkey_allowed(&headers);

    if let Some(sid) = extract_session_id(&headers) {
        if let Some(sess) = state.sessions.get(&sid) {
            if let Ok(Some(user)) = state.hub.db.find_user_by_id(sess.user_id()) {
                if !user.is_disabled {
                    let (st_name, unlock_reason) = match &sess {
                        SessionState::Unlocked { .. } => ("unlocked", Value::Null),
                        SessionState::PendingTotp { .. } => ("pending_totp", Value::Null),
                        SessionState::PendingVaultUnlock { reason, .. } => {
                            ("pending_unlock", json!(reason.as_str()))
                        }
                    };
                    return json_ok(json!({
                        "initialized": initialized,
                        "registrationEnabled": registration_enabled,
                        "globalPushEnabled": global_push_enabled,
                        "passkeyAllowed": passkey_allowed,
                        "authenticated": matches!(sess, SessionState::Unlocked { .. }),
                        "state": st_name,
                        "unlockReason": unlock_reason,
                        "user": AuthUserDto::from(&user),
                    }));
                }
            }
            state.sessions.remove(&sid);
        }
    }

    json_ok(json!({
        "initialized": initialized,
        "registrationEnabled": registration_enabled,
        "globalPushEnabled": global_push_enabled,
        "passkeyAllowed": passkey_allowed,
        "authenticated": false,
        "state": "logged_out",
        "unlockReason": Value::Null,
        "user": Value::Null,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisterArgs {
    username: String,
    password: String,
}

async fn handle_register(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<RegisterArgs>,
) -> Response {
    let username = match validate_username(&args.username) {
        Ok(u) => u,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };
    if let Err(e) = validate_password(&args.password) {
        return json_err(StatusCode::BAD_REQUEST, e);
    }

    let is_first = state.hub.db.count_users().unwrap_or(0) == 0;
    if !is_first
        && !state
            .hub
            .db
            .get_bool_setting(SETTING_REGISTRATION_ENABLED, true)
            .unwrap_or(false)
    {
        return json_err(StatusCode::FORBIDDEN, "注册通道已关闭");
    }

    let user_id = format!("u_{}", new_short_id());
    let role = if is_first { "admin" } else { "user" };
    let can_push = is_first;

    let auth_hash = match crypto::hash_auth_password(&args.password) {
        Ok(h) => h,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let kdf_salt = crypto::random_bytes_16();
    let pw_kek = match crypto::derive_password_kek(&args.password, &kdf_salt) {
        Ok(k) => k,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let dek = crypto::random_bytes_32();
    let (recovery_key_display, recovery_raw) = crypto::generate_recovery_key();
    let rec_kek = crypto::derive_recovery_kek(&*recovery_raw);

    let pw_wrapped = match crypto::wrap_key_with_kek(&pw_kek, &format!("dek:pw:{user_id}"), &*dek) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let rec_wrapped = match crypto::wrap_key_with_kek(&rec_kek, &format!("dek:rec:{user_id}"), &*dek) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let (x_priv, x_pub) = crypto::generate_x25519_keypair();
    let enc_x_priv = match crypto::wrap_key_with_kek(&dek, &format!("x25519:{user_id}"), &*x_priv) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let sub_secret_str = crypto::generate_sub_secret();
    let sub_secret_raw = crypto::decode_sub_secret(&sub_secret_str).expect("fresh sub secret valid");
    let sub_id = crypto::derive_sub_id(&sub_secret_raw);

    let new_user = NewUser {
        id: user_id.clone(),
        username: username.clone(),
        role: role.to_string(),
        can_push,
        sub_id,
        auth_hash,
        kdf_salt: kdf_salt.to_vec(),
        pw_wrapped_dek: pw_wrapped,
        rec_wrapped_dek: rec_wrapped,
        x25519_pub: x_pub,
        enc_x25519_priv: enc_x_priv,
    };

    if let Err(e) = state.hub.db.insert_user(&new_user) {
        return json_err(StatusCode::BAD_REQUEST, e);
    }
    if let Err(e) = state.hub.init_user_vault(&user_id, &dek, sub_secret_str) {
        let _ = state.hub.db.delete_user(&user_id);
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }

    let sid = state.sessions.create(SessionState::Unlocked {
        user_id: user_id.clone(),
        dek,
        x25519_priv: x_priv,
        expires_at: now_millis() + SESSION_TTL_MS,
    });
    let user = state
        .hub
        .db
        .find_user_by_id(&user_id)
        .ok()
        .flatten()
        .expect("inserted user exists");

    let mut resp = json_ok(json!({
        "state": "unlocked",
        "user": AuthUserDto::from(&user),
        "recoveryKey": recovery_key_display,
    }));
    resp.headers_mut().insert(
        header::SET_COOKIE,
        build_session_cookie(&sid, &headers, SESSION_TTL_MS / 1000),
    );
    resp
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginArgs {
    username: String,
    password: String,
}

async fn handle_login(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<LoginArgs>,
) -> Response {
    let uname_key = format!("login:{}", args.username.trim().to_ascii_lowercase());
    if let Err(e) = state.sessions.check_rate_limit(&uname_key) {
        return json_err(StatusCode::TOO_MANY_REQUESTS, e);
    }

    let Some(user) = state
        .hub
        .db
        .find_user_by_username(&args.username)
        .ok()
        .flatten()
    else {
        state.sessions.record_failure(&uname_key);
        return json_err(StatusCode::UNAUTHORIZED, "用户名或密码错误");
    };
    if user.is_disabled {
        return json_err(StatusCode::FORBIDDEN, "账号已停用");
    }
    if !crypto::verify_auth_password(&args.password, &user.auth_hash) {
        state.sessions.record_failure(&uname_key);
        return json_err(StatusCode::UNAUTHORIZED, "用户名或密码错误");
    }
    state.sessions.clear_failures(&uname_key);

    if user.vault_reset_pending || user.pw_wrapped_dek.is_none() {
        let sid = state.sessions.create(SessionState::PendingVaultUnlock {
            user_id: user.id.clone(),
            reason: UnlockReason::AdminPasswordReset,
            expires_at: now_millis() + PENDING_TTL_MS,
        });
        let mut resp = json_ok(json!({
            "state": "pending_unlock",
            "unlockReason": UnlockReason::AdminPasswordReset.as_str(),
            "user": AuthUserDto::from(&user),
        }));
        resp.headers_mut().insert(
            header::SET_COOKIE,
            build_session_cookie(&sid, &headers, PENDING_TTL_MS / 1000),
        );
        return resp;
    }

    let pw_kek = match crypto::derive_password_kek(&args.password, &user.kdf_salt) {
        Ok(k) => k,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let dek = match crypto::unwrap_key_with_kek(
        &pw_kek,
        &format!("dek:pw:{}", user.id),
        user.pw_wrapped_dek.as_deref().unwrap_or_default(),
    ) {
        Ok(d) => d,
        Err(_) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, "无法解锁加密库"),
    };
    let x_priv = match decrypt_x25519_priv(&user, &dek) {
        Ok(k) => k,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    if user.totp_enabled {
        let sid = state.sessions.create(SessionState::PendingTotp {
            user_id: user.id.clone(),
            dek,
            x25519_priv: x_priv,
            expires_at: now_millis() + PENDING_TTL_MS,
        });
        let mut resp = json_ok(json!({
            "state": "pending_totp",
            "user": AuthUserDto::from(&user),
        }));
        resp.headers_mut().insert(
            header::SET_COOKIE,
            build_session_cookie(&sid, &headers, PENDING_TTL_MS / 1000),
        );
        return resp;
    }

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
    resp
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VerifyTotpArgs {
    code: String,
}

async fn handle_verify_totp(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<VerifyTotpArgs>,
) -> Response {
    let Some(sid) = extract_session_id(&headers) else {
        return json_err(StatusCode::UNAUTHORIZED, "会话已失效");
    };
    let Some(SessionState::PendingTotp {
        user_id,
        dek,
        x25519_priv,
        ..
    }) = state.sessions.get(&sid)
    else {
        return json_err(StatusCode::UNAUTHORIZED, "会话状态无效");
    };

    let rate_key = format!("totp:{user_id}");
    if let Err(e) = state.sessions.check_rate_limit(&rate_key) {
        return json_err(StatusCode::TOO_MANY_REQUESTS, e);
    }

    let Some(user) = state.hub.db.find_user_by_id(&user_id).ok().flatten() else {
        return json_err(StatusCode::UNAUTHORIZED, "用户不存在");
    };

    let clean_code = args.code.trim().to_string();
    let mut verified = false;

    if let Ok(secret_raw) = decrypt_totp_secret(&user, &dek) {
        if let Ok(totp) = build_totp(&user.username, secret_raw) {
            if totp.check_current(&clean_code).unwrap_or(false) {
                verified = true;
            }
        }
    }

    if !verified {
        let normalized = crypto::normalize_backup_code(&clean_code);
        if !normalized.is_empty() {
            let hash = crypto::sha256_hex(normalized.as_bytes());
            if let Some(pos) = user.totp_backup_hashes.iter().position(|h| h == &hash) {
                let mut next = user.totp_backup_hashes.clone();
                next.remove(pos);
                let _ = state.hub.db.consume_totp_backup_hash(&user.id, &next);
                verified = true;
            }
        }
    }

    if !verified {
        state.sessions.record_failure(&rate_key);
        return json_err(StatusCode::UNAUTHORIZED, "验证码错误");
    }
    state.sessions.clear_failures(&rate_key);

    let _ = state.hub.db.touch_last_login(&user.id);
    state.sessions.replace(
        &sid,
        SessionState::Unlocked {
            user_id: user.id.clone(),
            dek,
            x25519_priv,
            expires_at: now_millis() + SESSION_TTL_MS,
        },
    );
    let mut resp = json_ok(json!({
        "state": "unlocked",
        "user": AuthUserDto::from(&user),
    }));
    resp.headers_mut().insert(
        header::SET_COOKIE,
        build_session_cookie(&sid, &headers, SESSION_TTL_MS / 1000),
    );
    resp
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UnlockPasswordArgs {
    password: String,
}

async fn handle_unlock_password(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<UnlockPasswordArgs>,
) -> Response {
    let Some(sid) = extract_session_id(&headers) else {
        return json_err(StatusCode::UNAUTHORIZED, "会话已失效");
    };
    let Some(SessionState::PendingVaultUnlock { user_id, .. }) = state.sessions.get(&sid) else {
        return json_err(StatusCode::UNAUTHORIZED, "会话状态无效");
    };
    let Some(user) = state.hub.db.find_user_by_id(&user_id).ok().flatten() else {
        return json_err(StatusCode::UNAUTHORIZED, "用户不存在");
    };
    if user.vault_reset_pending || user.pw_wrapped_dek.is_none() {
        return json_err(StatusCode::BAD_REQUEST, "请使用恢复密钥或重置加密库");
    }

    let rate_key = format!("unlock:{}", user.id);
    if let Err(e) = state.sessions.check_rate_limit(&rate_key) {
        return json_err(StatusCode::TOO_MANY_REQUESTS, e);
    }

    let pw_kek = match crypto::derive_password_kek(&args.password, &user.kdf_salt) {
        Ok(k) => k,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let dek = match crypto::unwrap_key_with_kek(
        &pw_kek,
        &format!("dek:pw:{}", user.id),
        user.pw_wrapped_dek.as_deref().unwrap_or_default(),
    ) {
        Ok(d) => d,
        Err(_) => {
            state.sessions.record_failure(&rate_key);
            return json_err(StatusCode::UNAUTHORIZED, "解锁密码错误");
        }
    };
    state.sessions.clear_failures(&rate_key);
    let x_priv = match decrypt_x25519_priv(&user, &dek) {
        Ok(k) => k,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };

    let _ = state.hub.db.touch_last_login(&user.id);
    state.sessions.replace(
        &sid,
        SessionState::Unlocked {
            user_id: user.id.clone(),
            dek,
            x25519_priv: x_priv,
            expires_at: now_millis() + SESSION_TTL_MS,
        },
    );
    let mut resp = json_ok(json!({
        "state": "unlocked",
        "user": AuthUserDto::from(&user),
    }));
    resp.headers_mut().insert(
        header::SET_COOKIE,
        build_session_cookie(&sid, &headers, SESSION_TTL_MS / 1000),
    );
    resp
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoverVaultArgs {
    recovery_key: String,
    new_password: String,
}

async fn handle_recover_vault(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<RecoverVaultArgs>,
) -> Response {
    let Some(sid) = extract_session_id(&headers) else {
        return json_err(StatusCode::UNAUTHORIZED, "会话已失效");
    };
    let Some(SessionState::PendingVaultUnlock { user_id, .. }) = state.sessions.get(&sid) else {
        return json_err(StatusCode::UNAUTHORIZED, "会话状态无效");
    };
    if let Err(e) = validate_password(&args.new_password) {
        return json_err(StatusCode::BAD_REQUEST, e);
    }
    let Some(user) = state.hub.db.find_user_by_id(&user_id).ok().flatten() else {
        return json_err(StatusCode::UNAUTHORIZED, "用户不存在");
    };
    let recovery_raw = match crypto::parse_recovery_key(&args.recovery_key) {
        Ok(r) => r,
        Err(e) => return json_err(StatusCode::BAD_REQUEST, e),
    };
    let rec_kek = crypto::derive_recovery_kek(&*recovery_raw);
    let dek = match crypto::unwrap_key_with_kek(
        &rec_kek,
        &format!("dek:rec:{}", user.id),
        &user.rec_wrapped_dek,
    ) {
        Ok(d) => d,
        Err(_) => return json_err(StatusCode::UNAUTHORIZED, "恢复密钥错误"),
    };
    let x_priv = match decrypt_x25519_priv(&user, &dek) {
        Ok(k) => k,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let auth_hash = match crypto::hash_auth_password(&args.new_password) {
        Ok(h) => h,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let kdf_salt = crypto::random_bytes_16();
    let pw_kek = match crypto::derive_password_kek(&args.new_password, &kdf_salt) {
        Ok(k) => k,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let pw_wrapped = match crypto::wrap_key_with_kek(&pw_kek, &format!("dek:pw:{}", user.id), &*dek) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    if let Err(e) = state
        .hub
        .db
        .update_user_password_and_wrap(&user.id, &auth_hash, &kdf_salt, &pw_wrapped)
    {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }

    let _ = state.hub.db.touch_last_login(&user.id);
    state.sessions.replace(
        &sid,
        SessionState::Unlocked {
            user_id: user.id.clone(),
            dek,
            x25519_priv: x_priv,
            expires_at: now_millis() + SESSION_TTL_MS,
        },
    );
    let updated = state
        .hub
        .db
        .find_user_by_id(&user.id)
        .ok()
        .flatten()
        .unwrap_or(user);
    let mut resp = json_ok(json!({
        "state": "unlocked",
        "user": AuthUserDto::from(&updated),
    }));
    resp.headers_mut().insert(
        header::SET_COOKIE,
        build_session_cookie(&sid, &headers, SESSION_TTL_MS / 1000),
    );
    resp
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResetVaultArgs {
    new_password: String,
    confirm: bool,
}

async fn handle_reset_vault(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<ResetVaultArgs>,
) -> Response {
    if !args.confirm {
        return json_err(StatusCode::BAD_REQUEST, "请确认清空旧数据");
    }
    let Some(sid) = extract_session_id(&headers) else {
        return json_err(StatusCode::UNAUTHORIZED, "会话已失效");
    };
    let Some(SessionState::PendingVaultUnlock { user_id, .. }) = state.sessions.get(&sid) else {
        return json_err(StatusCode::UNAUTHORIZED, "会话状态无效");
    };
    if let Err(e) = validate_password(&args.new_password) {
        return json_err(StatusCode::BAD_REQUEST, e);
    }
    let Some(user) = state.hub.db.find_user_by_id(&user_id).ok().flatten() else {
        return json_err(StatusCode::UNAUTHORIZED, "用户不存在");
    };

    let _ = state.hub.db.delete_sub_snapshots(&user.sub_id);
    let _ = state.hub.db.clear_passkeys_for_user(&user.id);
    let _ = state.hub.db.clear_push_inbox_for_user(&user.id);
    state.sessions.revoke_other_user_sessions(&user.id, &sid);
    state.hub.cleanup_user_runtime(&user.id);
    state.hub.delete_vault_file(&user.id);

    let auth_hash = match crypto::hash_auth_password(&args.new_password) {
        Ok(h) => h,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let kdf_salt = crypto::random_bytes_16();
    let pw_kek = match crypto::derive_password_kek(&args.new_password, &kdf_salt) {
        Ok(k) => k,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let dek = crypto::random_bytes_32();
    let (recovery_key_display, recovery_raw) = crypto::generate_recovery_key();
    let rec_kek = crypto::derive_recovery_kek(&*recovery_raw);
    let pw_wrapped = match crypto::wrap_key_with_kek(&pw_kek, &format!("dek:pw:{}", user.id), &*dek) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let rec_wrapped = match crypto::wrap_key_with_kek(&rec_kek, &format!("dek:rec:{}", user.id), &*dek) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let (x_priv, x_pub) = crypto::generate_x25519_keypair();
    let enc_x_priv = match crypto::wrap_key_with_kek(&dek, &format!("x25519:{}", user.id), &*x_priv) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let sub_secret_str = crypto::generate_sub_secret();
    let sub_secret_raw = crypto::decode_sub_secret(&sub_secret_str).expect("fresh sub secret");
    let sub_id = crypto::derive_sub_id(&sub_secret_raw);

    if let Err(e) = state.hub.db.reset_user_vault_keys(
        &user.id,
        &kdf_salt,
        &pw_wrapped,
        &rec_wrapped,
        &x_pub,
        &enc_x_priv,
        &sub_id,
    ) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    if let Err(e) = state
        .hub
        .db
        .update_user_password_and_wrap(&user.id, &auth_hash, &kdf_salt, &pw_wrapped)
    {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    if let Err(e) = state.hub.init_user_vault(&user.id, &dek, sub_secret_str) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }

    state.sessions.replace(
        &sid,
        SessionState::Unlocked {
            user_id: user.id.clone(),
            dek,
            x25519_priv: x_priv,
            expires_at: now_millis() + SESSION_TTL_MS,
        },
    );
    let updated = state
        .hub
        .db
        .find_user_by_id(&user.id)
        .ok()
        .flatten()
        .unwrap_or(user);
    let mut resp = json_ok(json!({
        "state": "unlocked",
        "user": AuthUserDto::from(&updated),
        "recoveryKey": recovery_key_display,
    }));
    resp.headers_mut().insert(
        header::SET_COOKIE,
        build_session_cookie(&sid, &headers, SESSION_TTL_MS / 1000),
    );
    resp
}

async fn handle_logout(State(state): State<AuthAppState>, headers: HeaderMap) -> Response {
    if let Some(sid) = extract_session_id(&headers) {
        state.sessions.remove(&sid);
    }
    let mut resp = json_ok(json!({ "loggedOut": true }));
    resp.headers_mut()
        .insert(header::SET_COOKIE, clear_session_cookie(&headers));
    resp
}

// Account endpoints (require Unlocked)
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangePasswordArgs {
    current_password: String,
    new_password: String,
}

async fn handle_change_password(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<ChangePasswordArgs>,
) -> Response {
    let (sid, user, ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    if !crypto::verify_auth_password(&args.current_password, &user.auth_hash) {
        return json_err(StatusCode::UNAUTHORIZED, "当前密码错误");
    }
    if let Err(e) = validate_password(&args.new_password) {
        return json_err(StatusCode::BAD_REQUEST, e);
    }
    let auth_hash = match crypto::hash_auth_password(&args.new_password) {
        Ok(h) => h,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let kdf_salt = crypto::random_bytes_16();
    let pw_kek = match crypto::derive_password_kek(&args.new_password, &kdf_salt) {
        Ok(k) => k,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let pw_wrapped = match crypto::wrap_key_with_kek(&pw_kek, &format!("dek:pw:{}", user.id), &*ctx.dek) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    if let Err(e) = state
        .hub
        .db
        .update_user_password_and_wrap(&user.id, &auth_hash, &kdf_salt, &pw_wrapped)
    {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    state.sessions.revoke_other_user_sessions(&user.id, &sid);
    json_ok(json!({ "updated": true }))
}

async fn handle_regenerate_recovery_key(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
) -> Response {
    let (_sid, user, ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let (recovery_key_display, recovery_raw) = crypto::generate_recovery_key();
    let rec_kek = crypto::derive_recovery_kek(&*recovery_raw);
    let rec_wrapped = match crypto::wrap_key_with_kek(&rec_kek, &format!("dek:rec:{}", user.id), &*ctx.dek) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    if let Err(e) = state.hub.db.update_user_recovery_wrap(&user.id, &rec_wrapped) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({ "recoveryKey": recovery_key_display }))
}

async fn handle_totp_setup(State(state): State<AuthAppState>, headers: HeaderMap) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let secret = Secret::generate_secret();
    let secret_raw = match secret.to_bytes() {
        Ok(b) => b,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, format!("生成密钥失败: {e}")),
    };
    let secret_base32 = secret.to_encoded().to_string();
    let totp = match build_totp(&user.username, secret_raw.clone()) {
        Ok(t) => t,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let otpauth_url = totp.get_url();
    state.sessions.put_totp_setup(
        &user.id,
        PendingTotpSetup {
            secret_raw,
            secret_base32: secret_base32.clone(),
            expires_at: now_millis() + PENDING_TTL_MS,
        },
    );
    json_ok(json!({
        "secret": secret_base32,
        "otpauthUrl": otpauth_url,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TotpConfirmArgs {
    code: String,
}

async fn handle_totp_confirm(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<TotpConfirmArgs>,
) -> Response {
    let (_sid, user, ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let Some(setup) = state.sessions.take_totp_setup(&user.id) else {
        return json_err(StatusCode::BAD_REQUEST, "请重新发起绑定");
    };
    let totp = match build_totp(&user.username, setup.secret_raw.clone()) {
        Ok(t) => t,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    if !totp.check_current(args.code.trim()).unwrap_or(false) {
        state.sessions.put_totp_setup(&user.id, setup);
        return json_err(StatusCode::BAD_REQUEST, "验证码错误");
    }
    let aad = format!("totp:{}", user.id);
    let enc = match crypto::aes_gcm_encrypt(&ctx.dek, aad.as_bytes(), &setup.secret_raw) {
        Ok(v) => v,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    let (plain_codes, hashes) = crypto::generate_backup_codes(8);
    if let Err(e) = state.hub.db.set_user_totp(&user.id, true, Some(&enc), &hashes) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({
        "totpEnabled": true,
        "backupCodes": plain_codes,
    }))
}

async fn handle_totp_disable(State(state): State<AuthAppState>, headers: HeaderMap) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    if let Err(e) = state.hub.db.set_user_totp(&user.id, false, None, &[]) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({ "totpEnabled": false }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToggleArgs {
    enabled: bool,
}

async fn handle_sub_toggle(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<ToggleArgs>,
) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    if let Err(e) = state.hub.db.set_user_sub_enabled(&user.id, args.enabled) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({ "subEnabled": args.enabled }))
}

async fn handle_sub_reset(State(state): State<AuthAppState>, headers: HeaderMap) -> Response {
    let (_sid, _user, ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    match state.hub.reset_subscription_token(&ctx) {
        Ok((new_token, enabled)) => json_ok(json!({
            "subToken": new_token,
            "subEnabled": enabled,
        })),
        Err(e) => json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PreferencesArgs {
    allow_receive_push: bool,
}

async fn handle_preferences(
    State(state): State<AuthAppState>,
    headers: HeaderMap,
    Json(args): Json<PreferencesArgs>,
) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(r) => return r,
    };
    if let Err(e) = state
        .hub
        .db
        .set_user_allow_receive_push(&user.id, args.allow_receive_push)
    {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({ "allowReceivePush": args.allow_receive_push }))
}

pub fn auth_routes(hub: Arc<TenantHub>, sessions: Arc<SessionStore>) -> Router {
    let state = AuthAppState { hub, sessions };
    Router::new()
        .route("/api/auth/status", get(handle_status))
        .route("/api/auth/register", post(handle_register))
        .route("/api/auth/login", post(handle_login))
        .route("/api/auth/verify-totp", post(handle_verify_totp))
        .route("/api/auth/unlock-password", post(handle_unlock_password))
        .route("/api/auth/recover-vault", post(handle_recover_vault))
        .route("/api/auth/reset-vault", post(handle_reset_vault))
        .route("/api/auth/logout", post(handle_logout))
        .route("/api/account/change-password", post(handle_change_password))
        .route(
            "/api/account/regenerate-recovery-key",
            post(handle_regenerate_recovery_key),
        )
        .route("/api/account/totp/setup", post(handle_totp_setup))
        .route("/api/account/totp/confirm", post(handle_totp_confirm))
        .route("/api/account/totp/disable", post(handle_totp_disable))
        .route("/api/account/subscription/toggle", post(handle_sub_toggle))
        .route("/api/account/subscription/reset", post(handle_sub_reset))
        .route("/api/account/preferences", post(handle_preferences))
        .with_state(state)
}
