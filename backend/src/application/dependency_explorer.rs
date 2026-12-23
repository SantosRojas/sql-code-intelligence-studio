use std::collections::{HashMap, HashSet, VecDeque};

use tokio::task::JoinSet;

use crate::{
    application::error::AppError,
    http::dto::{
        DependencyGraphEdge, DependencyGraphNode, DependencyGraphResponse,
        ExploreDependenciesRequest, SqlObjectDefinition,
    },
    infrastructure::{
        parser_client::{AnalyzeResponse, ParserClient},
        sqlserver::{self, require_identifier},
    },
    observability::RequestContext,
};

const DEFAULT_MAX_DEPTH: usize = 3;
const HARD_MAX_DEPTH: usize = 6;
const DEFAULT_MAX_NODES: usize = 60;
const HARD_MAX_NODES: usize = 150;
/// Bounded concurrency for parallel parser HTTP requests within each BFS frontier.
/// Keeps SQL Server metadata reads on a single TDS session while reducing parser latency.
const MAX_CONCURRENT_PARSER_CALLS: usize = 4;

pub async fn explore(
    request: &ExploreDependenciesRequest,
    allowed_hosts: &[String],
    parser: &ParserClient,
    ctx: Option<&RequestContext>,
) -> Result<DependencyGraphResponse, AppError> {
    let schema = require_identifier(
        &request.schema_name,
        "El esquema y el nombre del objeto raíz son obligatorios.",
    )?;
    let name = require_identifier(
        &request.object_name,
        "El esquema y el nombre del objeto raíz son obligatorios.",
    )?;

    let max_depth = request
        .max_depth
        .unwrap_or(DEFAULT_MAX_DEPTH)
        .min(HARD_MAX_DEPTH);
    let max_nodes = request
        .max_nodes
        .unwrap_or(DEFAULT_MAX_NODES)
        .clamp(1, HARD_MAX_NODES);
    let compatibility_level = request.compatibility_level.unwrap_or(100);
    if !matches!(
        compatibility_level,
        100 | 110 | 120 | 130 | 140 | 150 | 160 | 170 | 180
    ) {
        return Err(AppError::invalid(
            "UNSUPPORTED_COMPATIBILITY_LEVEL",
            "Selecciona un nivel T-SQL entre 100 y 180.",
        ));
    }

    let mut reader = sqlserver::open_metadata_reader(&request.connection, allowed_hosts).await?;
    let root = reader
        .resolve_object(Some(&schema), &name)
        .await?
        .ok_or_else(|| {
            AppError::not_found(
                "OBJECT_NOT_FOUND",
                "No se encontró el objeto raíz en la base de datos seleccionada.",
            )
        })?;
    if root.definition.trim().is_empty() {
        return Err(AppError::unprocessable(
            "DEFINITION_UNAVAILABLE",
            "El objeto raíz no tiene una definición T-SQL disponible. Verifica VIEW DEFINITION y que no esté cifrado.",
        ));
    }

    let root_id = object_id(&root.schema_name, &root.object_name);
    let root_node = make_node(&root, 0, "root");
    let mut nodes = vec![root_node];
    let mut node_ids = HashSet::from([root_id.clone()]);
    let mut aliases = HashMap::from([(
        reference_key(Some(&root.schema_name), &root.object_name),
        root_id.clone(),
    )]);
    let mut edges = Vec::new();
    let mut edge_ids = HashSet::new();
    let mut notes = Vec::new();
    let mut scanned = HashSet::new();
    let mut queue = VecDeque::from([(root_id.clone(), root, 0usize)]);
    let mut truncated = false;

    while !queue.is_empty() && !truncated {
        // Drain a bounded batch from the BFS frontier for concurrent parser analysis.
        let mut batch: Vec<(String, SqlObjectDefinition, usize)> = Vec::new();
        while batch.len() < MAX_CONCURRENT_PARSER_CALLS {
            let Some((source_id, object, depth)) = queue.pop_front() else {
                break;
            };
            if depth >= max_depth {
                continue;
            }
            let scan_key = object_id(&object.schema_name, &object.object_name);
            if !scanned.insert(scan_key) {
                continue;
            }
            batch.push((source_id, object, depth));
        }

        if batch.is_empty() {
            break;
        }

        let analyses = analyze_batch(&batch, parser, compatibility_level, ctx).await?;

        for ((source_id, object, depth), analysis) in batch.into_iter().zip(analyses) {
            if !analysis.is_valid {
                notes.push(format!(
                    "{} contiene errores de análisis; algunas dependencias pueden no haberse identificado.",
                    qualified_name(&object.schema_name, &object.object_name)
                ));
            }
            notes.extend(
                analysis
                    .lineage
                    .notes
                    .iter()
                    .filter(|note| note.contains("SQL dinámico") || note.contains("linaje"))
                    .cloned(),
            );

            for dependency in analysis.dependencies {
                if !matches!(
                    dependency.kind.as_str(),
                    "procedure" | "function" | "table-or-view"
                ) {
                    continue;
                }

                if dependency.object_name.as_deref().is_some_and(|dep_name| {
                    matches!(
                        dep_name.to_ascii_lowercase().as_str(),
                        "sp_executesql" | "sp_prepexec" | "sp_prepare" | "sp_execute"
                    )
                }) {
                    notes.push(format!(
                        "La llamada {} puede ejecutar SQL dinámico; no se puede expandir su contenido como dependencia estática.",
                        dependency.name
                    ));
                    continue;
                }

                let dependency_name = dependency
                    .object_name
                    .as_deref()
                    .filter(|value| !value.trim().is_empty())
                    .or_else(|| dependency.name.rsplit('.').next())
                    .unwrap_or_default()
                    .trim();
                if dependency_name.is_empty() {
                    continue;
                }

                let dependency_schema = dependency
                    .schema_name
                    .as_deref()
                    .filter(|value| !value.is_empty());
                let requested_key = reference_key(dependency_schema, dependency_name);
                let is_external = dependency.database_name.as_deref().is_some_and(|database| {
                    !database.eq_ignore_ascii_case(&request.connection.database)
                }) || dependency.server_name.is_some();

                let target_id = if is_external {
                    let external_server = dependency
                        .server_name
                        .as_deref()
                        .unwrap_or("current-server")
                        .to_ascii_lowercase();
                    let external_database = dependency
                        .database_name
                        .as_deref()
                        .unwrap_or("local")
                        .to_ascii_lowercase();
                    let external_id =
                        format!("external:{external_server}:{external_database}:{requested_key}");
                    if node_ids.insert(external_id.clone()) {
                        if nodes.len() >= max_nodes {
                            truncated = true;
                            break;
                        }
                        let label = dependency.name.clone();
                        nodes.push(DependencyGraphNode {
                            id: external_id.clone(),
                            name: label,
                            schema_name: dependency.schema_name.clone(),
                            object_name: dependency_name.to_string(),
                            object_type: None,
                            kind: dependency.kind.clone(),
                            depth: depth + 1,
                            status: "external".into(),
                        });
                    }
                    notes.push(format!(
                        "La dependencia {} está en otra base de datos o servidor y no se recorrió.",
                        dependency.name
                    ));
                    external_id
                } else if let Some(existing_id) = aliases.get(&requested_key) {
                    existing_id.clone()
                } else {
                    if nodes.len() >= max_nodes {
                        truncated = true;
                        break;
                    }

                    let resolved = reader
                        .resolve_object(dependency_schema, dependency_name)
                        .await?;
                    let (id, node, definition, is_synonym) = match resolved {
                        Some(resolved_object) => {
                            let is_terminal =
                                matches!(resolved_object.object_type.as_str(), "U" | "SN");
                            let has_definition = !resolved_object.definition.trim().is_empty();
                            let id = object_id(
                                &resolved_object.schema_name,
                                &resolved_object.object_name,
                            );
                            let status = if is_terminal {
                                "leaf"
                            } else if has_definition {
                                "resolved"
                            } else {
                                "unresolved"
                            };
                            let node = make_node(&resolved_object, depth + 1, status);
                            let definition = has_definition.then_some(resolved_object.clone());
                            (id, node, definition, resolved_object.object_type == "SN")
                        }
                        None => {
                            let id = format!("unresolved:{requested_key}");
                            let node = DependencyGraphNode {
                                id: id.clone(),
                                name: dependency.name.clone(),
                                schema_name: dependency.schema_name.clone(),
                                object_name: dependency_name.to_string(),
                                object_type: None,
                                kind: dependency.kind.clone(),
                                depth: depth + 1,
                                status: "unresolved".into(),
                            };
                            (id, node, None, false)
                        }
                    };

                    if is_synonym {
                        notes.push(format!(
                            "La dependencia {} es un sinónimo SQL. Se muestra como hoja; su destino base no se expande en esta versión.",
                            dependency.name
                        ));
                    }

                    aliases.insert(requested_key, id.clone());
                    if node_ids.insert(id.clone()) {
                        nodes.push(node);
                    }
                    if let Some(resolved_object) = definition {
                        let actual_key = reference_key(
                            Some(&resolved_object.schema_name),
                            &resolved_object.object_name,
                        );
                        aliases.insert(actual_key, id.clone());
                        if depth + 1 < max_depth {
                            queue.push_back((id.clone(), resolved_object, depth + 1));
                        }
                    } else if nodes
                        .last()
                        .is_some_and(|item| item.id == id && item.status == "unresolved")
                    {
                        notes.push(format!(
                            "La dependencia {} no se pudo expandir: no se resolvió en la base actual o su definición no está disponible (VIEW DEFINITION/WITH ENCRYPTION).",
                            dependency.name
                        ));
                    }
                    id
                };

                let edge_id = format!(
                    "{source_id}->{target_id}:{}:{}",
                    dependency.kind, dependency.line
                );
                if edge_ids.insert(edge_id.clone()) {
                    edges.push(DependencyGraphEdge {
                        id: edge_id,
                        source: source_id.clone(),
                        target: target_id,
                        kind: dependency.kind,
                        line: dependency.line,
                    });
                }
            }

            if truncated {
                break;
            }
        }
    }

    if truncated {
        notes.push(format!(
            "Se alcanzó el límite de {max_nodes} nodos. Aumenta el límite solo si necesitas explorar un grafo mayor."
        ));
    }
    if max_depth == 0 {
        notes.push("La profundidad configurada es 0; solo se muestra el objeto raíz.".into());
    }
    notes.push("El grafo representa referencias estáticas del AST. SQL dinámico, sinónimos, referencias construidas en ejecución y permisos insuficientes pueden ocultar dependencias.".into());
    notes.sort();
    notes.dedup();

    Ok(DependencyGraphResponse {
        root_id,
        nodes,
        edges,
        max_depth,
        truncated,
        notes,
    })
}

