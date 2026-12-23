use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlConnectionRequest {
    pub host: String,
    pub port: u16,
    pub database: String,
    pub username: String,
    pub password: String,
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
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlObjectDefinition {
    pub schema_name: String,
    pub object_name: String,
    pub object_type: String,
    pub type_description: String,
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
    pub notes: Vec<String>,
}

fn default_compatibility_level() -> u16 {
    100
}

#[cfg(test)]
mod tests {
    use super::{AnalyzeRequest, ExploreDependenciesRequest, SearchObjectsRequest};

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
}
