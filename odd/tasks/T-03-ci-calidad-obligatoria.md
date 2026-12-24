# T-03 — CI con calidad obligatoria

**Prioridad:** P0 · **Esfuerzo:** S · **Depende de:** T-01

## Objetivo

Hacer que la integración continua ejecute todas las pruebas y controles de calidad, con caché y cancelación de ejecuciones obsoletas, para bloquear regresiones antes de fusionar.

## Evidencia

- `.github/workflows/ci.yml:38-51`: el job `frontend` solo corre `npm install` y `npm run build`; no ejecuta `npm test` ni `npm run coverage`.
- No hay `cargo fmt --check`, `cargo clippy`, ni caché de Cargo/npm/dotnet.
- El workflow no define `concurrency` para cancelar ejecuciones previas.
- Frontend ya tiene scripts `test` y `coverage` y umbrales de cobertura en `web/vitest.config.ts`.

## Alcance

1. Job `frontend`: `npm ci`, `npm run test`, `npm run coverage`, `npm run build`.
2. Job `backend`: `cargo fmt --all -- --check`, `cargo clippy --all-targets --all-features -- -D warnings`, `cargo test --all-targets`, `cargo build --release`; activar caché (`Swatinem/rust-cache` o equivalente) y toolchain fijada.
3. Job `parser`: `dotnet build`, `dotnet test` y caché NuGet (`actions/cache` o `setup-dotnet` con cache).
4. Añadir `concurrency: group: ${{ github.workflow }}-${{ github.ref }}`, `cancel-in-progress: true`.
5. Opcional: subir artefacto de cobertura de Vitest y publicar resumen en el job.
6. No agregar pasos que publiquen imágenes ni hagan deploy automático sin aprobación.

## Criterios de aceptación

- [x] El workflow falla si una prueba Vitest falla o la cobertura baja del umbral configurado.
- [x] El workflow falla si `cargo fmt --check` o `clippy -D warnings` reporta problemas.
- [x] Los tres jobs usan dependencias reproducibles (`Cargo.lock` versionado, `package-lock.json`, NuGet restaurado desde proyecto).
- [x] Ejecución verde completa en `push` y `pull_request` (o justificación explícita si `clippy` encuentra deuda existente que se deba dejar para T-11, en cuyo caso se permite `-D warnings` solo tras limpiar o con allowlist documentada y temporal).

## Verificación

- Ejecutar localmente los mismos comandos que el workflow:
  - `cd web && npm ci && npm run coverage && npm run build`
  - `cd backend && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test --all-targets`
  - `dotnet test parser.tests/SqlAnalyzer.Tests.csproj --configuration Release`
- Revisar el log del workflow en GitHub Actions.

## Riesgos y notas

- `Cargo.lock` no aparece en el listado actual de `backend/`; para una aplicación binaria debe versionarse. Verificar antes de cerrar.
- Si `clippy` produce muchos avisos heredados, abrir tarea derivada en T-11 y dejar evidencia del conteo inicial.

## Estado de cierre (2026-12-24)

Implementado en `366f5fa` y ampliado en el cierre actual. `.github/workflows/ci.yml` ejecuta `backend` (fmt, clippy `-D warnings`, tests, build release), `parser` (build, tests con Coverlet, umbral de cobertura 75/70, auditoría NuGet), `containers` (`docker compose config` + build de las tres imágenes), `frontend` (lint, coverage con umbral 90, build, `npm audit --omit=dev`) y `e2e-smoke`; incluye `concurrency`, cachés y Dependabot semanal.
