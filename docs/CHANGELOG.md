# Changelog

## Unreleased

### Editor SQL con zoom tipo VS Code

- Zoom de fuente en todo el área del editor (código, margen de líneas y scrollbar) con `Ctrl/Cmd` + rueda del ratón.
- Atajos `Ctrl/Cmd` + `+`/`=` (aumentar), `Ctrl/Cmd` + `-` (reducir) y `Ctrl/Cmd` + `0` (restablecer).
- Controles `- 100% +` en la barra del editor y persistencia del nivel de zoom en `localStorage`.

### Lanzador local para Windows

- Añadidos `sql-studio.cmd` y `scripts/sql-studio.ps1` para iniciar, detener, reiniciar, ver estado y seguir logs en Windows con Docker local, Podman local, Podman en WSL o Docker en WSL.
- El lanzador crea `.env` desde `.env.example`, genera `APP_ACCESS_TOKEN` si falta y solo administra `web`, `api` y `parser`; nunca inicia ni detiene contenedores SQL Server externos.
- Al reconstruir imágenes usa `--build --force-recreate` para evitar que `podman-compose` mantenga contenedores con la imagen anterior; con `-NoBuild` inicia sin recrear.

### Seguridad y robustez de la API

- Errores tipados (`AppError`) con códigos estables (`INVALID_INPUT`, `HOST_NOT_ALLOWED`, `OBJECT_NOT_FOUND`, `RATE_LIMITED`, `PARSER_UNAVAILABLE`, `DEPENDENCY_EXPLORATION_TIMEOUT`, etc.) y validación de DTOs antes de abrir conexiones TDS.
- `APP_ACCESS_TOKEN` almacenado con `SecretString`, comparación en tiempo constante y `SQL_ALLOWED_HOSTS` con soporte opcional de `host:puerto` e IPv6.
- Rate limiting por IP con `429` y `Retry-After`, `ConcurrencyLimitLayer`, timeout de solicitudes y apagado ordenado (`SIGTERM`/`SIGINT`).
- `ParserClient` sin `.expect()`; los detalles del upstream se registran sanitizados y nunca se devuelven al cliente.
- Endpoints operativos `/health/live`, `/health/ready` y `/metrics` (Prometheus); `/metrics` bloqueado en Nginx.
- `--healthcheck-ready` nativo en el binario Rust sin depender de `curl`/`wget`.

### Observabilidad y correlación

- Logs JSON en API (`LOG_FORMAT=json|text`) con `service`, `version`, `request_id`, `method`, `route`, `status` y `latency_ms`.
- Propagación de `X-Request-Id` y `traceparent` entre Nginx, API y parser; Nginx genera un ID si el cliente no lo envía.
- Pruebas que capturan logs y verifican la ausencia de contraseñas y tokens.
- Métricas de solicitudes, latencia, operaciones SQL, errores de parser y truncamiento del grafo con etiquetas de baja cardinalidad.

### Parser .NET 10

- Kestrel limitado a 2 MiB por request, `CancellationToken` y timeout de análisis, `--healthcheck` nativo y `/metrics` Prometheus.
- `AnalysisService` dividido en archivos parciales cohesivos; reflexión en rutas calientes reemplazada por getters compilados cacheados (`AstReflectionHelper`).
- `[GeneratedRegex]` en análisis de T-SQL y pruebas de contrato/benchmark de fixtures.
- Cobertura con Coverlet y verificación de umbrales en CI (mínimo 75 % líneas y 70 % ramas; cobertura actual ~79 % / ~75 %).

### Reducción de consumo de recursos

- Healthchecks de `web`, `api` y `parser` cada 30 s; el parser verifica `/health` por loopback con `bash /dev/tcp` sin arrancar un runtime .NET en cada ciclo y se conserva `--healthcheck` por compatibilidad.
- Parser con Workstation GC (`ServerGarbageCollection=false`) y límite configurable de análisis concurrentes (`PARSER_MAX_CONCURRENT_ANALYSES`, default 2, rango 1–16); la espera de turno respeta timeout (`504`) y cancelación (`499`).
- API con runtime Tokio de hilos configurables (`API_WORKER_THREADS`, default 2, rango 1–16), `MALLOC_ARENA_MAX=2` en Compose y perfil release `lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`.
- Nginx con `worker_processes 1`, `worker_connections 512` y rutas temporales en `/tmp` mediante `web/nginx-main.conf`, conservando CSP, rate limiting y proxy.
- Plan `odd/tasks/plan-reduccion-recursos.md`, ficha `T-13` y ADR `0007`.

