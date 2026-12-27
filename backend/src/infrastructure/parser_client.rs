use std::{sync::Arc, time::Duration};

use anyhow::Context;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tracing::warn;

use crate::{application::error::AppError, observability::metrics::Metrics};

#[derive(Clone)]
pub struct ParserClient {
    base_url: String,
    timeout: Duration,
    client: Client,
    metrics: Arc<Metrics>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParserAnalyzeRequest<'a> {
    pub sql: &'a str,
    pub compatibility_level: u16,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParserDiagnostic {
    pub message: String,
    pub line: i32,
    pub column: i32,
    pub number: i32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowNode {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub line_start: i32,
    pub line_end: i32,
    pub snippet: String,
    #[serde(default)]
    pub is_synthetic: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowEdge {
    pub id: String,
    pub source: String,
    pub target: String,
    pub label: Option<String>,
    #[serde(default = "default_flow_edge_kind")]
    pub kind: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dependency {
    pub name: String,
    pub kind: String,
    pub line: i32,
    #[serde(default)]
    pub schema_name: Option<String>,
    #[serde(default)]
    pub object_name: Option<String>,
    #[serde(default)]
    pub database_name: Option<String>,
    #[serde(default)]
    pub server_name: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineageNode {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub line: i32,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineageEdge {
    pub id: String,
    pub source: String,
    pub target: String,
    pub operation: String,
    pub line: i32,
    #[serde(default)]
    pub confidence: String,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataLineage {
    #[serde(default)]
    pub nodes: Vec<LineageNode>,
    #[serde(default)]
    pub edges: Vec<LineageEdge>,
    #[serde(default)]
    pub notes: Vec<String>,
    #[serde(default)]
    pub is_complete: bool,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QualityFinding {
    pub code: String,
    pub severity: String,
    pub category: String,
    pub message: String,
    pub line: i32,
    pub column: i32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzeResponse {
    pub is_valid: bool,
    pub parser_version: String,
    pub diagnostics: Vec<ParserDiagnostic>,
    pub nodes: Vec<FlowNode>,
    pub edges: Vec<FlowEdge>,
    pub dependencies: Vec<Dependency>,
    pub notes: Vec<String>,
    #[serde(default)]
    pub is_flow_complete: bool,
    #[serde(default)]
    pub lineage: DataLineage,
    #[serde(default)]
    pub quality_findings: Vec<QualityFinding>,
}

fn default_flow_edge_kind() -> String {
    "normal".to_string()
}

impl ParserClient {
    pub fn try_new(
        base_url: String,
        timeout_seconds: u64,
        metrics: Arc<Metrics>,
    ) -> anyhow::Result<Self> {
        let timeout = Duration::from_secs(timeout_seconds.clamp(1, 120));
        let client = Client::builder()
            .timeout(timeout)
            .build()
            .context("failed to build parser HTTP client")?;
        Ok(Self {
            base_url,
            timeout,
            client,
            metrics,
        })
    }

    pub async fn analyze(
        &self,
        sql: &str,
        compatibility_level: u16,
    ) -> Result<AnalyzeResponse, AppError> {
        self.analyze_with_context(sql, compatibility_level, None, None)
            .await
    }

    pub async fn analyze_with_context(
        &self,
        sql: &str,
        compatibility_level: u16,
        request_id: Option<&str>,
        traceparent: Option<&str>,
    ) -> Result<AnalyzeResponse, AppError> {
        let url = format!("{}/analyze", self.base_url.trim_end_matches('/'));
        let mut req = self
            .client
            .post(url)
            .json(&ParserAnalyzeRequest {
                sql,
                compatibility_level,
            })
            .timeout(self.timeout);

        if let Some(id) = request_id {
            req = req.header("x-request-id", id);
        }
        if let Some(tp) = traceparent {
            req = req.header("traceparent", tp);
        }

        let response = match req.send().await {
            Ok(resp) => resp,
            Err(error) => {
                let outcome = if error.is_timeout() {
                    "timeout"
                } else {
                    "upstream_error"
                };
                self.metrics.record_parser_request(outcome);
                return Err(parser_transport_error(error));
            }
        };

        if !response.status().is_success() {
            let status = response.status();
            let body_len = response.text().await.map(|body| body.len()).unwrap_or(0);
            warn!(
                %status,
                body_len,
                request_id = request_id.unwrap_or(""),
                "parser error body discarded"
            );
            self.metrics.record_parser_request("upstream_error");
            return Err(parser_failure(format!(
                "http {status}, body_len {body_len}"
            )));
        }

        match response.json::<AnalyzeResponse>().await {
            Ok(parsed) => {
                self.metrics.record_parser_request("ok");
                Ok(parsed)
            }
            Err(error) => {
                self.metrics.record_parser_request("decode_error");
                Err(parser_failure(error.to_string()))
            }
        }
    }

    /// Probes the parser's `/health` endpoint with a short timeout for readiness checks.
    pub async fn check_health(&self, request_id: Option<&str>) -> Result<(), AppError> {
        let url = format!("{}/health", self.base_url.trim_end_matches('/'));
        let mut req = self.client.get(url).timeout(Duration::from_secs(2));
        if let Some(id) = request_id {
            req = req.header("x-request-id", id);
        }
        match req.send().await {
            Ok(response) if response.status().is_success() => {
                self.metrics.record_parser_request("health_ok");
                Ok(())
            }
            Ok(response) => {
                self.metrics.record_parser_request("health_error");
                Err(parser_failure(format!("health http {}", response.status())))
            }
            Err(error) => {
                self.metrics.record_parser_request("health_error");
                Err(parser_transport_error(error))
            }
        }
    }
}

const PARSER_MESSAGE: &str =
    "No fue posible analizar el código SQL. Verifica que el servicio parser esté disponible.";

fn parser_failure(detail: impl ToString) -> AppError {
    AppError::upstream("PARSER_UNAVAILABLE", PARSER_MESSAGE, detail)
}

fn parser_transport_error(error: reqwest::Error) -> AppError {
    if error.is_timeout() {
        AppError::timeout(
            "PARSER_TIMEOUT",
            "El servicio de análisis no respondió a tiempo.",
            "parser-send",
        )
    } else {
        parser_failure(error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{AnalyzeResponse, parser_failure};

    #[test]
    fn parser_flow_response_deserializes_v02_semantics() {
        let payload = serde_json::json!({
            "isValid": true,
            "parserVersion": "TSql100Parser",
            "diagnostics": [],
            "nodes": [{
                "id": "n1",
                "kind": "decision",
                "title": "Condición IF",
                "lineStart": 1,
                "lineEnd": 1,
                "snippet": "IF 1 = 1",
                "isSynthetic": false
            }],
            "edges": [{
                "id": "e1",
                "source": "n1",
                "target": "n2",
                "label": "Sí",
                "kind": "branch"
            }],
            "dependencies": [],
            "notes": [],
            "isFlowComplete": true
        });

        let response: AnalyzeResponse =
            serde_json::from_value(payload).expect("v0.2 response should deserialize");
        assert!(response.is_flow_complete);
        assert!(!response.nodes[0].is_synthetic);
        assert_eq!(response.edges[0].kind, "branch");
    }

    #[test]
    fn parser_failure_never_echoes_the_response_body_to_client() {
        let body = "password=secret-sql CREATE PROCEDURE dbo.leak AS SELECT 1";
        let error = parser_failure(format!("http 500: {body}"));
        assert_eq!(error.code(), "PARSER_UNAVAILABLE");
        assert!(!error.public_message().contains("secret-sql"));
        assert!(!error.to_string().contains(body));
        assert!(!error.log_detail().contains("secret-sql"));
    }

    #[test]
    fn parser_response_deserializes_static_data_lineage() {
        let payload = serde_json::json!({
            "isValid": true,
            "parserVersion": "TSql100Parser",
            "diagnostics": [],
            "nodes": [],
            "edges": [],
            "dependencies": [{
                "name": "audit.ProcessBatch",
                "kind": "procedure",
                "line": 12,
                "schemaName": "audit",
                "objectName": "ProcessBatch"
            }],
            "notes": [],
            "isFlowComplete": true,
            "lineage": {
                "nodes": [{ "id": "data:dbo.source", "name": "dbo.Source", "kind": "source", "line": 4 }],
                "edges": [{ "id": "e1", "source": "data:dbo.source", "target": "data:dbo.target", "operation": "INSERT", "line": 4, "confidence": "ast" }],
                "notes": [],
                "isComplete": true
            }
        });

        let response: AnalyzeResponse =
            serde_json::from_value(payload).expect("v0.3 response should deserialize");
        assert_eq!(
            response.dependencies[0].schema_name.as_deref(),
            Some("audit")
        );
        assert_eq!(response.lineage.edges[0].operation, "INSERT");
        assert!(response.lineage.is_complete);
    }

    #[test]
    fn parser_flow_response_defaults_new_fields_for_older_parser() {
        let payload = serde_json::json!({
            "isValid": true,
            "parserVersion": "TSql100Parser",
            "diagnostics": [],
            "nodes": [{
                "id": "n1",
                "kind": "statement",
                "title": "SELECT",
                "lineStart": 1,
                "lineEnd": 1,
                "snippet": "SELECT 1"
            }],
            "edges": [{
                "id": "e1",
                "source": "n1",
                "target": "n2"
            }],
            "dependencies": [],
            "notes": []
        });

        let response: AnalyzeResponse =
            serde_json::from_value(payload).expect("older response should remain compatible");
        assert!(!response.is_flow_complete);
        assert!(!response.nodes[0].is_synthetic);
        assert_eq!(response.edges[0].kind, "normal");
        assert!(response.quality_findings.is_empty());
    }

    #[test]
    fn parser_response_deserializes_quality_findings() {
        let payload = serde_json::json!({
            "isValid": true,
            "parserVersion": "TSql150Parser",
            "diagnostics": [],
            "nodes": [],
            "edges": [],
            "dependencies": [],
            "notes": [],
            "isFlowComplete": true,
            "qualityFindings": [{
                "code": "SQL001",
                "severity": "warning",
                "category": "estilo",
                "message": "Evita SELECT *",
                "line": 3,
                "column": 8
            }]
        });

        let response: AnalyzeResponse =
            serde_json::from_value(payload).expect("quality findings should deserialize");
        assert_eq!(response.quality_findings.len(), 1);
        assert_eq!(response.quality_findings[0].code, "SQL001");
        assert_eq!(response.quality_findings[0].line, 3);
        assert_eq!(response.quality_findings[0].column, 8);
    }
}
