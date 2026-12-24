# ADR 0001 — Stack de pruebas y calidad del frontend

- **Estado:** Aceptada
- **Fecha:** 2026-12-23

## Contexto

El frontend (React 19, Vite 8, TypeScript 5.9, Monaco Editor, React Flow y ELK.js) requiere pruebas rápidas para lógica pura, hooks, cliente HTTP y accesibilidad, además de pruebas reales en navegador para verificar layout, CSP y sincronización visual.

## Decisión

1. **Pruebas unitarias e integración ligera:** Vitest + `@testing-library/react` + `jsdom` + cobertura V8 (`@vitest/coverage-v8`) con umbrales obligatorios (90 %) en `web/vitest.config.ts`.
2. **Linting estático:** ESLint v9 (flat config) con `typescript-eslint`, `eslint-plugin-react-hooks` y `eslint-plugin-jsx-a11y`, prohibiendo `any` explícito.
3. **Pruebas E2E y accesibilidad real:** Playwright Test (`@playwright/test`) + `@axe-core/playwright` versionados en `web/e2e/`, con un subconjunto `e2e:smoke` ejecutable sin SQL Server en CI y escenarios completos parametrizados por variables `E2E_*` para entornos con stack local.

## Consecuencias

- Regresiones de cliente API, accesibilidad WAI-ARIA, contraste WCAG AA y cobertura bloquean CI automáticamente.
- El equipo mantiene un flujo reproducible con `npm ci`, `npm run lint`, `npm run coverage`, `npm run build` y `npm run e2e:smoke`.
