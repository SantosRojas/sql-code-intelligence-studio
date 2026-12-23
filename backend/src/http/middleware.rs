use std::{
    net::SocketAddr,
    time::{Duration, Instant},
};

use axum::{
    Json,
    body::Body,
    extract::{ConnectInfo, State},
    http::{HeaderName, HeaderValue, Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use secrecy::ExposeSecret;
use subtle::ConstantTimeEq;
use tracing::{Instrument, info, info_span};

use crate::{
    application::error::AppError,
    http::dto::ApiError,
    observability::{
        RequestContext,
        metrics::{normalize_method, normalize_route},
        resolve_request_id, sanitize_traceparent,
    },
    state::AppState,
};

pub static X_REQUEST_ID: HeaderName = HeaderName::from_static("x-request-id");
pub static TRACEPARENT: HeaderName = HeaderName::from_static("traceparent");
static X_REAL_IP: HeaderName = HeaderName::from_static("x-real-ip");
static SERVICE_NAME: &str = "sql-code-intelligence-api";
static SERVICE_VERSION: &str = env!("CARGO_PKG_VERSION");

pub async fn require_api_key(
    State(state): State<AppState>,
    request: Request<Body>,
    next: Next,
) -> Response {
    let provided = request
        .headers()
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .unwrap_or("");

    let expected = state.config.access_token.expose_secret().as_bytes();
    let actual = provided.as_bytes();
    let valid = expected.len() == actual.len() && bool::from(expected.ct_eq(actual));

    if !valid {
        return (
            StatusCode::UNAUTHORIZED,
            Json(ApiError {
                code: "UNAUTHORIZED".into(),
                message: "Token de acceso inválido o ausente.".into(),
            }),
        )
            .into_response();
    }

    next.run(request).await
}

pub async fn rate_limit(
    State(state): State<AppState>,
    request: Request<Body>,
    next: Next,
) -> Response {
    let key = extract_client_key(&request, state.config.trust_proxy_headers);
    if let Err(retry_after) = state.rate_limiter.check(&key) {
        return AppError::rate_limited(retry_after).into_response();
    }
    next.run(request).await
}

pub async fn request_timeout(
    State(state): State<AppState>,
    request: Request<Body>,
    next: Next,
) -> Response {
    let limit = Duration::from_secs(state.config.request_timeout_seconds);
    match tokio::time::timeout(limit, next.run(request)).await {
        Ok(response) => response,
        Err(_) => AppError::timeout(
            "REQUEST_TIMEOUT",
            "La solicitud superó el tiempo máximo permitido.",
            "router-timeout",
        )
        .into_response(),
    }
}

pub async fn correlation_and_metrics(
    State(state): State<AppState>,
    mut request: Request<Body>,
    next: Next,
) -> Response {
    let start = Instant::now();
    let route = normalize_route(request.uri().path());
    let method = normalize_method(request.method().as_str());

    let raw_request_id = request
        .headers()
        .get(&X_REQUEST_ID)
        .and_then(|value| value.to_str().ok());
    let request_id = resolve_request_id(raw_request_id);

    let traceparent = sanitize_traceparent(
        request
            .headers()
            .get(&TRACEPARENT)
            .and_then(|value| value.to_str().ok()),
    );

    let ctx = RequestContext {
        request_id: request_id.clone(),
        traceparent,
    };
    request.extensions_mut().insert(ctx);

    let span = info_span!(
        "http_request",
        service = SERVICE_NAME,
        version = SERVICE_VERSION,
        request_id = %request_id,
        route = route,
        method = method,
    );

    let mut response = next.run(request).instrument(span.clone()).await;
    let status = response.status().as_u16();
    let elapsed = start.elapsed();
    let latency_ms = elapsed.as_millis() as u64;

    if let Ok(header_value) = HeaderValue::from_str(&request_id) {
        response.headers_mut().insert(&X_REQUEST_ID, header_value);
    }

    state
        .metrics
        .record_http_request(route, method, status, elapsed.as_secs_f64());

    let _entered = span.enter();
    info!(
        service = SERVICE_NAME,
        version = SERVICE_VERSION,
        request_id = %request_id,
        route = route,
        method = method,
        status = status,
        latency_ms = latency_ms,
        "request completed"
    );

    response
}

fn extract_client_key(request: &Request<Body>, trust_proxy_headers: bool) -> String {
    if trust_proxy_headers
        && let Some(real_ip) = request
            .headers()
            .get(&X_REAL_IP)
            .and_then(|value| value.to_str().ok())
            .map(str::trim)
            .filter(|value| !value.is_empty() && value.len() <= 64)
    {
        return real_ip.to_string();
    }

    if let Some(ConnectInfo(addr)) = request.extensions().get::<ConnectInfo<SocketAddr>>() {
        return addr.ip().to_string();
    }

    "local".to_string()
}
