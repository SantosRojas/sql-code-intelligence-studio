use std::sync::Arc;

use crate::{config::AppConfig, infrastructure::parser_client::ParserClient};

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub parser: ParserClient,
}

impl AppState {
    pub fn new(config: Arc<AppConfig>) -> Self {
        let parser = ParserClient::new(
            config.parser_base_url.clone(),
            config.parser_timeout_seconds,
        );
        Self { config, parser }
    }
}
