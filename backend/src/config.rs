use anyhow::{Context, ensure};
use std::env;

#[derive(Clone)]
pub struct AppConfig {
    pub bind_address: String,
    pub access_token: String,
    pub cors_allowed_origin: String,
    pub parser_base_url: String,
    pub parser_timeout_seconds: u64,
    pub max_sql_length: usize,
    pub max_objects_per_search: i32,
    pub sql_allowed_hosts: Vec<String>,
}

impl AppConfig {
    pub fn from_env() -> anyhow::Result<Self> {
        let access_token = env::var("APP_ACCESS_TOKEN").context("APP_ACCESS_TOKEN is required")?;
        ensure!(access_token.len() >= 32, "APP_ACCESS_TOKEN must contain at least 32 characters");

        let max_sql_length = parse_env("MAX_SQL_LENGTH", 1_000_000_usize)?;
        let max_objects_per_search = parse_env("MAX_OBJECTS_PER_SEARCH", 150_i32)?;
        let parser_timeout_seconds = parse_env("PARSER_TIMEOUT_SECONDS", 30_u64)?;
        let allowed_hosts_raw = env::var("SQL_ALLOWED_HOSTS").context("SQL_ALLOWED_HOSTS is required (comma-separated exact hostnames/IPs)")?;
        let sql_allowed_hosts = allowed_hosts_raw
            .split(',')
            .map(|host| host.trim().trim_end_matches('.').to_ascii_lowercase())
            .filter(|host| !host.is_empty())
            .collect::<Vec<_>>();
        ensure!(max_sql_length >= 1 && max_sql_length <= 1_000_000, "MAX_SQL_LENGTH must be between 1 and 1000000");
        ensure!(max_objects_per_search >= 1 && max_objects_per_search <= 1_000, "MAX_OBJECTS_PER_SEARCH must be between 1 and 1000");
        ensure!((1..=120).contains(&parser_timeout_seconds), "PARSER_TIMEOUT_SECONDS must be between 1 and 120");
        ensure!(!sql_allowed_hosts.is_empty(), "SQL_ALLOWED_HOSTS must contain at least one hostname or IP address");
        ensure!(sql_allowed_hosts.iter().all(|host| !host.contains('/') && !host.contains('\\') && !host.contains('*') && !host.chars().any(char::is_whitespace)), "SQL_ALLOWED_HOSTS only accepts exact hostnames/IPs; wildcards and URLs are not allowed");

        Ok(Self {
            bind_address: env::var("API_BIND_ADDRESS").unwrap_or_else(|_| "0.0.0.0:8080".into()),
            access_token,
            cors_allowed_origin: env::var("CORS_ALLOWED_ORIGIN").unwrap_or_else(|_| "http://localhost:5173".into()),
            parser_base_url: env::var("PARSER_BASE_URL").unwrap_or_else(|_| "http://parser:8081".into()),
            parser_timeout_seconds,
            max_sql_length,
            max_objects_per_search,
            sql_allowed_hosts,
        })
    }
}

fn parse_env<T: std::str::FromStr>(key: &str, default: T) -> anyhow::Result<T>
where
    T::Err: std::fmt::Display,
{
    match env::var(key) {
        Ok(value) => value.parse().map_err(|error| anyhow::anyhow!("invalid {key}: {error}")),
        Err(_) => Ok(default),
    }
}
