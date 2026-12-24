# T-14 — Objetos SQL cifrados y análisis de fuente local

**Prioridad:** P1 · **Esfuerzo:** M · **Depende de:** T-06, T-09

## Objetivo

Distinguir de forma explícita los objetos SQL Server cifrados con `WITH ENCRYPTION` (y la falta de permiso `VIEW DEFINITION`) de un fallo de conexión o del parser, representar grafos parciales cuando hay objetos cifrados y ofrecer análisis local de archivos `.sql` o T-SQL pegado sin consultar SQL Server.

## Evidencia (línea base)

- `get_object` devolvía `422 DEFINITION_UNAVAILABLE` con un mensaje genérico cuando `sys.sql_modules.definition` estaba vacío, sin distinguir cifrado de permisos o módulos CLR.
- El explorador no indicaba qué objetos estaban cifrados.
- El grafo recursivo no tenía un estado específico para dependencias cifradas ni una estrategia de fallback para un objeto raíz cifrado.
- La UI no ofrecía una vía para analizar un archivo `.sql` local o T-SQL pegado mediante `/api/analyze`.

## Alcance

1. **Detección y contrato:** añadir `isEncrypted` a resúmenes/definiciones con `OBJECTPROPERTYEX(..., 'IsEncrypted')`; clasificar la ausencia de definición con `OBJECT_ENCRYPTED`, `VIEW_DEFINITION_DENIED` (`HAS_PERMS_BY_NAME`) o `DEFINITION_UNAVAILABLE`.
2. **Explorador y UI:** indicador «Cifrado» en la lista, panel explicativo al abrir el objeto, sin apariencia de error de conexión/parser, y botón para explorar dependencias parciales del objeto raíz cifrado.
3. **Dependencias:** nodos hijos cifrados como hojas opacas `encrypted`; `isPartial` en la respuesta y aviso en la UI; para raíz cifrada, grafo parcial de un nivel con `sys.sql_expression_dependencies` y aristas `metadata` sin línea de origen.
4. **Análisis local:** modal para abrir un archivo `.sql` o pegar T-SQL, envío solo a `/api/analyze`, identificación como `Fuente local` y bloqueo de exploración recursiva contra SQL Server.
5. **Pruebas y documentación:** pruebas Rust/Vitest, `docs/API.md`, `docs/COMPATIBILITY.md`, `docs/ARCHITECTURE.md`, `README.md`, `docs/CHANGELOG.md`, `docs/BUILD-STATUS.md`, `docs/DEPLOYMENT-CHECKLIST.md`, ADR 0008 y esta ficha.

## Criterios de aceptación

- [x] La API expone `isEncrypted` y responde con códigos distintos para objeto cifrado, permiso insuficiente y definición no T-SQL.
- [x] La UI muestra el indicador «Cifrado» y un panel explicativo al abrir un objeto cifrado.
- [x] Un objeto raíz cifrado puede explorarse mediante un grafo parcial de metadatos; una dependencia cifrada aparece como hoja `encrypted` y el grafo se marca `isPartial`.
- [x] Se puede analizar un archivo `.sql` o T-SQL pegado localmente, con aviso de fuente local y sin consultar SQL Server.
- [x] Pruebas backend/frontend, lint, build y documentación actualizadas; decisión registrada en ADR 0008 y Engram.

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

## Riesgos y notas

- No es viable ni deseable descifrar objetos `WITH ENCRYPTION`; la vía soportada es detectarlos y usar el código fuente local/control de versiones.
- `sys.sql_expression_dependencies` no incluye líneas de origen y puede omitir referencias dinámicas; el grafo resultante siempre se marca como parcial.
- No se dispone de un SQL Server cifrado de referencia en el entorno de pruebas local; la consulta y clasificación están cubiertas por pruebas unitarias y de contrato, y deben validarse contra una instancia real en producción/CI.

## Estado de cierre

**Cerrada (2026-12-24, cambios en árbol de trabajo local, sin commit ni push).**

- **Backend:** `sqlserver.rs` consulta `IsEncrypted` y `HAS_PERMS_BY_NAME`, clasifica la ausencia de definición y añade `list_expression_dependencies`; `dependency_explorer.rs` maneja hijos cifrados, `isPartial` y grafo parcial de raíz cifrada con aristas `metadata`; `dto.rs` expone `isEncrypted` e `isPartial`.
- **Frontend:** `App.tsx` incorpora indicador «Cifrado», panel de objeto sin definición, exploración parcial de raíz cifrada, modal de fuente local y aviso de no consultar SQL Server; `DependencyGraphView.tsx`/`theme.ts`/`styles.css` presentan nodos cifrados, aristas de metadatos y aviso de grafo parcial.
- **Pruebas:** Rust **35** (28 unitarias + 6 integración HTTP + 1 logging); Vitest **137 pruebas en 15 archivos** con cobertura **99.59 % sentencias / 96.30 % ramas / 100 % funciones / 99.77 % líneas**; `cargo clippy --all-targets -- -D warnings`, `npm run lint` y `npm run build` en verde.
- **Documentación:** ADR `docs/adr/0008-objetos-cifrados-y-fuente-local.md`, `docs/API.md`, `docs/COMPATIBILITY.md`, `docs/ARCHITECTURE.md`, `README.md`, `docs/CHANGELOG.md`, `docs/BUILD-STATUS.md`, `docs/DEPLOYMENT-CHECKLIST.md`, `odd/tasks/README.md` y plan.
- **Nota:** cambios pendientes de commit/push; no se realizó push sin autorización.
