# T-09 — Cliente API resiliente

**Prioridad:** P1 · **Esfuerzo:** S · **Depende de:** T-02

## Objetivo

Hacer que las llamadas del navegador tengan timeout, cancelación y manejo consistente de errores y sesión expirada, especialmente en operaciones lentas como el mapa recursivo (hasta 90 s).

## Evidencia

- `web/src/lib/api.ts:26-49`: `request<T>` usa `fetch` sin `AbortSignal`, sin timeout y sin distinguir errores de red/parseo; solo lanza `Error(message)`.
- No hay cancelación de `exploreDependencyGraph` ni de análisis al cambiar de objeto o cerrar sesión.
- Un `401` no limpia `sessionStorage` ni devuelve al login automáticamente (revisar `App.tsx`).
- `api.ts` no tiene pruebas unitarias propias en `web/src/lib/` (solo se cubre indirectamente).
- `exploreDependencyGraph` usa valores por defecto fijos (`maxDepth=3`, `maxNodes=60`), sin exponer configuración al usuario.

## Alcance

1. Añadir `request<T>(path, options)` con `AbortSignal` opcional y timeout configurable (por defecto p. ej. 30 s; 120 s para dependency-graph o sin timeout si la UI gestiona cancelación).
2. Definir `ApiError` tipado con `status`, `code` y `message`, parseando `{ code, message }` del backend (T-02).
3. En `401`, limpiar token y notificar sesión expirada a la app (evento o callback); no reintentar automáticamente salvo operaciones idempotentes y solo si se define política.
4. Exponer `signal` en `exploreDependencyGraph` y `analyzeSql`; en `App.tsx`, cancelar peticiones en curso al cambiar de objeto, cambiar de conexión o cerrar sesión.
5. Añadir botón “Cancelar” y estado de progreso durante la exploración recursiva; mostrar mensaje claro en timeout.
6. Pruebas unitarias de `api.ts`: éxito, error con JSON, error sin JSON, error de red, timeout/abort y 401.

## Criterios de aceptación

- [ ] Toda llamada de larga duración puede cancelarse desde la UI y con `AbortController`.
- [ ] Los errores de red y timeout muestran mensajes comprensibles en español y no dejan la UI en estado de carga infinita.
- [ ] Un 401 limpia la sesión y lleva al formulario de acceso.
- [ ] `api.ts` tiene pruebas con cobertura ≥ 90 % y no usa `any`.
- [ ] Las pruebas existentes y E2E siguen en verde.

## Verificación

```bash
cd web && npm run test && npm run coverage && npm run build
```

## Riesgos y notas

- El backend puede tardar hasta 90 s en el mapa recursivo; el timeout del frontend debe ser coherente (p. ej. 100 s) y no cortar antes que la API.
- Cancelar en el cliente no cancela el trabajo en servidor (Axum no lo detecta automáticamente); documentar esta limitación o evaluar cancelación cooperativa en T-11.
