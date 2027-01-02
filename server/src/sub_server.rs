use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use std::sync::Arc;

#[derive(Debug, Clone)]
pub struct ResolvedSubscription {
    pub profile_name: String,
    pub yaml_content: String,
    pub subscription_userinfo: String,
    pub etag: String,
}

pub trait SubscriptionProvider: Send + Sync + 'static {
    fn resolve_by_token_and_key(&self, token: &str, key: &str) -> Option<ResolvedSubscription>;
}

#[derive(Clone)]
struct ServerAppState {
    provider: Arc<dyn SubscriptionProvider>,
}

fn with_cors(mut resp: Response) -> Response {
    resp.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    resp.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    resp
}

fn etag_matches(req_headers: &HeaderMap, etag: &str) -> bool {
    if etag.is_empty() {
        return false;
    }
    let Some(raw) = req_headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
    else {
        return false;
    };
    let quoted = format!("\"{etag}\"");
    let weak = format!("W/\"{etag}\"");
    raw.split(',').any(|part| {
        let p = part.trim();
        p == "*" || p == quoted || p == weak || p == etag
    })
}

fn build_yaml_response(sub: ResolvedSubscription, req_headers: &HeaderMap) -> Response {
    if etag_matches(req_headers, &sub.etag) {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-cache"),
        );
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            HeaderValue::from_static("*"),
        );
        headers.insert(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        );
        if let Ok(val) = HeaderValue::from_str(&format!("\"{}\"", sub.etag)) {
            headers.insert(header::ETAG, val);
        }
        return (StatusCode::NOT_MODIFIED, headers).into_response();
    }

    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/yaml; charset=utf-8"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    if !sub.etag.is_empty() {
        if let Ok(val) = HeaderValue::from_str(&format!("\"{}\"", sub.etag)) {
            headers.insert(header::ETAG, val);
        }
    }
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        HeaderName::from_static("profile-update-interval"),
        HeaderValue::from_static("24"),
    );

    let clean_ascii: String = sub
        .profile_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let ascii_stem = if clean_ascii.trim_matches('_').is_empty() {
        "configbox".to_string()
    } else {
        clean_ascii
    };
    let encoded_utf8 =
        utf8_percent_encode(&format!("{}.yaml", sub.profile_name), NON_ALPHANUMERIC).to_string();
    let disposition = format!(
        "attachment; filename=\"{ascii_stem}.yaml\"; filename*=UTF-8''{encoded_utf8}"
    );
    if let Ok(val) = HeaderValue::from_str(&disposition) {
        headers.insert(header::CONTENT_DISPOSITION, val);
    }

    let profile_title = if !sub.profile_name.is_empty()
        && sub
            .profile_name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        sub.profile_name.clone()
    } else {
        use base64::Engine as _;
        format!(
            "base64:{}",
            base64::engine::general_purpose::STANDARD.encode(sub.profile_name.as_bytes())
        )
    };
    if let Ok(val) = HeaderValue::from_str(&profile_title) {
        headers.insert(HeaderName::from_static("profile-title"), val);
    }

    let userinfo = sub.subscription_userinfo.trim();
    if !userinfo.is_empty() {
        if let Ok(val) = HeaderValue::from_str(userinfo) {
            headers.insert(HeaderName::from_static("subscription-userinfo"), val);
        }
    }

    (StatusCode::OK, headers, sub.yaml_content).into_response()
}

async fn handle_health() -> Response {
    with_cors((StatusCode::OK, "ok").into_response())
}

async fn handle_token_active(
    Path(token): Path<String>,
    State(state): State<ServerAppState>,
    req_headers: HeaderMap,
) -> Response {
    match state.provider.resolve_by_token_and_key(&token, "active") {
        Some(sub) => build_yaml_response(sub, &req_headers),
        None => with_cors((StatusCode::NOT_FOUND, "Not Found").into_response()),
    }
}

async fn handle_token_by_key(
    Path((token, raw_key)): Path<(String, String)>,
    State(state): State<ServerAppState>,
    req_headers: HeaderMap,
) -> Response {
    let decoded_key = percent_encoding::percent_decode_str(&raw_key)
        .decode_utf8_lossy()
        .trim()
        .to_string();
    match state.provider.resolve_by_token_and_key(&token, &decoded_key) {
        Some(sub) => build_yaml_response(sub, &req_headers),
        None => with_cors((StatusCode::NOT_FOUND, "Not Found").into_response()),
    }
}

pub fn sub_routes(provider: Arc<dyn SubscriptionProvider>) -> Router {
    let app_state = ServerAppState { provider };
    Router::new()
        .route("/health", get(handle_health))
        .route("/healthz", get(handle_health))
        .route("/sub/:token/active", get(handle_token_active))
        .route("/sub/:token/active.yaml", get(handle_token_active))
        .route("/sub/:token/:key", get(handle_token_by_key))
        .with_state(app_state)
}
