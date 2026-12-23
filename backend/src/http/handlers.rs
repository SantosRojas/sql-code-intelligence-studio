use axum::{
    Json,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;
use tracing::warn;

use crate::{
    application::{dependency_explorer, error::AppError},
    http::dto::{
        AnalyzeRequest, ApiError, ExploreDependenciesRequest, GetObjectRequest, SearchObjectsRequest, SqlConnectionRequest,
    },
    infrastructure::sqlserver,
    state::AppState,
};

pub async fn health() -> impl IntoResponse {
    Json(json!({ "status": "ok", "service": "sql-code-intelligence-api" }))
}

pub async fn auth_check() -> impl IntoResponse {
    Json(json!({ "authenticated": true }))
}

pub async fn test_connection(
    State(state): State<AppState>,
    Json(request): Json<SqlConnectionRequest>,
) -> Response {
    match sqlserver::test_connection(&request, &state.config.sql_allowed_hosts).await {
        Ok(result) => (StatusCode::OK, Json(result)).into_response(),
        Err(error) => fail(error, "sql-test"),
    }
}

pub async fn search_objects(
    State(state): State<AppState>,
    Json(request): Json<SearchObjectsRequest>,
) -> Response {
    match sqlserver::search_objects(&request, state.config.max_objects_per_search, &state.config.sql_allowed_hosts).await {
        Ok(objects) => {
            let count = objects.len();
            (StatusCode::OK, Json(json!({ "items": objects, "count": count }))).into_response()
        },
        Err(error) => fail(error, "sql-search"),
    }
}

pub async fn get_object(
    State(state): State<AppState>,
    Json(request): Json<GetObjectRequest>,
) -> Response {
    match sqlserver::get_object(&request, &state.config.sql_allowed_hosts).await {
        Ok(object) => (StatusCode::OK, Json(object)).into_response(),
        Err(error) => fail(error, "sql-object"),
    }
}

pub async fn analyze_sql(
    State(state): State<AppState>,
    Json(request): Json<AnalyzeRequest>,
) -> Response {
    if request.sql.trim().is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "EMPTY_SQL", "El código SQL está vacío.".into());
    }
    if request.sql.len() > state.config.max_sql_length {
        return api_error(StatusCode::PAYLOAD_TOO_LARGE, "SQL_TOO_LARGE", "El código supera el tamaño máximo permitido.".into());
    }
    if !matches!(request.compatibility_level, 100 | 110 | 120 | 130 | 140 | 150 | 160 | 170 | 180) {
        return api_error(StatusCode::BAD_REQUEST, "UNSUPPORTED_COMPATIBILITY_LEVEL", "Selecciona un nivel T-SQL entre 100 y 180.".into());
    }

    match state.parser.analyze(&request.sql, request.compatibility_level).await {
        Ok(result) => (StatusCode::OK, Json(result)).into_response(),
        Err(error) => fail(error, "analyze"),
    }
}

fn api_error(status: StatusCode, code: &str, message: String) -> Response {
    (status, Json(ApiError { code: code.into(), message })).into_response()
}

fn fail(error: AppError, operation: &'static str) -> Response {
    warn!(operation, code = error.code(), detail = error.log_detail(), "request failed");
    error.into_response()
}


pub async fn explore_dependencies(
    State(state): State<AppState>,
    Json(request): Json<ExploreDependenciesRequest>,
) -> Response {
    match tokio::time::timeout(
        std::time::Duration::from_secs(90),
        dependency_explorer::explore(&request, &state.config.sql_allowed_hosts, &state.parser),
    ).await {
        Ok(Ok(graph)) => (StatusCode::OK, Json(graph)).into_response(),
        Ok(Err(error)) => fail(error, "dependency-graph"),
        Err(_) => api_error(
            StatusCode::GATEWAY_TIMEOUT,
            "DEPENDENCY_EXPLORATION_TIMEOUT",
            "La exploración superó el límite de 90 segundos. Reduce la profundidad o el número máximo de nodos.".into(),
        ),
    }
}