/// Runs parser calls for a bounded frontier batch concurrently while preserving input order.
async fn analyze_batch(
    batch: &[(String, SqlObjectDefinition, usize)],
    parser: &ParserClient,
    compatibility_level: u16,
    ctx: Option<&RequestContext>,
) -> Result<Vec<AnalyzeResponse>, AppError> {
    if batch.len() == 1 {
        let single = parser
            .analyze_with_context(
                &batch[0].1.definition,
                compatibility_level,
                ctx.map(|c| c.request_id.as_str()),
                ctx.and_then(|c| c.traceparent.as_deref()),
            )
            .await?;
        return Ok(vec![single]);
    }

    let request_id = ctx.map(|c| c.request_id.clone());
    let traceparent = ctx.and_then(|c| c.traceparent.clone());
    let mut join_set: JoinSet<(usize, Result<AnalyzeResponse, AppError>)> = JoinSet::new();

    for (index, (_, object, _)) in batch.iter().enumerate() {
        let parser_clone = parser.clone();
        let sql = object.definition.clone();
        let req_id = request_id.clone();
        let tp = traceparent.clone();
        join_set.spawn(async move {
            let result = parser_clone
                .analyze_with_context(&sql, compatibility_level, req_id.as_deref(), tp.as_deref())
                .await;
            (index, result)
        });
    }

    let mut ordered: Vec<Option<AnalyzeResponse>> = (0..batch.len()).map(|_| None).collect();
    while let Some(joined) = join_set.join_next().await {
        let (index, result) = joined.map_err(|error| {
            AppError::upstream(
                "PARSER_UNAVAILABLE",
                "No fue posible analizar el código SQL.",
                error,
            )
        })?;
        ordered[index] = Some(result?);
    }

    ordered
        .into_iter()
        .map(|slot| {
            slot.ok_or_else(|| {
                AppError::upstream(
                    "PARSER_UNAVAILABLE",
                    "No fue posible analizar el código SQL.",
                    "missing parser batch result",
                )
            })
        })
        .collect()
}

