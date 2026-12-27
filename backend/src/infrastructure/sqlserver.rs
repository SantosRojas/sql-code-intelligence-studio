use std::time::Duration;

use secrecy::{ExposeSecret, SecretString};
use tiberius::{AuthMethod, Client, Config, Row};
use tokio::{net::TcpStream, time::timeout};
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

use crate::{
    application::error::AppError,
    http::dto::{
        ConnectionTestResponse, GetObjectRequest, SearchObjectsRequest, SqlConnectionRequest,
        SqlObjectDefinition, SqlObjectSummary,
    },
};

const CONNECT_MESSAGE: &str = "No se pudo establecer la conexión. Revisa el host permitido, puerto, TLS, credenciales y permisos.";
const SEARCH_MESSAGE: &str =
    "No se pudieron consultar los objetos. Revisa la conexión y los permisos VIEW DEFINITION.";
const OBJECT_MESSAGE: &str =
    "No se pudo recuperar la definición. Verifica la conexión y los permisos VIEW DEFINITION.";
const OBJECT_ENCRYPTED_MESSAGE: &str = "El objeto está cifrado con WITH ENCRYPTION. SQL Server no expone su definición; recupera el código fuente desde control de versiones, SSDT o un DACPAC, o analiza el archivo .sql localmente.";
const VIEW_DEFINITION_DENIED_MESSAGE: &str =
    "El usuario no tiene permiso VIEW DEFINITION para leer la definición de este objeto.";
const DEFINITION_UNAVAILABLE_MESSAGE: &str =
    "No hay una definición T-SQL disponible para este objeto.";
const DEPENDENCY_METADATA_MESSAGE: &str =
    "No se pudieron recuperar las dependencias de metadatos del objeto.";
const SQL_TIMEOUT_MESSAGE: &str = "La operación SQL superó el tiempo de espera.";
const MAX_SECRET_LENGTH: usize = 256;
const MAX_SEARCH_LENGTH: usize = 128;
const MAX_IDENTIFIER_LENGTH: usize = 128;

type SqlClient = Client<Compat<TcpStream>>;

#[derive(Debug)]
struct ConnectionSettings<'a> {
    host: &'a str,
    port: u16,
    database: &'a str,
    username: &'a str,
    password: &'a SecretString,
    trust_server_certificate: bool,
}

impl<'a> TryFrom<&'a SqlConnectionRequest> for ConnectionSettings<'a> {
    type Error = AppError;

    fn try_from(value: &'a SqlConnectionRequest) -> Result<Self, AppError> {
        let host = value.host.trim();
        // Accept bracketed IPv6 literals such as "[::1]" without double-bracketing them later.
        let host = host
            .strip_prefix('[')
            .and_then(|inner| inner.strip_suffix(']'))
            .unwrap_or(host);
        let database = value.database.trim();
        let username = value.username.trim();
        if host.is_empty() {
            return Err(AppError::invalid(
                "INVALID_INPUT",
                "El servidor SQL es obligatorio.",
            ));
        }
        if database.is_empty() {
            return Err(AppError::invalid(
                "INVALID_INPUT",
                "La base de datos es obligatoria.",
            ));
        }
        if username.is_empty() {
            return Err(AppError::invalid(
                "INVALID_INPUT",
                "El usuario SQL es obligatorio.",
            ));
        }
        if host.chars().any(char::is_whitespace) || host.contains('/') || host.contains('\\') {
            return Err(AppError::invalid(
                "INVALID_INPUT",
                "Indica un host o IP, sin URL ni nombre de instancia. Usa el campo Puerto para el puerto TCP.",
            ));
        }
        if value.password.expose_secret().is_empty() {
            return Err(AppError::invalid(
                "INVALID_INPUT",
                "La contraseña es obligatoria.",
            ));
        }
        if value.password.expose_secret().len() > MAX_SECRET_LENGTH {
            return Err(AppError::invalid(
                "INVALID_INPUT",
                "La contraseña supera la longitud permitida.",
            ));
        }
        if value.port == 0 {
            return Err(AppError::invalid(
                "INVALID_INPUT",
                "El puerto SQL debe estar entre 1 y 65535.",
            ));
        }
        if host.len() > 255 || database.len() > 128 || username.len() > 128 {
            return Err(AppError::invalid(
                "INVALID_INPUT",
                "Uno de los campos de conexión supera la longitud permitida.",
            ));
        }

        Ok(Self {
            host,
            port: value.port,
            database,
            username,
            password: &value.password,
            trust_server_certificate: value.trust_server_certificate,
        })
    }
}

