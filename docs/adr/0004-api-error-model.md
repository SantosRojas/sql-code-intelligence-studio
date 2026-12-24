# ADR 0004 — Modelo de errores tipados y validación previa en la API

- **Estado:** Aceptada
- **Fecha:** 2026-12-23

## Contexto

La clasificación de errores basada en subcadenas de texto y la validación posterior a la conexión SQL provocaban códigos HTTP incorrectos (`502` ante entradas inválidas o hosts bloqueados) y riesgo de filtrar mensajes internos del driver o del parser al navegador.

## Decisión

1. Centralizar todos los fallos de aplicación en `AppError` (`backend/src/application/error.rs`) con variantes tipadas mapeadas a códigos HTTP estables (`400`, `403`, `404`, `413`, `422`, `429`, `502`, `504`) y contrato público uniforme `{ "code", "message" }`.
2. Validar DTOs, identificadores, tipos de objeto y `SQL_ALLOWED_HOSTS` (que admite `host` exacto o `host:port`) **antes** de abrir conexiones TCP/TDS.
3. Redactar patrones de contraseñas y tokens (`Bearer`, `password=`, `token=`) incluso en `AppError::log_detail()`, y descartar cuerpos de error del parser antes de construir respuestas HTTP.
4. Envolver `APP_ACCESS_TOKEN` en `secrecy::SecretString` y eliminar `.expect()` en rutas de ejecución.

## Consecuencias

- Ningún handler inspecciona cadenas para decidir códigos HTTP.
- El cliente `web/src/lib/api.ts` interpreta `ApiError` tipado (incluyendo cierre de sesión automático ante `401`) sin acoplarse a mensajes frágiles.
