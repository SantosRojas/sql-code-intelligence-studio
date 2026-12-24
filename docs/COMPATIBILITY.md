# Compatibilidad SQL Server y análisis T-SQL

## Gramáticas

La aplicación permite seleccionar las gramáticas ScriptDom T-SQL 100, 110, 120, 130, 140, 150, 160, 170 y 180. Para SQL Server 2008/2008 R2 se debe usar T-SQL 100. La detección automática usa la versión mayor devuelta por el servidor, pero el selector permite corregirla cuando el servidor usa una compatibilidad distinta.

El nivel del parser determina qué sintaxis acepta ScriptDom. No cambia la versión del servidor ni consulta el nivel `COMPATIBILITY_LEVEL` de la base de datos. Una característica más reciente puede generar diagnósticos si se analiza con la gramática antigua.

## Definiciones

La aplicación conserva y presenta la definición devuelta por `sys.sql_modules.definition`. No normaliza ni reescribe el texto original. Monaco aporta resaltado, plegado, búsqueda y navegación.

SQL Server no expone la definición de objetos creados con `WITH ENCRYPTION`; la aplicación lo detecta con `OBJECTPROPERTYEX(..., 'IsEncrypted')` y lo informa como `OBJECT_ENCRYPTED`, sin intentar descifrar el objeto. Si la definición falta por permisos, responde `VIEW_DEFINITION_DENIED`; para el resto de casos sin texto T-SQL usa `DEFINITION_UNAVAILABLE`. El analizador local de `.sql`/T-SQL pegado envía el texto solo a `/api/analyze` y se identifica como fuente local, no como definición recuperada de SQL Server.

## Grafo de flujo v0.2

El servicio crea un modelo de flujo propio a partir del AST:

- `IF/ELSE`: nodo de decisión con salidas etiquetadas Sí/No.
- `WHILE`: condición, entrada al cuerpo, retorno al predicado y salida falsa.
- `BREAK` y `CONTINUE`: se enrután al final del ciclo y a su predicado, respectivamente.
- `TRY/CATCH`: las salidas de excepción posibles de las sentencias dentro de TRY se conectan con la entrada de CATCH; las rutas normales convergen cuando corresponde.
- `BEGIN/END`: contenedor de bloque y punto de salida.
- `RETURN`: termina la ruta normal. `THROW`: transfiere el flujo a una ruta de excepción. `RAISERROR` conserva una continuación posible y una salida de excepción porque el efecto depende de severidad y contexto.
- Sentencias ejecutables: conservan una salida de excepción posible; si no existe un CATCH que la reciba, se conecta a una salida de excepción no controlada.
- Sentencias restantes: nodo genérico para no omitir silenciosamente instrucciones desconocidas.

Es un análisis estático. El analizador no evalúa condiciones, no predice qué instrucción fallará y no resuelve por completo SQL dinámico, GOTO, cursores, nombres variables ni efectos de triggers externos. `GOTO`, cursores y destinos `EXEC` dinámicos marcan el resultado como parcial. El estado `isFlowComplete` indica parseo válido, ausencia de truncamiento y ausencia de transferencias de control no resueltas; no garantiza que el comportamiento en ejecución se haya modelado exhaustivamente.


## Dependencias recursivas y linaje v0.3

- El mapa recursivo sigue referencias estáticas reconocidas por ScriptDom y resueltas en la base seleccionada. Los nombres sin esquema se buscan en el esquema predeterminado de la sesión y, después, en `dbo`; si no existe coincidencia, el nodo queda como no resuelto.
- Las referencias a otra base de datos o servidor se representan como externas y no se consultan. Las tablas y sinónimos se representan como hojas; el destino base de un sinónimo no se expande.
- Se recorren procedimientos, vistas y funciones con definición disponible, con profundidad máxima 6, 150 nodos y timeout total de 90 segundos. Los valores iniciales son 3 niveles y 60 nodos.
- El linaje de datos reconoce asociaciones sintácticas de INSERT, UPDATE, DELETE, MERGE, SELECT INTO y CREATE VIEW. No hace análisis por columna, alias ni expresiones, no evalúa filas y no compone aún los efectos internos de procedimientos llamados con `EXEC`; esas situaciones se reflejan como análisis parcial cuando corresponda.
- Las llamadas a funciones escalares definidas por el usuario se añaden al grafo recursivo cuando ScriptDom las identifica con `MultiPartIdentifierCallTarget` (por ejemplo, una llamada cualificada por esquema). Una llamada no cualificada puede ser integrada o definida por el usuario, por lo que no se expande automáticamente.
- Los nodos y aristas del linaje muestran referencias presentes en el AST, no prueba de ejecución ni de movimiento efectivo de datos. SQL dinámico puede ocultar orígenes y destinos.
- Los objetos cifrados se muestran como hojas opacas (`status: "encrypted"`) y marcan el grafo como parcial (`isPartial: true`). Para un objeto raíz cifrado se usa un grafo parcial de un nivel basado en `sys.sql_expression_dependencies`, con aristas `metadata` sin línea de origen; no se expande recursivamente ni se sustituye el análisis del texto.