/// Validates target host and port against `SQL_ALLOWED_HOSTS`.
/// Supports exact bare hosts (`sql01.internal`, `192.0.2.10`) for backwards compatibility
/// and explicit host:port restrictions (`sql01.internal:1433`, `[::1]:1433`).
pub fn validate_allowed_target(
    host: &str,
    port: u16,
    allowed_hosts: &[String],
) -> Result<(), AppError> {
    let normalized = host.trim().trim_end_matches('.').to_ascii_lowercase();
    let host_port = if normalized.contains(':') && !normalized.starts_with('[') {
        format!("[{normalized}]:{port}")
    } else {
        format!("{normalized}:{port}")
    };

    let matched = allowed_hosts
        .iter()
        .any(|allowed| allowed == &normalized || allowed == &host_port);

    if matched {
        Ok(())
    } else {
        Err(AppError::host_not_allowed())
    }
}

pub fn require_identifier(value: &str, empty_message: &'static str) -> Result<String, AppError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::invalid("INVALID_INPUT", empty_message));
    }
    if trimmed.len() > MAX_IDENTIFIER_LENGTH || trimmed.chars().any(char::is_control) {
        return Err(AppError::invalid(
            "INVALID_INPUT",
            "El nombre de esquema u objeto no es válido.",
        ));
    }
    Ok(trimmed.to_owned())
}

fn sql_timeout(phase: &'static str) -> AppError {
    AppError::timeout("SQL_TIMEOUT", SQL_TIMEOUT_MESSAGE, phase)
}

fn sql_failed(message: &'static str, detail: impl ToString) -> AppError {
    AppError::upstream("SQL_UNAVAILABLE", message, detail)
}

async fn connect(
    connection: &SqlConnectionRequest,
    allowed_hosts: &[String],
) -> Result<SqlClient, AppError> {
    let settings = ConnectionSettings::try_from(connection)?;
    validate_allowed_target(settings.host, settings.port, allowed_hosts)?;
    let mut config = Config::new();
    config.host(settings.host);
    config.port(settings.port);
    config.database(settings.database);
    config.application_name("SQL Code Intelligence Studio");
    config.authentication(AuthMethod::sql_server(
        settings.username,
        settings.password.expose_secret(),
    ));

    // Only enable certificate trust when the operator explicitly opts in.
    // Production deployments should use a trusted SQL Server certificate.
    if settings.trust_server_certificate {
        config.trust_cert();
    }

    let tcp = match timeout(
        Duration::from_secs(10),
        TcpStream::connect(config.get_addr()),
    )
    .await
    {
        Err(_) => return Err(sql_timeout("tcp-connect")),
        Ok(Err(error)) => return Err(sql_failed(CONNECT_MESSAGE, error)),
        Ok(Ok(tcp)) => tcp,
    };
    tcp.set_nodelay(true)
        .map_err(|error| sql_failed(CONNECT_MESSAGE, error))?;

    match timeout(
        Duration::from_secs(15),
        Client::connect(config, tcp.compat_write()),
    )
    .await
    {
        Err(_) => Err(sql_timeout("sql-login")),
        Ok(Err(error)) => Err(sql_failed(CONNECT_MESSAGE, error)),
        Ok(Ok(client)) => Ok(client),
    }
}

pub async fn test_connection(
    request: &SqlConnectionRequest,
    allowed_hosts: &[String],
) -> Result<ConnectionTestResponse, AppError> {
    let mut client = connect(request, allowed_hosts).await?;
    let rows = match timeout(Duration::from_secs(10), async {
        client
            .query(
                "SELECT CAST(@@SERVERNAME AS nvarchar(128)) AS server_name, DB_NAME() AS database_name, CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(128)) AS product_version",
                &[],
            )
            .await?
            .into_first_result()
            .await
    })
    .await
    {
        Err(_) => return Err(sql_timeout("connection-probe")),
        Ok(Err(error)) => return Err(sql_failed(CONNECT_MESSAGE, error)),
        Ok(Ok(rows)) => rows,
    };

    let row = rows
        .first()
        .ok_or_else(|| sql_failed(CONNECT_MESSAGE, "SQL Server returned no connection row"))?;
    Ok(ConnectionTestResponse {
        connected: true,
        server_name: string_column(row, 0),
        database_name: string_column(row, 1),
        product_version: string_column(row, 2),
    })
}

