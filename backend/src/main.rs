use std::{net::SocketAddr, process::ExitCode, sync::Arc, time::Duration};

use anyhow::{Context, Result};
use tokio::net::TcpListener;
use tracing::info;

use sql_code_intelligence_api::{
    build_router, config::AppConfig, observability::init_tracing, state::AppState,
};

fn main() -> ExitCode {
    if let Some(arg) = std::env::args().nth(1)
        && (arg == "--healthcheck" || arg == "--healthcheck-ready")
    {
        let path = if arg == "--healthcheck-ready" {
            "/health/ready"
        } else {
            "/health/live"
        };
        return match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(runtime) => runtime.block_on(run_healthcheck(path)),
            Err(error) => {
                eprintln!("fatal: failed to start healthcheck runtime: {error}");
                ExitCode::FAILURE
            }
        };
    }

    let config = match AppConfig::from_env() {
        Ok(config) => config,
        Err(error) => {
            eprintln!("fatal: invalid application configuration: {error:#}");
            return ExitCode::FAILURE;
        }
    };
    let worker_threads = config.worker_threads;
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .worker_threads(worker_threads)
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("fatal: failed to start runtime: {error}");
            return ExitCode::FAILURE;
        }
    };

    match runtime.block_on(run_server(config)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("fatal: {error:#}");
            ExitCode::FAILURE
        }
    }
}

async fn run_server(config: AppConfig) -> Result<()> {
    init_tracing(config.log_format);

    let bind: SocketAddr = config
        .bind_address
        .parse()
        .context("API_BIND_ADDRESS must be a valid socket address")?;
    let workers = config.worker_threads;
    let state = AppState::try_new(Arc::new(config))?;
    let app = build_router(state)?;

    let listener = TcpListener::bind(bind)
        .await
        .context("failed to bind API listener")?;
    info!(
        address = %bind,
        version = env!("CARGO_PKG_VERSION"),
        worker_threads = workers,
        "SQL Code Intelligence API started"
    );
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
