use std::{
    io::{self, Write},
    sync::{Arc, Mutex},
};

use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use secrecy::SecretString;
use serde_json::json;
use tower::ServiceExt;
use tracing_subscriber::fmt::MakeWriter;

use sql_code_intelligence_api::{
    build_router,
    config::{AppConfig, LogFormat},
    state::AppState,
};

const TEST_TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";

fn test_config() -> AppConfig {
    AppConfig {
        bind_address: "127.0.0.1:0".into(),
        access_token: SecretString::from(TEST_TOKEN.to_string()),
        cors_allowed_origin: "http://localhost:5173".into(),
        parser_base_url: "http://127.0.0.1:9".into(),
        parser_timeout_seconds: 1,
        max_sql_length: 256,
        max_objects_per_search: 50,
        sql_allowed_hosts: vec!["sql01.internal".into()],
        log_format: LogFormat::Json,
        rate_limit_requests_per_minute: 120,
        rate_limit_burst: 30,
        max_concurrent_requests: 32,
        request_timeout_seconds: 10,
        trust_proxy_headers: true,
        worker_threads: 2,
    }
}

#[derive(Clone, Default)]
struct BufferWriter(Arc<Mutex<Vec<u8>>>);

struct BufferGuard(Arc<Mutex<Vec<u8>>>);

impl Write for BufferGuard {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for BufferWriter {
    type Writer = BufferGuard;
    fn make_writer(&'a self) -> Self::Writer {
        BufferGuard(Arc::clone(&self.0))
    }
}

// Kept in its own integration-test binary: installing a process-wide tracing subscriber
// is incompatible with tests that run concurrently and register callsites without one.
#[tokio::test]
async fn structured_json_logs_include_request_id_and_never_contain_secrets() {
    let buffer = BufferWriter::default();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .flatten_event(true)
        .with_writer(buffer.clone())
        .finish();
    tracing::subscriber::set_global_default(subscriber)
        .expect("install global tracing subscriber for logging test");

    let state = AppState::try_new(Arc::new(test_config())).unwrap();
    let app = build_router(state).unwrap();

    let req_id = "33333333-3333-4333-8333-333333333333";
    let secret_password = "SuperSecretSqlPassword987!";

    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/test")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .header("x-request-id", req_id)
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": secret_password
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::FORBIDDEN);
    let logs = String::from_utf8(buffer.0.lock().unwrap().clone()).unwrap();
    assert!(logs.contains(req_id));
    assert!(!logs.contains(secret_password));
    assert!(!logs.contains(TEST_TOKEN));
}
