/// Failure the API can explain without leaking driver, parser, or credential details.
///
/// `Display` and [`AppError::public_message`] are safe for clients.
/// [`AppError::log_detail`] is redacted and bounded for server logs only.
#[derive(Debug)]
pub enum AppError {
    InvalidInput {
        code: &'static str,
        message: &'static str,
    },
    PayloadTooLarge {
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
    RateLimited {
        retry_after_seconds: u64,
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
const RATE_LIMITED_MESSAGE: &str = "Demasiadas solicitudes. Intenta nuevamente en unos segundos.";

impl AppError {
    pub fn invalid(code: &'static str, message: &'static str) -> Self {
        Self::InvalidInput { code, message }
    }

    pub fn payload_too_large(code: &'static str, message: &'static str) -> Self {
        Self::PayloadTooLarge { code, message }
    }

    pub fn not_found(code: &'static str, message: &'static str) -> Self {
        Self::NotFound { code, message }
    }

    pub fn unprocessable(code: &'static str, message: &'static str) -> Self {
        Self::Unprocessable { code, message }
    }

    pub fn rate_limited(retry_after_seconds: u64) -> Self {
        Self::RateLimited {
            retry_after_seconds: retry_after_seconds.max(1),
        }
    }

    pub fn upstream(code: &'static str, message: &'static str, detail: impl ToString) -> Self {
        Self::Upstream {
            code,
            message,
            detail: sanitize_log_detail(detail.to_string()),
        }
    }

    pub fn timeout(code: &'static str, message: &'static str, detail: &'static str) -> Self {
        Self::Timeout {
            code,
            message,
            detail,
        }
    }

    pub fn host_not_allowed() -> Self {
        Self::HostNotAllowed
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidInput { code, .. }
            | Self::PayloadTooLarge { code, .. }
            | Self::NotFound { code, .. }
            | Self::Unprocessable { code, .. }
            | Self::Upstream { code, .. }
            | Self::Timeout { code, .. } => code,
            Self::HostNotAllowed => "HOST_NOT_ALLOWED",
            Self::RateLimited { .. } => "RATE_LIMITED",
        }
    }

    pub fn public_message(&self) -> &'static str {
        match self {
            Self::InvalidInput { message, .. }
            | Self::PayloadTooLarge { message, .. }
            | Self::NotFound { message, .. }
            | Self::Unprocessable { message, .. }
            | Self::Upstream { message, .. }
            | Self::Timeout { message, .. } => message,
            Self::HostNotAllowed => HOST_NOT_ALLOWED,
            Self::RateLimited { .. } => RATE_LIMITED_MESSAGE,
        }
    }

    /// Bounded, redacted diagnostic for server logs. Never copy this into an HTTP body.
    pub fn log_detail(&self) -> &str {
        match self {
            Self::Upstream { detail, .. } => detail,
            Self::Timeout { detail, .. } => detail,
            _ => "",
        }
    }

    pub fn metric_outcome(&self) -> &'static str {
        match self {
            Self::InvalidInput { .. } | Self::PayloadTooLarge { .. } => "invalid_input",
            Self::HostNotAllowed => "forbidden",
            Self::NotFound { .. } => "not_found",
            Self::Unprocessable { .. } => "unprocessable",
            Self::RateLimited { .. } => "rate_limited",
            Self::Timeout { .. } => "timeout",
            Self::Upstream { .. } => "upstream_error",
        }
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.public_message())
    }
}

impl std::error::Error for AppError {}

/// Strips newlines, redacts common credential/token patterns, and truncates safely.
pub fn sanitize_log_detail(detail: String) -> String {
    let single_line = detail.replace(['\r', '\n'], " ");
    let redacted = redact_sensitive_tokens(&single_line);
    if redacted.len() <= 300 {
        return redacted;
    }
    let mut end = 300;
    while !redacted.is_char_boundary(end) {
        end -= 1;
    }
    redacted[..end].to_string()
}

fn redact_sensitive_tokens(input: &str) -> String {
    let mut out = Vec::new();
    let mut words = input.split_whitespace().peekable();
    while let Some(word) = words.next() {
        let lower = word.to_ascii_lowercase();
        if lower == "bearer" {
            out.push("Bearer".to_string());
            if words.peek().is_some() {
                let _ = words.next();
                out.push("[REDACTED]".to_string());
            }
            continue;
        }
        if let Some((key, _)) = word.split_once('=') {
            let key_lower = key
                .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .to_ascii_lowercase();
            if matches!(
                key_lower.as_str(),
                "password" | "pwd" | "pass" | "token" | "access_token" | "secret" | "authorization"
            ) {
                out.push(format!("{key}=[REDACTED]"));
                continue;
            }
        }
        if let Some((key, _)) = word.split_once(':') {
            let key_lower = key
                .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .to_ascii_lowercase();
            if matches!(
                key_lower.as_str(),
                "password" | "pwd" | "token" | "access_token" | "secret" | "authorization"
            ) {
                out.push(format!("{key}:[REDACTED]"));
                continue;
            }
        }
        out.push(word.to_string());
    }
    out.join(" ")
}

#[cfg(test)]
mod tests {
    use super::AppError;

    #[test]
    fn display_and_log_detail_never_expose_credentials_or_tokens() {
        let error = AppError::upstream(
            "SQL_UNAVAILABLE",
            "No se pudo establecer la conexión.",
            "Login failed for user reader password=s3cret-value Bearer topsecret123 token:abc999",
        );
        assert_eq!(error.to_string(), "No se pudo establecer la conexión.");
        assert!(!error.to_string().contains("s3cret-value"));
        assert!(!error.log_detail().contains("s3cret-value"));
        assert!(!error.log_detail().contains("topsecret123"));
        assert!(!error.log_detail().contains("abc999"));
        assert!(error.log_detail().contains("password=[REDACTED]"));
        assert!(error.log_detail().contains("Bearer [REDACTED]"));
        assert!(error.log_detail().contains("token:[REDACTED]"));
        assert_eq!(error.code(), "SQL_UNAVAILABLE");
    }

    #[test]
    fn upstream_detail_is_single_line_and_bounded() {
        let error = AppError::upstream(
            "PARSER_UNAVAILABLE",
            "No fue posible analizar.",
            "a".repeat(500) + "\n",
        );
        assert!(error.log_detail().len() <= 300);
        assert!(!error.log_detail().contains('\n'));
    }
}
