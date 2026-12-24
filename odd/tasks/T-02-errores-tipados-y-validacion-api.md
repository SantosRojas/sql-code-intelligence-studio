# T-02 — Errores tipados y validación en la API

**Prioridad:** P0 · **Esfuerzo:** M · **Depende de:** T-01

## Objetivo

Sustituir la clasificación de errores por búsqueda de texto en español por un modelo de errores tipado, mapear correctamente los códigos HTTP y evitar filtrar detalles internos al cliente.

## Evidencia

- `backend/src/http/handlers.rs:35,51`: `test_connection` y `search_objects` devuelven `502` incluso cuando el error es de validación del DTO (host vacío, puerto inválido, tipo de objeto no permitido) o de host no permitido (debería ser `400`/`403`).
- `backend/src/http/handlers.rs:63`: `error.to_string().contains("No se encontró el objeto solicitado")` para decidir `404` vs `502`.
- `backend/src/http/handlers.rs:115-123`: `explore_dependencies` clasifica por subcadenas (`"obligatorios"`, `"no soportado"`) y devuelve `message` crudo al cliente.
- `backend/src/infrastructure/parser_client.rs:169-172`: si el parser responde error, se incluye hasta 500 caracteres del cuerpo en el mensaje de error; ese mensaje puede llegar al navegador vía `explore_dependencies`.
- `backend/src/http/dto.rs`: `SqlConnectionRequest.password` no tiene límite de longitud; `GetObjectRequest.schema_name`/`object_name` no se validan en el borde.

## Alcance

1. Definir en la capa de aplicación/HTTP un enum de error de dominio (p. ej. `AppError::{Validation, Forbidden, NotFound, Upstream, Timeout, UpstreamTimeout}`) con `IntoResponse` y código estable (`INVALID_INPUT`, `HOST_NOT_ALLOWED`, `OBJECT_NOT_FOUND`, `SQL_UNAVAILABLE`, `PARSER_UNAVAILABLE`, `DEPENDENCY_EXPLORATION_TIMEOUT`, etc.).
2. Hacer que `sqlserver`, `dependency_explorer` y `parser_client` devuelvan errores tipados en lugar de `anyhow` con texto para control de flujo. `anyhow` puede seguir para detalles internos/logs.
3. Validar en el borde: longitudes máximas de password, database, username, schema y object; `port > 0`; `compatibility_level` permitido; `maxDepth`/`maxNodes` dentro de rango.
4. En `parser_client`, registrar el cuerpo del parser solo en logs internos redactado/truncado; nunca devolverlo al cliente. Mensaje público genérico + código.
5. Centralizar el catálogo de mensajes en español y documentar los códigos en `docs/API.md` y `docs/CHANGELOG.md` (*Unreleased*).

## Criterios de aceptación

- [x] Ningún handler usa `contains`/`starts_with` sobre mensajes para decidir el status HTTP.
- [x] `POST /api/sql/test` con host no permitido devuelve `403`; con DTO inválido devuelve `400`; con fallo real de conexión/SQL devuelve `502` o `504`.
- [x] `POST /api/sql/object` inexistente devuelve `404` con código estable; sin permiso/definición vacía devuelve el código acordado sin detalles internos.
- [x] `POST /api/sql/dependency-graph` no incluye cuerpos de parser ni mensajes internos en la respuesta; timeout propio `504` con `DEPENDENCY_EXPLORATION_TIMEOUT`.
- [x] Respuestas de error mantienen el contrato `{ code, message }` (`ApiError`) y están cubiertas por pruebas.

## Verificación

```bash
cd backend && cargo test --all-targets && cargo clippy --all-targets -- -D warnings
```

Pruebas nuevas: unitarias de conversión `AppError -> Response` y de validación de DTO; integración con router en T-06.

## Riesgos y notas

- Cambiar códigos HTTP puede afectar mensajes mostrados por el frontend (`web/src/lib/api.ts` usa `message`/`error`); mantener compatibilidad del campo `message`.
- No incluir el SQL analizado ni la contraseña en `tracing::warn!`.

## Estado de cierre (2026-12-24)

Implementado en `dda2210` y verificado con `cargo fmt`, `cargo clippy --all-targets -- -D warnings` y 27 pruebas. `AppError` centraliza códigos estables y estados HTTP; los DTOs se validan antes de conectar; `ParserClient` sanea detalles internos y el catálogo público quedó en `docs/API.md`/`docs/CHANGELOG.md`.
