# API HTTP

Base local: `http://localhost:8088` (Docker) o `http://localhost:8080` (API directa).

Todas las rutas `/api/*` requieren:

```http
Authorization: Bearer <APP_ACCESS_TOKEN>
```

Las respuestas de error usan el contrato uniforme:

```json
{ "code": "INVALID_INPUT", "message": "El campo ... es obligatorio." }
```

Códigos HTTP y ejemplos de `code`: `400 INVALID_INPUT`/`EMPTY_SQL`/`UNSUPPORTED_COMPATIBILITY_LEVEL`/`SQL_TOO_LARGE`, `401 UNAUTHORIZED`, `403 HOST_NOT_ALLOWED`, `404 OBJECT_NOT_FOUND`, `413 SQL_TOO_LARGE`, `422 OBJECT_ENCRYPTED`/`VIEW_DEFINITION_DENIED`/`DEFINITION_UNAVAILABLE`/`UNPROCESSABLE_ENTITY`, `429 RATE_LIMITED` (con cabecera `Retry-After`), `502 SQL_UNAVAILABLE`/`PARSER_UNAVAILABLE` y `504 PARSER_TIMEOUT`/`SQL_TIMEOUT`/`DEPENDENCY_EXPLORATION_TIMEOUT`/`IMPACT_ANALYSIS_TIMEOUT`/`REQUEST_TIMEOUT`. Los detalles internos del driver o del parser solo se registran sanitizados; nunca se devuelven al cliente.

Cabeceras de correlación: si el cliente envía un `X-Request-Id` UUID válido se conserva; en caso contrario se genera uno. La API lo devuelve en la respuesta y lo reenvía al parser junto con `traceparent`.

## GET `/health`

No requiere token. Respuesta: `{ "status": "ok", "service": "sql-code-intelligence-api" }`.

## GET `/health/live`

Liveness sin autenticación. Responde `200` mientras el proceso esté vivo. Es el endpoint recomendado para sondas de liveness y healthchecks de contenedor.

## GET `/health/ready`

Readiness sin autenticación. Comprueba el parser interno con timeout corto y responde `200` con el estado de los componentes o `503` si el parser no está disponible. No abre conexiones TDS a SQL Server.

## GET `/metrics`

Métricas Prometheus de la API (solicitudes, latencia, operaciones SQL, errores de parser y truncamiento del grafo). En Compose el puerto de la API no se publica al host; a través de Nginx la ruta `/metrics` responde `403`. El parser expone su propio `/metrics` solo en la red interna `parser-internal`.

## GET `/api/auth/check`

Valida el token. Respuesta: `{ "authenticated": true }`.

## GET `/api/sql/allowed-hosts`

Devuelve los hosts configurados en `SQL_ALLOWED_HOSTS` para poblar el selector de servidor de la UI. Requiere token; no incluye credenciales ni abre conexiones SQL.

```json
{ "hosts": ["sql01.internal", "172.0.1.156:1433"] }
```

## POST `/api/sql/test`

```json
{
  "host": "10.0.0.15",
  "port": 1433,
  "database": "ERP",
  "username": "sql_intelligence_reader",
  "password": "secret",
  "trustServerCertificate": false
}
```

Devuelve estado, nombre de instancia, base de datos y versión. Nunca registra la contraseña.

## POST `/api/sql/objects`

Acepta los campos de conexión anteriores y:

```json
{
  "search": "sp_Procesar",
  "objectType": "procedure",
  "take": 100
}
```

`objectType`: `all`, `procedure`, `view` o `function`.

Cada elemento incluye `schemaName`, `objectName`, `objectType`, `typeDescription` e `isEncrypted` (booleano calculado con `OBJECTPROPERTYEX(..., 'IsEncrypted')`).

## POST `/api/sql/definitions`

Busca texto dentro de las definiciones de procedimientos, vistas y funciones T-SQL (`sys.sql_modules.definition`). Acepta los campos de conexión y:

```json
{
  "query": "NOLOCK",
  "objectType": "all",
  "take": 50
}
```

`query` es obligatorio, no vacío y con un máximo de 200 caracteres; `objectType` acepta `all`, `procedure`, `view` o `function`. Cada coincidencia devuelve `schemaName`, `objectName`, `objectType`, `typeDescription`, `isEncrypted`, `matchCount`, `firstMatchLine`, `firstMatchColumn` y `snippet` (fragmento de la línea de la primera coincidencia, acotado a ~220 caracteres). La búsqueda omite objetos de sistema (`is_ms_shipped = 0`) y requiere permiso para ver la definición; las definiciones ocultas no aparecen.

