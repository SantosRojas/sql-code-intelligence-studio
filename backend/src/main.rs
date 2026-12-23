use std::{net::SocketAddr, process::ExitCode, sync::Arc, time::Duration};

use anyhow::{Context, Result};
use tokio::net::TcpListener;
use tracing::info;

use sql_code_intelligence_api::{
    build_router, config::AppConfig, observability::init_tracing, state::AppState,
};

#[tokio::main]
async fn main() -> ExitCode {
    if let Some(arg) = std::env::args().nth(1)
        && (arg == "--healthcheck" || arg == "--healthcheck-ready")
    {
        let path = if arg == "--healthcheck-ready" {
            "/health/ready"
        } else {
            "/health/live"
        };
        return run_healthcheck(path).await;
    }

    match run_server().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("fatal: {error:#}");
            ExitCode::FAILURE
        }
    }
}

async fn run_server() -> Result<()> {
    let config = AppConfig::from_env().context("invalid application configuration")?;
    init_tracing(config.log_format);

    let bind: SocketAddr = config
        .bind_address
        .parse()
        .context("API_BIND_ADDRESS must be a valid socket address")?;
    let state = AppState::try_new(Arc::new(config))?;
    let app = build_router(state)?;

    let listener = TcpListener::bind(bind)
        .await
        .context("failed to bind API listener")?;
    info!(address = %bind, version = env!("CARGO_PKG_VERSION"), "SQL Code Intelligence API started");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .context("API server stopped unexpectedly")?;

    info!("SQL Code Intelligence API shut down gracefully");
    Ok(())
}

async fn run_healthcheck(path: &str) -> ExitCode {
    let port = std::env::var("API_BIND_ADDRESS")
        .ok()
        .and_then(|addr| addr.parse::<SocketAddr>().ok())
        .map(|addr| addr.port())
        .unwrap_or(8080);

    let url = format!("http://127.0.0.1:{port}{path}");
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
    else {
        return ExitCode::FAILURE;
    };

    match client.get(url).send().await {
        Ok(resp) if resp.status().is_success() => ExitCode::SUCCESS,
        _ => ExitCode::FAILURE,
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
}
