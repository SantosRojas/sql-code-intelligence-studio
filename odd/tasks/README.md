# Plan de mejora — SQL Code Intelligence Studio

**Fecha de auditoría:** 2026-12-23
**Alcance:** estado local de `0.3.0` + mejoras UX ya implementadas (temas, vista `Código + Diagrama`, sincronización editor↔flujo, sidebar colapsable, pantalla completa, extracción de hooks, Vitest).
**Objetivo:** cerrar las brechas de seguridad, observabilidad, pruebas y operación antes de generar/entregar el proyecto como línea base versionada.

---

## 1. Resumen ejecutivo

### Fortalezas confirmadas

- **Solo lectura real:** no existe endpoint genérico de ejecución SQL; las consultas son estáticas y parametrizadas (`backend/src/infrastructure/sqlserver.rs`).
- **Aislamiento de red:** `parser` solo vive en la red interna `parser-internal`; `api` y `parser` no publican puertos en `docker-compose.yml`.
- **Token de acceso:** obligatorio, mínimo 32 caracteres y comparación en tiempo constante (`backend/src/config.rs`, `backend/src/http/middleware.rs`).
- **Validación de destino SQL:** allowlist exacta por host/IP (`validate_allowed_host`), timeouts de conexión/autenticación/consulta y límites duros de profundidad/nodos en el grafo de dependencias.
- **Contenedores:** `read_only`, `cap_drop: ALL`, `no-new-privileges` en los tres servicios.
- **Calidad frontend:** 105 pruebas Vitest en 10 archivos, 100 % sentencias/líneas/funciones y 97,81 % ramas; CRAP máximo 7,0 (`crapper`) y sin duplicación nueva (`dryer`).
- **Pruebas existentes:** 9 pruebas Rust y 20 pruebas .NET; E2E Playwright externo con 46 aserciones en verde.
- **Cabeceras HTTP:** CSP, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` en Nginx.

### Brechas principales (priorizadas)

| Área | Hallazgo | Evidencia |
| --- | --- | --- |
| Reproducibilidad | No hay repositorio Git ni `web/package-lock.json`; CI y Docker usan `npm install` como fallback | `.github/workflows/ci.yml:48`, `web/Dockerfile:5`, ausencia de `.git` y `web/package-lock.json` |
| Contrato de errores | Clasificación por búsqueda de subcadenas en español; los errores de validación de conexión devuelven 502; `explore_dependencies` devuelve el mensaje interno (incluye cuerpo del parser) al cliente | `backend/src/http/handlers.rs:35,51,63,115-123`, `backend/src/infrastructure/parser_client.rs:169-172` |
| CI | El job de frontend solo ejecuta `npm run build`: no corre Vitest ni cobertura; faltan `cargo fmt --check`, `clippy` y cachés | `.github/workflows/ci.yml:38-51` |
| Observabilidad (ODD) | Logs en texto, sin `request_id`/`trace_id`, sin métricas, `/health` estático sin readiness | `backend/src/main.rs:20-24,38-45`, `parser/Program.cs:9`, `web/nginx.conf:25-28` |
| Pruebas backend | Sin pruebas de integración del router/middleware ni del mapeo de errores; E2E Playwright vive fuera del repo | `backend/src/http/*`, `C:/Users/srojas/AppData/Local/Temp/opencode/ux-test/` |
| Accesibilidad | Toast sin `role="status"`/`aria-live`; tabs sin navegación por flechas ni `aria-controls`/`tabpanel` | `web/src/App.tsx:497,533-539` |
| Cliente API | `fetch` sin timeout/`AbortSignal`; sin cancelación para exploración de hasta 90 s; un 401 no limpia el token | `web/src/lib/api.ts:26-49` |
| Operación | Compose sin `healthcheck`, límites de recursos, `pids_limit` ni rotación de logs; imágenes base con tags flotantes | `docker-compose.yml`, `backend/Dockerfile`, `parser/Dockerfile`, `web/Dockerfile` |
| Seguridad HTTP | CSP con `'unsafe-eval'` en scripts y `'unsafe-inline'` en estilos sin justificación verificada; sin rate limiting | `web/nginx-security-headers.conf:5` |
| Mantenibilidad parser | `AnalysisService.cs` (758 líneas) usa 9 llamadas a `GetProperty` por reflexión; sin analizadores ni cobertura .NET | `parser/AnalysisService.cs` |
| Documentación | `ROADMAP.md` mantiene sin marcar la vista dividida y la sincronización bidireccional ya implementadas; `CHANGELOG.md` no tiene sección *Unreleased*; no hay ADRs | `docs/ROADMAP.md:42-47`, `docs/CHANGELOG.md` |

---

## 2. Mapa de tareas

| ID | Tarea | Prioridad | Esfuerzo | Depende de |
| --- | --- | --- | --- | --- |
| [T-01](T-01-linea-base-git-y-dependencias.md) | Línea base Git y dependencias reproducibles | P0 | S | — |
| [T-02](T-02-errores-tipados-y-validacion-api.md) | Errores tipados y validación en la API | P0 | M | T-01 |
| [T-03](T-03-ci-calidad-obligatoria.md) | CI con calidad obligatoria | P0 | S | T-01 |
| [T-04](T-04-observabilidad-correlacion.md) | Observabilidad estructurada y correlación | P1 | M | T-02 |
| [T-05](T-05-readiness-y-metricas.md) | Readiness y métricas operativas | P1 | M | T-04 |
| [T-06](T-06-pruebas-integracion-api.md) | Pruebas de integración HTTP y contrato API-parser | P1 | M | T-02 |
| [T-07](T-07-e2e-en-repo.md) | E2E Playwright versionada y axe | P1 | M | T-01 |
| [T-08](T-08-accesibilidad-ui.md) | Accesibilidad y semántica de la UI | P1 | S | T-07 |
| [T-09](T-09-cliente-api-resiliente.md) | Cliente API resiliente | P1 | S | T-02 |
| [T-10](T-10-hardening-contenedores-y-http.md) | Hardening de contenedores, headers y abuso | P2 | M | T-01, T-05 |
| [T-11](T-11-rendimiento-parser-y-backend.md) | Rendimiento y mantenibilidad del parser/backend | P2 | L | T-06 |
| [T-12](T-12-documentacion-y-adr.md) | Documentación viva y ADRs | P2 | S | T-01…T-11 |

**Leyenda:** S ≤ 1 día, M = 2–4 días, L ≥ 1 semana (estimación relativa de un desarrollador).

### Oleadas sugeridas

1. **Oleada 1 (P0, antes de entregar):** T-01 → T-02 → T-03. Deja línea base versionada, contrato de errores correcto y CI que bloquea regresiones.
2. **Oleada 2 (P1, siguiente sprint):** T-04 → T-05 → T-06 → T-09 → T-07 → T-08. Cubre ODD, pruebas de contrato y UX resiliente/accesible.
3. **Oleada 3 (P2, endurecimiento):** T-10 → T-11 → T-12. Operación madura, deuda técnica y documentación viva.

---

## 3. Definition of Done global

Toda tarea debe cerrar con:

- [ ] Cambios acotados y sin romper la política de solo lectura ni el manejo de credenciales por sesión.
- [ ] Pruebas nuevas o actualizadas que fallen sin el cambio y pasen con él.
- [ ] `npm run coverage` (frontend) / `cargo test --all-targets` / `dotnet test` según aplique, en verde.
- [ ] Sin secretos, tokens, contraseñas ni cuerpos SQL con datos sensibles en logs, tests o documentación.
- [ ] Documentación afectada actualizada (`README.md`, `docs/*`, `odd/tasks/*`).
- [ ] Registro del resultado en Engram (decisión, hallazgo o cierre) cuando aplique.
- [ ] Evidencia de verificación anexada en la ficha o en el PR (salida de comandos, capturas o enlaces).

---

## 4. Indicadores de seguimiento

| Indicador | Línea base actual | Meta |
| --- | --- | --- |
| Repositorio Git con primer commit | No existe | Inicializado, `.env` fuera de tracking |
| Instalación frontend reproducible | `npm install` sin lockfile | `npm ci` con `package-lock.json` versionado |
| Cobertura frontend | 100 % stmts / 97,81 % ramas | ≥ umbrales de `vitest.config.ts` en CI |
| CRAP frontend (nuevo/modificado) | Máximo 7,0 | < 10 |
| Pruebas Rust | 9 unitarias | + integración de router/middleware y errores |
| Pruebas .NET | 20 | + cobertura y casos límite del parser |
| E2E Playwright | 46 aserciones fuera del repo | Suite versionada y ejecutable desde el repo |
| Correlación | Inexistente | `X-Request-Id`/`traceparent` de Nginx a parser |
| Readiness | `/health` estático | `/health/ready` diferencia API y parser |
| Límites de abuso | Validaciones puntuales | Rate limiting y validación DTO completa |

---

## 5. Cómo usar las fichas

Cada archivo `T-XX-*.md` contiene: objetivo, evidencia en código, alcance, criterios de aceptación, verificación y riesgos. Al iniciar una tarea, marcarla como en curso en Engram (`scope: project`, tema `odd/tasks/T-XX`) y actualizar la ficha al cerrarla.
