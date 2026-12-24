# ADR 0006 — Endurecimiento de contenedores, healthchecks nativos y política HTTP

- **Estado:** Aceptada
- **Fecha:** 2026-12-23

## Contexto

Las imágenes mínimas de runtime (`debian:bookworm-slim` para API y `mcr.microsoft.com/dotnet/aspnet:10.0` para parser) no incluyen `curl` ni `wget`. Instalar utilidades de red en contenedores de producción aumenta la superficie de ataque, mientras que omitir healthchecks impide ordenar el arranque con `condition: service_healthy`.

## Decisión

1. **Healthchecks nativos sin dependencias externas:** tanto el binario Rust (`sql-code-intelligence-api --healthcheck-ready`) como el servicio .NET (`dotnet SqlAnalyzer.dll --healthcheck`) implementan un modo CLI liviano de comprobación HTTP loopback con timeout de 3 s. `web` utiliza `wget` incluido en `nginx-unprivileged:1.29-alpine`.
2. **Límites operativos y aislamiento:** mantener `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true` y red interna `parser-internal`; agregar `mem_limit`, `cpus`, `pids_limit`, rotación de logs (`json-file`, `10m × 3`) y `depends_on: condition: service_healthy`.
3. **Protección contra abuso y apagado limpio:** rate limiting en Nginx (`limit_req_zone` `120r/m`, `burst=30`, `429`) y en API (`RateLimiter` con `Retry-After`), `ConcurrencyLimitLayer`, `request_timeout`, Kestrel `MaxRequestBodySize = 2 MiB`, `CancellationToken` en `/analyze` y apagado ordenado (`SIGTERM`/`SIGINT`) en Axum.
4. **Política HTTP:** añadir `Cross-Origin-Opener-Policy: same-origin` y `Cross-Origin-Resource-Policy: same-origin`, y retirar `'unsafe-eval'` de `script-src` tras verificar compatibilidad en producción con Monaco Editor.

## Consecuencias

- Menor superficie de ataque en producción y arranque determinista en Docker Compose / Podman Compose.
- Rebuilds rápidos mediante capas de caché de dependencias en los tres Dockerfiles, lockfiles versionados (`Cargo.lock`, `package-lock.json`) e imágenes base fijadas por digest.
- `stop_grace_period: 30s` permite que Axum y el parser terminen solicitudes en curso antes de `SIGTERM`/`SIGKILL`.
