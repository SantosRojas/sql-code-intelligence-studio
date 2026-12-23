# Changelog

## 0.3.0 — Dependencias recursivas y linaje de datos

- Se agregan partes estructuradas de nombres de objeto: servidor, base de datos, esquema y objeto.
- Se agrega `DataLineageAnalyzer`, basado en AST, para identificar relaciones de origen-destino en INSERT, UPDATE, DELETE, MERGE, SELECT INTO y CREATE VIEW.
- Se expone `lineage` en `/api/analyze`, con nodos, aristas, líneas y notas de completitud.
- Se agrega `POST /api/sql/dependency-graph` para recorrer procedimientos, vistas y funciones de manera recursiva.
- El recorrido usa una sola conexión SQL por solicitud, detecta referencias repetidas/ciclos y aplica límites duros de profundidad y cantidad de nodos.
- Tablas se muestran como hojas; referencias no resueltas y externas se distinguen visualmente.
- Se agregan las vistas interactivas «Mapa recursivo» y «Linaje» con React Flow y ELK.js.
- Se agregan pruebas de referencia para linaje INSERT/SELECT, CREATE VIEW, nombres estructurados de dependencias y SQL dinámico.

### Limitaciones conocidas

- El linaje es estático y conservador: no evalúa condiciones ni determina qué ramas se ejecutarán.
- SQL dinámico, nombres calculados, dependencias CLR y referencias cross-server/cross-database pueden dejar el grafo incompleto. Las funciones escalares se reconocen cuando ScriptDom las representa como llamadas cualificadas con esquema; las llamadas no cualificadas pueden ser funciones integradas o definidas por el usuario y no se expanden.
- Las referencias de una sentencia DML pueden abarcar subconsultas anidadas; se muestran como relaciones sintácticas, no como prueba de transferencia efectiva.
- Las referencias sin esquema se resuelven con el esquema predeterminado de la sesión y después `dbo`; si no existe coincidencia, quedan como no resueltas.
- Los sinónimos se muestran como hojas; su `base_object_name` no se sigue todavía.

## 0.2.0 — Grafo de flujo de control

- Construcción de grafo de flujo estático desde el AST ScriptDom.
- Ramas IF/ELSE, ciclos WHILE, TRY/CATCH, transacciones y transferencias de control.
- Diagnósticos y marcado de flujo parcial.
