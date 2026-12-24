# ADR 0007 — Reducción de consumo de recursos en contenedores

- **Estado:** Aceptada
- **Fecha:** 2026-12-24

## Contexto

El stack se ejecuta en contenedores con límites de CPU y memoria (`parser` y `api` con 1 CPU; `web` con 0,5 CPU; `mem_limit` de 512/256/128 MB). La medición de referencia en reposo mostró 62,78 MB y 14 PIDs en el parser, 6,58 MB y 3 PIDs en la API y 12,42 MB y 13 PIDs en Nginx.

Varios valores por defecto del runtime desaprovechaban esos límites:

- Los tres healthchecks se ejecutaban cada 15 s. El del parser lanzaba `dotnet SqlAnalyzer.dll --healthcheck`, arrancando un runtime .NET completo en cada comprobación.
- .NET podía usar Server GC y heaps por CPU; el parser no limitaba los análisis concurrentes aunque la API admite hasta 64 solicitudes simultáneas.
- La API tomaba el número de hilos de Tokio y arenas de glibc según el host, no según su cuota de 1 CPU.
- Nginx usaba `worker_processes auto`, creando un worker por CPU del host aunque el contenedor tenga 0,5 CPU.
- El binario Rust de release no tenía optimizaciones de tamaño/velocidad configuradas explícitamente.

El objetivo es reducir el trabajo periódico en reposo y acotar los picos de memoria sin cambiar el contrato HTTP, la UI ni la latencia percibida.

## Decisión

1. **Healthchecks livianos y menos frecuentes:** cambiar los tres healthchecks de Compose a `interval: 30s`, `timeout: 5s`, `retries: 3` y `start_period: 10s`. El healthcheck del parser usa `bash` con `/dev/tcp` para hacer `GET /health` por loopback, sin instalar `curl`/`wget` ni arrancar otro runtime .NET. Se conserva el flag `--healthcheck` del parser por compatibilidad y la API mantiene `--healthcheck-ready` contra `/health/ready`, que sigue comprobando al parser.
2. **Parser .NET:** fijar `<ServerGarbageCollection>false</ServerGarbageCollection>` en `parser/SqlAnalyzer.csproj` para usar Workstation GC. Agregar `PARSER_MAX_CONCURRENT_ANALYSES` (default `2`, rango `1..16`) en `ParserOptions` y un `AnalysisConcurrencyLimiter` singleton con `SemaphoreSlim`. La espera de turno dentro de `/analyze` cuenta para el timeout existente (`504`) y respeta la cancelación del cliente (`499`); el slot se libera siempre en `finally`. Se reduce el ruido de logs de hosting de ASP.NET Core por debajo de `Warning` manteniendo los logs estructurados propios.
3. **API Rust:** agregar `API_WORKER_THREADS` (default `2`, rango `1..16`) validado en `AppConfig` y construir el runtime Tokio multihilo explícitamente en `main` (el healthcheck usa un runtime current-thread). Fijar `MALLOC_ARENA_MAX=2` en Compose y agregar al perfil release `lto = "thin"`, `codegen-units = 1` y `strip = "symbols"`.
4. **Nginx:** aportar `web/nginx-main.conf` y copiarlo a `/etc/nginx/nginx.conf` en la imagen, con `worker_processes 1`, `worker_connections 512`, `pid` y rutas temporales en `/tmp`, `error_log /dev/stderr warn`, e `include` de `mime.types` y `/etc/nginx/conf.d/*.conf`. El bloque `server` con CSP, rate limiting, proxy y cabeceras de seguridad no cambia.
5. **Operación y documentación:** documentar las variables en `README.md`, `.env.example` y `docs/DEPLOYMENT-CHECKLIST.md`; registrar el plan y la ficha `T-13` en `odd/tasks/` y la evidencia en `docs/BUILD-STATUS.md`.

## Consecuencias

- Disminuyen el trabajo periódico de los healthchecks, los picos de memoria del parser ante ráfagas y los procesos/hilos sobredimensionados en contenedores con cuota de CPU baja.
- Los healthchecks tardan más en detectar un fallo (hasta ~30 s por intento); `/health/ready` de la API sigue validando la dependencia del parser.
- Con más de 2 análisis simultáneos el parser encola; en un contenedor de 1 CPU no se pierde paralelismo real y puede ajustarse con `PARSER_MAX_CONCURRENT_ANALYSES` si se asigna más CPU. El mismo criterio aplica a `API_WORKER_THREADS`.
- El perfil release con LTO encarece la compilación (no afecta el runtime) y `panic` sigue siendo `unwind`.
- Reversión sencilla por variable de entorno, cambio de Compose/Nginx o `git revert` del bloque correspondiente; no hay cambios de contrato API/UI.
