# T-05 — Readiness y métricas operativas

**Prioridad:** P1 · **Esfuerzo:** M · **Depende de:** T-04

## Objetivo

Exponer estado operativo real y métricas cuantificables para detectar fallos de parser/SQL y degradación de latencia antes de que los reporten los usuarios.

## Evidencia

- `backend/src/http/handlers.rs:18-20`: `/health` devuelve `{status:"ok"}` sin comprobar dependencias.
- `parser/Program.cs:9`: `/health` estático; no hay readiness de la API sobre el parser.
- No existe endpoint de métricas ni contadores de fallos/timeouts/latencia en API o parser.
- `docker-compose.yml`: los servicios no definen `healthcheck`, por lo que `depends_on` solo espera arranque (`condition: service_started`).

## Alcance

1. **Endpoints:** `GET /health/live` (proceso vivo, siempre 200) y `GET /health/ready` (API comprueba conectividad HTTP con `/health` del parser con timeout corto; si falla, `503` con componente afectado). Mantener `/health` como alias de liveness por compatibilidad de Dokploy.
2. **Métricas:** exponer `GET /metrics` en formato Prometheus (solo en red interna o protegido si se publica a través de Nginx; documentar decisión):
   - API: `http_requests_total{route,method,status}`, histograma de latencia, `sql_operations_total{operation,outcome}`, `parser_requests_total{outcome}`, `dependency_graph_truncated_total`, `dependency_graph_nodes`.
   - Parser: `analyze_requests_total{compatibility_level,valid}`, histograma de duración, contador de errores internos.
3. **Nginx:** no exponer `/metrics` públicamente por defecto; si se requiere scraping externo, restringir por IP/red y documentarlo.
4. **Compose:** añadir `healthcheck` a `web`, `api` y `parser` y cambiar `depends_on` a `condition: service_healthy` donde corresponda (`web -> api`, `api -> parser`).
5. **Pruebas:** unitarias de `/health/ready` (parser OK/fallo/timeout) y de contadores básicos.

## Criterios de aceptación

- [x] `/health/ready` devuelve `200` con parser disponible y `503` con parser caído o lento.
- [x] `/metrics` expone al menos los contadores e histogramas acordados, con cardinalidad acotada (sin etiquetas por usuario, host SQL ni SQL).
- [x] `docker compose config` es válido y los tres servicios reportan `healthy`.
- [x] Pruebas de readiness y métricas en verde.
- [x] `docs/ARCHITECTURE.md` o `docs/API.md` documenta endpoints operativos y política de exposición.

## Verificación

```bash
curl -s http://localhost:8088/health
curl -s http://localhost:8088/api/auth/check -H "Authorization: Bearer $TOKEN"
podman exec sql-code-intelligence-studio_api_1 wget -qO- http://127.0.0.1:8080/health/ready
podman exec sql-code-intelligence-studio_api_1 wget -qO- http://127.0.0.1:8080/metrics | head
```

- Simular parser detenido (`podman stop ..._parser_1`) y verificar `503` en readiness sin tumbar liveness.

## Riesgos y notas

- No etiquetar métricas con `host`, `database`, `username` ni `objectName`: riesgo de cardinalidad y fuga de información.
- La comprobación de readiness no debe abrir conexiones TDS a SQL Server en cada sondeo; limitar a la dependencia parser.

## Estado de cierre (2026-12-24)

Implementado en `dda2210`/`366f5fa`/`d88d32c`. `/health/live` y `/health/ready` (200/503 según parser) en API; `/metrics` Prometheus en API y parser con etiquetas de baja cardinalidad; Nginx devuelve `403` en `/metrics`; compose define healthchecks nativos (`--healthcheck-ready`, `--healthcheck`), `depends_on: service_healthy`, límites y `stop_grace_period`. Pruebas de readiness/métricas en `http_api.rs` y unidad de métricas en verde.
