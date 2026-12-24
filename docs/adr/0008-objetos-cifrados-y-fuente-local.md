# ADR 0008 — Objetos cifrados y análisis de fuente local

- **Estado:** Aceptada
- **Fecha:** 2026-12-24

## Contexto

SQL Server no expone la definición de procedimientos, vistas o funciones creados con `WITH ENCRYPTION`: `sys.sql_modules.definition` devuelve `NULL`. El comportamiento anterior lo agrupaba con otros casos bajo `DEFINITION_UNAVAILABLE`, por lo que la interfaz podía sugerir un problema de conexión o del parser. Tampoco había una forma de analizar con ScriptDom un archivo `.sql` local o T-SQL pegado cuando la definición no puede recuperarse de SQL Server.

No es viable ni deseable intentar descifrar objetos. La herramienta debe seguir siendo de solo lectura, usar vías soportadas por SQL Server y dejar explícito cuándo el grafo o el análisis es parcial.

## Decisión

1. **Clasificación en el backend:** consultar `OBJECTPROPERTYEX(o.object_id, 'IsEncrypted')` junto con `HAS_PERMS_BY_NAME(..., 'OBJECT', 'VIEW DEFINITION')` en `get_object` (y solo `IsEncrypted` al listar y resolver objetos). Si la definición está vacía, responder `422` con un código estable:
   - `OBJECT_ENCRYPTED` cuando `IsEncrypted` es verdadero.
   - `VIEW_DEFINITION_DENIED` cuando el usuario carece de `VIEW DEFINITION`.
   - `DEFINITION_UNAVAILABLE` para el resto (por ejemplo, módulos CLR sin texto T-SQL).
2. **Contrato HTTP:** exponer `isEncrypted` en los resúmenes y definiciones de objetos, `isPartial` en la respuesta del grafo de dependencias y el estado `encrypted` en los nodos.
3. **Dependencias de un objeto raíz cifrado:** construir un grafo parcial de un solo nivel con `sys.sql_expression_dependencies`. Las aristas se etiquetan como `metadata` y no tienen línea de origen; no se expanden recursivamente ni se analiza texto inexistente. Los nodos dependientes cifrados se muestran como hojas opacas con estado `encrypted`. El grafo se marca con `isPartial: true` y notas explícitas.
4. **UI:** mostrar un indicador «Cifrado» en el explorador, un panel explicativo al abrir un objeto sin definición (sin apariencia de error de conexión/parser), un aviso de grafo parcial y un flujo de análisis local que envía el texto únicamente a `/api/analyze`, marcado como fuente local y no como definición recuperada de SQL Server.
5. **Fuente local:** el archivo o texto pegado se analiza con `/api/analyze` y se identifica como `local`/`Fuente local`; no se guarda en el servidor ni se usa para explorar dependencias recursivas contra SQL Server.

## Consecuencias

- El usuario distingue un objeto cifrado de una falta de permisos o de un fallo de conexión, y recibe una vía de trabajo alternativa (control de versiones, SSDT, DACPAC o análisis local).
- Los grafos de objetos cifrados son explícitamente parciales y pueden omitir referencias dinámicas o construidas en ejecución; el análisis de texto no se sustituye por metadatos.
- El contrato HTTP agrega campos opcionales/booleanos compatibles hacia atrás y códigos de error nuevos documentados en `docs/API.md`.
- La UI no ofrece exploración recursiva para fuentes locales, porque no existe un objeto de SQL Server que resolver.
