use axum::{
    body::Body,
    extract::State,
    http::{Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use subtle::ConstantTimeEq;

use crate::{http::dto::ApiError, state::AppState};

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

    let expected = state.config.access_token.as_bytes();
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
