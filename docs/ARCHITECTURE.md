# Arquitectura y decisiones técnicas

## Contexto

SQL Code Intelligence Studio es una herramienta de lectura y comprensión estática de objetos SQL Server. No ejecuta módulos ni modifica bases de datos. Las decisiones relevantes están registradas en `docs/adr/`.

## Límites de responsabilidad

### Frontend (`web`)

- Captura conexión SQL y token de acceso.
- Mantiene credenciales SQL en memoria; el token de acceso se conserva en `sessionStorage`.
- Presenta objetos y definiciones en Monaco Editor, cargado de forma diferida; las vistas de diagrama, dependencias y linaje se dividen en chunks bajo demanda.
- Renderiza nodos y aristas mediante React Flow.
- Organiza los grafos con ELK.js y diferencia flujo de control, dependencias y linaje.
- Solicita el mapa recursivo solo cuando el usuario lo pide y permite cancelar la petición.
- Distingue objetos cifrados o sin permiso en el explorador y en el panel de detalle, muestra grafos parciales y permite analizar un archivo `.sql` local o T-SQL pegado como fuente local.
- Carga `GET /api/sql/allowed-hosts` al autenticarse y usa un desplegable de hosts permitidos en el formulario de conexión, con respaldo manual.
- Organiza el estado en hooks: `useStudioTheme`, `useSplitRatio`, `useSidebarCollapsed`, `useWorkspaceFullscreen` y `useCodeFlowSync`.
- Cliente HTTP en `web/src/lib/api.ts` con `ApiError`, timeout, `AbortController`, eventos de sesión expirada y limpieza ante `401`.
- Pruebas: Vitest + Testing Library + jsdom con cobertura V8 y umbrales del 90 %; E2E en `web/e2e/` con Playwright y axe-core.

### API (`backend`)

- Axum expone endpoints HTTP y valida el token bearer con tiempo constante.
- Errores centralizados en `AppError` (`application/error.rs`) con códigos estables; los detalles internos solo van a logs sanitizados.
- Middleware de correlación (`X-Request-Id`/`traceparent`), rate limiting en memoria por IP, límite de concurrencia, timeout y logs JSON opcionales.
- Runtime Tokio multihilo explícito con `API_WORKER_THREADS` (default 2, rango 1–16), `MALLOC_ARENA_MAX=2` en Compose y perfil release con `lto = "thin"`, `codegen-units = 1` y `strip = "symbols"`.
- Endpoints operativos `/health/live`, `/health/ready` (comprueba el parser), `/metrics` Prometheus y `--healthcheck-ready` CLI.
- Tiberius conecta a SQL Server por TCP con TDS 7.3 y rustls; las credenciales se mantienen en `SecretString` y el host se valida contra `SQL_ALLOWED_HOSTS` antes de abrir el socket.
- Las búsquedas usan consultas estáticas y parámetros TDS; solo consulta metadatos y definiciones.
- Reutiliza una sesión TDS durante cada recorrido recursivo y aplica límites de profundidad/nodos y timeout de 90 s.
- `dependency_explorer` usa un modelo de exploración BFS con conexión TDS reutilizada; las llamadas al parser se procesan en lotes concurrentes acotados (`MAX_CONCURRENT_PARSER_CALLS = 4`) preservando el orden de entrada y respetando los límites y el timeout global.
- `get_object` clasifica la ausencia de definición con `OBJECTPROPERTYEX(..., 'IsEncrypted')` y `HAS_PERMS_BY_NAME(..., 'VIEW DEFINITION')` en `OBJECT_ENCRYPTED`, `VIEW_DEFINITION_DENIED` o `DEFINITION_UNAVAILABLE`. Los objetos cifrados nunca se descifran; para un objeto raíz cifrado el explorador usa un grafo parcial de un nivel con `sys.sql_expression_dependencies` (ADR 0008).

### Parser (`parser`)

- ASP.NET Core Minimal API aislada en la red Docker interna `parser-internal`.
- Kestrel con límite de request de 2 MiB, timeout/cancelación de análisis, `/health`, `/metrics` y `--healthcheck` nativo.
- Workstation GC (`ServerGarbageCollection=false`) y límite configurable de análisis concurrentes (`PARSER_MAX_CONCURRENT_ANALYSES`, default 2, rango 1–16) mediante `AnalysisConcurrencyLimiter`; la espera de turno cuenta para el timeout (`504`) y respeta la cancelación (`499`).
- ScriptDom analiza T-SQL y devuelve diagnósticos, dependencias estructuradas, grafo de flujo y linaje estático.
- `AnalysisService` se divide en archivos parciales (`AnalysisService.cs`, `.Flow.cs`, `.Dependencies.cs`) para separar flujo, resolución de dependencias y utilidades.
- `AstReflectionHelper` cachea getters compilados por tipo/propiedad en lugar de invocar `PropertyInfo.GetValue` en cada nodo.
- `DataLineageAnalyzer` identifica orígenes y destinos de sentencias DML y definiciones de vistas; nunca ejecuta SQL.
- `ControlFlowGraphBuilder` traduce las estructuras relevantes a un modelo intermedio de nodos, aristas y salidas pendientes.
- Límites de nodos/aristas evitan respuestas excesivas.

