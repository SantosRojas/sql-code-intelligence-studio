# Estado de validación — 0.3.0 + endurecimiento y optimización de recursos (2026-12-24)

## Implementado en el código

### Parser .NET 10

- Contratos ampliados con nombres de dependencias estructurados (servidor/base/esquema/objeto).
- `DataLineageAnalyzer` para INSERT, UPDATE, DELETE, MERGE, SELECT INTO y CREATE VIEW; objetos escritos conservan rol de destino.
- Dependencias de funciones escalares cualificadas por esquema; sinónimos y referencias externas como hojas.
- `AnalysisService` dividido en archivos parciales (`AnalysisService.cs`, `.Flow.cs`, `.Dependencies.cs`) sin cambiar el contrato público.
- `AstReflectionHelper` cachea getters compilados (`Expression.Lambda`) por tipo/propiedad; reflexión acotada a tipos de ScriptDom.
- Kestrel con límite de 2 MiB, `CancellationToken`/timeout de análisis, `--healthcheck` nativo, logs estructurados y `/metrics` Prometheus.
- Workstation GC (`ServerGarbageCollection=false`) y límite configurable de análisis concurrentes (`PARSER_MAX_CONCURRENT_ANALYSES`, default 2) mediante `AnalysisConcurrencyLimiter`; la espera de turno cuenta para el timeout (`504`) y respeta la cancelación (`499`).
- Filtro de logs de hosting de ASP.NET Core por debajo de `Warning` para evitar ruido por healthchecks manteniendo los logs estructurados propios.
- `[GeneratedRegex]` y pruebas de contrato JSON, fixtures, casos límite y benchmark p50/p95.
- Coverlet recolectando cobertura con umbral verificado en CI (75 % líneas / 70 % ramas).

### API Rust

- `AppError` tipado con códigos estables y validación de DTOs antes de abrir conexiones TDS; `SecretString` para `APP_ACCESS_TOKEN`; `SQL_ALLOWED_HOSTS` con soporte `host:puerto` e IPv6.
- Objetos cifrados: `isEncrypted`, errores `OBJECT_ENCRYPTED`/`VIEW_DEFINITION_DENIED`/`DEFINITION_UNAVAILABLE`, `isPartial` en el grafo y fallback parcial con `sys.sql_expression_dependencies` para raíces cifradas.
- `GET /api/sql/allowed-hosts` devuelve la lista configurada en `SQL_ALLOWED_HOSTS` para el selector de servidor de la UI.
- `ParserClient` sin `.expect()`, con detalles internos sanitizados y nunca devueltos al cliente.
- Logs JSON opcionales (`LOG_FORMAT`), correlación `X-Request-Id`/`traceparent`, redacción probada.
- `/health/live`, `/health/ready`, `/metrics`, `--healthcheck-ready`.
- Rate limiting por IP (`429` + `Retry-After`), `ConcurrencyLimitLayer`, timeout de solicitudes y apagado ordenado.
- Runtime Tokio multihilo explícito con `API_WORKER_THREADS` (default 2, rango 1–16), `MALLOC_ARENA_MAX=2` en Compose y perfil release con `lto = "thin"`, `codegen-units = 1` y `strip = "symbols"`.
- `dependency_explorer` reutiliza una conexión TDS por recorrido y procesa lotes del frontier con hasta 4 llamadas concurrentes al parser preservando orden.

### Frontend

- Cliente API resiliente (`ApiError`, timeout, `AbortController`, limpieza ante `401`, cancelación de operaciones).
- Accesibilidad WAI-ARIA en pestañas y toast, `ErrorBoundary`, `copyCode` seguro, contraste ajustado en tema oscuro.
- Monaco con `editor.api` + contribuciones SQL necesarias; `SqlEditor`, `FlowDiagram`, `DependencyGraphView` y `DataLineageView` con carga diferida.
- Indicador «Cifrado» en el explorador; panel de objeto sin definición; grafo parcial con nodos cifrados y aristas `metadata`; modal de análisis de archivo `.sql` o T-SQL pegado como fuente local.
- Campo de servidor como desplegable con los hosts permitidos por el backend (parseo de `host:puerto`/IPv6 y campo manual de respaldo).
- Vitest + Testing Library + jsdom con umbrales del 90 % en sentencias, ramas, funciones y líneas.
- Suite E2E Playwright con axe-core en `web/e2e/`; `e2e:smoke` sin SQL para CI y suite completa parametrizada por `E2E_*`.

### Contenedores, CI y documentación

- Nginx: CSP sin `'unsafe-eval'`, `COOP`/`CORP`, rate limiting, correlación, caché corregida para `/theme-init.js` y `/metrics` bloqueado (`403`). `web/nginx-main.conf` fija `worker_processes 1`, `worker_connections 512`, logs a stderr y rutas temporales en `/tmp`.
- Compose: healthchecks cada 30 s con comprobación loopback liviana del parser (`bash /dev/tcp`) sin arrancar otro runtime .NET, `depends_on: service_healthy`, límites CPU/RAM/pids, rotación de logs y `stop_grace_period: 30s`.
- Imágenes base fijadas por digest; Dockerfiles con caché de dependencias; `npm ci` obligatorio.
- CI: backend (fmt/clippy/tests/build), parser (build/tests/cobertura/auditoría NuGet), containers (`compose config` + build de 3 imágenes), frontend (lint/coverage/build/audit), e2e-smoke; Dependabot semanal.
- ADRs `docs/adr/0001`–`0008` y documentación viva actualizada.

