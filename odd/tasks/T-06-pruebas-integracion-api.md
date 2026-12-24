# T-06 — Pruebas de integración HTTP y contrato API-parser

**Prioridad:** P1 · **Esfuerzo:** M · **Depende de:** T-02

## Objetivo

Cubrir con pruebas automáticas el router Axum, el middleware de autenticación, el mapeo de errores y el contrato HTTP entre API y parser, hoy validado solo con pruebas unitarias dispersas.

## Evidencia

- `backend/src/` contiene 9 pruebas Rust (DTO, parser client, validación de host/tipo de objeto, claves del explorador), pero no hay pruebas del router ni de `require_api_key`.
- `backend/src/http/handlers.rs` y `dependency_explorer.rs` contienen lógica de status HTTP sin tests que la ejerzan.
- `backend/src/infrastructure/parser_client.rs` se prueba con `serde_json::from_value`, no contra un servidor HTTP simulado.
- No hay pruebas de que el parser real cumpla el contrato JSON que espera `ParserClient` para todas las versiones de compatibilidad.

## Alcance

1. Añadir pruebas de integración en `backend/tests/` usando `tower::ServiceExt::oneshot` sobre el router construido en una función reutilizable (`build_router(state)`), extrayendo la construcción del router de `main.rs`.
2. Casos mínimos:
   - `/api/auth/check`: sin token → 401; token inválido → 401; token válido → 200.
   - `/health`: 200 sin token.
   - `/api/analyze`: SQL vacío → 400; nivel no soportado → 400; SQL demasiado grande → 413; parser caído → 502/503 tipado.
   - `/api/sql/*`: validación → 400/403; errores simulados de SQL → códigos tipados (según T-02).
   - `/api/sql/dependency-graph`: profundidad máxima recortada, `maxNodes` acotado, timeout → 504.
3. Simular el parser con un servidor HTTP de prueba (`wiremock`, `httpmock` o un listener TCP mínimo) para verificar timeouts, códigos no-2xx y JSON malformado.
4. Prueba de contrato .NET→Rust: generar o capturar respuestas reales de `AnalysisService` para los fixtures de `tests/*.sql` y deserializarlas con `AnalyzeResponse` en Rust (test de integración o script CI).
5. Documentar cómo ejecutar las pruebas de integración (sin necesidad de SQL Server real).

## Criterios de aceptación

- [x] El router es testeable sin abrir puerto real ni requerir SQL Server/parser reales.
- [x] Existen pruebas de integración para autenticación, health y cada grupo de endpoints con sus códigos HTTP.
- [x] Una respuesta JSON del parser real de los fixtures `tests/sample-procedure.sql`, `tests/v02-control-flow.sql` y `tests/v03-dependencies-lineage.sql` deserializa en `AnalyzeResponse` sin errores.
- [x] `cargo test --all-targets` incluye las nuevas pruebas y corre en CI (T-03).

## Verificación

```bash
cd backend && cargo test --all-targets
dotnet test parser.tests/SqlAnalyzer.Tests.csproj --configuration Release
```

## Riesgos y notas

- Extraer `build_router` de `main.rs` no debe cambiar rutas ni middleware; cubrir con las mismas pruebas E2E (T-07).
- Evitar pruebas dependientes de red externa; el mock del parser debe correr en loopback efímero.

## Estado de cierre (2026-12-24)

Implementado en `dda2210` y ampliado en el cierre actual. `backend/tests/http_api.rs` cubre auth, readiness, analyze (400/413/200/502/504), validación SQL (400/403), rate limit (429 + `Retry-After`) y correlación; `http_logging.rs` cubre el log estructurado. El contrato JSON camelCase se verifica en `parser.tests/ContractFixtureTests.cs` sobre los tres fixtures y en las pruebas de deserialización de `AnalyzeResponse` en Rust. Validación: 21 unitarias + 6 integración en verde (5 corridas consecutivas sin intermitencias).
