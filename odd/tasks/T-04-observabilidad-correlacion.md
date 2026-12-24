# T-04 — Observabilidad estructurada y correlación

**Prioridad:** P1 · **Esfuerzo:** M · **Depende de:** T-02

## Objetivo

Aplicar ODD en los tres servicios: logs JSON con contexto, identificador de correlación extremo a extremo y ausencia verificable de secretos en la telemetría.

## Evidencia

- `backend/src/main.rs:20-24`: `tracing_subscriber` con formato de texto por defecto, sin campos estructurados.
- No hay extracción ni propagación de `X-Request-Id`/`traceparent` en Axum ni en `parser_client`.
- `parser/Program.cs` usa logging por defecto de ASP.NET Core sin correlación con la API.
- `web/nginx.conf` no define formato de log con ID de solicitud ni reenvía cabeceras de correlación al upstream.
- `backend/src/infrastructure/parser_client.rs` registra/retorna fragmentos del cuerpo del parser.

## Alcance

1. **Backend:** migrar a logs JSON (`tracing_subscriber::fmt().json()` con `flatten_event(true)` y campos `service`, `version`, `request_id`, `route`, `status`, `latency_ms`). Añadir middleware que lea `X-Request-Id` válido (UUID) o genere uno, lo inserte en `tracing::Span` y lo devuelva en la respuesta.
2. **Propagación:** `ParserClient` envía `X-Request-Id`/`traceparent`; el parser los registra en sus logs (scope) y los devuelve si aplica. Nginx genera `$request_id` y lo pasa a `/api/`.
3. **Parser:** configurar logging estructurado JSON o al menos consola con `request_id` y `elapsed_ms`; no registrar el SQL completo (solo longitud y hash si se necesita diagnóstico).
4. **Redacción:** centralizar helper de error seguro; prohibir en logs `password`, `APP_ACCESS_TOKEN`, `Authorization`, cuerpos SQL y `definition` completa. Añadir pruebas que capturen logs y verifiquen ausencia de secretos.
5. **Documentación:** añadir a `docs/SECURITY.md`/`docs/ARCHITECTURE.md` qué se registra y qué nunca se registra.

## Criterios de aceptación

- [x] Cada petición a `/api/*` produce al menos un log JSON con `request_id`, ruta, método, estado y duración.
- [x] Un mismo `X-Request-Id` enviado por el cliente aparece en los logs de API y parser; si no se envía, se genera uno y se devuelve en la respuesta.
- [x] Ninguna contraseña, token ni definición SQL completa aparece en logs de API o parser (prueba automatizada).
- [x] Errores del parser se registran internamente con detalle, pero el cliente recibe mensaje/código sanitizado.
- [x] `docs/SECURITY.md` documenta el catálogo de datos registrados.

## Verificación

```bash
# En compose local:
curl -s -D - -H "Authorization: Bearer $TOKEN" -H "X-Request-Id: 11111111-1111-4111-8111-111111111111" \
  http://localhost:8088/api/auth/check
podman logs --tail 20 sql-code-intelligence-studio_api_1
podman logs --tail 20 sql-code-intelligence-studio_parser_1
```

- Pruebas Rust: middleware genera/propaga `request_id`; test de redacción de logs con `tracing-subscriber` capture.

## Riesgos y notas

- Cambiar el formato de logs puede afectar parsers de log existentes; documentar el cambio en `CHANGELOG.md` (*Unreleased*).
- Evitar añadir dependencias pesadas de OpenTelemetry en esta tarea; dejar la puerta abierta en el diseño para OTLP futuro.

## Estado de cierre (2026-12-24)

Implementado en `dda2210`/`d88d32c`. API con logs JSON (`LOG_FORMAT`), `request_id`/`traceparent` propagados por Nginx y `ParserClient`, parser con logs estructurados y duración sin cuerpos SQL. La prueba `backend/tests/http_logging.rs` captura logs y verifica `request_id` presente y ausencia de contraseña/token; el test se aisló en su propio binario con subscriber global para eliminar la intermitencia en paralelo. Catálogo de datos registrados documentado en `docs/SECURITY.md`.