## Evidencia ejecutada el 2026-12-24

### Frontend (`web/`)

| Comando | Resultado |
|---|---|
| `npm run lint` | ✅ Sin errores (ESLint + React Hooks + `jsx-a11y`) |
| `npm run coverage` | ✅ **137/137 tests en 15 archivos**; 99.59 % sentencias, 96.30 % ramas, 100 % funciones, 99.77 % líneas; umbral 90 % superado |
| `npm run build` | ✅ `tsc` + Vite OK; chunk inicial ~277 kB (gzip ~88 kB); `SqlEditor` (Monaco) ~3.24 MB y chunk compartido de diagramas ~1.70 MB bajo demanda |
| `npm run e2e:smoke` | ✅ 3/3 contra `vite preview` (login, temas, toast accesible) |
| `npm run e2e` (suite completa) | ✅ 7/7 contra el stack WSL `http://localhost:8088` |
| `nginx -t` (T-13) | ✅ Configuración válida dentro del contenedor `web`; sin cambios en `web/src` |

### Backend Rust (`backend/`)

| Comando | Resultado |
|---|---|
| `cargo fmt --all -- --check` | ✅ |
| `cargo clippy --all-targets -- -D warnings` | ✅ Sin warnings |
| `cargo test --all-targets` | ✅ **35 tests** (28 unitarios + 6 integración HTTP + 1 integración de logging) |
| `cargo build --release` | ✅ Perfil release con `lto = "thin"`, `codegen-units = 1`, `strip = "symbols"` (2m47s en Windows local) |

### Parser .NET 10 (Podman `mcr.microsoft.com/dotnet/sdk:10.0`)

| Comando | Resultado |
|---|---|
| `dotnet test parser.tests/SqlAnalyzer.Tests.csproj -c Release --collect:"XPlat Code Coverage"` | ✅ **77/77 tests** |
| `python3 parser.tests/check_coverage.py ... --min-line 75 --min-branch 70` | ✅ Líneas **79.01 %**, ramas **75.39 %** |
| Benchmark de fixtures (200 iteraciones, 3 corridas posteriores) | `v02-control-flow.sql`: p50 **0.792–0.796 ms**, p95 **1.342–2.028 ms**; `v03-dependencies-lineage.sql`: p50 **0.584–0.731 ms** (corrida inicial en frío 1.142 ms), p95 **1.033–1.936 ms**; sin regresión sostenida frente a la referencia previa (`v02` 0.804 ms / `v03` 0.721 ms p50) |

### Stack real

- Stack WSL rootless Podman en `http://localhost:8088` reconstruido con los tres servicios endurecidos y optimizados (`healthy`); `/health/ready` `200`, `/metrics` público `403`, logs JSON de API y apagado ordenado verificados.
- `podman compose -f docker-compose.yml -f docker-compose.local.yml config --quiet` ✅ y `nginx -t` ✅. Variables observadas en contenedores: `API_WORKER_THREADS=2`, `MALLOC_ARENA_MAX=2`, `PARSER_MAX_CONCURRENT_ANALYSES=2`, `DOTNET_EnableDiagnostics=0`.
- Nginx con un master y un worker (`worker_processes 1`); API con 3 hilos en `/proc/1/status` (principal + 2 workers de Tokio).
- Consumo medido con `podman stats --no-stream` en reposo (2026-12-24):

| Servicio | Línea base | Post-cambio inmediato tras rebuild |
|---|---|---|
| parser | 62.78 MB · 0.78 % CPU · 14 PIDs | 26.45 MB · 0.88 % CPU · 15 PIDs |
| api | 6.58 MB · 0.05 % CPU · 3 PIDs | 1.22 MB · 0.04 % CPU · 3 PIDs |
| web | 12.42 MB · 0.02 % CPU · 13 PIDs | 2.62 MB · 0.05 % CPU · 2 PIDs |

> La medición posterior se tomó inmediatamente después de recrear los contenedores (caché de página en frío) y los PIDs/CPU fluctúan con la ejecución periódica de healthchecks; la reducción de PIDs de Nginx y la memoria en reposo son consistentes con los cambios aplicados.
- E2E completo validado con `TestDb`, login de prueba dedicado y objeto `dbo.spUxFlowTest`.
- `docker-compose.yml` + `docker-compose.local.yml` validados localmente con `podman-compose config`; las tres imágenes con digests fijados se construyeron localmente con Podman y el job `containers` del CI repite `docker compose config` + build en GitHub Actions (pendiente de ejecución en remoto al publicar).

## Validaciones recomendadas antes de producción

- Repetir E2E completo en CI con un SQL Server de servicio si se desea cobertura continua (hoy `e2e-smoke` corre en CI y la suite completa se ejecuta contra el stack local).
- Validar contra instancias SQL Server 2008 R2 y modernas, permisos `VIEW DEFINITION`, TLS, esquemas duplicados y procedimientos reales.
- Configurar alertas sobre `/health/ready` y `/metrics` desde la red interna.
- Comparar `docker stats` en el entorno de producción durante varios ciclos de healthcheck; ajustar `PARSER_MAX_CONCURRENT_ANALYSES` o `API_WORKER_THREADS` solo si se aumenta la cuota de CPU.
