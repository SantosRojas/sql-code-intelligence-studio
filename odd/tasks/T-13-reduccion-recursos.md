# T-13 — Reducción de consumo de recursos y optimización de contenedores

**Prioridad:** P2 · **Esfuerzo:** M · **Depende de:** T-10, T-11

## Objetivo

Reducir el consumo de CPU y memoria en reposo y los picos bajo carga, sin degradar la latencia ni el throughput de la aplicación.

## Evidencia (línea base)

- `docker-compose.yml`: healthchecks cada `15s`; el del parser ejecuta `dotnet SqlAnalyzer.dll --healthcheck`, lo que arranca un runtime .NET completo en cada comprobación.
- `parser/SqlAnalyzer.csproj`: sin configuración de GC explícita; ASP.NET Core puede usar Server GC y heaps por CPU en un contenedor con `cpus: 1.0` y `mem_limit: 512m`.
- `parser/AnalysisEndpoints.cs`: cada análisis se ejecuta con `Task.Run` sin límite de concurrencia; el API admite hasta 64 solicitudes concurrentes.
- `backend/src/main.rs`: `#[tokio::main]` toma el número de hilos por defecto; el contenedor de la API puede abrir más hilos/arenas de los necesarios para una carga I/O-bound.
- `web/Dockerfile`: la imagen base de Nginx usa `worker_processes auto` (un worker por CPU del host aunque el contenedor tenga `cpus: 0.5`).
- Medición WSL Podman en reposo: parser 62.78 MB / 0.78 % CPU / 14 PIDs; API 6.58 MB / 0.05 % CPU / 3 PIDs; web 12.42 MB / 0.02 % CPU / 13 PIDs.

## Alcance

1. **Healthchecks:** HTTP loopback liviano en el parser con `bash /dev/tcp` (sin instalar paquetes) y `interval: 30s` en los tres servicios.
2. **Parser .NET:** Workstation GC (`ServerGarbageCollection=false`), concurrencia acotada configurable (`PARSER_MAX_CONCURRENT_ANALYSES`, default 2) y timeout/cancelación durante la espera.
3. **API Rust:** `API_WORKER_THREADS` (default 2), runtime Tokio explícito, `MALLOC_ARENA_MAX=2` en Compose y perfil release optimizado (`lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`).
4. **Nginx:** `nginx-main.conf` con `worker_processes 1` y `worker_connections 512`, conservando CSP y configuración del servidor.
5. **Documentación y medición:** ADR 0007, README, `.env.example`, guías operativas, plan y esta ficha con evidencia de mejora.

## Criterios de aceptación

- [x] El healthcheck del parser ya no inicia un proceso `dotnet` completo.
- [x] El parser tiene GC workstation y un gate de concurrencia probado (espera cancelable, timeout, liberación).
- [x] La API compila con perfil release optimizado, acepta `API_WORKER_THREADS` validado y lo aplica al runtime.
- [x] Nginx corre con un único worker y el contenedor queda `healthy` sin errores de configuración.
- [x] `podman compose config` valida y el stack reconstruido responde `200` en `/health/ready` con métricas operativas.
- [x] Documentación y ADR 0007 actualizados con la medición posterior.

## Verificación

```bash
cd backend
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test --all-targets
cargo build --release

# Parser vía Podman SDK 10
podman run --rm -v "$PWD":/src -w /src mcr.microsoft.com/dotnet/sdk:10.0 \
  dotnet test parser.tests/SqlAnalyzer.Tests.csproj -c Release --collect:"XPlat Code Coverage"
python3 parser.tests/check_coverage.py parser.tests/TestResults --min-line 75 --min-branch 70

# Stack WSL
podman compose -f docker-compose.yml -f docker-compose.local.yml config --quiet
podman compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
curl -i http://localhost:8088/health/ready
podman stats --no-stream
```

## Riesgos y notas

- `bash /dev/tcp` solo comprueba que el parser responde HTTP en `/health`; la verificación profunda sigue en `/health/ready` de la API.
- Ajustar `PARSER_MAX_CONCURRENT_ANALYSES` si se necesita atender más análisis en paralelo con más CPU asignada.
- El perfil release con LTO encarece el build; no afecta el runtime.

## Estado de cierre

**Cerrada (2026-12-24, commit local sin push).**

- **R1 — Healthchecks:** `docker-compose.yml` con `interval: 30s`, `timeout: 5s`, `retries: 3`, `start_period: 10s` en `web`, `api` y `parser`; el parser comprueba `GET /health` por `bash /dev/tcp` sin arrancar `dotnet`. Flag `--healthcheck` conservado.
- **R2 — Parser:** `<ServerGarbageCollection>false</ServerGarbageCollection>`, `ParserOptions.MaxConcurrentAnalyses` (`PARSER_MAX_CONCURRENT_ANALYSES`, default 2, rango 1–16), `AnalysisConcurrencyLimiter` inyectado en `/analyze`, espera dentro del timeout (`504`) y cancelación (`499`). Pruebas nuevas de opciones, límite, timeout en cola y liberación; filtro de logs de hosting a `Warning`.
- **R3 — API Rust:** `API_WORKER_THREADS` (default 2, rango 1–16) en `AppConfig` con pruebas; runtime Tokio multihilo explícito en `main` y current-thread para healthcheck; `MALLOC_ARENA_MAX=2` en Compose; perfil release `lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`.
- **R4 — Nginx:** `web/nginx-main.conf` con `worker_processes 1`, `worker_connections 512`, logs a stderr y temporales en `/tmp`; `web/Dockerfile` lo copia a `/etc/nginx/nginx.conf`; `nginx -t` OK y 1 master + 1 worker en ejecución.
- **R5 — Verificación y documentación:** `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --all-targets` (**28/28**), `cargo build --release` OK; `dotnet test` (**77/77**) y cobertura **79.01 % líneas / 75.39 % ramas**; benchmark post-cambio `v02` p50 0.792–0.796 ms, `v03` p50 0.584–0.731 ms (3 corridas); `podman compose config --quiet` OK; stack WSL `healthy`, `/health/ready` 200, `/metrics` público 403; `podman stats --no-stream`: parser 26.45 MB / 0.88 % / 15 PIDs, api 1.22 MB / 0.04 % / 3 PIDs, web 2.62 MB / 0.05 % / 2 PIDs (medición inmediata tras rebuild, caché en frío). ADR `docs/adr/0007-reduccion-recursos-contenedores.md`, README, `.env.example`, CHANGELOG, BUILD-STATUS, ARCHITECTURE, DEPLOYMENT-CHECKLIST, `odd/tasks/README.md` y plan actualizados.
- **Nota:** los cambios se registraron en un commit local; no se realizó push.
