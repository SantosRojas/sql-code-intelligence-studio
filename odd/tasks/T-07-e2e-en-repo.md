# T-07 — E2E Playwright versionada y axe

**Prioridad:** P1 · **Esfuerzo:** M · **Depende de:** T-01

## Objetivo

Mover la validación E2E real (hoy fuera del proyecto, en la carpeta temporal de opencode) al repositorio, integrarla con el stack local y añadir comprobaciones automáticas de accesibilidad.

## Evidencia

- `C:\Users\srojas\AppData\Local\Temp\opencode\ux-test\run-ux-test.js`: 46 aserciones Playwright (temas, split, sincronización, fullscreen, dependencias, linaje) fuera del repo.
- `C:\Users\srojas\AppData\Local\Temp\opencode\ux-test\check-toast.js`: verifica posición del toast en escritorio/móvil; también fuera del repo.
- No existe script `e2e` en `web/package.json`.
- La suite requiere credenciales de prueba y token del `.env`, por lo que no puede vivir tal cual en el repo.

## Alcance

1. Crear `web/e2e/` con Playwright Test (`@playwright/test`) y scripts `npm run e2e` / `npm run e2e:ui`.
2. Parametrizar credenciales y URL por variables de entorno (`E2E_BASE_URL`, `E2E_SQL_*`, `E2E_ACCESS_TOKEN`); usar valores de prueba solo en un `.env.e2e.example` sin secretos reales.
3. Migrar los escenarios actuales a specs legibles:
   - `themes.spec.ts`: sistema/claro/oscuro, persistencia, seguimiento de `prefers-color-scheme`.
   - `split-sync.spec.ts`: vista compartida, divisor con teclado/ratón/doble clic, sincronización editor↔diagrama, salto desde dependencias/linaje.
   - `navigation.spec.ts`: sidebar colapsable, fullscreen (API y fallback), búsqueda, apertura de objeto.
   - `toast.spec.ts`: posición sin solapamiento en escritorio y móvil.
   - `accessibility.spec.ts`: `@axe-core/playwright` sin violaciones críticas/serias en login, workspace y cada pestaña.
4. Hacer la suite tolerante a entornos sin SQL Server: separar specs que no requieren backend (`themes`, `toast` básico) de los que sí (`split-sync`, `navigation`), mediante `test.skip` controlado por variable de entorno.
5. Ejecutar al menos los specs sin SQL en CI (T-03) contra `vite preview`; documentar cómo correr la suite completa con compose local.
6. Verificar CSP: la suite debe fallar si aparece cualquier error de consola/CSP.

## Criterios de aceptación

- [x] La suite vive en `web/e2e/` y se ejecuta con `npm run e2e` usando solo variables de entorno documentadas.
- [x] No hay credenciales reales ni tokens hardcodeados en el repo.
- [x] Los escenarios al menos cubren los 46 checks actuales migrados o mejorados.
- [x] Existe un subconjunto `e2e:smoke` sin SQL que corre en CI.
- [x] `accessibility.spec.ts` pasa sin violaciones axe críticas/serias en las vistas principales.
- [x] Después del cambio, la ejecución completa contra `http://localhost:8088` queda en verde.

## Verificación

```bash
cd web
npm ci
npm run e2e:smoke            # sin SQL Server
E2E_BASE_URL=http://localhost:8088 npm run e2e
```

## Riesgos y notas

- El entorno actual requiere Chrome en Windows; en CI usar `npx playwright install --with-deps chromium`.
- Los specs con SQL sensible deben marcar `test.skip` o `fixme` con motivo si faltan credenciales, nunca fallar de forma silenciosa.
- Evitar dependencias frágiles en selectores: preferir `getByRole`/`data-testid` estables.

## Estado de cierre (2026-12-24)

Implementado en `e202aad` y working tree actual. `web/e2e/` contiene 5 specs con 7 tests (`themes`, `split-sync`, `navigation`, `toast`, `accessibility`), `playwright.config.ts`, `.env.e2e.example` y scripts `e2e`, `e2e:smoke`, `e2e:ui`. Smoke sin SQL 3/3 en verde; suite completa 7/7 contra el stack WSL `http://localhost:8088`. La carga diferida de Monaco/diagramas se incorporó manteniendo los escenarios E2E.