### Objetos cifrados y análisis de fuente local

- `GET /api/sql/allowed-hosts` devuelve los hosts configurados en `SQL_ALLOWED_HOSTS` (solo autenticado) y el campo «Servidor o IP» de la UI se convierte en un desplegable con esas entradas; al elegir `host:puerto` se completan host y puerto. Si el endpoint falla, la UI conserva un campo manual como respaldo.
- `POST /api/sql/objects` y `POST /api/sql/object` exponen `isEncrypted` calculado con `OBJECTPROPERTYEX(..., 'IsEncrypted')`.
- La ausencia de definición se clasifica en `422` con `OBJECT_ENCRYPTED`, `VIEW_DEFINITION_DENIED` (sin `VIEW DEFINITION`) o `DEFINITION_UNAVAILABLE`; el mensaje de objeto cifrado orienta a control de versiones, SSDT, DACPAC o análisis local.
- `POST /api/sql/dependency-graph` acepta objetos raíz cifrados y devuelve un grafo parcial de un nivel con `sys.sql_expression_dependencies` (aristas `metadata` sin línea de origen). Las dependencias cifradas se representan como hojas con `status: "encrypted"` y `isPartial: true`.
- La UI muestra un indicador «Cifrado» en el explorador, un panel explicativo sin apariencia de error de conexión/parser, un botón para explorar dependencias parciales y el aviso de grafo parcial.
- Nuevo flujo «Analizar archivo .sql local»: abre un `.sql` o permite pegar T-SQL, lo envía solo a `/api/analyze` y lo identifica como fuente local (no recuperada de SQL Server ni apta para exploración recursiva contra la base).
- ADR `0008`, ficha `T-14` y documentación de API/compatibilidad actualizadas.

### Búsqueda, calidad, impacto, comparación y exportación

- Reglas estáticas de calidad T-SQL en el parser (`SQL001`–`SQL005`: `SELECT *`, `NOLOCK`/`READUNCOMMITTED`, `UPDATE`/`DELETE` sin `WHERE`, cursores y `RAISERROR`) expuestas en `qualityFindings` de `/api/analyze` y en la nueva pestaña «Calidad» con salto a la línea.
- `POST /api/sql/definitions` busca texto en `sys.sql_modules` con `matchCount`, primera línea/columna y fragmento; el explorador lateral alterna entre búsqueda por nombre y búsqueda en definiciones.
- `POST /api/sql/impact` calcula el impacto inverso recursivo desde `sys.sql_expression_dependencies` con límites duros de profundidad/nodos, timeout de 90 s y notas de cobertura parcial; el grafo se muestra en la vista «Impacto inverso».
- Pestaña «Comparar»: analiza una versión propuesta (pegada o cargada desde `.sql`) y muestra diferencias línea a línea, deltas de dependencias y de hallazgos de calidad.
- Exportación de diagramas de flujo, dependencias e impacto a Mermaid y Graphviz DOT desde la interfaz (copiar o descargar `.mmd`/`.dot`).
- Documentación de API, README y changelog actualizados.

### Frontend

- Cliente API resiliente con `ApiError` tipado, `AbortController`, timeout configurable, limpieza de sesión ante `401` y cancelación de exploraciones/análisis.
- Accesibilidad WAI-ARIA en pestañas (`tablist`/`tab`/`tabpanel`, flechas, Home/End, roving `tabIndex`), toast con `role`/`aria-live`, `ErrorBoundary`, `copyCode` seguro y contraste ajustado en tema oscuro.
- Carga diferida (code splitting) de Monaco Editor y de las vistas de diagrama/dependencias/linaje; el bundle inicial baja de ~6,1 MB a ~277 kB (más chunks bajo demanda).
- Suite Vitest ampliada (137 pruebas en 15 archivos) con umbrales de cobertura de 90 % en sentencias, ramas, funciones y líneas.
- Suite E2E Playwright versionada con escenarios de temas, vista dividida/sincronización, navegación, toast y accesibilidad con `@axe-core/playwright`.
- ESLint con reglas de React Hooks y `jsx-a11y`; dependencias de desarrollo fijadas a versiones exactas.

### Contenedores, CI y documentación

