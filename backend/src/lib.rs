pub mod application;
pub mod config;
pub mod http;
pub mod infrastructure;
pub mod observability;
pub mod state;

use anyhow::{Context, Result};
use axum::{
    Router,
    http::{
        HeaderValue, Method,
        header::{AUTHORIZATION, CONTENT_TYPE},
    },
    middleware,
    routing::{get, post},
};
use tower::limit::ConcurrencyLimitLayer;
use tower_http::{cors::CorsLayer, limit::RequestBodyLimitLayer};

use crate::{
    http::{
        handlers,
        middleware::{
            TRACEPARENT, X_REQUEST_ID, correlation_and_metrics, rate_limit, request_timeout,
            require_api_key,
        },
    },
    state::AppState,
};

pub fn build_router(state: AppState) -> Result<Router> {
    let protected_api = Router::new()
        .route("/auth/check", get(handlers::auth_check))
        .route("/sql/allowed-hosts", get(handlers::allowed_hosts))
        .route("/sql/test", post(handlers::test_connection))
        .route("/sql/objects", post(handlers::search_objects))
        .route("/sql/definitions", post(handlers::search_definitions))
        .route("/sql/object", post(handlers::get_object))
        .route(
            "/sql/dependency-graph",
            post(handlers::explore_dependencies),
        )
        .route("/sql/impact", post(handlers::analyze_impact))
        .route("/analyze", post(handlers::analyze_sql))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            require_api_key,
        ))
        .route_layer(middleware::from_fn_with_state(state.clone(), rate_limit))
        .with_state(state.clone());

    let cors_origin = HeaderValue::from_str(&state.config.cors_allowed_origin)
        .context("CORS_ALLOWED_ORIGIN must be a valid origin")?;
    let cors = CorsLayer::new()
        .allow_origin(cors_origin)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([
            AUTHORIZATION,
            CONTENT_TYPE,
            X_REQUEST_ID.clone(),
            TRACEPARENT.clone(),
        ])
        .expose_headers([X_REQUEST_ID.clone()]);

    let max_concurrent = state.config.max_concurrent_requests;

    let app = Router::new()
        .route("/health", get(handlers::health))
        .route("/health/live", get(handlers::health))
        .route("/health/ready", get(handlers::health_ready))
        .route("/metrics", get(handlers::metrics))
        .nest("/api", protected_api)
        .with_state(state.clone())
        .layer(cors)
        // 1M SQL characters can expand up to ~4 MB in UTF-8 plus JSON escaping overhead.
        .layer(RequestBodyLimitLayer::new(6 * 1024 * 1024))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            request_timeout,
        ))
        .layer(ConcurrencyLimitLayer::new(max_concurrent))
        .layer(middleware::from_fn_with_state(
            state,
            correlation_and_metrics,
        ));

    Ok(app)
}