pub async fn search_objects(
    request: &SearchObjectsRequest,
    max_take: i32,
    allowed_hosts: &[String],
) -> Result<Vec<SqlObjectSummary>, AppError> {
    // Validate request parameters BEFORE opening a SQL connection.
    let take = request.take.unwrap_or(100).clamp(1, max_take);
    let search = request.search.trim();
    if search.len() > MAX_SEARCH_LENGTH {
        return Err(AppError::invalid(
            "INVALID_INPUT",
            "El texto de búsqueda supera la longitud permitida.",
        ));
    }
    let search = search.to_owned();
    let object_type = normalize_object_type(&request.object_type)?;

    let mut client = connect(&request.connection, allowed_hosts).await?;

    // Static SQL only. User-provided values are always passed as TDS parameters.
    // sys.objects/sys.schemas/sys.sql_modules exist on SQL Server 2005+ (including 2008/R2).
    let sql = r#"
        SELECT TOP (@P1)
            s.name AS schema_name,
            o.name AS object_name,
            o.type AS object_type,
            o.type_desc AS type_description,
            CAST(ISNULL(CAST(OBJECTPROPERTYEX(o.object_id, 'IsEncrypted') AS int), 0) AS int) AS is_encrypted
        FROM sys.objects AS o
        INNER JOIN sys.schemas AS s ON s.schema_id = o.schema_id
        WHERE o.is_ms_shipped = 0
          AND o.type IN ('P', 'V', 'FN', 'IF', 'TF')
          AND (@P2 = N'' OR CHARINDEX(@P2, o.name) > 0 OR CHARINDEX(@P2, s.name) > 0)
          AND (@P3 = N'all' OR
              (@P3 = N'procedure' AND o.type = 'P') OR
              (@P3 = N'view' AND o.type = 'V') OR
              (@P3 = N'function' AND o.type IN ('FN', 'IF', 'TF')))
        ORDER BY s.name, o.name
    "#;

    let rows = match timeout(Duration::from_secs(20), async {
        client
            .query(sql, &[&take, &search, &object_type])
            .await?
            .into_first_result()
            .await
    })
    .await
    {
        Err(_) => return Err(sql_timeout("search-objects")),
        Ok(Err(error)) => return Err(sql_failed(SEARCH_MESSAGE, error)),
        Ok(Ok(rows)) => rows,
    };

    Ok(rows
        .iter()
        .map(|row| SqlObjectSummary {
            schema_name: string_column(row, 0),
            object_name: string_column(row, 1),
            object_type: string_column(row, 2),
            type_description: string_column(row, 3),
            is_encrypted: int_column(row, 4) != 0,
        })
        .collect())
}

