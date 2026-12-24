# Plan de mejora — SQL Code Intelligence Studio

**Auditoría inicial:** 2026-12-23
**Cierre del plan:** 2026-12-24
**Alcance verificado:** `0.3.0` + endurecimiento de seguridad, observabilidad, rendimiento, pruebas, contenedores y documentación.
**Plan de ejecución:** [`plan-mejoras-y-robustez.md`](plan-mejoras-y-robustez.md)

**Plan de reducción de recursos:** [`plan-reduccion-recursos.md`](plan-reduccion-recursos.md)

---

## 1. Estado de cierre

Las tareas `T-01` a `T-15` están implementadas y verificadas. Las únicas deudas remanentes son mejoras opcionales fuera del alcance original (ver «Deuda residual»).

| ID | Tarea | Estado | Evidencia principal |
| --- | --- | --- | --- |
| [T-01](T-01-linea-base-git-y-dependencias.md) | Línea base Git y dependencias reproducibles | ✅ | Commits iniciales `4fe9591`, `dda2210`, `366f5fa`, `e202aad`, `d88d32c`; lockfiles versionados; `npm ci` |
| [T-02](T-02-errores-tipados-y-validacion-api.md) | Errores tipados y validación en la API | ✅ | `AppError`, `SecretString`, validación DTO previa, códigos documentados |
| [T-03](T-03-ci-calidad-obligatoria.md) | CI con calidad obligatoria | ✅ | `.github/workflows/ci.yml`: backend, parser, containers, frontend, e2e-smoke |
| [T-04](T-04-observabilidad-correlacion.md) | Observabilidad estructurada y correlación | ✅ | Logs JSON, `X-Request-Id`/`traceparent`, redacción probada |
| [T-05](T-05-readiness-y-metricas.md) | Readiness y métricas operativas | ✅ | `/health/live`, `/health/ready`, `/metrics`, healthchecks nativos |
| [T-06](T-06-pruebas-integracion-api.md) | Pruebas de integración HTTP y contrato API-parser | ✅ | `backend/tests/http_api.rs` (5), `http_logging.rs` (1); contrato .NET en `ContractFixtureTests` |
| [T-07](T-07-e2e-en-repo.md) | E2E Playwright versionada y axe | ✅ | `web/e2e/` (7 tests), `playwright.config.ts`, `.env.e2e.example` |
| [T-08](T-08-accesibilidad-ui.md) | Accesibilidad y semántica de la UI | ✅ | Tabs WAI-ARIA, toast accesible, `prefers-reduced-motion`, axe sin violaciones críticas/serias |
| [T-09](T-09-cliente-api-resiliente.md) | Cliente API resiliente | ✅ | `api.ts` con timeout/abort/`ApiError`, cancelación en UI, 100 % cobertura |
| [T-10](T-10-hardening-contenedores-y-http.md) | Hardening de contenedores, headers y abuso | ✅ | Rate limit API/Nginx, CSP sin `'unsafe-eval'`, COOP/CORP, imágenes por digest, CI build |
| [T-11](T-11-rendimiento-parser-y-backend.md) | Rendimiento y mantenibilidad del parser/backend | ✅ | `AnalysisService` dividido, getters compilados cacheados, benchmark y Coverlet con umbral |
| [T-12](T-12-documentacion-y-adr.md) | Documentación viva y ADRs | ✅ | `docs/adr/0001`–`0007`, `README.md`, `docs/*`, fichas y plan actualizados |
| [T-13](T-13-reduccion-recursos.md) | Reducción de consumo de recursos y optimización de contenedores | ✅ | Healthchecks 30 s/loopback, Workstation GC + gate en parser, `API_WORKER_THREADS`/`MALLOC_ARENA_MAX`/release LTO, Nginx 1 worker; plan `plan-reduccion-recursos.md` |
| [T-14](T-14-objetos-cifrados-y-fuente-local.md) | Objetos SQL cifrados y análisis de fuente local | ✅ | `IsEncrypted`, errores `OBJECT_ENCRYPTED`/`VIEW_DEFINITION_DENIED`, grafo parcial de metadatos, UI de cifrado y modal de análisis `.sql` local; ADR 0008 |
| [T-15](T-15-selector-hosts-permitidos.md) | Selector de hosts permitidos en la conexión | ✅ | `GET /api/sql/allowed-hosts`, desplegable de servidor con parseo de `host:puerto`, fallback manual y pruebas HTTP/Vitest |

---

## 2. Indicadores medidos al cierre

| Indicador | Estado actual |
| --- | --- |
| Repositorio Git con línea base | Inicializado; `.env` y artefactos fuera de tracking |
| Instalación frontend reproducible | `web/package-lock.json` + `npm ci` |
| Pruebas frontend | **137 pruebas en 15 archivos** (Vitest + Testing Library) |
| Cobertura frontend | **99.59 % sentencias · 96.30 % ramas · 100 % funciones · 99.77 % líneas**; umbral 90 % |
| Calidad frontend | ESLint (React Hooks + `jsx-a11y`) y build `tsc` + Vite en verde |
| Bundle inicial frontend | ~277 kB (gzip ~88 kB); Monaco y diagramas con carga diferida |
| Pruebas Rust | **35**: 28 unitarias + 6 integración HTTP + 1 integración de logging |
| Pruebas .NET | **77/77**; cobertura **79.01 % líneas / 75.39 % ramas**; umbral CI 75/70 |
| E2E Playwright | **7 tests** en 5 specs; `e2e:smoke` 3/3 sin SQL; suite completa contra stack real |
| Correlación | `X-Request-Id`/`traceparent` de Nginx a API y parser |
| Readiness y métricas | `/health/live`, `/health/ready`, `/metrics`; `/metrics` público bloqueado en Nginx |
| Límites de abuso | Rate limiting en API y Nginx, concurrencia, timeouts y tamaño de request |
| Parser (benchmark de referencia) | Post-cambio (3 corridas): `v02` p50 0.792–0.796 ms / p95 1.342–2.028 ms; `v03` p50 0.584–0.731 ms / p95 1.033–1.936 ms (corrida inicial en frío 1.142 ms) |
| Imágenes y operación | Base fijada por digest, healthchecks cada 30 s (parser por loopback `bash /dev/tcp`), límites CPU/RAM/pids, rotación de logs y `stop_grace_period` |
| Recursos en reposo (post-cambio) | parser 26.45 MB / 0.88 % / 15 PIDs; api 1.22 MB / 0.04 % / 3 PIDs; web 2.62 MB / 0.05 % / 2 PIDs (`podman stats` tras rebuild; incluye procesos transitorios) |

---

## 3. Deuda residual (fuera del plan)

- Rate limiting distribuido si se despliegan varias réplicas de la API.
- Contrato cruzado .NET→Rust con fixtures reales generados en CI (hoy cubierto por pruebas de contrato JSON en ambos lados).
- Exportación de grafos, formateador T-SQL, comparación de versiones, SSO/roles y auditoría de accesos (roadmap v0.4/v1.0).
- Escaneo continuo de vulnerabilidades Rust (`cargo audit`/`cargo deny`) más allá de `cargo clippy` y Dependabot.

---

## 4. Cómo usar las fichas

Cada archivo `T-XX-*.md` contiene objetivo, alcance, criterios de aceptación, verificación y una sección final **Estado de cierre** con la evidencia concreta. Los planes `plan-mejoras-y-robustez.md` y `plan-reduccion-recursos.md` mantienen el estado de cada tarea y el registro de cambios.
