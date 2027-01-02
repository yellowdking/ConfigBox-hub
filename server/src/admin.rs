use crate::auth::{json_err, json_ok, require_unlocked, validate_password, SessionStore};
use crate::crypto;
use crate::db::{SETTING_GLOBAL_PUSH_ENABLED, SETTING_REGISTRATION_ENABLED};
use crate::tenant::TenantHub;
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::Response,
    routing::{delete, get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;

#[derive(Clone)]
struct AdminAppState {
    hub: Arc<TenantHub>,
    sessions: Arc<SessionStore>,
}

fn require_admin(
    state: &AdminAppState,
    headers: &HeaderMap,
) -> Result<crate::db::UserRecord, Response> {
    let (_sid, user, _ctx, _) = require_unlocked(&state.hub, &state.sessions, headers)?;
    if user.role != "admin" {
        return Err(json_err(StatusCode::FORBIDDEN, "需要管理员权限"));
    }
    Ok(user)
}

async fn handle_overview(State(state): State<AdminAppState>, headers: HeaderMap) -> Response {
    if let Err(r) = require_admin(&state, &headers) {
        return r;
    }
    let reg = state
        .hub
        .db
        .get_bool_setting(SETTING_REGISTRATION_ENABLED, true)
        .unwrap_or(true);
    let global_push = state
        .hub
        .db
        .get_bool_setting(SETTING_GLOBAL_PUSH_ENABLED, true)
        .unwrap_or(true);
    let users = state.hub.db.list_admin_users().unwrap_or_default();
    let user_dtos: Vec<_> = users
        .into_iter()
        .map(|u| {
            json!({
                "id": u.id,
                "username": u.username,
                "role": u.role,
                "isDisabled": u.is_disabled,
                "canPush": u.can_push,
                "totpEnabled": u.totp_enabled,
                "passkeyCount": u.passkey_count,
                "vaultResetPending": u.vault_reset_pending,
                "createdAt": u.created_at,
                "lastLoginAt": u.last_login_at,
            })
        })
        .collect();
    json_ok(json!({
        "registrationEnabled": reg,
        "globalPushEnabled": global_push,
        "users": user_dtos,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AdminSettingsArgs {
    #[serde(default)]
    registration_enabled: Option<bool>,
    #[serde(default)]
    global_push_enabled: Option<bool>,
}

async fn handle_settings(
    State(state): State<AdminAppState>,
    headers: HeaderMap,
    Json(args): Json<AdminSettingsArgs>,
) -> Response {
    if let Err(r) = require_admin(&state, &headers) {
        return r;
    }
    if let Some(v) = args.registration_enabled {
        let _ = state
            .hub
            .db
            .set_bool_setting(SETTING_REGISTRATION_ENABLED, v);
    }
    if let Some(v) = args.global_push_enabled {
        let _ = state
            .hub
            .db
            .set_bool_setting(SETTING_GLOBAL_PUSH_ENABLED, v);
    }
    json_ok(json!({
        "registrationEnabled": state.hub.db.get_bool_setting(SETTING_REGISTRATION_ENABLED, true).unwrap_or(true),
        "globalPushEnabled": state.hub.db.get_bool_setting(SETTING_GLOBAL_PUSH_ENABLED, true).unwrap_or(true),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BoolArgs {
    enabled: bool,
}

async fn handle_can_push(
    State(state): State<AdminAppState>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
    Json(args): Json<BoolArgs>,
) -> Response {
    if let Err(r) = require_admin(&state, &headers) {
        return r;
    }
    if let Err(e) = state.hub.db.set_user_can_push(&user_id, args.enabled) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({ "canPush": args.enabled }))
}

async fn handle_disabled(
    State(state): State<AdminAppState>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
    Json(args): Json<BoolArgs>,
) -> Response {
    let admin = match require_admin(&state, &headers) {
        Ok(u) => u,
        Err(r) => return r,
    };
    if admin.id == user_id && args.enabled {
        return json_err(StatusCode::BAD_REQUEST, "不能停用当前管理员账号");
    }
    if let Err(e) = state.hub.db.set_user_disabled(&user_id, args.enabled) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    if args.enabled {
        state.sessions.revoke_user_sessions(&user_id);
        state.hub.cleanup_user_runtime(&user_id);
    }
    json_ok(json!({ "isDisabled": args.enabled }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResetPasswordArgs {
    temp_password: String,
}

async fn handle_reset_password(
    State(state): State<AdminAppState>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
    Json(args): Json<ResetPasswordArgs>,
) -> Response {
    let admin = match require_admin(&state, &headers) {
        Ok(u) => u,
        Err(r) => return r,
    };
    if admin.id == user_id {
        return json_err(StatusCode::BAD_REQUEST, "请前往账号页修改当前管理员密码");
    }
    if let Err(e) = validate_password(&args.temp_password) {
        return json_err(StatusCode::BAD_REQUEST, e);
    }
    let temp_hash = match crypto::hash_auth_password(&args.temp_password) {
        Ok(h) => h,
        Err(e) => return json_err(StatusCode::INTERNAL_SERVER_ERROR, e),
    };
    if let Err(e) = state.hub.db.admin_reset_password(&user_id, &temp_hash) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    state.sessions.revoke_user_sessions(&user_id);
    json_ok(json!({ "reset": true }))
}

async fn handle_disable_totp(
    State(state): State<AdminAppState>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
) -> Response {
    if let Err(r) = require_admin(&state, &headers) {
        return r;
    }
    if let Err(e) = state.hub.db.set_user_totp(&user_id, false, None, &[]) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({ "totpEnabled": false }))
}

async fn handle_clear_passkeys(
    State(state): State<AdminAppState>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
) -> Response {
    if let Err(r) = require_admin(&state, &headers) {
        return r;
    }
    if let Err(e) = state.hub.db.clear_passkeys_for_user(&user_id) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({ "cleared": true }))
}

async fn handle_delete_user(
    State(state): State<AdminAppState>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let admin = match require_admin(&state, &headers) {
        Ok(u) => u,
        Err(r) => return r,
    };
    if admin.id == user_id {
        return json_err(StatusCode::BAD_REQUEST, "不能删除当前管理员账号");
    }
    state.sessions.revoke_user_sessions(&user_id);
    state.hub.cleanup_user_runtime(&user_id);
    state.hub.delete_vault_file(&user_id);
    if let Err(e) = state.hub.db.delete_user(&user_id) {
        return json_err(StatusCode::INTERNAL_SERVER_ERROR, e);
    }
    json_ok(json!({ "deleted": true }))
}

pub fn admin_routes(hub: Arc<TenantHub>, sessions: Arc<SessionStore>) -> Router {
    let state = AdminAppState { hub, sessions };
    Router::new()
        .route("/api/admin/overview", get(handle_overview))
        .route("/api/admin/settings", post(handle_settings))
        .route("/api/admin/users/:id/can-push", post(handle_can_push))
        .route("/api/admin/users/:id/disabled", post(handle_disabled))
        .route(
            "/api/admin/users/:id/reset-password",
            post(handle_reset_password),
        )
        .route(
            "/api/admin/users/:id/disable-totp",
            post(handle_disable_totp),
        )
        .route(
            "/api/admin/users/:id/clear-passkeys",
            post(handle_clear_passkeys),
        )
        .route("/api/admin/users/:id", delete(handle_delete_user))
        .with_state(state)
}