pub async fn get_object(
    request: &GetObjectRequest,
    allowed_hosts: &[String],
) -> Result<SqlObjectDefinition, AppError> {
    // Validate identifiers BEFORE opening a SQL connection.
    let schema = require_identifier(
        &request.schema_name,
        "El esquema y el nombre del objeto son obligatorios.",
    )?;
    let name = require_identifier(
        &request.object_name,
        "El esquema y el nombre del objeto son obligatorios.",
    )?;

    let mut client = connect(&request.connection, allowed_hosts).await?;

    let sql = r#"
        SELECT TOP 1
            s.name AS schema_name,
            o.name AS object_name,
            o.type AS object_type,
            o.type_desc AS type_description,
            CAST(ISNULL(CAST(OBJECTPROPERTYEX(o.object_id, 'IsEncrypted') AS int), 0) AS int) AS is_encrypted,
            m.definition AS definition,
            CAST(ISNULL(CAST(HAS_PERMS_BY_NAME(QUOTENAME(s.name) + N'.' + QUOTENAME(o.name), N'OBJECT', N'VIEW DEFINITION') AS int), 0) AS int) AS has_view_definition,
            CONVERT(nvarchar(30), o.modify_date, 126) AS modify_date
        FROM sys.objects AS o
        INNER JOIN sys.schemas AS s ON s.schema_id = o.schema_id
        LEFT JOIN sys.sql_modules AS m ON m.object_id = o.object_id
        WHERE s.name = @P1 AND o.name = @P2
          AND o.is_ms_shipped = 0
          AND o.type IN ('P', 'V', 'FN', 'IF', 'TF')
    "#;

    let rows = match timeout(Duration::from_secs(15), async {
        client
            .query(sql, &[&schema, &name])
            .await?
            .into_first_result()
            .await
    })
    .await
    {
        Err(_) => return Err(sql_timeout("get-object")),
        Ok(Err(error)) => return Err(sql_failed(OBJECT_MESSAGE, error)),
        Ok(Ok(rows)) => rows,
    };

    let row = rows.first().ok_or_else(|| {
        AppError::not_found(
            "OBJECT_NOT_FOUND",
            "No se encontró el objeto solicitado en la base de datos seleccionada.",
        )
    })?;
    let is_encrypted = int_column(row, 4) != 0;
    let definition = row.get::<&str, _>(5).unwrap_or("").to_string();
    let has_view_definition = int_column(row, 6) != 0;
    if definition.trim().is_empty() {
        return Err(unavailable_definition_error(
            is_encrypted,
            has_view_definition,
        ));
    }

    Ok(SqlObjectDefinition {
        schema_name: string_column(row, 0),
        object_name: string_column(row, 1),
        object_type: string_column(row, 2),
        type_description: string_column(row, 3),
        is_encrypted,
        definition,
        modify_date: row.get::<&str, _>(7).map(str::to_owned),
    })
}

fn unavailable_definition_error(is_encrypted: bool, has_view_definition: bool) -> AppError {
    if is_encrypted {
        AppError::unprocessable("OBJECT_ENCRYPTED", OBJECT_ENCRYPTED_MESSAGE)
    } else if !has_view_definition {
        AppError::unprocessable("VIEW_DEFINITION_DENIED", VIEW_DEFINITION_DENIED_MESSAGE)
    } else {
        AppError::unprocessable("DEFINITION_UNAVAILABLE", DEFINITION_UNAVAILABLE_MESSAGE)
    }
}

fn normalize_object_type(value: &str) -> Result<String, AppError> {
    match value.to_ascii_lowercase().as_str() {
        "all" | "procedure" | "view" | "function" => Ok(value.to_ascii_lowercase()),
        _ => Err(AppError::invalid(
            "INVALID_INPUT",
            "Tipo de objeto no válido.",
        )),
    }
}

fn string_column(row: &Row, index: usize) -> String {
    row.get::<&str, _>(index).unwrap_or("").to_string()
}

