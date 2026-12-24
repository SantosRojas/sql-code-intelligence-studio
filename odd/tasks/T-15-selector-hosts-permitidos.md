# T-15 — Selector de hosts permitidos en la conexión

**Prioridad:** P2 · **Esfuerzo:** S · **Depende de:** T-10, T-14

## Objetivo

Convertir el campo «Servidor o IP» del formulario de conexión en un desplegable con los hosts configurados en `SQL_ALLOWED_HOSTS`, evitando errores de tipeo y mostrando al usuario las opciones realmente autorizadas por el backend.

## Alcance

1. **API:** nuevo endpoint autenticado `GET /api/sql/allowed-hosts` que devuelve `{ "hosts": [...] }` desde la configuración del backend, sin credenciales ni conexiones SQL.
2. **Frontend:** cargar la lista al validar el token y mostrar un `<select>` en «Servidor o IP». Si una entrada incluye `host:puerto` (incluido IPv6 `[host]:puerto`), seleccionarla completa host y puerto. Si el endpoint falla, conservar un campo de texto manual como respaldo.
3. **Pruebas y documentación:** prueba de integración HTTP del endpoint (401 sin token, lista con token), pruebas Vitest del cliente y del parser de entradas, actualización de `docs/API.md`, `README.md`, `docs/CHANGELOG.md`, `docs/BUILD-STATUS.md` y `odd/tasks/README.md`.

## Criterios de aceptación

- [x] El backend expone los hosts permitidos solo a clientes autenticados.
- [x] El campo de servidor muestra un desplegable con las entradas configuradas y preselecciona la primera cuando el campo está vacío.
- [x] Las entradas con puerto o IPv6 bracketed completan host y puerto correctamente.
- [x] Existe respaldo manual si la lista no puede cargarse.
- [x] Pruebas backend/frontend, lint, build y documentación actualizados.

## Verificación

```bash
cd backend
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test --all-targets

cd ../web
npm run lint
npm run coverage
npm run build
```

## Estado de cierre

**Cerrada (2026-12-24, cambios en árbol de trabajo local, sin commit ni push).**

- **API:** `GET /api/sql/allowed-hosts` protegido por token y rate limit, devuelve `sql_allowed_hosts`; prueba integración `allowed_hosts_endpoint_requires_auth_and_returns_configured_hosts`.
- **Frontend:** `getAllowedHosts` en `api.ts`, helper `parseAllowedHostEntry`/`matchingAllowedHost` en `sqlMetadata.ts`, estado y carga en `App.tsx`, `<select>` con fallback a input manual y estilos en `styles.css`.
- **Pruebas:** Rust **35** (28 unitarias + 6 integración HTTP + 1 logging); Vitest **137 pruebas en 15 archivos** con cobertura **99.59 % sentencias / 96.30 % ramas / 100 % funciones / 99.77 % líneas**; `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `npm run lint` y `npm run build` en verde.
- **Documentación:** `docs/API.md`, `README.md`, `docs/CHANGELOG.md`, `docs/BUILD-STATUS.md`, `docs/ARCHITECTURE.md`, `odd/tasks/README.md` y esta ficha.
- **Nota:** cambios pendientes de commit/push; no se realizó push sin autorización.