- Nginx con fix de caché inmutable para `/theme-init.js`, correlación, `limit_req`, CSP sin `'unsafe-eval'`, `COOP`/`CORP` y `client_max_body_size`.
- Compose con healthchecks, `depends_on: service_healthy`, límites de CPU/RAM/pids, rotación de logs y `stop_grace_period: 30s`.
- Imágenes base fijadas por digest; Dockerfiles con caché de dependencias; `npm ci` obligatorio.
- CI con `fmt`, `clippy -D warnings`, pruebas Rust, cobertura .NET con umbrales, Vitest con umbrales, ESLint, build, auditoría npm, smoke E2E, validación de Compose y build de las tres imágenes; Dependabot semanal.
- ADRs `docs/adr/0001`–`0008`, documentación viva actualizada y plan `odd/tasks` cerrado.
- Corregido test Rust intermitente de logging (`structured_json_logs_include_request_id_and_never_contain_secrets`) aislándolo en su propio binario de test con subscriber global.
- Corregido el arranque del contenedor `web` con rootfs de solo lectura: Nginx genera `real-ip.conf` en `/tmp` (writable) en lugar de `/etc/nginx/snippets`. El job `containers` ahora levanta el stack con `--wait` y verifica `/health`, `/health/ready`, `/` y el bloqueo `403` de `/metrics`.

## 0.3.0 — Dependencias recursivas y linaje de datos

- Se agregan partes estructuradas de nombres de objeto: servidor, base de datos, esquema y objeto.
- Se agrega `DataLineageAnalyzer`, basado en AST, para identificar relaciones de origen-destino en INSERT, UPDATE, DELETE, MERGE, SELECT INTO y CREATE VIEW.
- Se expone `lineage` en `/api/analyze`, con nodos, aristas, líneas y notas de completitud.
- Se agrega `POST /api/sql/dependency-graph` para recorrer procedimientos, vistas y funciones de manera recursiva.
- El recorrido usa una sola conexión SQL por solicitud, detecta referencias repetidas/ciclos y aplica límites duros de profundidad y cantidad de nodos.
- Tablas se muestran como hojas; referencias no resueltas y externas se distinguen visualmente.
- Se agregan las vistas interactivas «Mapa recursivo» y «Linaje» con React Flow y ELK.js.
- Se agregan pruebas de referencia para linaje INSERT/SELECT, CREATE VIEW, nombres estructurados de dependencias y SQL dinámico.

### Endurecimiento y calidad (Unreleased)

- Errores tipados, logs JSON con correlación y redacción, endpoints `/health/live`, `/health/ready` y `/metrics`, rate limiting, timeouts y límites de concurrencia.
- Frontend con cliente API resiliente, WAI-ARIA, `ErrorBoundary`, umbral de cobertura del 90 % y carga diferida de Monaco/diagramas.
- Parser con `AnalysisService` dividido, getters compilados cacheados, Coverlet y cobertura medida (~79 % líneas / ~75 % ramas).
- Suite E2E Playwright con axe-core, dependencias exactas en frontend, imágenes Docker fijadas por digest y CI con validación de Compose/build de imágenes.
- Documentación viva y ADRs `0001`–`0006`; test de logging Rust aislado en su propio binario para eliminar intermitencias.

### Limitaciones conocidas

- El linaje es estático y conservador: no evalúa condiciones ni determina qué ramas se ejecutarán.
- SQL dinámico, nombres calculados, dependencias CLR y referencias cross-server/cross-database pueden dejar el grafo incompleto. Las funciones escalares se reconocen cuando ScriptDom las representa como llamadas cualificadas con esquema; las llamadas no cualificadas pueden ser funciones integradas o definidas por el usuario y no se expanden.
- Las referencias de una sentencia DML pueden abarcar subconsultas anidadas; se muestran como relaciones sintácticas, no como prueba de transferencia efectiva.
- Las referencias sin esquema se resuelven con el esquema predeterminado de la sesión y después `dbo`; si no existe coincidencia, quedan como no resueltas.
- Los sinónimos se muestran como hojas; su `base_object_name` no se sigue todavía.

## 0.2.0 — Grafo de flujo de control

- Construcción de grafo de flujo estático desde el AST ScriptDom.
- Ramas IF/ELSE, ciclos WHILE, TRY/CATCH, transacciones y transferencias de control.
- Diagnósticos y marcado de flujo parcial.
