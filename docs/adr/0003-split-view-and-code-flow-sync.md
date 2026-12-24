# ADR 0003 — Vista dividida y sincronización bidireccional código↔diagrama

- **Estado:** Aceptada
- **Fecha:** 2026-12-23

## Contexto

Los usuarios analizan procedimientos extensos alternando entre lectura T-SQL y el diagrama de flujo. Desmontar Monaco al pasar de la pestaña «Código SQL» a «Código + Diagrama» destruía el estado del cursor, scroll y decoraciones, y aumentaba la latencia perceptible.

## Decisión

1. Mantener una única instancia montada de Monaco compartida entre las vistas «Código SQL» y «Código + Diagrama», encapsulando el estado de sincronización en `useCodeFlowSync` y el algoritmo determinista de correspondencia en `findFlowNodeId` (que selecciona el nodo más específico por rango de líneas).
2. Gestionar el divisor redimensionable en `useSplitRatio` (ratón, teclado con `role="separator"` y doble clic para restablecer al 50 %) y el modo pantalla completa en `useWorkspaceFullscreen` (Fullscreen API + fallback con tecla `Escape` y restauración de foco).
3. Apilar verticalmente los paneles en viewports móviles sin desbordamiento horizontal.

## Consecuencias

- La transición entre «Código SQL» y «Código + Diagrama» es instantánea y conserva cursor y resaltado de línea.
- La lógica de sincronización es pura y está cubierta al 100 % por pruebas unitarias y E2E.