fn make_node(object: &SqlObjectDefinition, depth: usize, status: &str) -> DependencyGraphNode {
    let kind = match object.object_type.as_str() {
        "P" => "procedure",
        "V" => "view",
        "FN" | "IF" | "TF" => "function",
        "U" => "table",
        "SN" => "synonym",
        _ => "object",
    };
    DependencyGraphNode {
        id: object_id(&object.schema_name, &object.object_name),
        name: qualified_name(&object.schema_name, &object.object_name),
        schema_name: Some(object.schema_name.clone()),
        object_name: object.object_name.clone(),
        object_type: Some(object.type_description.clone()),
        kind: kind.into(),
        depth,
        status: status.into(),
    }
}

fn object_id(schema: &str, object: &str) -> String {
    format!("object:{}", reference_key(Some(schema), object))
}

fn reference_key(schema: Option<&str>, object: &str) -> String {
    match schema.filter(|value| !value.is_empty()) {
        Some(schema) => format!("{schema}.{object}").to_lowercase(),
        None => object.to_lowercase(),
    }
}

fn qualified_name(schema: &str, object: &str) -> String {
    format!("{schema}.{object}")
}

#[cfg(test)]
mod tests {
    use super::{object_id, reference_key};

    #[test]
    fn object_keys_are_case_insensitive_and_schema_aware() {
        assert_eq!(reference_key(Some("dbo"), "Sales"), "dbo.sales");
        assert_eq!(object_id("dbo", "Sales"), "object:dbo.sales");
        assert_ne!(
            reference_key(Some("dbo"), "Sales"),
            reference_key(Some("audit"), "Sales")
        );
    }
}