fn optional_string_column(row: &Row, index: usize) -> Option<String> {
    row.get::<&str, _>(index)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

fn int_column(row: &Row, index: usize) -> i32 {
    row.get::<i32, _>(index).unwrap_or(0)
}

/// Dependency discovered from `sys.sql_expression_dependencies` rather than
/// parsed from module text. Used as a cautious fallback for encrypted roots.
#[derive(Debug, Clone)]
pub struct SqlMetadataDependency {
    pub server_name: Option<String>,
    pub database_name: Option<String>,
    pub schema_name: Option<String>,
    pub entity_name: String,
}

/// A single authenticated, allow-listed SQL Server session used by bounded graph
/// exploration. Reusing one connection avoids opening a new TCP/TDS session for
/// every dependency discovered by the parser.
pub struct SqlMetadataReader {
    client: SqlClient,
}

pub async fn open_metadata_reader(
    connection: &SqlConnectionRequest,
    allowed_hosts: &[String],
) -> Result<SqlMetadataReader, AppError> {
    Ok(SqlMetadataReader {
        client: connect(connection, allowed_hosts).await?,
    })
}

impl SqlMetadataReader {
    /// Resolves an object in the current database. An omitted schema uses the
    /// login's default schema first, then dbo. If neither contains the name,
    /// the reference remains unresolved instead of choosing an arbitrary schema.
    /// Tables and synonyms are returned as leaf objects; SQL modules expose definitions.
    pub async fn resolve_object(
        &mut self,
        schema_name: Option<&str>,
        object_name: &str,
    ) -> Result<Option<SqlObjectDefinition>, AppError> {
        let name = require_identifier(object_name, "Nombre de objeto no válido.")?;
        let schema = schema_name.unwrap_or_default().trim();
        if schema.len() > MAX_IDENTIFIER_LENGTH || schema.chars().any(char::is_control) {
            return Err(AppError::invalid(
                "INVALID_INPUT",
                "Nombre de esquema no válido.",
            ));
        }
        let schema = schema.to_owned();

        let sql = r#"
            SELECT TOP 1
                s.name AS schema_name,
                o.name AS object_name,
                o.type AS object_type,
                o.type_desc AS type_description,
                CAST(ISNULL(CAST(OBJECTPROPERTYEX(o.object_id, 'IsEncrypted') AS int), 0) AS int) AS is_encrypted,
                m.definition AS definition,
                CONVERT(nvarchar(30), o.modify_date, 126) AS modify_date
            FROM sys.objects AS o
            INNER JOIN sys.schemas AS s ON s.schema_id = o.schema_id
            LEFT JOIN sys.sql_modules AS m ON m.object_id = o.object_id
            WHERE o.is_ms_shipped = 0
              AND o.name = @P1
              AND (@P2 = N'' OR s.name = @P2)
              AND o.type IN ('P', 'V', 'FN', 'IF', 'TF', 'U', 'SN')
              AND ((@P2 <> N'' AND s.name = @P2) OR (@P2 = N'' AND s.name IN (SCHEMA_NAME(), N'dbo')))
            ORDER BY CASE WHEN s.name = SCHEMA_NAME() THEN 0 ELSE 1 END, s.name
        "#;

        let rows = match timeout(Duration::from_secs(10), async {
            self.client
                .query(sql, &[&name, &schema])
                .await?
                .into_first_result()
                .await
        })
        .await
        {
            Err(_) => return Err(sql_timeout("resolve-object")),
            Ok(Err(error)) => return Err(sql_failed(OBJECT_MESSAGE, error)),
            Ok(Ok(rows)) => rows,
        };

        Ok(rows.first().map(|row| SqlObjectDefinition {
            schema_name: string_column(row, 0),
            object_name: string_column(row, 1),
            object_type: string_column(row, 2),
            type_description: string_column(row, 3),
            is_encrypted: int_column(row, 4) != 0,
            definition: row.get::<&str, _>(5).unwrap_or("").to_string(),
            modify_date: row.get::<&str, _>(6).map(str::to_owned),
        }))
    }

    /// Lists direct dependencies tracked by SQL Server metadata. This works
    /// partially for encrypted modules, but omits source line numbers and may
    /// miss dynamic or caller-dependent references, so callers must mark it partial.
    pub async fn list_expression_dependencies(
        &mut self,
        schema_name: &str,
        object_name: &str,
        max_rows: usize,
    ) -> Result<Vec<SqlMetadataDependency>, AppError> {
        let schema = require_identifier(schema_name, "Nombre de esquema no válido.")?;
        let name = require_identifier(object_name, "Nombre de objeto no válido.")?;
        let max_rows = i32::try_from(max_rows.clamp(1, 150)).unwrap_or(150);

        let sql = r#"
            SELECT TOP (@P3)
                d.referenced_server_name,
                d.referenced_database_name,
                d.referenced_schema_name,
                d.referenced_entity_name
            FROM sys.sql_expression_dependencies AS d
            INNER JOIN sys.objects AS o ON o.object_id = d.referencing_id
            INNER JOIN sys.schemas AS s ON s.schema_id = o.schema_id
            WHERE s.name = @P1
              AND o.name = @P2
              AND d.referenced_entity_name IS NOT NULL
            ORDER BY d.referenced_entity_name
        "#;

        let rows = match timeout(Duration::from_secs(10), async {
            self.client
                .query(sql, &[&schema, &name, &max_rows])
                .await?
                .into_first_result()
                .await
        })
        .await
        {
            Err(_) => return Err(sql_timeout("metadata-dependencies")),
            Ok(Err(error)) => return Err(sql_failed(DEPENDENCY_METADATA_MESSAGE, error)),
            Ok(Ok(rows)) => rows,
        };

        Ok(rows
            .iter()
            .filter_map(|row| {
                let entity_name = optional_string_column(row, 3)?;
                Some(SqlMetadataDependency {
                    server_name: optional_string_column(row, 0),
                    database_name: optional_string_column(row, 1),
                    schema_name: optional_string_column(row, 2),
                    entity_name,
                })
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::{
        ConnectionSettings, normalize_object_type, require_identifier,
        unavailable_definition_error, validate_allowed_target,
    };
    use crate::http::dto::SqlConnectionRequest;

    fn connection(password: &str) -> SqlConnectionRequest {
        SqlConnectionRequest {
            host: "sql01.internal".into(),
            port: 1433,
            database: "ERP".into(),
            username: "reader".into(),
            password: password.into(),
            trust_server_certificate: false,
        }
    }

    #[test]
    fn allows_exact_hosts_and_optional_host_ports() {
        let allowed = vec![
            "sql01.internal".to_string(),
            "172.0.1.156:1433".to_string(),
            "[::1]:1433".to_string(),
        ];
        assert!(validate_allowed_target("SQL01.INTERNAL.", 1433, &allowed).is_ok());
        assert!(validate_allowed_target("SQL01.INTERNAL.", 2433, &allowed).is_ok());
        assert!(validate_allowed_target("172.0.1.156", 1433, &allowed).is_ok());
        assert!(validate_allowed_target("172.0.1.156", 22, &allowed).is_err());
        assert!(validate_allowed_target("::1", 1433, &allowed).is_ok());
        assert!(validate_allowed_target("::1", 80, &allowed).is_err());

        let denied = validate_allowed_target("169.254.169.254", 1433, &allowed).unwrap_err();
        assert_eq!(denied.code(), "HOST_NOT_ALLOWED");
        assert!(validate_allowed_target("sql01.internal.evil", 1433, &allowed).is_err());
    }

    #[test]
    fn accepts_bracketed_ipv6_hosts_without_double_bracketing() {
        let mut request = connection("secret");
        request.host = "[::1]".into();
        let settings = ConnectionSettings::try_from(&request).expect("valid settings");
        assert_eq!(settings.host, "::1");
        let allowed = vec!["[::1]:1433".to_string()];
        assert!(validate_allowed_target(settings.host, settings.port, &allowed).is_ok());
    }

    #[test]
    fn accepts_only_known_object_types() {
        assert_eq!(normalize_object_type("procedure").unwrap(), "procedure");
        let rejected = normalize_object_type("table; DROP TABLE x").unwrap_err();
        assert_eq!(rejected.code(), "INVALID_INPUT");
    }

    #[test]
    fn rejects_incomplete_connection_and_overlong_password() {
        let mut request = connection("secret");
        request.host = " ".into();
        assert_eq!(
            ConnectionSettings::try_from(&request).unwrap_err().code(),
            "INVALID_INPUT"
        );

        request.host = "http://sql01".into();
        assert_eq!(
            ConnectionSettings::try_from(&request).unwrap_err().code(),
            "INVALID_INPUT"
        );

        let request = connection(&"x".repeat(257));
        assert_eq!(
            ConnectionSettings::try_from(&request)
                .unwrap_err()
                .public_message(),
            "La contraseña supera la longitud permitida."
        );
        assert!(ConnectionSettings::try_from(&connection("secret")).is_ok());
    }

    #[test]
    fn rejects_control_characters_in_identifiers() {
        assert!(require_identifier("dbo", "vacío").is_ok());
        assert_eq!(
            require_identifier(" ", "vacío")
                .unwrap_err()
                .public_message(),
            "vacío"
        );
        assert_eq!(
            require_identifier("dbo\u{0000}", "vacío")
                .unwrap_err()
                .code(),
            "INVALID_INPUT"
        );
    }

    #[test]
    fn classifies_unavailable_definitions_before_returning_generic_error() {
        assert_eq!(
            unavailable_definition_error(true, true).code(),
            "OBJECT_ENCRYPTED"
        );
        assert_eq!(
            unavailable_definition_error(true, false).code(),
            "OBJECT_ENCRYPTED"
        );
        assert_eq!(
            unavailable_definition_error(false, false).code(),
            "VIEW_DEFINITION_DENIED"
        );
        assert_eq!(
            unavailable_definition_error(false, true).code(),
            "DEFINITION_UNAVAILABLE"
        );
        assert!(
            unavailable_definition_error(true, true)
                .public_message()
                .contains("WITH ENCRYPTION")
        );
    }
}
