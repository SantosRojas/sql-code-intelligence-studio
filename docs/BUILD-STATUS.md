# Estado de validación — 0.3.0

## Implementado en el código

- Contratos del parser ampliados con nombres de dependencias estructurados (servidor/base/esquema/objeto).
- Analizador de linaje estático basado en ScriptDom para INSERT, UPDATE, DELETE, MERGE, SELECT INTO y CREATE VIEW.
- Los objetos escritos conservan el rol visual de destino aunque también aparezcan como referencias de lectura en la misma sentencia.
- Las llamadas `EXEC` estáticas y dinámicas se marcan como linaje parcial porque todavía no se componen los efectos internos del procedimiento llamado.
- Dependencias de funciones escalares cualificadas por esquema.
- Sinónimos identificados como hojas sin seguir todavía su destino base.
- Resolver nombres no cualificados por esquema predeterminado y `dbo`; sin selección arbitraria de esquemas.
- Tiempo máximo de 90 segundos por exploración recursiva; clic en aristas de dependencias y linaje para saltar a la línea SQL.
- Contrato `lineage` agregado a la respuesta `/api/analyze`.
- Explorador recursivo agregado en la capa de aplicación Rust.
- Sesión de metadatos SQL reutilizada durante cada recorrido.
- Límite fijo de profundidad (6) y nodos (150), con valores por defecto 3 y 60.
- Resolución de objetos en la base actual; referencias externas quedan marcadas y no se recorren.
- Vistas React Flow/ELK para mapa recursivo y linaje de datos.
- 20 pruebas xUnit escritas para flujo de control, linaje, CTE, funciones escalares y SQL dinámico; no ejecutadas en este entorno.
- 9 pruebas Rust escritas para contratos HTTP, autenticación, allowlist y utilidades; no ejecutadas en este entorno.

## Validaciones estáticas ejecutadas

- Se inspeccionó la base 0.2.0 y se modificaron los contratos existentes.
- Se verificó manualmente el flujo de los nuevos contratos JSON entre parser, API y frontend.
- Se revisaron rutas, nombres de archivos y configuración de Docker Compose.
- TypeScript `transpileModule`: 9 archivos TS/TSX de código fuente sin errores de sintaxis (los archivos `.d.ts` se excluyeron de la transpilación).
- Configuración: 3 JSON, 3 YAML y 1 TOML pasaron validación sintáctica.
- Estas comprobaciones no sustituyen el type-check, Vite build, Cargo build, pruebas xUnit/Rust ni construcción de imágenes.

## Validaciones no ejecutadas en este entorno

El entorno de trabajo no dispone de `dotnet`, `cargo`, `rustc` ni Docker/Podman. Tampoco se ejecutó un type-check completo de TypeScript ni `vite build`. Por tanto, no se afirma que los proyectos compilen ni que los tests pasen.

Antes de producción, CI debe ejecutar:

```bash
dotnet test parser.tests/SqlAnalyzer.Tests.csproj --configuration Release
cd backend && cargo test --all-targets && cargo build --release
cd web && npm install && npm run build
docker compose config
docker compose build
```

Después se requieren pruebas de integración con SQL Server 2008 R2 y una versión moderna, así como validación de TLS, permisos `VIEW DEFINITION`, esquemas duplicados, ciclos de dependencias y procedimientos reales de Intelisis.
