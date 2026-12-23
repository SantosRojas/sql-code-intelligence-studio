use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};

use crate::{application::error::AppError, http::dto::ApiError};

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = match self {
            AppError::InvalidInput { .. } => StatusCode::BAD_REQUEST,
            AppError::HostNotAllowed => StatusCode::FORBIDDEN,
            AppError::NotFound { .. } => StatusCode::NOT_FOUND,
            AppError::Unprocessable { .. } => StatusCode::UNPROCESSABLE_ENTITY,
            AppError::Upstream { .. } => StatusCode::BAD_GATEWAY,
            AppError::Timeout { .. } => StatusCode::GATEWAY_TIMEOUT,
        };
        let body = Json(ApiError {
            code: self.code().to_owned(),
            message: self.public_message().to_owned(),
        });
        (status, body).into_response()
    }
}

#[cfg(test)]
mod tests {
    use axum::{http::StatusCode, response::IntoResponse};

    use crate::application::error::AppError;

    #[test]
    fn maps_each_kind_to_a_stable_status() {
        let cases = [
            (AppError::invalid("INVALID_INPUT", "dato inválido"), StatusCode::BAD_REQUEST),
            (AppError::host_not_allowed(), StatusCode::FORBIDDEN),
            (AppError::not_found("OBJECT_NOT_FOUND", "no está"), StatusCode::NOT_FOUND),
            (
                AppError::unprocessable("DEFINITION_UNAVAILABLE", "sin definición"),
                StatusCode::UNPROCESSABLE_ENTITY,
            ),
            (
                AppError::upstream("SQL_UNAVAILABLE", "falló", "driver"),
                StatusCode::BAD_GATEWAY,
            ),
            (
                AppError::timeout("SQL_TIMEOUT", "tardó", "tcp-connect"),
                StatusCode::GATEWAY_TIMEOUT,
            ),
        ];

        for (error, status) in cases {
            assert_eq!(error.into_response().status(), status);
        }
    }
}
