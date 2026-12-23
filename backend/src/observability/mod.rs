pub mod metrics;

use tracing_subscriber::{EnvFilter, layer::SubscriberExt, util::SubscriberInitExt};

use crate::config::LogFormat;

#[derive(Debug, Clone)]
pub struct RequestContext {
    pub request_id: String,
    pub traceparent: Option<String>,
}

pub fn init_tracing(format: LogFormat) {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,tower_http=warn"));
    let registry = tracing_subscriber::registry().with(filter);
    match format {
        LogFormat::Json => {
            let _ = registry
                .with(tracing_subscriber::fmt::layer().json().flatten_event(true))
                .try_init();
        }
        LogFormat::Text => {
            let _ = registry.with(tracing_subscriber::fmt::layer()).try_init();
        }
    }
}

/// Accepts an incoming request ID only if it is safe, bounded ASCII (UUID or correlation token).
pub fn resolve_request_id(raw: Option<&str>) -> String {
    if let Some(candidate) = raw.map(str::trim)
        && !candidate.is_empty()
        && candidate.len() <= 64
        && candidate
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return candidate.to_string();
    }
    uuid::Uuid::new_v4().to_string()
}

/// Accepts a W3C traceparent header only when it matches the safe 55-char hex/hyphen shape.
pub fn sanitize_traceparent(raw: Option<&str>) -> Option<String> {
    let candidate = raw?.trim();
    let parts: Vec<&str> = candidate.split('-').collect();
    if parts.len() != 4 {
        return None;
    }
    if parts[0].len() == 2
        && parts[1].len() == 32
        && parts[2].len() == 16
        && parts[3].len() == 2
        && parts
            .iter()
            .all(|part| part.bytes().all(|byte| byte.is_ascii_hexdigit()))
    {
        Some(candidate.to_ascii_lowercase())
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::{resolve_request_id, sanitize_traceparent};

    #[test]
    fn preserves_valid_request_id_and_replaces_unsafe_values() {
        let valid = "11111111-1111-4111-8111-111111111111";
        assert_eq!(resolve_request_id(Some(valid)), valid);

        let generated = resolve_request_id(Some("bad\r\nid with spaces"));
        assert_ne!(generated, "bad\r\nid with spaces");
        assert_eq!(generated.len(), 36);
    }

    #[test]
    fn validates_w3c_traceparent() {
        let valid = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
        assert_eq!(sanitize_traceparent(Some(valid)).as_deref(), Some(valid));
        assert!(sanitize_traceparent(Some("invalid-header")).is_none());
    }
}
