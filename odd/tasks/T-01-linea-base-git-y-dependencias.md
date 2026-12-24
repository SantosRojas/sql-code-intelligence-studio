# T-01 — Línea base Git y dependencias reproducibles

**Prioridad:** P0 · **Esfuerzo:** S · **Depende de:** —

## Objetivo

Versionar el proyecto en Git con una línea base limpia y garantizar instalaciones reproducibles del frontend y de las imágenes base.

## Evidencia

- `C:\Projects\Rust\sql-code-intelligence-studio` no tiene `.git` (comprobado con `git rev-parse --is-inside-work-tree`).
- No existe `web/package-lock.json`; `.gitignore` no ignora `coverage/` ni `.metrics/`.
- `web/Dockerfile:5` y `.github/workflows/ci.yml:48` hacen `npm install` como fallback.
- Existe `.env` local (ignorado por `.gitignore`), con posibles valores reales usados en pruebas.

## Alcance

1. Inicializar el repositorio en la raíz del proyecto y excluir artefactos generados (`web/coverage/`, `web/.metrics/`, `web/dist/`, `**/target/`, `**/bin/`, `**/obj/`, `.env*`).
2. Generar y versionar `web/package-lock.json` (en WSL/Podman si el entorno local no coincide, copiarlo al repo).
3. Cambiar `web/Dockerfile` y CI para usar `npm ci` sin fallback silencioso cuando exista lockfile.
4. Verificar que `.env`, tokens y credenciales SQL no queden en el índice; si `.env` local contiene secretos reales, rotarlos y dejar solo `.env.example`.
5. Crear el primer commit con un mensaje de línea base y, opcionalmente, etiqueta `v0.3.0-local`.

## Criterios de aceptación

- [x] `git status --ignored` no muestra `.env`, `coverage/`, `.metrics/`, `dist/` ni `target/` como archivos rastreables.
- [x] `web/package-lock.json` está versionado y `npm ci` funciona desde cero en `web`.
- [x] `web/Dockerfile` falla de forma explícita si falta el lockfile (o lo exige siempre).
- [x] `.github/workflows/ci.yml` usa `npm ci`.
- [x] Existe un commit inicial limpio y el árbol de trabajo queda sin artefactos temporales.

## Verificación

```bash
git -C <raíz> status
cd web && npm ci && npm run coverage && npm run build
```

En WSL/Podman:

```bash
podman run --rm -v ~/sql-studio/web:/app -v sqlstudio_web_node_modules:/app/node_modules -w /app \
  docker.io/library/node:22-alpine sh -c 'npm ci --no-audit --no-fund && npm run coverage && npm run build'
```

## Riesgos y notas

- No reescribir ni borrar `.env` sin confirmar con el usuario; solo garantizar que no se versiona.
- El lockfile generado en WSL puede diferir del entorno Windows; validar `npm ci` en ambos si se usan los dos.
- No hacer `push` ni crear remoto sin confirmación explícita del usuario.

## Estado de cierre (2026-12-24)

Implementado y verificado. Commit base `4fe9591` (`main`, tag `v0.3.0-local`); `.gitignore`, `.gitattributes`, `web/package-lock.json` y `backend/Cargo.lock` versionados; `web/Dockerfile` y CI usan `npm ci`; `.env` y artefactos de build/test quedan fuera de tracking. Validación: `npm ci` + `npm run coverage` + `npm run build` en verde.
