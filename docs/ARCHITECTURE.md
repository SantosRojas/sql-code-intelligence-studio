# Arquitectura y decisiones técnicas

## Contexto

SQL Code Intelligence Studio es una herramienta de lectura y comprensión estática de objetos SQL Server. No ejecuta módulos ni modifica bases de datos.

## Límites de responsabilidad

### Frontend (`web`)

- Captura conexión SQL y token de acceso.
- Mantiene credenciales SQL en memoria; el token de acceso se conserva en `sessionStorage`.
- Presenta objetos y definiciones en Monaco Editor.
- Renderiza nodos y aristas mediante React Flow.
- Organiza los grafos con ELK.js y diferencia flujo de control, dependencias y linaje.
- Solicita el mapa recursivo solo cuando el usuario abre esa vista.

### API (`backend`)

- Axum expone endpoints HTTP y valida el token bearer.
- Tiberius conecta a SQL Server por TCP con TDS 7.3 y rustls.
- Las búsquedas usan consultas estáticas y parámetros TDS.
- Solo consulta metadatos y definiciones.
- Reutiliza una sesión TDS durante cada recorrido recursivo.
- Aplica límites estrictos al recorrido y no sigue dependencias a otras bases/servidores.
- Reqwest comunica la API con el parser en una red interna.

No existe endpoint de ejecución SQL genérico.

### Parser (`parser`)

- ASP.NET Core Minimal API aislada en una red Docker interna.
- ScriptDom analiza T-SQL y devuelve diagnósticos, dependencias estructuradas, grafo de flujo y linaje estático.
- `DataLineageAnalyzer` identifica orígenes y destinos de sentencias DML y definiciones de vistas; nunca ejecuta SQL.
- `ControlFlowGraphBuilder` traduce las estructuras relevantes a un modelo intermedio basado en nodos, aristas y salidas pendientes.
- Las reglas de flujo se implementan en el modelo intermedio, no dependen de nodos visuales React Flow.
- Límites de nodos/aristas evitan respuestas excesivas.

### Pruebas (`parser.tests`)

Las pruebas ejercitan la salida pública `AnalyzeResponse`, no métodos internos. Verifican que las ramas y ciclos produzcan aristas con semántica y que rutas terminadas no se conecten accidentalmente a sentencias posteriores.

## Flujo de una consulta

1. El navegador prueba una conexión SQL.
2. La API consulta metadatos y busca objetos.
3. Recupera la definición desde `sys.sql_modules.definition`.
4. El navegador envía el texto al endpoint `/api/analyze`.
5. La API reenvía el contenido al parser interno.
6. ScriptDom crea el AST.
7. El constructor del grafo crea nodos, salidas, ramas, ciclos, convergencias y aristas.
8. El analizador de linaje asocia referencias fuente con destinos sintácticos conocidos.
9. Bajo demanda, el caso de uso `dependency_explorer` recorre las dependencias con una cola BFS, deduplicación, conexión TDS reutilizada y límites duros.
10. La API devuelve los modelos intermedios y React Flow/ELK.js los presenta.

## Decisiones y trade-offs

### Rust + .NET

Rust se encarga de API y conexiones; ScriptDom se ejecuta en .NET como parser T-SQL. La frontera es JSON sobre HTTP privado. Esto evita emular la gramática de Microsoft en Rust.

### Modelo intermedio

El constructor produce un grafo semántico que no conoce React Flow. Así pueden incorporarse más renderizadores, exportación o análisis sin acoplar la lógica del parser a la UI.

### Diagramas honestos

Las ramas describen rutas posibles, no resultados evaluados. Cada sentencia ejecutable conserva una salida de excepción posible: dentro de un TRY se conecta al CATCH y fuera de un manejador a una salida de excepción no controlada. Esto no predice si el error ocurrirá. SQL dinámico, GOTO, cursores y transferencias especiales pueden requerir reglas adicionales. No se declara completitud cuando hay error sintáctico, transferencias no resueltas o truncamiento.

### Solo lectura

La API contiene consultas estáticas de metadatos con parámetros y no expone una ruta de ejecución. El usuario SQL recomendado no recibe permisos de lectura de datos ni ejecución de módulos. Esta política se aplica mediante permisos reales de SQL Server.

## Contratos

- Tipos de entrada: `backend/src/http/dto.rs`.
- Contrato API-parser: `backend/src/infrastructure/parser_client.rs`.
- Contrato parser: `parser/AnalysisContracts.cs`.
- Modelo de grafo de control: `parser/AnalysisService.cs`.
- Linaje: `parser/DataLineageAnalyzer.cs`.
- Exploración recursiva: `backend/src/application/dependency_explorer.rs`.
- Tipos de UI: `web/src/lib/types.ts`.