## POST `/api/sql/object`

Acepta conexión, `schemaName` y `objectName`. Devuelve la definición e `isEncrypted`. Si el objeto usa `WITH ENCRYPTION` o el usuario carece de `VIEW DEFINITION`, la definición no está disponible y la API responde `422` con:

- `OBJECT_ENCRYPTED`: el objeto está cifrado; SQL Server no expone su definición. El mensaje orienta a recuperar el código fuente desde control de versiones, SSDT o un DACPAC, o analizar un archivo `.sql` local.
- `VIEW_DEFINITION_DENIED`: el usuario no tiene permiso `VIEW DEFINITION` sobre el objeto.
- `DEFINITION_UNAVAILABLE`: no existe una definición T-SQL disponible (por ejemplo, un módulo CLR).

## POST `/api/analyze`

```json
{
  "sql": "CREATE PROCEDURE dbo.demo AS BEGIN IF 1 = 1 SELECT 1 ELSE SELECT 2 END",
  "compatibilityLevel": 100
}
```

Niveles disponibles: 100, 110, 120, 130, 140, 150, 160, 170, 180.

Respuesta simplificada:

```json
{
  "isValid": true,
  "parserVersion": "TSql100Parser",
  "diagnostics": [],
  "nodes": [
    {
      "id": "n1",
      "kind": "decision",
      "title": "Condición IF",
      "lineStart": 1,
      "lineEnd": 1,
      "snippet": "IF 1 = 1",
      "isSynthetic": false
    }
  ],
  "edges": [
    {
      "id": "e1",
      "source": "n1",
      "target": "n2",
      "label": "Sí",
      "kind": "branch"
    }
  ],
  "dependencies": [],
  "notes": [],
  "isFlowComplete": true,
  "qualityFindings": [
    {
      "code": "SQL001",
      "severity": "warning",
      "category": "estilo",
      "message": "Evita SELECT *; enumera solo las columnas necesarias.",
      "line": 1,
      "column": 15
    }
  ]
}
```

`nodes[].kind` clasifica decisiones, ciclos, excepciones, consultas, escrituras, llamadas, transacciones, bloques, módulos, convergencias y sentencias genéricas. `isSynthetic` identifica puntos de control generados que no corresponden a una instrucción independiente en el texto fuente.

`edges[].kind` puede ser `normal`, `branch`, `loop` o `exception`. El campo `label` describe la transición, por ejemplo `Sí`, `No`, `Repetir`, `CONTINUE`, `BREAK`, `TRY` o `CATCH`.

`isFlowComplete` indica que el parseo fue válido, el grafo no se truncó y no quedaron transferencias de control reconocidas como no resueltas (por ejemplo, `GOTO`). No significa que se conozcan los resultados de condiciones ni qué sentencias fallarán en tiempo de ejecución. Las aristas `exception` representan fallos posibles, no certezas.

`qualityFindings` contiene hallazgos estáticos deterministas (máximo 100, ordenados por línea/columna/código):

| Código | Severidad | Regla |
|---|---|---|
| `SQL001` | `warning` | `SELECT *`; se recomienda enumerar columnas. |
| `SQL002` | `warning` | Uso de `NOLOCK` o `READUNCOMMITTED`. |
| `SQL003` | `warning` | `UPDATE` o `DELETE` sin cláusula `WHERE`. |
| `SQL004` | `info` | Declaración de cursor; se sugiere una solución basada en conjuntos. |
| `SQL005` | `info` | `RAISERROR`; se sugiere `THROW`. |

Son recomendaciones heurísticas sobre el AST, no un análisis de seguridad ni una garantía de rendimiento.

## v0.3 — Linaje de datos en `/api/analyze`

La respuesta de análisis incorpora `lineage`:

```json
{
  "lineage": {
    "nodes": [
      { "id": "data:dbo.stage", "name": "dbo.Stage", "kind": "source", "line": 8 },
      { "id": "data:dbo.fact", "name": "dbo.Fact", "kind": "target", "line": 6 }
    ],
    "edges": [
      {
        "id": "INSERT:data:dbo.stage->data:dbo.fact:6",
        "source": "data:dbo.stage",
        "target": "data:dbo.fact",
        "operation": "INSERT",
        "line": 6,
        "confidence": "ast"
      }
    ],
    "notes": [],
    "isComplete": true
  }
}
```

