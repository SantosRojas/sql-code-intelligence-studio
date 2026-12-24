# T-10 — Hardening de contenedores, headers y abuso

**Prioridad:** P2 · **Esfuerzo:** M · **Depende de:** T-01, T-05

## Objetivo

Endurecer la operación: límites de recursos, imágenes fijadas, revisión de CSP y protección básica contra abuso.

## Evidencia

- `docker-compose.yml`: sin `healthcheck`, `mem_limit`/`deploy.resources`, `pids_limit` ni configuración de logging; imágenes base con tags flotantes (`node:22-alpine`, `rust:1.90-bookworm`, `dotnet/sdk:10.0`, `nginxinc/nginx-unprivileged:1.29-alpine`).
- `backend/Dockerfile:4-5`, `parser/Dockerfile:3-5`: `COPY . ./` antes de compilar, sin caché de dependencias.
- `web/nginx-security-headers.conf:5`: CSP incluye `script-src 'self' 'unsafe-eval'` y `style-src 'self' 'unsafe-inline'`; no hay evidencia documentada de qué directiva exige cada excepción.
- No hay rate limiting por token/IP en la API ni en Nginx; un token filtrado permite abuso de conexiones SQL y análisis costosos.
- `.dockerignore` existe en los tres servicios, pero conviene verificar que no copien artefactos de desarrollo.

## Alcance

1. **Compose:** healthchecks (coherentes con T-05), límites de memoria/CPU, `pids_limit`, `logging` con rotación (`max-size`, `max-file`) y `depends_on` con `service_healthy`.
2. **Imágenes:** fijar versiones menores/parches o digests; alinear `rust:1.90` con `rust-version = "1.88"` y documentar política de actualización.
3. **Dockerfiles:** separar capas de dependencias (cache de Cargo con `cargo fetch`/`cargo-chef`, `dotnet restore` ya separado, `npm ci` antes de copiar fuentes) para builds reproducibles y rápidos.
4. **CSP:** verificar si Monaco/Vite funcionan sin `'unsafe-eval'` en producción; si es imprescindible, documentar el motivo y acotar al worker/entorno necesario. Revisar si `'unsafe-inline'` en estilos puede sustituirse o justificar. Añadir cabeceras `Cross-Origin-Opener-Policy: same-origin` y `Cross-Origin-Resource-Policy: same-origin` si no rompen la app.
5. **Rate limiting:** añadir límite en Nginx o Axum (`tower_governor`) por IP/token con respuesta `429` y cabeceras `Retry-After`; documentar umbrales y configuración por entorno.
6. **Pruebas:** verificar headers con `curl -I` (incluyendo `Content-Security-Policy`), `429` al exceder límite, y que la app funciona con la CSP final en E2E.

## Criterios de aceptación

- [x] Los tres contenedores tienen healthcheck y límites de recursos; `docker compose config` valida.
- [x] Las imágenes usan versiones fijadas y el build aprovecha caché de dependencias.
- [x] La CSP final está justificada en `docs/SECURITY.md` y la app pasa E2E sin errores de consola/CSP.
- [x] Existe rate limiting activo con prueba de `429`; umbrales configurable por entorno.
- [x] `docs/SECURITY.md` y `docs/DEPLOYMENT-CHECKLIST.md` reflejan los controles nuevos.

## Verificación

```bash
docker compose config
curl -sI http://localhost:8088/ | grep -iE 'content-security-policy|x-frame|referrer|permissions|cross-origin'
# prueba de ráfaga controlada contra /api/auth/check
```

## Riesgos y notas

- Endurecer CSP puede romper Monaco; validar con T-07 antes de fusionar. Si no es viable retirar `'unsafe-eval'`, dejar tarea derivada con análisis de impacto.
- El rate limiting por IP detrás de proxy debe usar la IP real (`X-Forwarded-For` confiable configurado) y no confiar en cabeceras arbitrarias del cliente.

## Estado de cierre (2026-12-24)

Implementado en `366f5fa` y cerrado en el working tree actual. Compose con healthchecks, límites CPU/RAM/pids, rotación de logs y `stop_grace_period: 30s`; imágenes base fijadas por digest en los tres Dockerfiles y builds con caché; Nginx con CSP sin `'unsafe-eval'`, `COOP`/`CORP`, rate limit, correlación y `/metrics` bloqueado; API con rate limiting por IP (`429` + `Retry-After`), concurrencia y timeout. CI valida `docker compose config` y construye las tres imágenes. La justificación de CSP, `TRUST_PROXY_HEADERS` y el alcance del rate limiter en memoria están en `docs/SECURITY.md` y `docs/DEPLOYMENT-CHECKLIST.md`.
