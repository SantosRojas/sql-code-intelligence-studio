# ADR 0005 — Línea base de observabilidad, correlación, readiness y métricas

- **Estado:** Aceptada
- **Fecha:** 2026-12-23

## Contexto

En despliegue multi-contenedor (`web` → `api` → `parser`), los logs en texto plano sin identificador de solicitud ni distinción entre liveness y readiness dificultaban diagnosticar caídas del parser, timeouts y degradaciones de latencia.

## Decisión

1. **Correlación extremo a extremo:** Nginx genera o propaga `X-Request-Id` y `traceparent` hacia `api`; Axum valida/genera UUID v4, lo inyecta en el span de `tracing`, lo reenvía al parser y lo devuelve en la cabecera `X-Request-Id`; el parser .NET lo registra en logs JSON estructurados sin registrar nunca texto SQL ni credenciales.
2. **Logs JSON por defecto:** `LOG_FORMAT=json` en API (`tracing_subscriber::fmt().json().flatten_event(true)`), `AddJsonConsole` en parser y `log_format json_studio` en Nginx.
3. **Liveness vs Readiness:** `GET /health` y `GET /health/live` responden `200` si el proceso vive (compatibilidad con Dokploy); `GET /health/ready` verifica `GET /health` del parser con timeout corto (2 s) y devuelve `503` cuando el parser está indisponible sin abrir conexiones TDS a SQL Server.
4. **Métricas Prometheus acotadas:** `GET /metrics` en API y parser con etiquetas de cardinalidad fija (nunca host SQL, base de datos, usuario ni SQL). Nginx bloquea `/metrics` externamente (`403`), reservándolo a la red interna.

## Consecuencias

- Trazabilidad completa por solicitud sin introducir dependencias pesadas de OpenTelemetry, dejando el terreno listo para OTLP futuro mediante `traceparent`.
- Detección inmediata de degradación del parser y pruebas automatizadas que confirman ausencia de secretos en logs.
