# T-08 — Accesibilidad y semántica de la UI

**Prioridad:** P1 · **Esfuerzo:** S · **Depende de:** T-07

## Objetivo

Cerrar brechas de accesibilidad en notificaciones, pestañas, foco y movimiento reducido, con verificación automatizada.

## Evidencia

- `web/src/App.tsx:497`: el toast es un `<div>` sin `role="status"`/`role="alert"` ni `aria-live`, por lo que los lectores de pantalla no anuncian el resultado de las operaciones.
- `web/src/App.tsx:533-539`: `role="tablist"` con botones `role="tab"`, pero sin `aria-controls`, `id` de pestaña, `role="tabpanel"`, navegación con flechas/Home/Fin ni manejo de `tabIndex`.
- El botón de tema usa `aria-pressed`, el divisor tiene `role="separator"` con `aria-valuenow` y el panel de sidebar tiene `aria-label`: mantener estos aciertos.
- No hay auditoría axe ni pruebas de accesibilidad en la suite.
- `prefers-reduced-motion` no está verificado en animaciones de spinner/toast/ELK.

## Alcance

1. Toast: `role="status"` con `aria-live="polite"` para éxito/info y `role="alert"` para error; botón cerrar con `aria-label`; probar con `@testing-library/react` o axe.
2. Pestañas: implementar patrón WAI-ARIA completo (`tablist`/`tab`/`tabpanel`, `aria-controls`, `aria-labelledby`, flechas izquierda/derecha con wrap, Home/End, `tabIndex` roving) sin cambiar el comportamiento visual ni la lógica de `activeTab`.
3. Revisar foco: restaurar foco al cerrar fullscreen, al cerrar toast y al terminar carga de objeto; `:focus-visible` visible en todos los controles.
4. Añadir reglas `@media (prefers-reduced-motion: reduce)` para spinners, transiciones y animaciones de grafos si las hay.
5. Revisar contraste de estados de tema claro/oscuro (texto secundario, badges, nodos de grafo) con herramienta o cálculo de ratios; ajustar solo tokens CSS.
6. Integrar `@axe-core/playwright` o `vitest-axe` en la suite de T-07.

## Criterios de aceptación

- [x] El toast se anuncia a lectores de pantalla (`role`/`aria-live` según severidad) y tiene prueba.
- [x] Las pestañas responden a flechas/Home/End y exponen relaciones `aria-controls`/`aria-labelledby`.
- [x] `prefers-reduced-motion` desactiva animaciones no esenciales.
- [x] Axe no reporta violaciones críticas/serias en login, workspace y pestañas.
- [x] No hay regresiones visuales en tema claro/oscuro ni en móvil.

## Verificación

```bash
cd web && npm run test && npm run coverage
npm run e2e
```

- Inspección manual con teclado: recorrer login, tabs, splitter, sidebar, fullscreen y cerrar con `Escape`.

## Riesgos y notas

- Cambiar `tabIndex` de las pestañas puede afectar pruebas existentes que usan clic directo; las pruebas E2E deben seguir pasando.
- No introducir librerías de componentes UI pesadas; mantener el enfoque CSS/hooks actual.

## Estado de cierre (2026-12-24)

Implementado en `e202aad` + fix de contraste en `web/src/styles.css` (`--sidebar-muted: #93a5be`). Tabs con `tablist`/`tab`/`tabpanel`, `aria-controls`, `aria-labelledby`, flechas/Home/End y roving `tabIndex`; toast con `role`/`aria-live` y cierre accesible; foco gestionado en fullscreen/diálogos; `prefers-reduced-motion` y `:focus-visible`; `ErrorBoundary`. `accessibility.spec.ts` con `@axe-core/playwright` sin violaciones críticas/serias y 128 pruebas unitarias en verde.
