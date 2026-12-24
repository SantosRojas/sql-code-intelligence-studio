# ADR 0002 — Arquitectura de temas y arranque compatible con CSP

- **Estado:** Aceptada
- **Fecha:** 2026-12-23

## Contexto

El Studio soporta tema claro, oscuro y seguimiento del sistema (`prefers-color-scheme`) persistido en `localStorage` bajo la clave `sql-intelligence.theme`. Aplicar el tema tras hidratar React provocaría parpadeo blanco en modo oscuro, pero un `<script>` inline en `index.html` violaría `script-src 'self'`.

## Decisión

1. Definir tokens semánticos mediante variables CSS en `:root` y `:root[data-theme="dark"]` (incluyendo contraste WCAG AA ≥ 4.5:1 validado por axe-core).
2. Ejecutar un archivo estático externo `web/public/theme-init.js` en `<head>` antes del bundle principal para aplicar `data-theme` de forma síncrona sin requerir `'unsafe-inline'` en `script-src`.
3. Configurar Nginx para servir `/theme-init.js` con `Cache-Control: no-cache` (nunca `immutable`, al no tener hash de contenido) y reservar `immutable` exclusivamente para `/assets/` generados por Vite.

## Consecuencias

- Sin FOUC al recargar en tema oscuro ni relajación de `script-src`.
- Actualizaciones de `theme-init.js` se propagan de inmediato a todos los clientes.
