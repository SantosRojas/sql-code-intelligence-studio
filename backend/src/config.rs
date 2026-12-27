use anyhow::{Context, ensure};
use secrecy::SecretString;
use std::env;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogFormat {
    Json,
    Text,
}

#[derive(Clone)]
pub struct AppConfig {
    pub bind_address: String,
    pub access_token: SecretString,
    pub cors_allowed_origin: String,
    pub parser_base_url: String,
    pub parser_timeout_seconds: u64,
    pub max_sql_length: usize,
    pub max_objects_per_search: i32,
    pub sql_allowed_hosts: Vec<String>,
    pub log_format: LogFormat,
    pub rate_limit_requests_per_minute: u32,
    pub rate_limit_burst: u32,
    pub max_concurrent_requests: usize,
    pub request_timeout_seconds: u64,
    pub trust_proxy_headers: bool,
    pub worker_threads: usize,
}

impl AppConfig {
    pub fn from_env() -> anyhow::Result<Self> {
        let access_token = env::var("APP_ACCESS_TOKEN").context("APP_ACCESS_TOKEN is required")?;
        ensure!(
            access_token.len() >= 32,
            "APP_ACCESS_TOKEN must contain at least 32 characters"
        );

        let max_sql_length = parse_env("MAX_SQL_LENGTH", 1_000_000_usize)?;
        let max_objects_per_search = parse_env("MAX_OBJECTS_PER_SEARCH", 150_i32)?;
        let parser_timeout_seconds = parse_env("PARSER_TIMEOUT_SECONDS", 30_u64)?;
        let rate_limit_requests_per_minute = parse_env("RATE_LIMIT_REQUESTS_PER_MINUTE", 120_u32)?;
        let rate_limit_burst = parse_env("RATE_LIMIT_BURST", 30_u32)?;
        let max_concurrent_requests = parse_env("MAX_CONCURRENT_REQUESTS", 64_usize)?;
        let request_timeout_seconds = parse_env("REQUEST_TIMEOUT_SECONDS", 110_u64)?;
        let trust_proxy_headers = parse_bool_env("TRUST_PROXY_HEADERS", true)?;
        let worker_threads = parse_worker_threads(env::var("API_WORKER_THREADS").ok().as_deref())?;
        let log_format = match env::var("LOG_FORMAT")
            .unwrap_or_else(|_| "json".into())
            .trim()
            .to_ascii_lowercase()
            .as_str()
        {
            "json" | "" => LogFormat::Json,
            "text" => LogFormat::Text,
            other => anyhow::bail!("invalid LOG_FORMAT '{other}': expected 'json' or 'text'"),
        };

        let allowed_hosts_raw = env::var("SQL_ALLOWED_HOSTS").context(
            "SQL_ALLOWED_HOSTS is required (comma-separated exact hostnames/IPs or host:port)",
        )?;
        let sql_allowed_hosts = parse_allowed_hosts(&allowed_hosts_raw)?;

        ensure!(
            (1..=1_000_000).contains(&max_sql_length),
            "MAX_SQL_LENGTH must be between 1 and 1000000"
        );
        ensure!(
            (1..=1_000).contains(&max_objects_per_search),
            "MAX_OBJECTS_PER_SEARCH must be between 1 and 1000"
        );
        ensure!(
            (1..=120).contains(&parser_timeout_seconds),
            "PARSER_TIMEOUT_SECONDS must be between 1 and 120"
        );
        ensure!(
            (1..=10_000).contains(&rate_limit_requests_per_minute),
            "RATE_LIMIT_REQUESTS_PER_MINUTE must be between 1 and 10000"
        );
        ensure!(
            (1..=1_000).contains(&rate_limit_burst),
            "RATE_LIMIT_BURST must be between 1 and 1000"
        );
        ensure!(
            (1..=1_024).contains(&max_concurrent_requests),
            "MAX_CONCURRENT_REQUESTS must be between 1 and 1024"
        );
        ensure!(
            (crate::application::dependency_explorer::EXPLORATION_TIMEOUT_SECONDS + 1..=300)
                .contains(&request_timeout_seconds),
            "REQUEST_TIMEOUT_SECONDS must be greater than the {}s dependency exploration limit and at most 300",
            crate::application::dependency_explorer::EXPLORATION_TIMEOUT_SECONDS
        );

        Ok(Self {
            bind_address: env::var("API_BIND_ADDRESS").unwrap_or_else(|_| "0.0.0.0:8080".into()),
            access_token: SecretString::from(access_token),
            cors_allowed_origin: env::var("CORS_ALLOWED_ORIGIN")
                .unwrap_or_else(|_| "http://localhost:5173".into()),
            parser_base_url: env::var("PARSER_BASE_URL")
                .unwrap_or_else(|_| "http://parser:8081".into()),
            parser_timeout_seconds,
            max_sql_length,
            max_objects_per_search,
            sql_allowed_hosts,
            log_format,
            rate_limit_requests_per_minute,
            rate_limit_burst,
            max_concurrent_requests,
            request_timeout_seconds,
            trust_proxy_headers,
            worker_threads,
        })
    }
}

pub const MIN_WORKER_THREADS: usize = 1;
pub const MAX_WORKER_THREADS: usize = 16;
pub const DEFAULT_WORKER_THREADS: usize = 2;

