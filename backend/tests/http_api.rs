use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Json, Router,
    body::Body,
    http::{HeaderMap, Request, StatusCode, header},
    routing::{get, post},
};
use http_body_util::BodyExt;
use secrecy::SecretString;
use serde_json::{Value, json};
use tokio::net::TcpListener;
use tower::ServiceExt;

use sql_code_intelligence_api::{
    build_router,
    config::{AppConfig, LogFormat},
    infrastructure::parser_client::AnalyzeResponse,
    state::AppState,
};

const TEST_TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";

fn test_config(parser_base_url: String) -> AppConfig {
    AppConfig {
        bind_address: "127.0.0.1:0".into(),
        access_token: SecretString::from(TEST_TOKEN.to_string()),
        cors_allowed_origin: "http://localhost:5173".into(),
        parser_base_url,
        parser_timeout_seconds: 1,
        max_sql_length: 256,
        max_objects_per_search: 50,
        sql_allowed_hosts: vec!["sql01.internal".into(), "172.0.1.156:1433".into()],
        log_format: LogFormat::Json,
        rate_limit_requests_per_minute: 120,
        rate_limit_burst: 30,
        max_concurrent_requests: 32,
        request_timeout_seconds: 10,
        trust_proxy_headers: true,
        worker_threads: 2,
    }
}

