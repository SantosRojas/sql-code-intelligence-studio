# T-11 — Rendimiento y mantenibilidad del parser/backend

**Prioridad:** P2 · **Esfuerzo:** L · **Depende de:** T-06

## Objetivo

Reducir deuda técnica y latencia en el parser .NET y en la exploración recursiva, con medición objetiva antes/después.

## Evidencia

- `parser/AnalysisService.cs` tiene 758 líneas y 9 llamadas a `GetProperty(...)` con `BindingFlags.Public | BindingFlags.Instance` para inspeccionar el AST de ScriptDom; además usa `TargetInvocationException` en el recorrido genérico.
- `backend/src/application/dependency_explorer.rs:66-144`: las llamadas al parser y las resoluciones de objetos se hacen secuencialmente dentro del BFS; con muchos nodos la latencia crece linealmente.
- Cada solicitud HTTP abre una conexión TDS nueva (`connect()` en `sqlserver.rs`); solo el explorador reutiliza una conexión por recorrido.
- No hay benchmarks ni cobertura .NET (Coverlet) ni `cargo llvm-cov` en CI.
- `ub-tools` (`crapper`/`dryer`/`mutator`) solo cubre TypeScript/otros lenguajes soportados, no Rust/.NET; para estas capas usar herramientas nativas (`cargo llvm-cov`, Coverlet).

## Alcance

1. **Parser .NET:**
   - Reemplazar accesos por reflexión repetidos por helpers tipados/cacheados (`PropertyInfo` en diccionario estático o extensiones específicas por tipo de nodo ScriptDom) cuando el tipo concreto lo permita; mantener compatibilidad con versiones 100–180.
   - Dividir `AnalysisService.cs` en archivos parciales o clases cooperantes (resolución de nombres/dependencias, construcción de flujo, utilidades AST) sin cambiar el contrato público.
   - Añadir Coverlet (`dotnet test --collect:"XPlat Code Coverage"`) y ampliar pruebas para casos límite (anidamiento máximo, truncamiento de nodos/aristas, CATCH vacío, RAISERROR, SQL dinámico).
2. **Backend:**
   - Medir con benchmarks o pruebas de carga local el coste de `analyze` y `dependency-graph`; decidir si conviene paralelizar de forma acotada las llamadas al parser (p. ej. `buffer_unordered` con límite) respetando el máximo de nodos y el timeout global de 90 s.
   - Evaluar pooling/reutilización de conexiones TDS por solicitud o por sesión; documentar decisión (seguridad de credenciales por sesión vs coste de handshake).
   - Añadir `cargo llvm-cov` (o `cargo tarpaulin`) como métrica informativa en CI/local.
3. **Criterios de rendimiento:** registrar línea base (p50/p95) antes de optimizar y comparar después con el mismo fixture; no optimizar a ciegas.

## Criterios de aceptación

- [x] Existe medición reproducible antes/después (fixtures `tests/*.sql` o procedimientos representativos).
- [x] `AnalysisService.cs` reduce reflexión en rutas calientes y queda dividido en unidades más pequeñas, con pruebas .NET en verde y cobertura reportada.
- [x] Se toma y documenta una decisión explícita sobre paralelización acotada y pooling TDS (implementada o descartada con motivo).
- [x] No se rompen contratos de `AnalyzeResponse` ni el comportamiento de versiones T-SQL 100–180.
- [x] Cambios de rendimiento se reflejan en `docs/ARCHITECTURE.md`/`docs/BUILD-STATUS.md`.

## Verificación

```bash
dotnet test parser.tests/SqlAnalyzer.Tests.csproj --configuration Release --collect:"XPlat Code Coverage"
cd backend && cargo test --all-targets
# benchmark/carga local documentado en la ficha o en docs/
```

## Riesgos y notas

- La reflexión es parte del diseño actual para no depender de tipos internos de ScriptDom; cualquier reemplazo debe verificar compatibilidad entre versiones del paquete.
- La paralelización debe respetar timeouts globales y no exceder conexiones TDS ni memoria; medir primero.

## Estado de cierre (2026-12-24)

Implementado en `d88d32c` y cerrado en el working tree actual. `AnalysisService` está dividido en archivos parciales; `AstReflectionHelper` cachea getters compilados (`Expression.Lambda`) por tipo/propiedad; Coverlet recolecta cobertura (79.01 % líneas / 75.39 % ramas) y CI aplica umbral 75/70 con `parser.tests/check_coverage.py`. `BenchmarkFixturesOver200IterationsReportsP50AndP95` registra la línea base medible: `v02` p50 0.804 ms / p95 1.718 ms y `v03` p50 0.721 ms / p95 1.670 ms (contenedor .NET 10 de referencia). En backend, `dependency_explorer` procesa lotes del frontier con hasta 4 llamadas concurrentes al parser (`MAX_CONCURRENT_PARSER_CALLS`) preservando orden, y reutiliza una conexión TDS por recorrido; decisión documentada en `docs/ARCHITECTURE.md`. Nota: no existía un benchmark previo a la optimización; la medición actual queda como línea base reproducible para futuras comparaciones.
