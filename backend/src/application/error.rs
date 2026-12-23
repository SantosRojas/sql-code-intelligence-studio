/// Failure the API can explain without leaking driver, parser, or credential details.
///
/// `Display` and [`AppError::public_message`] are safe for clients.
/// [`AppError::log_detail`] is for server logs only.
#[derive(Debug)]
pub enum AppError {
    InvalidInput {
        code: &'static str,
        message: &'static str,
    },
    HostNotAllowed,
    NotFound {
        code: &'static str,
        message: &'static str,
    },
    Unprocessable {
        code: &'static str,
        message: &'static str,
    },
    Upstream {
        code: &'static str,
        message: &'static str,
        detail: String,
    },
    Timeout {
        code: &'static str,
        message: &'static str,
        detail: &'static str,
    },
}

const HOST_NOT_ALLOWED: &str = "El servidor SQL no está en la lista de hosts permitidos.";

impl AppError {
    pub fn invalid(code: &'static str, message: &'static str) -> Self {
        Self::InvalidInput { code, message }
    }

    pub fn not_found(code: &'static str, message: &'static str) -> Self {
        Self::NotFound { code, message }
    }

    pub fn unprocessable(code: &'static str, message: &'static str) -> Self {
        Self::Unprocessable { code, message }
    }

    pub fn upstream(code: &'static str, message: &'static str, detail: impl ToString) -> Self {
        Self::Upstream {
            code,
            message,
            detail: bounded_detail(detail.to_string()),
        }
    }

    pub fn timeout(code: &'static str, message: &'static str, detail: &'static str) -> Self {
        Self::Timeout { code, message, detail }
    }

    pub fn host_not_allowed() -> Self {
        Self::HostNotAllowed
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidInput { code, .. }
            | Self::NotFound { code, .. }
            | Self::Unprocessable { code, .. }
            | Self::Upstream { code, .. }
            | Self::Timeout { code, .. } => code,
            Self::HostNotAllowed => "HOST_NOT_ALLOWED",
        }
    }

    pub fn public_message(&self) -> &'static str {
        match self {
            Self::InvalidInput { message, .. }
            | Self::NotFound { message, .. }
            | Self::Unprocessable { message, .. }
            | Self::Upstream { message, .. }
            | Self::Timeout { message, .. } => message,
            Self::HostNotAllowed => HOST_NOT_ALLOWED,
        }
    }

    /// Truncated diagnostic for logs. Never copy this into an HTTP body.
    pub fn log_detail(&self) -> &str {
        match self {
            Self::Upstream { detail, .. } => detail,
            Self::Timeout { detail, .. } => detail,
            _ => "",
        }
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.public_message())
    }
}

impl std::error::Error for AppError {}

fn bounded_detail(detail: String) -> String {
    let detail = detail.replace(['\r', '\n'], " ");
    if detail.len() <= 300 {
        return detail;
    }
    let mut end = 300;
    while !detail.is_char_boundary(end) {
        end -= 1;
    }
    detail[..end].to_string()
}

#[cfg(test)]
mod tests {
    use super::AppError;

    #[test]
    fn display_hides_upstream_detail() {
        let error = AppError::upstream(
            "SQL_UNAVAILABLE",
            "No se pudo establecer la conexión.",
            "Login failed for user reader password=s3cret-value",
        );
        assert_eq!(error.to_string(), "No se pudo establecer la conexión.");
        assert!(!error.to_string().contains("s3cret-value"));
        assert!(error.log_detail().contains("s3cret-value"));
        assert_eq!(error.code(), "SQL_UNAVAILABLE");
    }

    #[test]
    fn upstream_detail_is_single_line_and_bounded() {
        let error = AppError::upstream("PARSER_UNAVAILABLE", "No fue posible analizar.", "a".repeat(500) + "\n");
        assert!(error.log_detail().len() <= 300);
        assert!(!error.log_detail().contains('\n'));
    }
}