### Pruebas (`parser.tests`)

Las pruebas ejercitan la salida pública `AnalyzeResponse`, no métodos internos. Verifican ramas y ciclos, contratos JSON, fixtures representativos, benchmark de p50/p95 y cobertura con Coverlet.

## Flujo de una consulta

1. El navegador prueba una conexión SQL.
2. La API valida el DTO y la allowlist, consulta metadatos y busca objetos.
3. Recupera la definición desde `sys.sql_modules.definition`.
4. El navegador envía el texto al endpoint `/api/analyze` (definición recuperada o fuente local `.sql`/T-SQL pegado).
5. La API lo reenvía al parser interno con el `X-Request-Id`.
6. ScriptDom crea el AST.
7. El constructor del grafo crea nodos, salidas, ramas, ciclos, convergencias y aristas.
8. El analizador de linaje asocia referencias fuente con destinos sintácticos conocidos.
9. Bajo demanda, el caso de uso `dependency_explorer` recorre dependencias con cola BFS, deduplicación, conexión TDS reutilizada y límites duros; si el objeto está cifrado, devuelve un grafo parcial basado en metadatos.
10. La API devuelve los modelos intermedios y React Flow/ELK.js los presenta.

## Decisiones y trade-offs

### Rust + .NET

Rust se encarga de API y conexiones; ScriptDom se ejecuta en .NET como parser T-SQL. La frontera es JSON sobre HTTP privado. Esto evita emular la gramática de Microsoft en Rust.

### Modelo intermedio

El constructor produce un grafo semántico que no conoce React Flow. Así pueden incorporarse más renderizadores, exportación o análisis sin acoplar la lógica del parser a la UI.

### Diagramas honestos

Las ramas describen rutas posibles, no resultados evaluados. Cada sentencia ejecutable conserva una salida de excepción posible: dentro de un TRY se conecta al CATCH y fuera de un manejador a una salida de excepción no controlada. Esto no predice si el error ocurrirá. SQL dinámico, GOTO, cursores y transferencias especiales pueden requerir reglas adicionales. No se declara completitud cuando hay error sintáctico, transferencias no resueltas o truncamiento.

### Objetos cifrados y fuente local

`WITH ENCRYPTION` impide que SQL Server exponga la definición; la aplicación no intenta descifrarla. Los objetos cifrados se señalan con un código y un estado propios, se muestran como hojas opacas en dependencias y marcan el grafo como parcial. El análisis de archivos `.sql` o T-SQL pegado es una vía alternativa local que no consulta SQL Server (ver ADR 0008 y `docs/COMPATIBILITY.md`).

### Solo lectura

La API contiene consultas estáticas de metadatos con parámetros y no expone una ruta de ejecución. El usuario SQL recomendado no recibe permisos de lectura de datos ni ejecución de módulos. Esta política se aplica mediante permisos reales de SQL Server.

### Rendimiento y bundle

- Frontend: Monaco y las vistas con React Flow/ELK.js se cargan con `React.lazy`; el chunk inicial queda en ~277 kB (gzip ~88 kB) y Monaco pesa ~3,2 MB solo al abrir un objeto. `monaco-editor/editor/editor.api` + contribuciones concretas evita registrar lenguajes innecesarios.
- Parser: la reflexión se limita a tipos de ScriptDom y se resuelve con getters compilados cacheados; el benchmark de fixtures (200 iteraciones) mide p50 ~0.8 ms y p95 ~1.7 ms en el entorno de contenedores de referencia (ver `docs/BUILD-STATUS.md`).
- Explorador de dependencias: se mantiene una conexión TDS por recorrido y se procesan lotes del frontier con hasta 4 llamadas concurrentes al parser (`analyze_batch`, con orden preservado), acotados por los límites de profundidad/nodos y el timeout global de 90 s.
- Contenedores: los healthchecks corren cada 30 s y el del parser comprueba `/health` por loopback con `bash /dev/tcp` sin arrancar otro runtime .NET; Nginx usa un solo worker (`worker_processes 1`, `worker_connections 512`) con rutas temporales en `/tmp`. Ver ADR 0007.

## Contratos y mapa de código

- Tipos de entrada: `backend/src/http/dto.rs`.
- Errores tipados: `backend/src/application/error.rs`.
- Contrato API-parser: `backend/src/infrastructure/parser_client.rs`.
- Contrato parser: `parser/AnalysisContracts.cs`.
- Modelo de grafo de control: `parser/AnalysisService.Flow.cs`.
- Linaje: `parser/DataLineageAnalyzer.cs`.
- Exploración recursiva: `backend/src/application/dependency_explorer.rs`.
- Hooks frontend: `web/src/hooks/`.
- Cliente API y tipos: `web/src/lib/api.ts`, `web/src/lib/types.ts`.
- Decisiones: `docs/adr/`.
- Plan de mejora y fichas: `odd/tasks/`.
