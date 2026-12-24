# Plan de reducción de consumo de recursos — SQL Code Intelligence Studio

- **Objetivo:** reducir CPU y memoria en reposo y acotar picos de recursos sin degradar la latencia ni el throughput de la aplicación.
- **Alcance:** healthchecks de Compose, parser .NET 10, API Rust, Nginx del frontend y documentación operativa. No cambia el contrato HTTP, la UI ni el comportamiento funcional.
- **Estrategia de entrega:** medición de línea base → cambios pequeños y reversibles → medición posterior → suites de pruebas. Commits locales por unidad de trabajo, sin push sin autorización explícita.
- **Runners:** Rust (`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --all-targets`, `cargo build --release`); .NET 10 vía Podman (`mcr.microsoft.com/dotnet/sdk:10.0`); stack WSL Podman (`http://localhost:8088`); Frontend sin cambios funcionales (validación E2E smoke opcional).

## Specs

- **S1 (R1 — Healthchecks livianos y menos frecuentes):** reemplazar el healthcheck del parser `dotnet SqlAnalyzer.dll --healthcheck` por una comprobación HTTP loopback con `bash /dev/tcp` incluido en la imagen (sin instalar `curl`/`wget` ni nuevas capas), y cambiar los tres healthchecks de `interval: 15s` a `interval: 30s` con `start_period` explícito. Mantener `/health` y `/health/ready` como señales de readiness y el flag `--healthcheck` del parser por compatibilidad.
- **S2 (R2 — Memoria y concurrencia del parser .NET):** desactivar Server GC en `SqlAnalyzer.csproj` (`<ServerGarbageCollection>false</ServerGarbageCollection>`, equivalente a Workstation GC para reducir heaps/RSS con la concurrencia baja actual). Agregar `PARSER_MAX_CONCURRENT_ANALYSES` (default `2`, rango `1..16`) con `SemaphoreSlim` inyectado; la espera de turno computa dentro del timeout de análisis existente (`504` si expira, `499` si el cliente cancela). Cobertura con pruebas de opciones y del gate.
- **S3 (R3 — Hilos, allocator y build de la API Rust):** agregar `API_WORKER_THREADS` (default `2`, rango `1..16`), construir el runtime Tokio explícitamente en `main` (healthcheck con runtime current-thread) y exponer el valor en `AppConfig`. Fijar `MALLOC_ARENA_MAX=2` en el contenedor de la API. Agregar al perfil release `lto = "thin"`, `codegen-units = 1` y `strip = "symbols"`. Cobertura con pruebas unitarias de parsing/validación.
- **S4 (R4 — Nginx con un solo worker):** aportar `web/nginx-main.conf` con `worker_processes 1`, `worker_connections 512`, `pid /tmp/nginx.pid`, logs a stderr y las rutas temporales en `/tmp`, manteniendo `include /etc/nginx/conf.d/*.conf` y `mime.types`; copiarlo en `web/Dockerfile` sobre `/etc/nginx/nginx.conf`. Sin cambios en el bloque `server` ni en CSP.
- **S5 (R5 — Documentación, ADR y evidencia):** actualizar `README.md`, `.env.example`, `docker-compose.yml`, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT-CHECKLIST.md`, `docs/BUILD-STATUS.md`, `docs/CHANGELOG.md`, `docs/adr/0007-reduccion-recursos-contenedores.md`, `odd/tasks/README.md`, esta ficha y `T-13-reduccion-recursos.md`; registrar mediciones reales antes/después en WSL Podman.

## Tasks

- [x] **R1** (S1) · Ruta: `inline` · Estado: `done` — Healthchecks livianos (`bash /dev/tcp`) e `interval: 30s` en Compose.
- [x] **R2** (S2) · Ruta: `inline` · Estado: `done` — Workstation GC, `PARSER_MAX_CONCURRENT_ANALYSES` y gate de concurrencia con pruebas (77/77 .NET).
- [x] **R3** (S3) · Ruta: `inline` · Estado: `done` — `API_WORKER_THREADS`, runtime Tokio explícito, `MALLOC_ARENA_MAX=2` y perfil release (28 tests Rust, build release OK).
- [x] **R4** (S4) · Ruta: `inline` · Estado: `done` — `nginx-main.conf` con un worker y copia en `web/Dockerfile`; `nginx -t` OK y stack `healthy`.
- [x] **R5** (S5) · Ruta: `inline` · Estado: `done` — Verificación, mediciones, ADR 0007 y documentación de cierre.

## Medición de referencia

| Recurso | Línea base (2026-12-24, WSL Podman, reposo) | Objetivo |
| --- | --- | --- |
| Parser (memoria / CPU / PIDs) | 62.78 MB / ~0.78 % / 14 | Reducir RSS en reposo y evitar picos por `dotnet --healthcheck` cada 15 s |
| API (memoria / CPU / PIDs) | 6.58 MB / ~0.05 % / 3 | Mantener RSS y latencia; capar hilos/arenas |
| Web (memoria / CPU / PIDs) | 12.42 MB / ~0.02 % / 13 | Reducir PIDs/RSS con 1 worker Nginx |

Las mediciones posteriores y la latencia de referencia (`/api/analyze` y parser) se documentan en `docs/BUILD-STATUS.md` y `T-13-reduccion-recursos.md` al cierre.

### Medición posterior (2026-12-24, WSL Podman, reposo tras rebuild)

| Servicio | Memoria | CPU | PIDs |
| --- | --- | --- | --- |
| parser | 26.45 MB | 0.88 % | 15 |
| api | 1.22 MB | 0.04 % | 3 |
| web | 2.62 MB | 0.05 % | 2 |

Nginx quedó con 1 master + 1 worker; API con 2 worker threads de Tokio (`Threads: 3` en `/proc/1/status`); `nginx -t` y `podman compose config --quiet` OK; `/health/ready` `200` y `/metrics` público `403`. La memoria post-cambio se tomó con caché en frío tras recrear los contenedores; el benchmark del parser se mantuvo en rango (`v02` p50 0.792–0.796 ms; `v03` p50 0.584–0.731 ms en 3 corridas posteriores, con una corrida inicial en frío de 1.142 ms).

## Verificación

- `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --all-targets` y `cargo build --release` en `backend/`.
- `dotnet test parser.tests/SqlAnalyzer.Tests.csproj -c Release --collect:"XPlat Code Coverage"` y `python3 parser.tests/check_coverage.py parser.tests/TestResults --min-line 75 --min-branch 70` (vía Podman SDK 10).
- `podman compose -f docker-compose.yml -f docker-compose.local.yml config --quiet`, rebuild de las tres imágenes en WSL y verificación de healthchecks (`healthy`), `/health/ready`, `/metrics` y latencia de `/api/analyze`.
- `npm run lint`, `npm run coverage`, `npm run build` y `npm run e2e:smoke` (sin cambios funcionales en frontend; solo cambia configuración de Nginx).

## Riesgos y reversión

- **Healthchecks:** detectar fallos tarda más (hasta ~30 s por intento); se mitiga con `retries: 3` y `start_period`. El check por `bash /dev/tcp` verifica solo la respuesta HTTP; `/health/ready` de la API sigue comprobando el parser.
- **Concurrencia del parser:** con más de 2 análisis simultáneos se encola; en un contenedor de 1 CPU no se pierde paralelismo real. Configurable por entorno si se necesita más capacidad.
- **Hilos de Tokio:** 2 hilos cubren la carga I/O-bound de la API; si se requiere más, `API_WORKER_THREADS` lo ajusta sin recompilar.
- **Release LTO:** aumenta el tiempo de compilación; no cambia comportamiento. `panic` sigue siendo `unwind`.
- **Reversión:** cada cambio es independiente y se puede revertir por separado (`git revert` del commit o ajuste de variables de entorno / Compose).

## Log

- **L1 (2026-12-24):** pedido del usuario: «para reducir el consumo de recursos crees q se puede hacer algo sin comprometer el desempeno de la app?» y «arma el plan en odd y prosigue». Se priorizan reducción de trabajo periódico (healthchecks), picos de memoria del parser y configuración de contenedores; quedan fuera compresión pregenerada con gzip y cambios de defaults de rate limiting por ser opcionales de mayor alcance.
- **L2 (2026-12-24, cierre):** implementadas R1–R5 en un commit local (sin push). Verificación: Rust fmt/clippy/28 tests/build release OK; .NET 77/77 tests, cobertura 79.01 % líneas / 75.39 % ramas; Compose config y `nginx -t` OK; stack WSL `healthy` con `/health/ready` 200 y `/metrics` público 403; recursos en reposo reducidos (parser 26.45 MB / 15 PIDs, api 1.22 MB / 3 PIDs, web 2.62 MB / 2 PIDs) y benchmark del parser sin regresión sostenida de p50. Documentación: ADR 0007, README, CHANGELOG, BUILD-STATUS, ARCHITECTURE, DEPLOYMENT-CHECKLIST, `.env.example`, `odd/tasks/README.md`, esta ficha y `T-13`.