Operaciones reconocidas para asociaciones origen-destino: `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `SELECT INTO` y `CREATE VIEW`. Las relaciones se construyen a partir de referencias del AST; no representan filas transferidas ni caminos ejecutados. Las dependencias de funciones escalares solo se añaden al grafo recursivo cuando ScriptDom identifica una llamada cualificada por esquema. Un `SELECT` sin destino conserva las referencias como nodos, pero no inventa una arista hacia un destino. El linaje se marca como parcial cuando detecta SQL dinámico o llamadas `EXEC` cuyo efecto interno aún no se compone desde el procedimiento invocado.

## POST `/api/sql/dependency-graph`

Requiere los campos de conexión y el objeto raíz. Parámetros opcionales:

```json
{
  "host": "10.0.0.15",
  "port": 1433,
  "database": "ERP",
  "username": "sql_intelligence_reader",
  "password": "secret",
  "trustServerCertificate": false,
  "schemaName": "dbo",
  "objectName": "sp_ProcesarVenta",
  "maxDepth": 3,
  "maxNodes": 60,
  "compatibilityLevel": 100
}
```

Límites de seguridad: profundidad máxima 6 y máximo 150 nodos, incluso si el cliente solicita valores superiores. El valor por defecto es profundidad 3 y 60 nodos. El recorrido reutiliza una única conexión SQL por solicitud, resuelve objetos en la base actual y evita seguir referencias a otros servidores o bases de datos. Las tablas y sinónimos se representan como hojas; procedimientos, vistas y funciones con definición disponible pueden analizarse recursivamente. Las funciones escalares definidas por el usuario con nombre de esquema se incluyen cuando ScriptDom reconoce un `MultiPartIdentifierCallTarget`.

Cada nodo expone `kind`, `depth` y `status` (`root`, `resolved`, `leaf`, `unresolved`, `external` o `encrypted`). Cada arista incluye la clase de dependencia y la línea de origen; las aristas obtenidas de metadatos usan `kind: "metadata"` y `line: 0`. `truncated` indica si se alcanzó el límite de nodos e `isPartial` indica que el grafo no es completo (por ejemplo, porque contiene un objeto cifrado). La API cancela el recorrido si supera 90 segundos y devuelve HTTP 504. Las referencias sin esquema se resuelven siguiendo el esquema predeterminado de la sesión y, después, `dbo`; si no se encuentra en esos esquemas, quedan como no resueltas. Esta regla aproxima la resolución habitual de nombres de SQL Server y evita escoger arbitrariamente objetos homónimos de otros esquemas.

Si un nodo dependiente está cifrado, se muestra como hoja opaca con estado `encrypted` y el grafo se marca `isPartial: true`. Si el objeto raíz está cifrado, el endpoint no falla: construye un grafo parcial de un nivel con `sys.sql_expression_dependencies`, sin líneas de origen ni expansión recursiva, y lo documenta en `notes`. El análisis del texto T-SQL no se sustituye por esos metadatos.

## POST `/api/sql/impact`

Calcula el impacto inverso: objetos que referencian al objetivo de forma directa o transitiva según `sys.sql_expression_dependencies`. Acepta los campos de conexión y:

```json
{
  "schemaName": "dbo",
  "objectName": "sp_Base",
  "maxDepth": 3,
  "maxNodes": 60
}
```

Límites de seguridad: profundidad máxima 6 (por defecto 3) y máximo 150 nodos (por defecto 60). La respuesta reutiliza el contrato del grafo de dependencias (`rootId`, `nodes`, `edges`, `maxDepth`, `truncated`, `isPartial`, `notes`): el nodo raíz es el objetivo (`status: "root"`, `depth: 0`) y las aristas `metadata` apuntan desde el objeto afectado hacia el objeto referenciado (`line: 0`). Los objetos cifrados se marcan `status: "encrypted"` y activan `isPartial`. Si el objetivo no existe se devuelve `404 OBJECT_NOT_FOUND`; el recorrido se corta a los 90 segundos con `504 IMPACT_ANALYSIS_TIMEOUT`. SQL dinámico, referencias entre bases o servidores y permisos insuficientes pueden omitir objetos afectados; el endpoint lo indica en `notes`.
