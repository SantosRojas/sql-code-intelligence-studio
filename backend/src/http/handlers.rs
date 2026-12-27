use axum::{
    Extension, Json,
    extract::State,
    http::{StatusCode, header::CONTENT_TYPE},
    response::{IntoResponse, Response},
};
use serde_json::json;
use tracing::warn;

use crate::{
    application::{dependency_explorer, error::AppError, impact_analyzer},
    http::dto::{
        AnalyzeRequest, ExploreDependenciesRequest, GetObjectRequest, ImpactAnalysisRequest,
        SearchDefinitionsRequest, SearchObjectsRequest, SqlConnectionRequest,
    },
    infrastructure::sqlserver,
    observability::RequestContext,
    state::AppState,
};

const SERVICE_NAME: &str = "sql-code-intelligence-api";
const SERVICE_VERSION: &str = env!("CARGO_PKG_VERSION");

pub async fn health() -> impl IntoResponse {
    Json(json!({
        "status": "ok",
        "service": SERVICE_NAME,
        "version": SERVICE_VERSION
    }))
}

pub async fn health_ready(
    State(state): State<AppState>,
    ctx: Option<Extension<RequestContext>>,
) -> Response {
    let request_id = ctx.as_ref().map(|Extension(c)| c.request_id.as_str());
    match state.parser.check_health(request_id).await {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({
                "status": "ready",
                "service": SERVICE_NAME,
                "version": SERVICE_VERSION,
                "checks": {
                    "parser": "ok"
                }
            })),
        )
            .into_response(),
        Err(error) => {
            warn!(
                operation = "health-ready",
                code = error.code(),
                detail = error.log_detail(),
                "readiness check failed"
            );
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({
                    "status": "degraded",
                    "service": SERVICE_NAME,
                    "version": SERVICE_VERSION,
                    "checks": {
                        "parser": "unavailable"
                    }
                })),
            )
                .into_response()
        }
    }
}

pub async fn metrics(State(state): State<AppState>) -> Response {
    let body = state.metrics.render_prometheus();
    (
        StatusCode::OK,
        [(CONTENT_TYPE, "text/plain; version=0.0.4; charset=utf-8")],
        body,
    )
        .into_response()
}

pub async fn auth_check() -> impl IntoResponse {
    Json(json!({ "authenticated": true }))
}

pub async fn allowed_hosts(State(state): State<AppState>) -> impl IntoResponse {
    Json(json!({ "hosts": state.config.sql_allowed_hosts }))
}

pub async fn test_connection(
    State(state): State<AppState>,
    ctx: Option<Extension<RequestContext>>,
    Json(request): Json<SqlConnectionRequest>,
) -> Response {
    match sqlserver::test_connection(&request, &state.config.sql_allowed_hosts).await {
        Ok(result) => {
            state.metrics.record_sql_operation("test", "ok");
            (StatusCode::OK, Json(result)).into_response()
        }
        Err(error) => {
            state
                .metrics
                .record_sql_operation("test", error.metric_outcome());
            fail(error, "sql-test", ctx.as_ref().map(|Extension(c)| c))
        }
    }
}

pub async fn search_objects(
    State(state): State<AppState>,
    ctx: Option<Extension<RequestContext>>,
    Json(request): Json<SearchObjectsRequest>,
) -> Response {
    match sqlserver::search_objects(
        &request,
        state.config.max_objects_per_search,
        &state.config.sql_allowed_hosts,
    )
    .await
    {
        Ok(objects) => {
            state.metrics.record_sql_operation("search", "ok");
            let count = objects.len();
            (
                StatusCode::OK,
                Json(json!({ "items": objects, "count": count })),
            )
                .into_response()
        }
        Err(error) => {
            state
                .metrics
                .record_sql_operation("search", error.metric_outcome());
            fail(error, "sql-search", ctx.as_ref().map(|Extension(c)| c))
        }
    }
}

pub async fn search_definitions(
    State(state): State<AppState>,
    ctx: Option<Extension<RequestContext>>,
    Json(request): Json<SearchDefinitionsRequest>,
) -> Response {
    match sqlserver::search_definitions(
        &request,
        state.config.max_objects_per_search,
        &state.config.sql_allowed_hosts,
    )
    .await
    {
        Ok(matches) => {
            state
                .metrics
                .record_sql_operation("search_definitions", "ok");
            let count = matches.len();
            (
                StatusCode::OK,
                Json(json!({ "items": matches, "count": count })),
            )
                .into_response()
        }
        Err(error) => {
            state
                .metrics
                .record_sql_operation("search_definitions", error.metric_outcome());
            fail(error, "sql-definitions", ctx.as_ref().map(|Extension(c)| c))
        }
    }
}

