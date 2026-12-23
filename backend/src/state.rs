use std::sync::Arc;

use crate::{
    config::AppConfig, http::rate_limit::RateLimiter, infrastructure::parser_client::ParserClient,
    observability::metrics::Metrics,
};

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub parser: ParserClient,
    pub metrics: Arc<Metrics>,
    pub rate_limiter: Arc<RateLimiter>,
}

impl AppState {
    pub fn try_new(config: Arc<AppConfig>) -> anyhow::Result<Self> {
        let metrics = Arc::new(Metrics::new());
        let parser = ParserClient::try_new(
            config.parser_base_url.clone(),
            config.parser_timeout_seconds,
            Arc::clone(&metrics),
        )?;
        let rate_limiter = Arc::new(RateLimiter::new(
            config.rate_limit_requests_per_minute,
            config.rate_limit_burst,
        ));
        Ok(Self {
            config,
            parser,
            metrics,
            rate_limiter,
        })
    }
}
