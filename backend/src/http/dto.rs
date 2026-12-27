use secrecy::SecretString;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlConnectionRequest {
    pub host: String,
    pub port: u16,
    pub database: String,
    pub username: String,
    /// Kept as a secret from deserialization so it is zeroized on drop and never logged.
    pub password: SecretString,
    #[serde(default)]
    pub trust_server_certificate: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchObjectsRequest {
    #[serde(flatten)]
    pub connection: SqlConnectionRequest,
    #[serde(default)]
    pub search: String,
    #[serde(default = "default_object_type")]
    pub object_type: String,
    pub take: Option<i32>,
}

fn default_object_type() -> String {
    "all".to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchDefinitionsRequest {
    #[serde(flatten)]
    pub connection: SqlConnectionRequest,
    #[serde(default)]
    pub query: String,
    #[serde(default = "default_object_type")]
    pub object_type: String,
    pub take: Option<i32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GetObjectRequest {
    #[serde(flatten)]
    pub connection: SqlConnectionRequest,
    pub schema_name: String,
    pub object_name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResponse {
    pub connected: bool,
    pub server_name: String,
    pub database_name: String,
    pub product_version: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlObjectSummary {
    pub schema_name: String,
    pub object_name: String,
    pub object_type: String,
    pub type_description: String,
    pub is_encrypted: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlDefinitionMatch {
    pub schema_name: String,
    pub object_name: String,
    pub object_type: String,
    pub type_description: String,
    pub is_encrypted: bool,
    pub match_count: usize,
    pub first_match_line: usize,
    pub first_match_column: usize,
    pub snippet: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlObjectDefinition {
    pub schema_name: String,
    pub object_name: String,
    pub object_type: String,
    pub type_description: String,
    pub is_encrypted: bool,
    pub definition: String,
    pub modify_date: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub code: String,
    pub message: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyzeRequest {
    pub sql: String,
    #[serde(default = "default_compatibility_level")]
    pub compatibility_level: u16,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExploreDependenciesRequest {
    #[serde(flatten)]
    pub connection: SqlConnectionRequest,
    pub schema_name: String,
    pub object_name: String,
    pub max_depth: Option<usize>,
    pub max_nodes: Option<usize>,
    pub compatibility_level: Option<u16>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpactAnalysisRequest {
    #[serde(flatten)]
    pub connection: SqlConnectionRequest,
    pub schema_name: String,
    pub object_name: String,
    pub max_depth: Option<usize>,
    pub max_nodes: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyGraphNode {
    pub id: String,
    pub name: String,
    pub schema_name: Option<String>,
    pub object_name: String,
    pub object_type: Option<String>,
    pub kind: String,
    pub depth: usize,
    pub status: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyGraphEdge {
    pub id: String,
    pub source: String,
    pub target: String,
    pub kind: String,
    pub line: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyGraphResponse {
    pub root_id: String,
    pub nodes: Vec<DependencyGraphNode>,
    pub edges: Vec<DependencyGraphEdge>,
    pub max_depth: usize,
    pub truncated: bool,
    pub is_partial: bool,
    pub notes: Vec<String>,
}

fn default_compatibility_level() -> u16 {
    100
}

#[cfg(test)]
mod tests {
    use super::{
        AnalyzeRequest, DependencyGraphResponse, ExploreDependenciesRequest, ImpactAnalysisRequest,
        SearchDefinitionsRequest, SearchObjectsRequest, SqlDefinitionMatch, SqlObjectSummary,
    };

    #[test]
    fn search_request_flattens_connection_fields() {
        let request: SearchObjectsRequest = serde_json::from_value(serde_json::json!({
            "host": "sql.internal",
            "port": 1433,
            "database": "ERP",
            "username": "reader",
            "password": "not-a-real-secret",
            "search": "sp_ventas",
            "objectType": "procedure",
            "take": 25
        }))
        .expect("valid search request");

        assert_eq!(request.connection.host, "sql.internal");
        assert_eq!(request.connection.database, "ERP");
        assert_eq!(request.search, "sp_ventas");
        assert_eq!(request.object_type, "procedure");
        assert_eq!(request.take, Some(25));
    }

    #[test]
    fn definition_search_request_flattens_connection_and_defaults_type() {
        let request: SearchDefinitionsRequest = serde_json::from_value(serde_json::json!({
            "host": "sql.internal",
            "port": 1433,
            "database": "ERP",
            "username": "reader",
            "password": "not-a-real-secret",
            "query": "OPENJSON",
            "take": 20
        }))
        .expect("valid definition search request");

        assert_eq!(request.connection.database, "ERP");
        assert_eq!(request.query, "OPENJSON");
        assert_eq!(request.object_type, "all");
        assert_eq!(request.take, Some(20));
    }

    #[test]
    fn definition_match_serializes_camel_case_position() {
        let matched = SqlDefinitionMatch {
            schema_name: "dbo".into(),
            object_name: "sp_Test".into(),
            object_type: "P".into(),
            type_description: "SQL_STORED_PROCEDURE".into(),
            is_encrypted: false,
            match_count: 2,
            first_match_line: 7,
            first_match_column: 12,
            snippet: "SELECT * FROM OPENJSON(@json)".into(),
        };
        let value = serde_json::to_value(matched).expect("serializable match");
        assert_eq!(value["firstMatchLine"], 7);
        assert_eq!(value["firstMatchColumn"], 12);
        assert_eq!(value["matchCount"], 2);
    }

    #[test]
    fn analyze_request_defaults_to_sql_server_2008_grammar() {
        let request: AnalyzeRequest =
            serde_json::from_value(serde_json::json!({ "sql": "SELECT 1;" }))
                .expect("valid analyze request");
        assert_eq!(request.compatibility_level, 100);
    }

    #[test]
    fn dependency_graph_request_accepts_connection_and_bounded_options() {
        let request: ExploreDependenciesRequest = serde_json::from_value(serde_json::json!({
            "host": "sql.internal",
            "port": 1433,
            "database": "ERP",
            "username": "reader",
            "password": "secret",
            "schemaName": "dbo",
            "objectName": "sp_Root",
            "maxDepth": 4,
            "maxNodes": 90,
            "compatibilityLevel": 100
        }))
        .expect("valid dependency graph request");
        assert_eq!(request.schema_name, "dbo");
        assert_eq!(request.object_name, "sp_Root");
        assert_eq!(request.max_depth, Some(4));
        assert_eq!(request.max_nodes, Some(90));
    }

    #[test]
    fn impact_request_accepts_connection_and_bounded_options() {
        let request: ImpactAnalysisRequest = serde_json::from_value(serde_json::json!({
            "host": "sql.internal",
            "port": 1433,
            "database": "ERP",
            "username": "reader",
            "password": "secret",
            "schemaName": "dbo",
            "objectName": "sp_Base",
            "maxDepth": 2,
            "maxNodes": 40
        }))
        .expect("valid impact request");
        assert_eq!(request.schema_name, "dbo");
        assert_eq!(request.object_name, "sp_Base");
        assert_eq!(request.max_depth, Some(2));
        assert_eq!(request.max_nodes, Some(40));
    }

    #[test]
    fn object_summary_exposes_encryption_flag_in_camel_case() {
        let summary = SqlObjectSummary {
            schema_name: "dbo".into(),
            object_name: "sp_Secreto".into(),
            object_type: "P".into(),
            type_description: "SQL_STORED_PROCEDURE".into(),
            is_encrypted: true,
        };
        let value = serde_json::to_value(summary).expect("serializable summary");
        assert_eq!(value["isEncrypted"], true);
        assert_eq!(value["schemaName"], "dbo");
    }

    #[test]
    fn dependency_graph_exposes_partial_flag() {
        let response = DependencyGraphResponse {
            root_id: "object:dbo.sp_secreto".into(),
            nodes: vec![],
            edges: vec![],
            max_depth: 1,
            truncated: false,
            is_partial: true,
            notes: vec![],
        };
        let value = serde_json::to_value(response).expect("serializable graph");
        assert_eq!(value["isPartial"], true);
    }
}