pub fn parse_worker_threads(raw: Option<&str>) -> anyhow::Result<usize> {
    let Some(value) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(DEFAULT_WORKER_THREADS);
    };

    let parsed: usize = value
        .parse()
        .with_context(|| format!("invalid API_WORKER_THREADS '{value}': expected an integer"))?;
    ensure!(
        (MIN_WORKER_THREADS..=MAX_WORKER_THREADS).contains(&parsed),
        "API_WORKER_THREADS must be between {MIN_WORKER_THREADS} and {MAX_WORKER_THREADS}"
    );
    Ok(parsed)
}

pub fn parse_allowed_hosts(raw: &str) -> anyhow::Result<Vec<String>> {
    let hosts = raw
        .split(',')
        .map(|entry| entry.trim().to_ascii_lowercase())
        .filter(|entry| !entry.is_empty())
        .map(|entry| normalize_allowed_entry(&entry))
        .collect::<anyhow::Result<Vec<_>>>()?;

    ensure!(
        !hosts.is_empty(),
        "SQL_ALLOWED_HOSTS must contain at least one hostname, IP address, or host:port"
    );
    Ok(hosts)
}

fn normalize_allowed_entry(entry: &str) -> anyhow::Result<String> {
    ensure!(
        !entry.contains('/')
            && !entry.contains('\\')
            && !entry.contains('*')
            && !entry.chars().any(char::is_whitespace),
        "SQL_ALLOWED_HOSTS only accepts exact hostnames/IPs (optionally host:port); wildcards and URLs are not allowed"
    );

    if let Some(rest) = entry.strip_prefix('[') {
        if let Some((ip, port_part)) = rest.split_once("]:") {
            let port: u16 = port_part
                .parse()
                .with_context(|| format!("invalid port in SQL_ALLOWED_HOSTS entry '{entry}'"))?;
            ensure!(
                port > 0,
                "port in SQL_ALLOWED_HOSTS must be between 1 and 65535"
            );
            return Ok(format!("[{ip}]:{port}"));
        }
        anyhow::bail!("invalid bracketed IPv6 entry '{entry}' in SQL_ALLOWED_HOSTS");
    }

    // Bare IPv6 address (more than one colon)
    if entry.matches(':').count() > 1 {
        return Ok(entry.to_string());
    }

    if let Some((host, port_part)) = entry.split_once(':') {
        let host = host.trim_end_matches('.');
        ensure!(
            !host.is_empty(),
            "empty host in SQL_ALLOWED_HOSTS entry '{entry}'"
        );
        let port: u16 = port_part
            .parse()
            .with_context(|| format!("invalid port in SQL_ALLOWED_HOSTS entry '{entry}'"))?;
        ensure!(
            port > 0,
            "port in SQL_ALLOWED_HOSTS must be between 1 and 65535"
        );
        return Ok(format!("{host}:{port}"));
    }

    let host = entry.trim_end_matches('.');
    ensure!(!host.is_empty(), "empty host in SQL_ALLOWED_HOSTS");
    Ok(host.to_string())
}

fn parse_env<T: std::str::FromStr>(key: &str, default: T) -> anyhow::Result<T>
where
    T::Err: std::fmt::Display,
{
    match env::var(key) {
        Ok(value) => value
            .parse()
            .map_err(|error| anyhow::anyhow!("invalid {key}: {error}")),
        Err(_) => Ok(default),
    }
}

fn parse_bool_env(key: &str, default: bool) -> anyhow::Result<bool> {
    match env::var(key) {
        Ok(value) => match value.trim().to_ascii_lowercase().as_str() {
            "1" | "true" | "yes" | "on" => Ok(true),
            "0" | "false" | "no" | "off" => Ok(false),
            other => anyhow::bail!("invalid {key} '{other}': expected boolean"),
        },
        Err(_) => Ok(default),
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_allowed_hosts, parse_worker_threads};

    #[test]
    fn parses_exact_hosts_and_optional_ports() {
        let parsed = parse_allowed_hosts("SQL01.INTERNAL., 192.0.2.10:1433, [::1]:1433")
            .expect("valid allowlist");
        assert_eq!(
            parsed,
            vec!["sql01.internal", "192.0.2.10:1433", "[::1]:1433"]
        );
    }

    #[test]
    fn rejects_wildcards_urls_and_zero_ports() {
        assert!(parse_allowed_hosts("*.internal").is_err());
        assert!(parse_allowed_hosts("http://sql01").is_err());
        assert!(parse_allowed_hosts("sql01:0").is_err());
        assert!(parse_allowed_hosts("sql01:notaport").is_err());
    }

    #[test]
    fn resolves_worker_threads_with_default_and_bounds() {
        assert_eq!(parse_worker_threads(None).expect("default"), 2);
        assert_eq!(parse_worker_threads(Some("")).expect("empty default"), 2);
        assert_eq!(parse_worker_threads(Some(" 4 ")).expect("explicit"), 4);
        assert_eq!(parse_worker_threads(Some("1")).expect("minimum"), 1);
        assert_eq!(parse_worker_threads(Some("16")).expect("maximum"), 16);
        assert!(parse_worker_threads(Some("0")).is_err());
        assert!(parse_worker_threads(Some("17")).is_err());
        assert!(parse_worker_threads(Some("abc")).is_err());
    }
}
