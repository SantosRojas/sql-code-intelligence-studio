use std::collections::{HashMap, HashSet, VecDeque};

use tokio::task::JoinSet;

use crate::{
    application::error::AppError,
    http::dto::{
        DependencyGraphEdge, DependencyGraphNode, DependencyGraphResponse,
        ExploreDependenciesRequest, SqlObjectDefinition,
    },
    infrastructure::{
        parser_client::{AnalyzeResponse, Dependency, ParserClient},
        sqlserver::{self, require_identifier},
    },
    observability::RequestContext,
};

/// Hard wall-clock limit for one recursive exploration request.
pub const EXPLORATION_TIMEOUT_SECONDS: u64 = 90;

const DEFAULT_MAX_DEPTH: usize = 3;
const HARD_MAX_DEPTH: usize = 6;
const DEFAULT_MAX_NODES: usize = 60;
const HARD_MAX_NODES: usize = 150;
/// Bounded concurrency for parallel parser HTTP requests within each BFS frontier.
/// Keeps SQL Server metadata reads on a single TDS session while reducing parser latency.
const MAX_CONCURRENT_PARSER_CALLS: usize = 4;
/// Max object references resolved in one SQL batch (2 parameters per reference).
const RESOLVE_BATCH_SIZE: usize = 200;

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
        if root.is_encrypted {
            return explore_encrypted_root(
                &mut reader,
                &root,
                &request.connection.database,
                max_depth,
                max_nodes,
            )
            .await;
        }
        return Err(AppError::unprocessable(
            "DEFINITION_UNAVAILABLE",
            "El objeto raíz no tiene una definición T-SQL disponible. Verifica el permiso VIEW DEFINITION.",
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
    let mut has_encrypted = false;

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

        // Prefetch metadata for every new local dependency in this frontier batch with
        // batched queries instead of one TDS round-trip per dependency.
        let mut prefetch_targets: Vec<(Option<String>, String)> = Vec::new();
        let mut prefetch_seen = HashSet::new();
        for analysis in &analyses {
            for dependency in &analysis.dependencies {
                if !matches!(
                    dependency.kind.as_str(),
                    "procedure" | "function" | "table-or-view"
                ) || is_dynamic_dependency(dependency)
                {
                    continue;
                }
                let Some((schema, dependency_name)) = dependency_target(dependency) else {
                    continue;
                };
                let is_external = dependency.database_name.as_deref().is_some_and(|database| {
                    !database.eq_ignore_ascii_case(&request.connection.database)
                }) || dependency.server_name.is_some();
                if is_external {
                    continue;
                }
                let key = reference_key(schema.as_deref(), &dependency_name);
                if aliases.contains_key(&key) || !prefetch_seen.insert(key) {
                    continue;
                }
                prefetch_targets.push((schema, dependency_name));
            }
        }
        let mut prefetched = prefetch_resolved_objects(&mut reader, &prefetch_targets).await?;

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

                if is_dynamic_dependency(&dependency) {
                    notes.push(format!(
                        "La llamada {} puede ejecutar SQL dinámico; no se puede expandir su contenido como dependencia estática.",
                        dependency.name
                    ));
                    continue;
                }

                let Some((dependency_schema, dependency_name)) = dependency_target(&dependency)
                else {
                    continue;
                };
                let dependency_schema = dependency_schema.as_deref();
                let dependency_name = dependency_name.as_str();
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

                    let resolved = prefetched.remove(&requested_key);
                    let (id, node, definition, is_synonym) = match resolved {
                        Some(resolved_object) => {
                            let is_terminal =
                                matches!(resolved_object.object_type.as_str(), "U" | "SN");
                            let has_definition = !resolved_object.definition.trim().is_empty();
                            let id = object_id(
                                &resolved_object.schema_name,
                                &resolved_object.object_name,
                            );
                            let status = classify_node_status(
                                is_terminal,
                                has_definition,
                                resolved_object.is_encrypted,
                            );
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
                    let node_status = node.status.clone();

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
                    } else if node_status == "encrypted" {
                        has_encrypted = true;
                        notes.push(format!(
                            "La dependencia {} está cifrada con WITH ENCRYPTION; se muestra como hoja y no se expande.",
                            dependency.name
                        ));
                    } else if node_status == "unresolved" {
                        notes.push(format!(
                            "La dependencia {} no se pudo expandir: no se resolvió en la base actual o su definición no está disponible (VIEW DEFINITION).",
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
        is_partial: has_encrypted,
        notes,
    })
}

/// Builds a partial graph for an encrypted root using SQL Server metadata
/// instead of module text. Directions come from `sys.sql_expression_dependencies`;
/// source lines and recursive expansion are unavailable without a definition.
async fn explore_encrypted_root(
    reader: &mut sqlserver::SqlMetadataReader,
    root: &SqlObjectDefinition,
    current_database: &str,
    max_depth: usize,
    max_nodes: usize,
) -> Result<DependencyGraphResponse, AppError> {
    let root_id = object_id(&root.schema_name, &root.object_name);
    let mut nodes = vec![make_node(root, 0, "encrypted")];
    let mut node_ids = HashSet::from([root_id.clone()]);
    let mut aliases = HashMap::from([(
        reference_key(Some(&root.schema_name), &root.object_name),
        root_id.clone(),
    )]);
    let mut edges = Vec::new();
    let mut edge_ids = HashSet::new();
    let mut notes = vec![
        "El objeto raíz está cifrado con WITH ENCRYPTION; el grafo se construyó con metadatos de sys.sql_expression_dependencies y es parcial.".to_string(),
        "Las dependencias de metadatos no incluyen línea de origen, no se expanden recursivamente y pueden omitir referencias dinámicas.".to_string(),
    ];
    let mut truncated = false;

    let metadata_dependencies = if max_depth == 0 {
        Vec::new()
    } else {
        reader
            .list_expression_dependencies(&root.schema_name, &root.object_name, max_nodes)
            .await?
    };
    let mut prefetch_targets: Vec<(Option<String>, String)> = Vec::new();
    let mut prefetch_seen = HashSet::new();
    for dependency in &metadata_dependencies {
        let entity_name = dependency.entity_name.trim();
        if entity_name.is_empty()
            || is_external_metadata_dependency(
                dependency.server_name.as_deref(),
                dependency.database_name.as_deref(),
                current_database,
            )
        {
            continue;
        }
        let schema = dependency
            .schema_name
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let key = reference_key(schema, entity_name);
        if aliases.contains_key(&key) || !prefetch_seen.insert(key) {
            continue;
        }
        prefetch_targets.push((schema.map(str::to_owned), entity_name.to_string()));
    }
    let mut prefetched = prefetch_resolved_objects(reader, &prefetch_targets).await?;
    if max_depth == 0 {
        notes.push("La profundidad configurada es 0; solo se muestra el objeto raíz.".into());
    } else if metadata_dependencies.is_empty() {
        notes.push("SQL Server no devolvió dependencias de metadatos para el objeto raíz.".into());
    }

    for dependency in metadata_dependencies {
        if dependency.entity_name.trim().is_empty() {
            continue;
        }
        let dependency_name = dependency.entity_name.trim();
        let dependency_schema = dependency
            .schema_name
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let requested_key = reference_key(dependency_schema, dependency_name);
        let is_external = is_external_metadata_dependency(
            dependency.server_name.as_deref(),
            dependency.database_name.as_deref(),
            current_database,
        );

        let target_id = if is_external {
            let external_server = dependency
                .server_name
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or("current-server")
                .to_ascii_lowercase();
            let external_database = dependency
                .database_name
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or("local")
                .to_ascii_lowercase();
            let external_id =
                format!("external:{external_server}:{external_database}:{requested_key}");
            if node_ids.insert(external_id.clone()) {
                if nodes.len() >= max_nodes {
                    truncated = true;
                    break;
                }
                let label =
                    metadata_display_name(dependency.schema_name.as_deref(), dependency_name);
                nodes.push(DependencyGraphNode {
                    id: external_id.clone(),
                    name: label.clone(),
                    schema_name: dependency.schema_name.clone(),
                    object_name: dependency_name.to_string(),
                    object_type: None,
                    kind: "object".into(),
                    depth: 1,
                    status: "external".into(),
                });
                notes.push(format!(
                    "La dependencia {} está en otra base de datos o servidor y no se consultó.",
                    label
                ));
            }
            external_id
        } else if let Some(existing_id) = aliases.get(&requested_key) {
            existing_id.clone()
        } else {
            if nodes.len() >= max_nodes {
                truncated = true;
                break;
            }
            let resolved = prefetched.remove(&requested_key);
            let (id, node) = match resolved {
                Some(resolved_object) => {
                    let is_terminal = matches!(resolved_object.object_type.as_str(), "U" | "SN");
                    let has_definition = !resolved_object.definition.trim().is_empty();
                    let status = classify_node_status(
                        is_terminal,
                        has_definition,
                        resolved_object.is_encrypted,
                    );
                    let id = object_id(&resolved_object.schema_name, &resolved_object.object_name);
                    (id, make_node(&resolved_object, 1, status))
                }
                None => {
                    let id = format!("unresolved:{requested_key}");
                    let node = DependencyGraphNode {
                        id: id.clone(),
                        name: metadata_display_name(
                            dependency.schema_name.as_deref(),
                            dependency_name,
                        ),
                        schema_name: dependency.schema_name.clone(),
                        object_name: dependency_name.to_string(),
                        object_type: None,
                        kind: "object".into(),
                        depth: 1,
                        status: "unresolved".into(),
                    };
                    (id, node)
                }
            };
            match node.status.as_str() {
                "encrypted" => notes.push(format!(
                    "La dependencia {} también está cifrada; se muestra como hoja.",
                    node.name
                )),
                "unresolved" => notes.push(format!(
                    "La dependencia {} no se pudo resolver en la base actual o su definición no está disponible.",
                    dependency_name
                )),
                _ => {}
            }
            aliases.insert(requested_key, id.clone());
            if node_ids.insert(id.clone()) {
                nodes.push(node);
            }
            id
        };

        let edge_id = format!("{root_id}->{target_id}:metadata:0");
        if edge_ids.insert(edge_id.clone()) {
            edges.push(DependencyGraphEdge {
                id: edge_id,
                source: root_id.clone(),
                target: target_id,
                kind: "metadata".into(),
                line: 0,
            });
        }
    }

    if truncated {
        notes.push(format!(
            "Se alcanzó el límite de {max_nodes} nodos. Aumenta el límite solo si necesitas explorar un grafo mayor."
        ));
    }
    notes.sort();
    notes.dedup();

    Ok(DependencyGraphResponse {
        root_id,
        nodes,
        edges,
        max_depth,
        truncated,
        is_partial: true,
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

fn is_dynamic_dependency(dependency: &Dependency) -> bool {
    dependency.object_name.as_deref().is_some_and(|dep_name| {
        matches!(
            dep_name.to_ascii_lowercase().as_str(),
            "sp_executesql" | "sp_prepexec" | "sp_prepare" | "sp_execute"
        )
    })
}

fn dependency_target(dependency: &Dependency) -> Option<(Option<String>, String)> {
    let name = dependency
        .object_name
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| dependency.name.rsplit('.').next())
        .unwrap_or_default()
        .trim();
    if name.is_empty() {
        return None;
    }
    let schema = dependency
        .schema_name
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    Some((schema, name.to_owned()))
}

async fn prefetch_resolved_objects(
    reader: &mut sqlserver::SqlMetadataReader,
    targets: &[(Option<String>, String)],
) -> Result<HashMap<String, SqlObjectDefinition>, AppError> {
    let mut resolved = HashMap::new();
    for chunk in targets.chunks(RESOLVE_BATCH_SIZE) {
        resolved.extend(reader.resolve_objects(chunk).await?);
    }
    Ok(resolved)
}

fn classify_node_status(
    is_terminal: bool,
    has_definition: bool,
    is_encrypted: bool,
) -> &'static str {
    if is_terminal {
        "leaf"
    } else if has_definition {
        "resolved"
    } else if is_encrypted {
        "encrypted"
    } else {
        "unresolved"
    }
}

fn is_external_metadata_dependency(
    server_name: Option<&str>,
    database_name: Option<&str>,
    current_database: &str,
) -> bool {
    server_name.is_some_and(|server| !server.trim().is_empty())
        || database_name.is_some_and(|database| {
            !database.trim().is_empty() && !database.eq_ignore_ascii_case(current_database)
        })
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

fn metadata_display_name(schema: Option<&str>, object: &str) -> String {
    match schema.filter(|value| !value.trim().is_empty()) {
        Some(schema) => format!("{schema}.{object}"),
        None => object.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        classify_node_status, dependency_target, is_dynamic_dependency,
        is_external_metadata_dependency, metadata_display_name, object_id, reference_key,
    };
    use crate::infrastructure::parser_client::Dependency;

    fn dependency(schema_name: Option<&str>, object_name: Option<&str>, name: &str) -> Dependency {
        Dependency {
            name: name.into(),
            kind: "procedure".into(),
            line: 1,
            schema_name: schema_name.map(str::to_owned),
            object_name: object_name.map(str::to_owned),
            database_name: None,
            server_name: None,
        }
    }

    #[test]
    fn detects_dynamic_sql_helpers_and_normalizes_dependency_targets() {
        assert!(is_dynamic_dependency(&dependency(
            Some("sys"),
            Some("sp_executesql"),
            "sys.sp_executesql"
        )));
        assert!(!is_dynamic_dependency(&dependency(
            Some("dbo"),
            Some("sp_ventas"),
            "dbo.sp_ventas"
        )));

        assert_eq!(
            dependency_target(&dependency(Some(" dbo "), Some(" Ventas "), "x")),
            Some((Some("dbo".to_string()), "Ventas".to_string()))
        );
        assert_eq!(
            dependency_target(&dependency(Some("   "), None, "dbo.sp_ventas")),
            Some((None, "sp_ventas".to_string()))
        );
        assert_eq!(
            dependency_target(&dependency(Some("dbo"), Some("   "), "dbo.")),
            None
        );
    }

    #[test]
    fn classifies_encrypted_dependencies_as_opaque_nodes() {
        assert_eq!(classify_node_status(true, false, true), "leaf");
        assert_eq!(classify_node_status(false, true, true), "resolved");
        assert_eq!(classify_node_status(false, false, true), "encrypted");
        assert_eq!(classify_node_status(false, false, false), "unresolved");
    }

    #[test]
    fn detects_metadata_dependencies_outside_the_current_database() {
        assert!(is_external_metadata_dependency(Some("linked"), None, "ERP"));
        assert!(is_external_metadata_dependency(None, Some("Otro"), "ERP"));
        assert!(!is_external_metadata_dependency(
            Some("  "),
            Some("erp"),
            "ERP"
        ));
        assert!(!is_external_metadata_dependency(None, None, "ERP"));
    }

    #[test]
    fn object_keys_are_case_insensitive_and_schema_aware() {
        assert_eq!(reference_key(Some("dbo"), "Sales"), "dbo.sales");
        assert_eq!(object_id("dbo", "Sales"), "object:dbo.sales");
        assert_ne!(
            reference_key(Some("dbo"), "Sales"),
            reference_key(Some("audit"), "Sales")
        );
    }

    #[test]
    fn metadata_names_fall_back_to_unqualified_entity_name() {
        assert_eq!(metadata_display_name(Some("dbo"), "Ventas"), "dbo.Ventas");
        assert_eq!(metadata_display_name(None, "Ventas"), "Ventas");
        assert_eq!(metadata_display_name(Some("  "), "Ventas"), "Ventas");
    }
}
