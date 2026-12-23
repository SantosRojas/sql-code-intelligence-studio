use axum::{
    Json,
    http::{HeaderValue, StatusCode, header::RETRY_AFTER},
    response::{IntoResponse, Response},
};

use crate::{application::error::AppError, http::dto::ApiError};

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let retry_after = match self {
            AppError::RateLimited {
                retry_after_seconds,
            } => Some(retry_after_seconds),
            _ => None,
        };
        let status = match self {
            AppError::InvalidInput { .. } => StatusCode::BAD_REQUEST,
            AppError::PayloadTooLarge { .. } => StatusCode::PAYLOAD_TOO_LARGE,
            AppError::HostNotAllowed => StatusCode::FORBIDDEN,
            AppError::NotFound { .. } => StatusCode::NOT_FOUND,
            AppError::Unprocessable { .. } => StatusCode::UNPROCESSABLE_ENTITY,
            AppError::RateLimited { .. } => StatusCode::TOO_MANY_REQUESTS,
            AppError::Upstream { .. } => StatusCode::BAD_GATEWAY,
            AppError::Timeout { .. } => StatusCode::GATEWAY_TIMEOUT,
        };
        let body = Json(ApiError {
            code: self.code().to_owned(),
            message: self.public_message().to_owned(),
        });
        let mut response = (status, body).into_response();
        if let Some(seconds) = retry_after
            && let Ok(header_value) = HeaderValue::from_str(&seconds.to_string())
        {
            response.headers_mut().insert(RETRY_AFTER, header_value);
        }
        response
    }
}

#[cfg(test)]
mod tests {
    use axum::{
        http::{StatusCode, header::RETRY_AFTER},
        response::IntoResponse,
    };

    use crate::application::error::AppError;

    #[test]
    fn maps_each_kind_to_a_stable_status() {
        let cases = [
            (
                AppError::invalid("INVALID_INPUT", "dato inválido"),
                StatusCode::BAD_REQUEST,
            ),
            (
                AppError::payload_too_large("SQL_TOO_LARGE", "demasiado grande"),
                StatusCode::PAYLOAD_TOO_LARGE,
            ),
            (AppError::host_not_allowed(), StatusCode::FORBIDDEN),
            (
                AppError::not_found("OBJECT_NOT_FOUND", "no está"),
                StatusCode::NOT_FOUND,
            ),
            (
                AppError::unprocessable("DEFINITION_UNAVAILABLE", "sin definición"),
                StatusCode::UNPROCESSABLE_ENTITY,
            ),
            (AppError::rate_limited(5), StatusCode::TOO_MANY_REQUESTS),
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
            let response = error.into_response();
            assert_eq!(response.status(), status);
            if status == StatusCode::TOO_MANY_REQUESTS {
                assert_eq!(response.headers().get(RETRY_AFTER).unwrap(), "5");
            }
        }
    }
}
