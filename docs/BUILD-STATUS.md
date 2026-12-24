# Estado de validación — 0.3.0 + endurecimiento (2026-12-24)

## Implementado en el código

### Parser .NET 10

- Contratos ampliados con nombres de dependencias estructurados (servidor/base/esquema/objeto).
- `DataLineageAnalyzer` para INSERT, UPDATE, DELETE, MERGE, SELECT INTO y CREATE VIEW; objetos escritos conservan rol de destino.
- Dependencias de funciones escalares cualificadas por esquema; sinónimos y referencias externas como hojas.
- `AnalysisService` dividido en archivos parciales (`AnalysisService.cs`, `.Flow.cs`, `.Dependencies.cs`) sin cambiar el contrato público.
- `AstReflectionHelper` cachea getters compilados (`Expression.Lambda`) por tipo/propiedad; reflexión acotada a tipos de ScriptDom.
- Kestrel con límite de 2 MiB, `CancellationToken`/timeout de análisis, `--healthcheck` nativo, logs estructurados y `/metrics` Prometheus.
- `[GeneratedRegex]` y pruebas de contrato JSON, fixtures, casos límite y benchmark p50/p95.
- Coverlet recolectando cobertura con umbral verificado en CI (75 % líneas / 70 % ramas).

### API Rust

- `AppError` tipado con códigos estables y validación de DTOs antes de abrir conexiones TDS; `SecretString` para `APP_ACCESS_TOKEN`; `SQL_ALLOWED_HOSTS` con soporte `host:puerto` e IPv6.
- `ParserClient` sin `.expect()`, con detalles internos sanitizados y nunca devueltos al cliente.
- Logs JSON opcionales (`LOG_FORMAT`), correlación `X-Request-Id`/`traceparent`, redacción probada.
- `/health/live`, `/health/ready`, `/metrics`, `--healthcheck-ready`.
- Rate limiting por IP (`429` + `Retry-After`), `ConcurrencyLimitLayer`, timeout de solicitudes y apagado ordenado.
- `dependency_explorer` reutiliza una conexión TDS por recorrido y procesa lotes del frontier con hasta 4 llamadas concurrentes al parser preservando orden.

### Frontend

- Cliente API resiliente (`ApiError`, timeout, `AbortController`, limpieza ante `401`, cancelación de operaciones).
- Accesibilidad WAI-ARIA en pestañas y toast, `ErrorBoundary`, `copyCode` seguro, contraste ajustado en tema oscuro.
- Monaco con `editor.api` + contribuciones SQL necesarias; `SqlEditor`, `FlowDiagram`, `DependencyGraphView` y `DataLineageView` con carga diferida.
- Vitest + Testing Library + jsdom con umbrales del 90 % en sentencias, ramas, funciones y líneas.
- Suite E2E Playwright con axe-core en `web/e2e/`; `e2e:smoke` sin SQL para CI y suite completa parametrizada por `E2E_*`.

### Contenedores, CI y documentación

- Nginx: CSP sin `'unsafe-eval'`, `COOP`/`CORP`, rate limiting, correlación, caché corregida para `/theme-init.js` y `/metrics` bloqueado (`403`).
- Compose: healthchecks, `depends_on: service_healthy`, límites CPU/RAM/pids, rotación de logs y `stop_grace_period: 30s`.
- Imágenes base fijadas por digest; Dockerfiles con caché de dependencias; `npm ci` obligatorio.
- CI: backend (fmt/clippy/tests/build), parser (build/tests/cobertura/auditoría NuGet), containers (`compose config` + build de 3 imágenes), frontend (lint/coverage/build/audit), e2e-smoke; Dependabot semanal.
- ADRs `docs/adr/0001`–`0006` y documentación viva actualizada.

## Evidencia ejecutada el 2026-12-24

### Frontend (`web/`)

| Comando | Resultado |
|---|---|
| `npm run lint` | ✅ Sin errores (ESLint + React Hooks + `jsx-a11y`) |
| `npm run coverage` | ✅ **128/128 tests en 14 archivos**; 99.57 % sentencias, 96 % ramas, 100 % funciones, 99.76 % líneas; umbral 90 % superado |
| `npm run build` | ✅ `tsc` + Vite OK; chunk inicial ~277 kB (gzip ~88 kB); `SqlEditor` (Monaco) ~3.24 MB y chunk compartido de diagramas ~1.70 MB bajo demanda |
| `npm run e2e:smoke` | ✅ 3/3 contra `vite preview` (login, temas, toast accesible) |
| `npm run e2e` (suite completa) | ✅ 7/7 contra el stack WSL `http://localhost:8088` |

### Backend Rust (`backend/`)

| Comando | Resultado |
|---|---|
| `cargo fmt --all -- --check` | ✅ |
| `cargo clippy --all-targets -- -D warnings` | ✅ Sin warnings |
| `cargo test --all-targets` | ✅ **27 tests** (21 unitarios + 5 integración HTTP + 1 integración de logging); 5 corridas completas consecutivas sin intermitencias |

### Parser .NET 10 (Podman `mcr.microsoft.com/dotnet/sdk:10.0`)

| Comando | Resultado |
|---|---|
| `dotnet test parser.tests/SqlAnalyzer.Tests.csproj -c Release --collect:"XPlat Code Coverage"` | ✅ **67/67 tests** |
| `python3 parser.tests/check_coverage.py ... --min-line 75 --min-branch 70` | ✅ Líneas **79.01 %**, ramas **75.39 %** |
| Benchmark de fixtures (200 iteraciones) | `v02-control-flow.sql`: p50 **0.804 ms**, p95 **1.718 ms**; `v03-dependencies-lineage.sql`: p50 **0.721 ms**, p95 **1.670 ms** |

### Stack real

- Stack WSL rootless Podman en `http://localhost:8088` reconstruido con los tres servicios endurecidos (`healthy`); `/health/ready` `200`, `/metrics` público `403`, logs JSON de API y apagado ordenado verificados.
- E2E completo validado con `TestDb`, login de prueba dedicado y objeto `dbo.spUxFlowTest`.
- `docker-compose.yml` + `docker-compose.local.yml` validados localmente con `podman-compose config`; las tres imágenes con digests fijados se construyeron localmente con Podman y el job `containers` del CI repite `docker compose config` + build en GitHub Actions (pendiente de ejecución en remoto al publicar).

## Validaciones recomendadas antes de producción

- Repetir E2E completo en CI con un SQL Server de servicio si se desea cobertura continua (hoy `e2e-smoke` corre en CI y la suite completa se ejecuta contra el stack local).
- Validar contra instancias SQL Server 2008 R2 y modernas, permisos `VIEW DEFINITION`, TLS, esquemas duplicados y procedimientos reales.
- Configurar alertas sobre `/health/ready` y `/metrics` desde la red interna.
