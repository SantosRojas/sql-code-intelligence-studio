# T-12 — Documentación viva y ADRs

**Prioridad:** P2 · **Esfuerzo:** S · **Depende de:** T-01…T-11

## Objetivo

Alinear la documentación con el estado real del proyecto y registrar las decisiones de arquitectura recientes para que la línea base sea comprensible sin contexto oral.

## Evidencia

- `docs/ROADMAP.md:42-47` mantiene sin marcar “Sincronización bidireccional precisa entre nodos y rangos del código” y “Vista dividida código/diagrama”, ya implementadas en la UI actual.
- `docs/CHANGELOG.md` no tiene sección *Unreleased*; las mejoras de tema, split view, hooks, Vitest y toast no aparecen.
- `docs/ARCHITECTURE.md` no describe la nueva organización de hooks/frontend (`useStudioTheme`, `useSplitRatio`, `useSidebarCollapsed`, `useWorkspaceFullscreen`, `useCodeFlowSync`), la persistencia de preferencias ni la CSP con `theme-init.js`.
- `README.md` ya incluye comandos de test/coverage, pero no menciona la estructura `odd/tasks`, la suite E2E (cuando exista) ni el flujo de calidad.
- No existen ADRs para: stack de pruebas frontend, arquitectura de temas, vista dividida/sincronización, contrato de errores de API, política de observabilidad.

## Alcance

1. Actualizar `docs/ROADMAP.md`: marcar lo ya completado en v0.4.0 y dejar pendiente solo lo que falte (exportación, comparación de versiones, documentación automática si no se implementa).
2. Crear sección `## Unreleased` en `docs/CHANGELOG.md` con los cambios actuales (temas, split, sincronización, hooks, Vitest+cobertura, toast, mejoras de seguridad/observabilidad que se vayan cerrando).
3. Crear `docs/adr/` con plantilla y ADRs mínimos:
   - `0001-frontend-testing-stack.md` (Vitest + Testing Library + jsdom + cobertura V8).
   - `0002-theme-and-bootstrap-csp.md` (CSS vars, `theme-init.js` CSP-safe, `sql-intelligence.theme`).
   - `0003-split-view-and-code-flow-sync.md` (DOM compartido, `findFlowNodeId`, sincronización bidireccional).
   - `0004-api-error-model.md` (errores tipados y códigos HTTP, tras T-02).
   - `0005-observability-baseline.md` (logs JSON, request-id, métricas, tras T-04/T-05).
   - `0006-container-hardening.md` (límites, imágenes, CSP, tras T-10).
4. Actualizar `docs/ARCHITECTURE.md` con la estructura real de `web/src/hooks`, `web/src/lib`, pruebas y pipeline de calidad.
5. Actualizar `README.md` con: estructura `odd/tasks`, scripts `test`, `coverage`, `e2e` (si existe), y enlace a ADRs.
6. Revisar `docs/SECURITY.md`, `docs/API.md` y `docs/DEPLOYMENT-CHECKLIST.md` contra el estado final (endpoints operativos nuevos, rate limiting, healthchecks, variables de entorno añadidas).

## Criterios de aceptación

- [x] `ROADMAP.md` no marca como pendiente nada ya implementado y viceversa.
- [x] `CHANGELOG.md` incluye todos los cambios de la versión actual bajo *Unreleased*.
- [x] Existen los ADRs acordados con estado (`Propuesta`/`Aceptada`) y fecha.
- [x] `README.md` permite a una persona nueva ejecutar tests, cobertura, build y E2E sin leer el código.
- [x] Documentación revisada por exactitud contra el código y el compose actuales (sin variables inexistentes).

## Verificación

- Revisión cruzada: cada variable de entorno documentada existe en `docker-compose.yml`/`.env.example`; cada script documentado existe en `web/package.json`; cada endpoint documentado existe en `backend/src/main.rs`.
- Enlace roto/typo check manual o `markdownlint` si se adopta.

## Riesgos y notas

- No convertir la documentación en un diario de cambios; los ADRs explican decisiones y consecuencias, el CHANGELOG resume entregables.
- Mantener la documentación en español para coherencia con el resto del proyecto.

## Estado de cierre (2026-12-24)

Implementado en el working tree actual. `docs/adr/0001`–`0006` con estado/fecha; `docs/ROADMAP.md` sin marcar como pendiente la vista dividida ni la sincronización bidireccional; `docs/CHANGELOG.md` con sección `Unreleased`; `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/API.md`, `docs/DEPLOYMENT-CHECKLIST.md`, `docs/BUILD-STATUS.md`, `README.md` y `odd/tasks/README.md` alineados con el código y Compose actuales (variables, endpoints, umbrales y conteos reales). Revisión cruzada de variables/endpoints/scripts completada.
