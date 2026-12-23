mod application;
mod config;
mod http;
mod infrastructure;
mod state;

use anyhow::{Context, Result};
use axum::{Router, middleware};
use tower_http::cors::CorsLayer;
use axum::http::{HeaderValue, Method, header::{AUTHORIZATION, CONTENT_TYPE}};
use std::{net::SocketAddr, sync::Arc};
use tokio::net::TcpListener;
use tower_http::{limit::RequestBodyLimitLayer, trace::TraceLayer};
use tracing::info;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use crate::{config::AppConfig, http::{handlers, middleware::require_api_key}, state::AppState};

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::registry()
        .with(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = AppConfig::from_env().context("invalid application configuration")?;
    let bind: SocketAddr = config.bind_address.parse().context("API_BIND_ADDRESS must be a valid socket address")?;
    let state = AppState::new(Arc::new(config));

    let protected_api = Router::new()
        .route("/auth/check", axum::routing::get(handlers::auth_check))
        .route("/sql/test", axum::routing::post(handlers::test_connection))
        .route("/sql/objects", axum::routing::post(handlers::search_objects))
        .route("/sql/object", axum::routing::post(handlers::get_object))
        .route("/sql/dependency-graph", axum::routing::post(handlers::explore_dependencies))
        .route("/analyze", axum::routing::post(handlers::analyze_sql))
        .route_layer(middleware::from_fn_with_state(state.clone(), require_api_key))
        .with_state(state.clone());

    let cors_origin = HeaderValue::from_str(&state.config.cors_allowed_origin)
        .context("CORS_ALLOWED_ORIGIN must be a valid origin")?;
    let cors = CorsLayer::new()
        .allow_origin(cors_origin)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([AUTHORIZATION, CONTENT_TYPE]);

    let app = Router::new()
        .route("/health", axum::routing::get(handlers::health))
        .nest("/api", protected_api)
        .layer(cors)
        .layer(RequestBodyLimitLayer::new(2 * 1024 * 1024))
        .layer(TraceLayer::new_for_http());

    let listener = TcpListener::bind(bind).await.context("failed to bind API listener")?;
    info!(address = %bind, "SQL Code Intelligence API started");
    axum::serve(listener, app).await.context("API server stopped unexpectedly")?;
    Ok(())
}
