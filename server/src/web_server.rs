use crate::admin::admin_routes;
use crate::auth::{auth_routes, json_err, json_ok, require_unlocked, SessionStore};
use crate::models::{ConfigTemplate, ExternalSubscription, OutputSubscription, ProxyNode};
use crate::passkey::passkey_routes;
use crate::push::push_routes;
use crate::speedtest::SpeedtestRequest;
use crate::sub_server;
use crate::tenant::{TenantContext, TenantHub};
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Path, State},
    http::{header, HeaderMap, HeaderValue, StatusCode, Uri},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    routing::{get, post},
    Router,
};
use futures_util::stream;
use serde::Deserialize;
use serde_json::{json, Value};
use std::convert::Infallible;
use std::path::{Component, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast;

#[derive(Clone)]
struct WebAppState {
    hub: Arc<TenantHub>,
    sessions: Arc<SessionStore>,
    static_dir: PathBuf,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SelectOutputArgs {
    output_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloneOutputArgs {
    output_id: String,
    #[serde(default)]
    new_name: String,
    #[serde(default)]
    clear_nodes: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportNodesRawArgs {
    raw_text: String,
    #[serde(default)]
    tags: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateGlobalNodeArgs {
    node: ProxyNode,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenameGlobalNodeArgs {
    node_id: String,
    new_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NodeIdsArgs {
    node_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OrderedIdsArgs {
    ordered_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReorderByTagsArgs {
    tag_order: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchTagNodesArgs {
    node_ids: Vec<String>,
    tags: Vec<String>,
    mode: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchRenameNodesArgs {
    node_ids: Vec<String>,
    #[serde(default)]
    prefix: String,
    #[serde(default)]
    find_text: String,
    #[serde(default)]
    replace_text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchBindRelayArgs {
    node_ids: Vec<String>,
    #[serde(default)]
    entry_proxy: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolveDomainIpsArgs {
    domain: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConvertDomainToIpArgs {
    node_ids: Vec<String>,
    #[serde(default)]
    chosen_ip: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParseRawNodeYamlArgs {
    raw_yaml: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportNodesUrisArgs {
    nodes: Vec<ProxyNode>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PatchNodeRawYamlArgs {
    node: ProxyNode,
    name: String,
    server: String,
    port: u16,
    udp: bool,
    #[serde(default)]
    dialer_proxy: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpsertExternalSubArgs {
    sub: ExternalSubscription,
    #[serde(default)]
    fetch_now: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubIdArgs {
    sub_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteExternalSubArgs {
    sub_id: String,
    remove_nodes: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateTemplatePresetArgs {
    preset_id: String,
    #[serde(default)]
    name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportTemplateYamlArgs {
    name: String,
    raw_yaml: String,
    also_import_nodes: bool,
    #[serde(default)]
    node_tag: Option<String>,
    #[serde(default)]
    also_create_output: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveTemplateArgs {
    template: ConfigTemplate,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DuplicateTemplateArgs {
    template_id: String,
    #[serde(default)]
    new_name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TemplateIdArgs {
    template_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportFullClashUrlArgs {
    url: String,
    #[serde(default)]
    name: Option<String>,
    also_create_template: bool,
    also_create_output: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutputArgs {
    output: OutputSubscription,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutputIdArgs {
    output_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NodesListArgs {
    nodes: Vec<ProxyNode>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunSpeedtestArgs {
    req: SpeedtestRequest,
}

fn parse_args<T: serde::de::DeserializeOwned>(params: Value) -> Result<T, String> {
    let normalized = if params.is_null() { json!({}) } else { params };
    serde_json::from_value::<T>(normalized).map_err(|e| format!("参数格式错误: {e}"))
}

fn to_json_value<T: serde::Serialize>(res: Result<T, String>) -> Result<Value, String> {
    let val = res?;
    serde_json::to_value(val).map_err(|e| format!("序列化响应失败: {e}"))
}

pub async fn dispatch_rpc(
    hub: &Arc<TenantHub>,
    ctx: &TenantContext,
    cmd: &str,
    params: Value,
) -> Result<Value, String> {
    match cmd {
        "get_snapshot" => to_json_value(hub.build_snapshot(ctx)),
        "select_output" => {
            let a: SelectOutputArgs = parse_args(params)?;
            to_json_value(hub.cmd_select_output(ctx, a.output_id))
        }
        "clone_output" => {
            let a: CloneOutputArgs = parse_args(params)?;
            hub.cmd_clone_output(ctx, a.output_id, a.new_name, a.clear_nodes)
        }
        "import_nodes_raw" => {
            let a: ImportNodesRawArgs = parse_args(params)?;
            to_json_value(hub.cmd_import_nodes_raw(ctx, a.raw_text, a.tags))
        }
        "update_global_node" => {
            let a: UpdateGlobalNodeArgs = parse_args(params)?;
            to_json_value(hub.cmd_update_global_node(ctx, a.node))
        }
        "rename_global_node" => {
            let a: RenameGlobalNodeArgs = parse_args(params)?;
            to_json_value(hub.cmd_rename_global_node(ctx, a.node_id, a.new_name))
        }
        "delete_global_nodes" => {
            let a: NodeIdsArgs = parse_args(params)?;
            to_json_value(hub.cmd_delete_global_nodes(ctx, a.node_ids))
        }
        "reorder_global_nodes" => {
            let a: OrderedIdsArgs = parse_args(params)?;
            to_json_value(hub.cmd_reorder_global_nodes(ctx, a.ordered_ids))
        }
        "reorder_nodes_by_tags" => {
            let a: ReorderByTagsArgs = parse_args(params)?;
            to_json_value(hub.cmd_reorder_nodes_by_tags(ctx, a.tag_order))
        }
        "batch_tag_nodes" => {
            let a: BatchTagNodesArgs = parse_args(params)?;
            to_json_value(hub.cmd_batch_tag_nodes(ctx, a.node_ids, a.tags, a.mode))
        }
        "batch_rename_nodes" => {
            let a: BatchRenameNodesArgs = parse_args(params)?;
            to_json_value(hub.cmd_batch_rename_nodes(
                ctx,
                a.node_ids,
                a.prefix,
                a.find_text,
                a.replace_text,
            ))
        }
        "batch_bind_relay" => {
            let a: BatchBindRelayArgs = parse_args(params)?;
            to_json_value(hub.cmd_batch_bind_relay(ctx, a.node_ids, a.entry_proxy))
        }
        "resolve_domain_ips" => {
            let a: ResolveDomainIpsArgs = parse_args(params)?;
            to_json_value(hub.cmd_resolve_domain_ips(a.domain).await)
        }
        "convert_nodes_domain_to_ip" => {
            let a: ConvertDomainToIpArgs = parse_args(params)?;
            to_json_value(
                hub.cmd_convert_nodes_domain_to_ip(ctx, a.node_ids, a.chosen_ip)
                    .await,
            )
        }
        "restore_nodes_domain" => {
            let a: NodeIdsArgs = parse_args(params)?;
            to_json_value(hub.cmd_restore_nodes_domain(ctx, a.node_ids))
        }
        "parse_raw_node_yaml" => {
            let a: ParseRawNodeYamlArgs = parse_args(params)?;
            to_json_value(hub.cmd_parse_raw_node_yaml(a.raw_yaml))
        }
        "export_nodes_uris" => {
            let a: ExportNodesUrisArgs = parse_args(params)?;
            to_json_value(hub.cmd_export_nodes_uris(a.nodes))
        }
        "patch_node_raw_yaml" => {
            let a: PatchNodeRawYamlArgs = parse_args(params)?;
            to_json_value(hub.cmd_patch_node_raw_yaml(
                a.node,
                a.name,
                a.server,
                a.port,
                a.udp,
                a.dialer_proxy,
            ))
        }
        "upsert_external_subscription" => {
            let a: UpsertExternalSubArgs = parse_args(params)?;
            to_json_value(
                hub.cmd_upsert_external_subscription(ctx, a.sub, a.fetch_now)
                    .await,
            )
        }
        "refresh_external_subscription" => {
            let a: SubIdArgs = parse_args(params)?;
            to_json_value(hub.cmd_refresh_external_subscription(ctx, a.sub_id).await)
        }
        "refresh_all_external_subscriptions" => {
            to_json_value(hub.cmd_refresh_all_external_subscriptions(ctx).await)
        }
        "delete_external_subscription" => {
            let a: DeleteExternalSubArgs = parse_args(params)?;
            to_json_value(hub.cmd_delete_external_subscription(ctx, a.sub_id, a.remove_nodes))
        }
        "create_template_from_preset" => {
            let a: CreateTemplatePresetArgs = parse_args(params)?;
            to_json_value(hub.cmd_create_template_from_preset(ctx, a.preset_id, a.name))
        }
        "import_template_yaml" => {
            let a: ImportTemplateYamlArgs = parse_args(params)?;
            to_json_value(hub.cmd_import_template_yaml(
                ctx,
                a.name,
                a.raw_yaml,
                a.also_import_nodes,
                a.node_tag,
                a.also_create_output,
            ))
        }
        "save_template" => {
            let a: SaveTemplateArgs = parse_args(params)?;
            to_json_value(hub.cmd_save_template(ctx, a.template))
        }
        "duplicate_template" => {
            let a: DuplicateTemplateArgs = parse_args(params)?;
            to_json_value(hub.cmd_duplicate_template(ctx, a.template_id, a.new_name))
        }
        "delete_template" => {
            let a: TemplateIdArgs = parse_args(params)?;
            to_json_value(hub.cmd_delete_template(ctx, a.template_id))
        }
        "import_full_clash_url" => {
            let a: ImportFullClashUrlArgs = parse_args(params)?;
            to_json_value(
                hub.cmd_import_full_clash_url(
                    ctx,
                    a.url,
                    a.name,
                    a.also_create_template,
                    a.also_create_output,
                )
                .await,
            )
        }
        "create_output" => {
            let a: OutputArgs = parse_args(params)?;
            to_json_value(hub.cmd_create_output(ctx, a.output))
        }
        "update_output" => {
            let a: OutputArgs = parse_args(params)?;
            to_json_value(hub.cmd_update_output(ctx, a.output))
        }
        "delete_output" => {
            let a: OutputIdArgs = parse_args(params)?;
            to_json_value(hub.cmd_delete_output(ctx, a.output_id))
        }
        "reorder_outputs" => {
            let a: OrderedIdsArgs = parse_args(params)?;
            to_json_value(hub.cmd_reorder_outputs(ctx, a.ordered_ids))
        }
        "compile_output_preview" => {
            let a: OutputIdArgs = parse_args(params)?;
            to_json_value(hub.cmd_compile_output_preview(ctx, a.output_id))
        }
        "preview_compiled_output" => {
            let a: OutputArgs = parse_args(params)?;
            to_json_value(hub.cmd_preview_compiled_output(ctx, a.output))
        }
        "reset_output_board_from_template" => {
            let a: OutputIdArgs = parse_args(params)?;
            to_json_value(hub.cmd_reset_output_board_from_template(ctx, a.output_id))
        }
        "auto_group_output_by_region" => {
            let a: OutputIdArgs = parse_args(params)?;
            to_json_value(hub.cmd_auto_group_output_by_region(ctx, a.output_id))
        }
        "test_nodes_latency" => {
            let a: NodesListArgs = parse_args(params)?;
            to_json_value(hub.cmd_test_nodes_latency(a.nodes).await)
        }
        "run_nodes_speedtest" => {
            let a: RunSpeedtestArgs = parse_args(params)?;
            to_json_value(hub.cmd_run_nodes_speedtest(ctx, a.req).await)
        }
        "cancel_nodes_speedtest" => to_json_value(hub.cmd_cancel_nodes_speedtest(ctx)),
        _ => Err(format!("未知指令: {cmd}")),
    }
}

async fn handle_rpc(
    Path(cmd): Path<String>,
    State(state): State<WebAppState>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    let (_sid, _user, ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(resp) => return resp,
    };

    let params: Value = if body.is_empty() {
        json!({})
    } else {
        match serde_json::from_slice(&body) {
            Ok(v) => v,
            Err(e) => return json_err(StatusCode::BAD_REQUEST, format!("JSON 解析失败: {e}")),
        }
    };

    match dispatch_rpc(&state.hub, &ctx, &cmd, params).await {
        Ok(result) => json_ok(result),
        Err(err) => json_err(StatusCode::OK, err),
    }
}

async fn handle_sse_events(
    State(state): State<WebAppState>,
    headers: HeaderMap,
) -> Response {
    let (_sid, user, _ctx, _) = match require_unlocked(&state.hub, &state.sessions, &headers) {
        Ok(v) => v,
        Err(resp) => return resp,
    };
    let rx = state.hub.subscribe_user_events(&user.id);
    let stream = stream::unfold(rx, |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok(ev) => {
                    let data = serde_json::to_string(&ev).unwrap_or_default();
                    let event = Event::default().data(data);
                    return Some((Ok::<Event, Infallible>(event), rx));
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });

    Sse::new(stream)
        .keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(15))
                .text("keep-alive"),
        )
        .into_response()
}

fn content_type_for_path(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("ico") => "image/x-icon",
        Some("json") => "application/json; charset=utf-8",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn resolve_safe_relative(raw_path: &str) -> Option<PathBuf> {
    let decoded = percent_encoding::percent_decode_str(raw_path)
        .decode_utf8()
        .ok()?;
    if decoded.contains('\\') || decoded.contains('\0') {
        return None;
    }
    let trimmed = decoded.trim_start_matches('/');
    if trimmed.is_empty() {
        return Some(PathBuf::from("index.html"));
    }
    let candidate = std::path::Path::new(trimmed);
    let mut clean = PathBuf::new();
    for comp in candidate.components() {
        match comp {
            Component::Normal(seg) => clean.push(seg),
            Component::CurDir => continue,
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        Some(PathBuf::from("index.html"))
    } else {
        Some(clean)
    }
}

async fn serve_file_response(path: &std::path::Path, is_immutable_asset: bool) -> Response {
    let bytes = match tokio::fs::read(path).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::NOT_FOUND, "Not Found").into_response(),
    };

    let ctype = content_type_for_path(path);
    let cache = if is_immutable_asset {
        "public, max-age=31536000, immutable"
    } else if path.extension().and_then(|e| e.to_str()) == Some("html") {
        "no-cache"
    } else {
        "public, max-age=3600"
    };

    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    let headers = resp.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(ctype));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    resp
}

async fn handle_static_fallback(State(state): State<WebAppState>, uri: Uri) -> Response {
    let req_path = uri.path();
    if req_path.starts_with("/api/") || req_path.starts_with("/sub/") {
        return (StatusCode::NOT_FOUND, "Not Found").into_response();
    }
    let Some(rel) = resolve_safe_relative(req_path) else {
        return (StatusCode::BAD_REQUEST, "Invalid Path").into_response();
    };
    let target = state.static_dir.join(&rel);
    if tokio::fs::metadata(&target)
        .await
        .map(|m| m.is_file())
        .unwrap_or(false)
    {
        let is_asset = req_path.starts_with("/assets/");
        return serve_file_response(&target, is_asset).await;
    }
    if rel.extension().is_none() {
        let index_path = state.static_dir.join("index.html");
        if tokio::fs::metadata(&index_path)
            .await
            .map(|m| m.is_file())
            .unwrap_or(false)
        {
            return serve_file_response(&index_path, false).await;
        }
    }
    (StatusCode::NOT_FOUND, "Not Found").into_response()
}

pub fn build_web_router(
    hub: Arc<TenantHub>,
    sessions: Arc<SessionStore>,
    static_dir: PathBuf,
) -> Router {
    let sub_router = sub_server::sub_routes(hub.clone());
    let auth_router = auth_routes(hub.clone(), sessions.clone());
    let passkey_router = passkey_routes(hub.clone(), sessions.clone());
    let push_router = push_routes(hub.clone(), sessions.clone());
    let admin_router = admin_routes(hub.clone(), sessions.clone());
    let web_state = WebAppState {
        hub,
        sessions,
        static_dir,
    };

    Router::new()
        .route("/api/rpc/:cmd", post(handle_rpc))
        .route("/api/events", get(handle_sse_events))
        .with_state(web_state.clone())
        .merge(auth_router)
        .merge(passkey_router)
        .merge(push_router)
        .merge(admin_router)
        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
        .merge(sub_router)
        .fallback(get(handle_static_fallback).with_state(web_state))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::DbStore;
    use tokio::net::TcpListener;
    use uuid::Uuid;

    fn extract_cookie_pair(resp: &reqwest::Response) -> String {
        resp.headers()
            .get(reqwest::header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .to_string()
    }

    #[tokio::test]
    async fn test_multi_user_zero_knowledge_clone_push_admin_and_sub_lifecycle() {
        let tmp_root =
            std::env::temp_dir().join(format!("configbox_zk_test_{}", Uuid::new_v4().simple()));
        let data_dir = tmp_root.join("data");
        let dist_dir = tmp_root.join("dist");
        std::fs::create_dir_all(&dist_dir).unwrap();
        std::fs::write(
            dist_dir.join("index.html"),
            "<!doctype html><html><title>ConfigBox Hub</title><body>ok</body></html>",
        )
        .unwrap();

        let db = Arc::new(DbStore::open(&data_dir.join("configbox.db")).unwrap());
        let hub = Arc::new(TenantHub::new(data_dir.clone(), db, 17890));
        let sessions = Arc::new(SessionStore::new());
        let app = build_web_router(hub, sessions, dist_dir);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let base = format!("http://{addr}");

        // Unauthenticated RPC must return 401
        let unauth = client
            .post(format!("{base}/api/rpc/get_snapshot"))
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status(), reqwest::StatusCode::UNAUTHORIZED);

        // Register first user (admin)
        let reg1 = client
            .post(format!("{base}/api/auth/register"))
            .json(&json!({ "username": "alice", "password": "password123" }))
            .send()
            .await
            .unwrap();
        assert_eq!(reg1.status(), reqwest::StatusCode::OK);
        let alice_cookie = extract_cookie_pair(&reg1);
        let reg1_json: Value = reg1.json().await.unwrap();
        assert_eq!(reg1_json["result"]["user"]["role"], json!("admin"));
        assert_eq!(reg1_json["result"]["user"]["canPush"], json!(true));
        let alice_recovery = reg1_json["result"]["recoveryKey"].as_str().unwrap().to_string();

        // Register second user (regular user, canPush = false by default)
        let reg2 = client
            .post(format!("{base}/api/auth/register"))
            .json(&json!({ "username": "bob", "password": "password456" }))
            .send()
            .await
            .unwrap();
        let bob_cookie = extract_cookie_pair(&reg2);
        let reg2_json: Value = reg2.json().await.unwrap();
        assert_eq!(reg2_json["result"]["user"]["role"], json!("user"));
        assert_eq!(reg2_json["result"]["user"]["canPush"], json!(false));
        let bob_id = reg2_json["result"]["user"]["id"].as_str().unwrap().to_string();

        // Alice imports secret node
        let imp: Value = client
            .post(format!("{base}/api/rpc/import_nodes_raw"))
            .header("Cookie", &alice_cookie)
            .json(&json!({
                "rawText": "trojan://supersecret@node.example.com:443#AlicePrivateNode",
                "tags": ["priv"]
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(imp["ok"], json!(true));
        let alice_sub_token = imp["result"]["subToken"].as_str().unwrap().to_string();
        let orig_output_id = imp["result"]["outputs"][0]["id"].as_str().unwrap().to_string();

        // Zero-knowledge check: no file in data_dir contains plaintext node name or secret
        for entry in walk_files(&data_dir) {
            let bytes = std::fs::read(&entry).unwrap_or_default();
            let lossy = String::from_utf8_lossy(&bytes);
            assert!(
                !lossy.contains("AlicePrivateNode") && !lossy.contains("supersecret"),
                "Plaintext leaked in {:?}",
                entry
            );
        }

        // Subscription works with token
        let sub_resp = client
            .get(format!("{base}/sub/{alice_sub_token}/active.yaml"))
            .send()
            .await
            .unwrap();
        assert_eq!(sub_resp.status(), reqwest::StatusCode::OK);
        assert!(sub_resp.text().await.unwrap().contains("AlicePrivateNode"));

        // Toggle off returns 404
        client
            .post(format!("{base}/api/account/subscription/toggle"))
            .header("Cookie", &alice_cookie)
            .json(&json!({ "enabled": false }))
            .send()
            .await
            .unwrap();
        let sub_off = client
            .get(format!("{base}/sub/{alice_sub_token}/active.yaml"))
            .send()
            .await
            .unwrap();
        assert_eq!(sub_off.status(), reqwest::StatusCode::NOT_FOUND);

        // Toggle on + reset token invalidates old token
        client
            .post(format!("{base}/api/account/subscription/toggle"))
            .header("Cookie", &alice_cookie)
            .json(&json!({ "enabled": true }))
            .send()
            .await
            .unwrap();
        let reset_json: Value = client
            .post(format!("{base}/api/account/subscription/reset"))
            .header("Cookie", &alice_cookie)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let new_token = reset_json["result"]["subToken"].as_str().unwrap().to_string();
        assert_ne!(new_token, alice_sub_token);
        assert_eq!(
            client
                .get(format!("{base}/sub/{alice_sub_token}/active.yaml"))
                .send()
                .await
                .unwrap()
                .status(),
            reqwest::StatusCode::NOT_FOUND
        );
        assert_eq!(
            client
                .get(format!("{base}/sub/{new_token}/active.yaml"))
                .send()
                .await
                .unwrap()
                .status(),
            reqwest::StatusCode::OK
        );

        // Clone output
        let cloned: Value = client
            .post(format!("{base}/api/rpc/clone_output"))
            .header("Cookie", &alice_cookie)
            .json(&json!({ "outputId": orig_output_id, "newName": "克隆配置", "clearNodes": true }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(cloned["ok"], json!(true));
        assert_eq!(cloned["result"]["snapshot"]["outputs"].as_array().unwrap().len(), 2);

        // Bob cannot push by default
        let bob_push = client
            .post(format!("{base}/api/push/send"))
            .header("Cookie", &bob_cookie)
            .json(&json!({ "toUsername": "alice", "kind": "nodes", "nodeIds": ["x"] }))
            .send()
            .await
            .unwrap();
        assert_eq!(bob_push.status(), reqwest::StatusCode::FORBIDDEN);

        // Alice pushes output with nodes to Bob
        let push_ok: Value = client
            .post(format!("{base}/api/push/send"))
            .header("Cookie", &alice_cookie)
            .json(&json!({
                "toUsername": "bob",
                "kind": "output",
                "outputId": orig_output_id,
                "includeNodes": true
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(push_ok["ok"], json!(true));

        let inbox: Value = client
            .get(format!("{base}/api/push/inbox"))
            .header("Cookie", &bob_cookie)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let msg_id = inbox["result"]["items"][0]["id"].as_str().unwrap().to_string();
        assert_eq!(inbox["result"]["items"][0]["fromUsername"], json!("alice"));

        let imported: Value = client
            .post(format!("{base}/api/push/import"))
            .header("Cookie", &bob_cookie)
            .json(&json!({ "itemId": msg_id }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(imported["result"]["snapshot"]["nodes"].as_array().unwrap().len(), 1);

        // Admin disables registration -> new register fails
        client
            .post(format!("{base}/api/admin/settings"))
            .header("Cookie", &alice_cookie)
            .json(&json!({ "registrationEnabled": false }))
            .send()
            .await
            .unwrap();
        let reg3 = client
            .post(format!("{base}/api/auth/register"))
            .json(&json!({ "username": "eve", "password": "password789" }))
            .send()
            .await
            .unwrap();
        assert_eq!(reg3.status(), reqwest::StatusCode::FORBIDDEN);

        // Admin resets Bob's password, then Bob logs in and recovers vault with recovery key (no data loss)
        let bob_rec_reset: Value = client
            .post(format!("{base}/api/admin/users/{bob_id}/reset-password"))
            .header("Cookie", &alice_cookie)
            .json(&json!({ "tempPassword": "temppassword1" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(bob_rec_reset["ok"], json!(true));

        let bob_login = client
            .post(format!("{base}/api/auth/login"))
            .json(&json!({ "username": "bob", "password": "temppassword1" }))
            .send()
            .await
            .unwrap();
        let bob_temp_cookie = extract_cookie_pair(&bob_login);
        let bob_login_json: Value = bob_login.json().await.unwrap();
        assert_eq!(bob_login_json["result"]["state"], json!("pending_unlock"));
        let bob_recovery = reg2_json["result"]["recoveryKey"].as_str().unwrap().to_string();

        let rec_ok: Value = client
            .post(format!("{base}/api/auth/recover-vault"))
            .header("Cookie", &bob_temp_cookie)
            .json(&json!({ "recoveryKey": bob_recovery, "newPassword": "newpassword1" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(rec_ok["result"]["state"], json!("unlocked"));

        let bob_snap: Value = client
            .post(format!("{base}/api/rpc/get_snapshot"))
            .header("Cookie", &bob_temp_cookie)
            .json(&json!({}))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(bob_snap["result"]["nodes"].as_array().unwrap().len(), 1);
        assert!(!alice_recovery.is_empty());

        server_handle.abort();
        let _ = std::fs::remove_dir_all(&tmp_root);
    }

    fn walk_files(dir: &std::path::Path) -> Vec<PathBuf> {
        let mut out = Vec::new();
        if let Ok(entries) = std::fs::read_dir(dir) {
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() {
                    out.extend(walk_files(&p));
                } else if p.is_file() {
                    out.push(p);
                }
            }
        }
        out
    }
}
