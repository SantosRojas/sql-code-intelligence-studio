use std::collections::{HashSet, VecDeque};

use crate::{
    application::error::AppError,
    http::dto::{
        DependencyGraphEdge, DependencyGraphNode, DependencyGraphResponse, ImpactAnalysisRequest,
        SqlObjectDefinition,
    },
    infrastructure::sqlserver::{self, SqlReferencingObject, require_identifier},
};

const DEFAULT_MAX_DEPTH: usize = 3;
const HARD_MAX_DEPTH: usize = 6;
const DEFAULT_MAX_NODES: usize = 60;
const HARD_MAX_NODES: usize = 150;
const MAX_EDGES_FACTOR: usize = 4;

/// Builds a reverse dependency graph: every node is an object that references the
/// target directly or transitively through SQL Server metadata. Edges point from
/// the referencing (impacted) object to the referenced object.
pub async fn analyze(
    request: &ImpactAnalysisRequest,
    allowed_hosts: &[String],
) -> Result<DependencyGraphResponse, AppError> {
    let schema = require_identifier(
        &request.schema_name,
        "El esquema y el nombre del objeto objetivo son obligatorios.",
    )?;
    let name = require_identifier(
        &request.object_name,
        "El esquema y el nombre del objeto objetivo son obligatorios.",
    )?;
    let max_depth = request
        .max_depth
        .unwrap_or(DEFAULT_MAX_DEPTH)
        .min(HARD_MAX_DEPTH);
    let max_nodes = request
        .max_nodes
        .unwrap_or(DEFAULT_MAX_NODES)
        .clamp(1, HARD_MAX_NODES);
    let max_edges = max_nodes.saturating_mul(MAX_EDGES_FACTOR);

    let mut reader = sqlserver::open_metadata_reader(&request.connection, allowed_hosts).await?;
    let root = reader
        .resolve_object(Some(&schema), &name)
        .await?
        .ok_or_else(|| {
            AppError::not_found(
                "OBJECT_NOT_FOUND",
                "No se encontró el objeto objetivo en la base de datos seleccionada.",
            )
        })?;

    let root_id = object_id(&root.schema_name, &root.object_name);
    let mut nodes = vec![make_root_node(&root)];
    let mut node_ids = HashSet::from([root_id.clone()]);
    let mut edges: Vec<DependencyGraphEdge> = Vec::new();
    let mut edge_ids = HashSet::new();
    let mut notes = Vec::new();
    let mut queue = VecDeque::from([(
        root_id.clone(),
        root.schema_name.clone(),
        root.object_name.clone(),
        0usize,
    )]);
    let mut truncated = false;
    let mut has_encrypted = false;
    let mut found_any = false;

    while let Some((referenced_id, schema_name, object_name, depth)) = queue.pop_front() {
        if depth >= max_depth || truncated {
            continue;
        }
        let referencing_objects = reader
            .list_referencing_objects(&schema_name, &object_name, max_nodes)
            .await?;
        if !referencing_objects.is_empty() {
            found_any = true;
        }
        for referencing in referencing_objects {
            let caller_id = object_id(&referencing.schema_name, &referencing.object_name);
            let edge_id = format!("{caller_id}->{referenced_id}:metadata:0");
            if edges.len() >= max_edges {
                truncated = true;
                break;
            }
            if edge_ids.insert(edge_id.clone()) {
                edges.push(DependencyGraphEdge {
                    id: edge_id,
                    source: caller_id.clone(),
                    target: referenced_id.clone(),
                    kind: "metadata".into(),
                    line: 0,
                });
            }
            if !node_ids.insert(caller_id.clone()) {
                continue;
            }
            if nodes.len() >= max_nodes {
                truncated = true;
                break;
            }
            if referencing.is_encrypted {
                has_encrypted = true;
                notes.push(format!(
                    "{} está cifrado con WITH ENCRYPTION; su impacto se obtuvo solo de metadatos.",
                    qualified_name(&referencing.schema_name, &referencing.object_name)
                ));
            }
            nodes.push(make_referencing_node(&referencing, depth + 1));
            if depth + 1 < max_depth {
                queue.push_back((
                    caller_id,
                    referencing.schema_name,
                    referencing.object_name,
                    depth + 1,
                ));
            }
        }
    }

    if max_depth == 0 {
        notes.push("La profundidad configurada es 0; solo se muestra el objeto objetivo.".into());
    } else if !found_any {
        notes.push("SQL Server no devolvió objetos que referencien al objetivo.".into());
    }
    if truncated {
        notes.push(format!(
            "Se alcanzó el límite de {max_nodes} nodos o de aristas del grafo de impacto."
        ));
    }
    notes.push(
        "El impacto inverso usa sys.sql_expression_dependencies. SQL dinámico, referencias entre bases o servidores y permisos insuficientes pueden omitir objetos afectados."
            .into(),
    );
    notes.sort();
    notes.dedup();

    Ok(DependencyGraphResponse {
        root_id,
        nodes,
        edges,
        max_depth,
        truncated,
        is_partial: has_encrypted,
        notes,
    })
}

fn make_root_node(object: &SqlObjectDefinition) -> DependencyGraphNode {
    DependencyGraphNode {
        id: object_id(&object.schema_name, &object.object_name),
        name: qualified_name(&object.schema_name, &object.object_name),
        schema_name: Some(object.schema_name.clone()),
        object_name: object.object_name.clone(),
        object_type: Some(object.type_description.clone()),
        kind: object_kind_for_type(&object.object_type).into(),
        depth: 0,
        status: "root".into(),
    }
}

fn make_referencing_node(object: &SqlReferencingObject, depth: usize) -> DependencyGraphNode {
    DependencyGraphNode {
        id: object_id(&object.schema_name, &object.object_name),
        name: qualified_name(&object.schema_name, &object.object_name),
        schema_name: Some(object.schema_name.clone()),
        object_name: object.object_name.clone(),
        object_type: Some(object.type_description.clone()),
        kind: object_kind_for_type(&object.object_type).into(),
        depth,
        status: if object.is_encrypted {
            "encrypted".into()
        } else {
            "resolved".into()
        },
    }
}

fn object_kind_for_type(object_type: &str) -> &'static str {
    match object_type {
        "P" => "procedure",
        "V" => "view",
        "FN" | "IF" | "TF" => "function",
        "U" => "table",
        "SN" => "synonym",
        _ => "object",
    }
}

fn object_id(schema: &str, object: &str) -> String {
    format!("object:{}.{}", schema, object).to_lowercase()
}

fn qualified_name(schema: &str, object: &str) -> String {
    format!("{schema}.{object}")
}

#[cfg(test)]
mod tests {
    use super::{object_id, object_kind_for_type, qualified_name};

    #[test]
    fn maps_sql_object_types_to_graph_kinds() {
        assert_eq!(object_kind_for_type("P"), "procedure");
        assert_eq!(object_kind_for_type("V"), "view");
        assert_eq!(object_kind_for_type("FN"), "function");
        assert_eq!(object_kind_for_type("IF"), "function");
        assert_eq!(object_kind_for_type("TF"), "function");
        assert_eq!(object_kind_for_type("U"), "table");
        assert_eq!(object_kind_for_type("SN"), "synonym");
        assert_eq!(object_kind_for_type("X"), "object");
    }

    #[test]
    fn builds_case_insensitive_ids_and_qualified_names() {
        assert_eq!(object_id("dbo", "sp_Ventas"), "object:dbo.sp_ventas");
        assert_eq!(qualified_name("dbo", "sp_Ventas"), "dbo.sp_Ventas");
    }
}