pub async fn get_object(
    State(state): State<AppState>,
    ctx: Option<Extension<RequestContext>>,
    Json(request): Json<GetObjectRequest>,
) -> Response {
    match sqlserver::get_object(&request, &state.config.sql_allowed_hosts).await {
        Ok(object) => {
            state.metrics.record_sql_operation("get_object", "ok");
            (StatusCode::OK, Json(object)).into_response()
        }
        Err(error) => {
            state
                .metrics
                .record_sql_operation("get_object", error.metric_outcome());
            fail(error, "sql-object", ctx.as_ref().map(|Extension(c)| c))
        }
    }
}

pub async fn analyze_impact(
    State(state): State<AppState>,
    ctx: Option<Extension<RequestContext>>,
    Json(request): Json<ImpactAnalysisRequest>,
) -> Response {
    let ctx_ref = ctx.as_ref().map(|Extension(c)| c);
    match tokio::time::timeout(
        std::time::Duration::from_secs(dependency_explorer::EXPLORATION_TIMEOUT_SECONDS),
        impact_analyzer::analyze(&request, &state.config.sql_allowed_hosts),
    )
    .await
    {
        Ok(Ok(graph)) => {
            state.metrics.record_sql_operation("impact", "ok");
            (StatusCode::OK, Json(graph)).into_response()
        }
        Ok(Err(error)) => {
            state
                .metrics
                .record_sql_operation("impact", error.metric_outcome());
            fail(error, "sql-impact", ctx_ref)
        }
        Err(_) => {
            state.metrics.record_sql_operation("impact", "timeout");
            fail(
                AppError::timeout(
                    "IMPACT_ANALYSIS_TIMEOUT",
                    "El análisis de impacto superó el tiempo máximo de espera.",
                    "impact-analysis-90s",
                ),
                "sql-impact",
                ctx_ref,
            )
        }
    }
}

pub async fn analyze_sql(
    State(state): State<AppState>,
    ctx: Option<Extension<RequestContext>>,
    Json(request): Json<AnalyzeRequest>,
) -> Response {
    let ctx_ref = ctx.as_ref().map(|Extension(c)| c);
    if request.sql.trim().is_empty() {
        return fail(
            AppError::invalid("EMPTY_SQL", "El código SQL está vacío."),
            "analyze",
            ctx_ref,
        );
    }
    if request.sql.len() > state.config.max_sql_length {
        return fail(
            AppError::payload_too_large(
                "SQL_TOO_LARGE",
                "El código supera el tamaño máximo permitido.",
            ),
            "analyze",
            ctx_ref,
        );
    }
    if !matches!(
        request.compatibility_level,
        100 | 110 | 120 | 130 | 140 | 150 | 160 | 170 | 180
    ) {
        return fail(
            AppError::invalid(
                "UNSUPPORTED_COMPATIBILITY_LEVEL",
                "Selecciona un nivel T-SQL entre 100 y 180.",
            ),
            "analyze",
            ctx_ref,
        );
    }

    match state
        .parser
        .analyze_with_context(
            &request.sql,
            request.compatibility_level,
            ctx_ref.map(|c| c.request_id.as_str()),
            ctx_ref.and_then(|c| c.traceparent.as_deref()),
        )
        .await
    {
        Ok(result) => (StatusCode::OK, Json(result)).into_response(),
        Err(error) => fail(error, "analyze", ctx_ref),
    }
}

pub async fn explore_dependencies(
    State(state): State<AppState>,
    ctx: Option<Extension<RequestContext>>,
    Json(request): Json<ExploreDependenciesRequest>,
) -> Response {
    let ctx_ref = ctx.as_ref().map(|Extension(c)| c);
    match tokio::time::timeout(
        std::time::Duration::from_secs(dependency_explorer::EXPLORATION_TIMEOUT_SECONDS),
        dependency_explorer::explore(
            &request,
            &state.config.sql_allowed_hosts,
            &state.parser,
            ctx_ref,
        ),
    )
    .await
    {
        Ok(Ok(graph)) => {
            state.metrics.record_sql_operation("dependency_graph", "ok");
            state
                .metrics
                .record_dependency_graph(graph.nodes.len(), graph.truncated);
            (StatusCode::OK, Json(graph)).into_response()
        }
        Ok(Err(error)) => {
            state
                .metrics
                .record_sql_operation("dependency_graph", error.metric_outcome());
            fail(error, "dependency-graph", ctx_ref)
        }
        Err(_) => {
            state
                .metrics
                .record_sql_operation("dependency_graph", "timeout");
            fail(
                AppError::timeout(
                    "DEPENDENCY_EXPLORATION_TIMEOUT",
                    "La exploración superó el límite de 90 segundos. Reduce la profundidad o el número máximo de nodos.",
                    "dependency-graph-90s",
                ),
                "dependency-graph",
                ctx_ref,
            )
        }
    }
}

fn fail(error: AppError, operation: &'static str, ctx: Option<&RequestContext>) -> Response {
    warn!(
        operation,
        request_id = ctx.map(|c| c.request_id.as_str()).unwrap_or(""),
        code = error.code(),
        detail = error.log_detail(),
        "request failed"
    );
    error.into_response()
}