async fn spawn_mock_parser(app: Router) -> String {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind ephemeral mock parser");
    let addr = listener.local_addr().expect("mock local addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    format!("http://{addr}")
}

async fn response_json(response: axum::response::Response) -> Value {
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("collect body")
        .to_bytes();
    serde_json::from_slice(&bytes).expect("valid json response")
}

async fn response_text(response: axum::response::Response) -> String {
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("collect body")
        .to_bytes();
    String::from_utf8(bytes.to_vec()).expect("utf8 body")
}

#[tokio::test]
async fn health_liveness_and_readiness_reflect_parser_state() {
    let mock_url = spawn_mock_parser(
        Router::new().route("/health", get(|| async { Json(json!({ "status": "ok" })) })),
    )
    .await;

    let state = AppState::try_new(Arc::new(test_config(mock_url))).expect("state");
    let app = build_router(state).expect("router");

    let live = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/health/live")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(live.status(), StatusCode::OK);
    assert!(live.headers().contains_key("x-request-id"));

    let ready = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/health/ready")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ready.status(), StatusCode::OK);
    let ready_body = response_json(ready).await;
    assert_eq!(ready_body["status"], "ready");
    assert_eq!(ready_body["checks"]["parser"], "ok");

    // Unreachable parser causes readiness to return 503 while liveness remains 200.
    let down_url = spawn_mock_parser(
        Router::new().route("/health", get(|| async { StatusCode::SERVICE_UNAVAILABLE })),
    )
    .await;
    let degraded_state = AppState::try_new(Arc::new(test_config(down_url))).expect("state");
    let degraded_app = build_router(degraded_state).expect("router");

    let degraded = degraded_app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/health/ready")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(degraded.status(), StatusCode::SERVICE_UNAVAILABLE);
    let degraded_body = response_json(degraded).await;
    assert_eq!(degraded_body["status"], "degraded");
    assert_eq!(degraded_body["checks"]["parser"], "unavailable");

    let still_live = degraded_app
        .oneshot(
            Request::builder()
                .uri("/health")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(still_live.status(), StatusCode::OK);
}

#[tokio::test]
async fn auth_middleware_rejects_missing_or_invalid_token_and_preserves_request_id() {
    let state = AppState::try_new(Arc::new(test_config("http://127.0.0.1:9".into()))).unwrap();
    let app = build_router(state).unwrap();

    let unauth = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/auth/check")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);
    assert!(unauth.headers().contains_key("x-request-id"));

    let wrong = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/auth/check")
                .header(header::AUTHORIZATION, "Bearer wrong-token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);

    let req_id = "11111111-1111-4111-8111-111111111111";
    let ok = app
        .oneshot(
            Request::builder()
                .uri("/api/auth/check")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header("x-request-id", req_id)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ok.status(), StatusCode::OK);
    assert_eq!(ok.headers().get("x-request-id").unwrap(), req_id);
    assert_eq!(response_json(ok).await["authenticated"], true);
}

#[tokio::test]
async fn allowed_hosts_endpoint_requires_auth_and_returns_configured_hosts() {
    let state = AppState::try_new(Arc::new(test_config("http://127.0.0.1:9".into()))).unwrap();
    let app = build_router(state).unwrap();

    let unauth = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/sql/allowed-hosts")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

    let ok = app
        .oneshot(
            Request::builder()
                .uri("/api/sql/allowed-hosts")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ok.status(), StatusCode::OK);
    assert_eq!(
        response_json(ok).await["hosts"],
        json!(["sql01.internal", "172.0.1.156:1433"])
    );
}

#[tokio::test]
async fn analyze_validates_inputs_propagates_correlation_and_hides_parser_internals() {
    let captured_headers: Arc<Mutex<(Option<String>, Option<String>)>> =
        Arc::new(Mutex::new((None, None)));
    let capture_clone = Arc::clone(&captured_headers);

    let mock_url = spawn_mock_parser(Router::new().route(
        "/analyze",
        post(move |headers: HeaderMap, Json(_body): Json<Value>| {
            let capture = Arc::clone(&capture_clone);
            async move {
                let mut guard = capture.lock().unwrap();
                *guard = (
                    headers
                        .get("x-request-id")
                        .and_then(|v| v.to_str().ok())
                        .map(str::to_owned),
                    headers
                        .get("traceparent")
                        .and_then(|v| v.to_str().ok())
                        .map(str::to_owned),
                );
                Json(json!({
                    "isValid": true,
                    "parserVersion": "TSql150Parser",
                    "diagnostics": [],
                    "nodes": [{
                        "id": "n1",
                        "kind": "statement",
                        "title": "SELECT",
                        "lineStart": 1,
                        "lineEnd": 1,
                        "snippet": "SELECT 1",
                        "isSynthetic": false
                    }],
                    "edges": [],
                    "dependencies": [],
                    "notes": [],
                    "isFlowComplete": true,
                    "lineage": { "nodes": [], "edges": [], "notes": [], "isComplete": true }
                }))
            }
        }),
    ))
    .await;

    let state = AppState::try_new(Arc::new(test_config(mock_url))).unwrap();
    let app = build_router(state).unwrap();

    // 1. Empty SQL -> 400
    let empty = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/analyze")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "sql": "   ", "compatibilityLevel": 150 }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(empty.status(), StatusCode::BAD_REQUEST);
    assert_eq!(response_json(empty).await["code"], "EMPTY_SQL");

    // 2. Unsupported compatibility level -> 400
    let bad_compat = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/analyze")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "sql": "SELECT 1", "compatibilityLevel": 90 }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_compat.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        response_json(bad_compat).await["code"],
        "UNSUPPORTED_COMPATIBILITY_LEVEL"
    );

    // 3. Oversized SQL -> 413
    let too_large = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/analyze")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "sql": "A".repeat(300), "compatibilityLevel": 150 }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(too_large.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(response_json(too_large).await["code"], "SQL_TOO_LARGE");

    // 4. Success with correlation headers forwarded to parser
    let req_id = "22222222-2222-4222-8222-222222222222";
    let traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    let ok = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/analyze")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .header("x-request-id", req_id)
                .header("traceparent", traceparent)
                .body(Body::from(
                    json!({ "sql": "SELECT 1;", "compatibilityLevel": 150 }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ok.status(), StatusCode::OK);
    let parsed: AnalyzeResponse = serde_json::from_value(response_json(ok).await).unwrap();
    assert!(parsed.is_valid);
    assert_eq!(parsed.parser_version, "TSql150Parser");

    let (seen_id, seen_tp) = captured_headers.lock().unwrap().clone();
    assert_eq!(seen_id.as_deref(), Some(req_id));
    assert_eq!(seen_tp.as_deref(), Some(traceparent));

    // 5. Parser error 500 -> 502 without leaking body
    let failing_url = spawn_mock_parser(Router::new().route(
        "/analyze",
        post(|| async {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "SUPER_SECRET_INTERNAL_STACKTRACE",
            )
        }),
    ))
    .await;
    let failing_app =
        build_router(AppState::try_new(Arc::new(test_config(failing_url))).unwrap()).unwrap();
    let failed = failing_app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/analyze")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "sql": "SELECT 1;", "compatibilityLevel": 150 }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(failed.status(), StatusCode::BAD_GATEWAY);
    let failed_json = response_json(failed).await;
    assert_eq!(failed_json["code"], "PARSER_UNAVAILABLE");
    assert!(
        !failed_json["message"]
            .as_str()
            .unwrap()
            .contains("SUPER_SECRET")
    );

    // 6. Parser timeout -> 504
    let slow_url = spawn_mock_parser(Router::new().route(
        "/analyze",
        post(|| async {
            tokio::time::sleep(Duration::from_secs(2)).await;
            StatusCode::OK
        }),
    ))
    .await;
    let slow_app =
        build_router(AppState::try_new(Arc::new(test_config(slow_url))).unwrap()).unwrap();
    let timed_out = slow_app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/analyze")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "sql": "SELECT 1;", "compatibilityLevel": 150 }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(timed_out.status(), StatusCode::GATEWAY_TIMEOUT);
    assert_eq!(response_json(timed_out).await["code"], "PARSER_TIMEOUT");
}

#[tokio::test]
async fn sql_endpoints_validate_inputs_and_allowlist_before_connecting() {
    let state = AppState::try_new(Arc::new(test_config("http://127.0.0.1:9".into()))).unwrap();
    let app = build_router(state).unwrap();

    // Disallowed host -> 403
    let forbidden = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/test")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(forbidden.status(), StatusCode::FORBIDDEN);
    assert_eq!(response_json(forbidden).await["code"], "HOST_NOT_ALLOWED");

    // Host allowed only on 1433, requested on port 22 -> 403
    let forbidden_port = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/test")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "172.0.1.156",
                        "port": 22,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(forbidden_port.status(), StatusCode::FORBIDDEN);

    // Search with invalid objectType rejects with 400 BEFORE checking host/connecting
    let bad_search = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/objects")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret",
                        "objectType": "invalid"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_search.status(), StatusCode::BAD_REQUEST);
    assert_eq!(response_json(bad_search).await["code"], "INVALID_INPUT");

    // Definition search with empty query or invalid type rejects with 400 BEFORE connecting
    let empty_query = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/definitions")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret",
                        "query": "   "
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(empty_query.status(), StatusCode::BAD_REQUEST);
    assert_eq!(response_json(empty_query).await["code"], "INVALID_INPUT");

    let bad_definition_type = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/definitions")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret",
                        "query": "OPENJSON",
                        "objectType": "table"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_definition_type.status(), StatusCode::BAD_REQUEST);

    let forbidden_definition = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/definitions")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret",
                        "query": "OPENJSON"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(forbidden_definition.status(), StatusCode::FORBIDDEN);

    // GetObject with empty schema rejects with 400 BEFORE connecting
    let bad_object = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/object")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret",
                        "schemaName": " ",
                        "objectName": "sp_Test"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_object.status(), StatusCode::BAD_REQUEST);

    // Dependency graph with invalid compatibilityLevel rejects with 400 BEFORE connecting
    let bad_graph = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/dependency-graph")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret",
                        "schemaName": "dbo",
                        "objectName": "sp_Test",
                        "compatibilityLevel": 999
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_graph.status(), StatusCode::BAD_REQUEST);
    assert_eq!(
        response_json(bad_graph).await["code"],
        "UNSUPPORTED_COMPATIBILITY_LEVEL"
    );

    // Impact analysis validates identifiers and the host allowlist before connecting
    let bad_impact = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/impact")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret",
                        "schemaName": "",
                        "objectName": "sp_Base"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_impact.status(), StatusCode::BAD_REQUEST);

    let forbidden_impact = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sql/impact")
                .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "host": "169.254.169.254",
                        "port": 1433,
                        "database": "ERP",
                        "username": "reader",
                        "password": "secret",
                        "schemaName": "dbo",
                        "objectName": "sp_Base"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(forbidden_impact.status(), StatusCode::FORBIDDEN);

    // Metrics endpoint exports recorded counters
    let metrics_resp = app
        .oneshot(
            Request::builder()
                .uri("/metrics")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(metrics_resp.status(), StatusCode::OK);
    let metrics_text = response_text(metrics_resp).await;
    assert!(metrics_text.contains("http_requests_total"));
    assert!(
        metrics_text.contains("sql_operations_total{operation=\"test\",outcome=\"forbidden\"} 2")
    );
    assert!(
        metrics_text
            .contains("sql_operations_total{operation=\"search\",outcome=\"invalid_input\"} 1")
    );
}

#[tokio::test]
async fn rate_limiting_enforces_burst_and_sets_retry_after() {
    let mut cfg = test_config("http://127.0.0.1:9".into());
    cfg.rate_limit_requests_per_minute = 60;
    cfg.rate_limit_burst = 2;
    let state = AppState::try_new(Arc::new(cfg)).unwrap();
    let app = build_router(state).unwrap();

    for expected_status in [
        StatusCode::OK,
        StatusCode::OK,
        StatusCode::TOO_MANY_REQUESTS,
    ] {
        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/auth/check")
                    .header(header::AUTHORIZATION, format!("Bearer {TEST_TOKEN}"))
                    .header("x-real-ip", "203.0.113.10")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), expected_status);
        if expected_status == StatusCode::TOO_MANY_REQUESTS {
            assert!(resp.headers().contains_key(header::RETRY_AFTER));
            assert_eq!(response_json(resp).await["code"], "RATE_LIMITED");
        }
    }
}
