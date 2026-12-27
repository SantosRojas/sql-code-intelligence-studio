# SQL Code Intelligence Studio

**Versión 0.3.0 · Web · SQL Server · Solo lectura**

SQL Code Intelligence Studio permite explorar definiciones de procedimientos almacenados, vistas y funciones de SQL Server, leerlas en un editor especializado y comprender su estructura mediante análisis estático de T-SQL y diagramas interactivos.

La aplicación está preparada para Docker Compose y Dokploy. No instala ni aloja SQL Server: se conecta a instancias existentes y no ejecuta los objetos analizados.

## Novedades de v0.2.0

- Constructor de grafos de flujo de control basado en el AST de Microsoft ScriptDom.
- Ramas `IF/ELSE` con conexiones etiquetadas `Sí` y `No`.
- Ciclos `WHILE` con aristas de retorno hacia la condición.
- Manejo explícito de `BREAK` y `CONTINUE` dentro del ciclo más cercano.
- Bloques `TRY/CATCH` con ruta de excepción y convergencia de las rutas normales.
- Representación de bloques `BEGIN/END`, transacciones, `RETURN`, `THROW`, `RAISERROR`, `EXEC` y sentencias DML.
- Nodos sintéticos diferenciados visualmente de las instrucciones presentes en el código.
- Tipos de arista diferenciados: flujo normal, rama, ciclo y excepción.
- Detección y aviso de rutas potencialmente inalcanzables tras terminaciones de flujo.
- Límites de nodos y aristas para proteger la interfaz ante procedimientos muy extensos.
- Pruebas de referencia para ramas, ciclos, TRY/CATCH, transferencias de control y rutas terminadas.

## Novedades de v0.3.0

- Nombres de dependencias estructurados en servidor, base de datos, esquema y objeto.
- Detección de funciones escalares definidas por el usuario cuando están calificadas por esquema.
- Exploración recursiva de procedimientos, vistas y funciones con un grafo interactivo.
- Reutilización de una conexión SQL por recorrido y llamadas al parser en lotes concurrentes acotados (máximo 4).
- Límites duros de profundidad (6) y tamaño (150 nodos); valores iniciales de 3 niveles y 60 nodos.
- Referencias externas, no resueltas, tablas y sinónimos identificados por estado.
- Resolución de nombres no calificados limitada al esquema predeterminado y `dbo`, sin selección arbitraria de esquemas homónimos.
- Límite total de 90 segundos para cada exploración recursiva.
- Análisis estático de linaje para INSERT, UPDATE, DELETE, MERGE, SELECT INTO y CREATE VIEW.
- Vistas «Mapa recursivo» y «Linaje» construidas con React Flow y ELK.js.
- Pruebas de referencia para linaje y nombres de dependencias.

## Endurecimiento y calidad incorporados (Unreleased)

- Errores tipados con códigos estables, validación de DTOs antes de conectar a SQL Server y logs JSON con correlación (`X-Request-Id`/`traceparent`) sin registrar secretos.
- `/health/live`, `/health/ready`, `/metrics` Prometheus, rate limiting (`429` + `Retry-After`), límite de concurrencia, timeout de solicitudes y healthchecks nativos de contenedor.
- Frontend con cliente API resiliente (timeout, cancelación, `401`), accesibilidad WAI-ARIA, `ErrorBoundary` y Monaco/diagramas cargados de forma diferida.
- Suite Vitest con umbrales del 90 %, suite E2E Playwright con axe-core, cobertura .NET con umbrales, CI con lint/tests/auditoría/build de imágenes y Dependabot.
- Contenedores endurecidos (`read_only`, `no-new-privileges`, límites, imágenes fijadas por digest, Nginx con CSP sin `'unsafe-eval'` y `/metrics` bloqueado).
- Optimización de recursos: healthchecks cada 30 s con comprobación loopback liviana en el parser, Workstation GC y límite de análisis concurrentes (`PARSER_MAX_CONCURRENT_ANALYSES`), hilos Tokio configurables (`API_WORKER_THREADS`), `MALLOC_ARENA_MAX=2`, perfil release con LTO y Nginx de un solo worker (ADR 0007).
- Objetos cifrados (`WITH ENCRYPTION`) detectados con `OBJECTPROPERTYEX(..., 'IsEncrypted')`: indicador en el explorador, códigos `OBJECT_ENCRYPTED`/`VIEW_DEFINITION_DENIED`/`DEFINITION_UNAVAILABLE`, dependencias parciales con estado `encrypted` y `isPartial`, y análisis local de archivos `.sql` o T-SQL pegado sin consultar SQL Server (ADR 0008).
- Reglas estáticas de calidad T-SQL (`SQL001`–`SQL005`) expuestas en `qualityFindings` de `/api/analyze` y en la pestaña «Calidad» con salto a la línea afectada.
- Búsqueda dentro de las definiciones SQL (`POST /api/sql/definitions`) desde el explorador lateral, con número de coincidencias, línea/columna y fragmento.
- Análisis de impacto inverso (`POST /api/sql/impact`) con grafo de objetos que referencian al objetivo, límites duros y notas de cobertura parcial.
- Comparador de versiones en la pestaña «Comparar»: diferencias línea a línea, deltas de dependencias y de hallazgos de calidad.
- Exportación de diagramas de flujo, dependencias e impacto a Mermaid y Graphviz DOT (copiar o descargar `.mmd`/`.dot`).
- Decisiones registradas en `docs/adr/`; plan y fichas de mejora en `odd/tasks/`.

## Funcionalidades

- Conexión manual a SQL Server mediante host, puerto TCP, base de datos y autenticación SQL; el campo de servidor se presenta como desplegable con los hosts permitidos por `SQL_ALLOWED_HOSTS` (con opción manual de respaldo si la lista no está disponible).
- Prueba de conexión y detección de versión del servidor.
- Búsqueda de procedimientos T-SQL, vistas y funciones T-SQL por esquema o nombre.
- Búsqueda de texto dentro de las definiciones recuperables con `sys.sql_modules`, con línea y fragmento de la primera coincidencia.
- Recuperación de definiciones desde `sys.objects`, `sys.schemas` y `sys.sql_modules`.
- Detección de objetos cifrados con `WITH ENCRYPTION`: indicador «Cifrado» en el explorador, mensaje explicativo con código `OBJECT_ENCRYPTED`, distinción de falta de permiso `VIEW DEFINITION` y guía para recuperar el código fuente desde control de versiones, SSDT o un DACPAC.
- Análisis local de un archivo `.sql` o T-SQL pegado mediante `/api/analyze`, identificado como fuente local y no como definición recuperada de SQL Server.
- Editor Monaco de solo lectura con resaltado SQL, plegado, búsqueda, navegación por líneas y zoom tipo VS Code (`Ctrl/Cmd` + rueda, `Ctrl/Cmd` + `+`/`-`/`0`, controles `- 100% +` en la barra y nivel persistente).
- Selección de gramática ScriptDom compatible con SQL Server 2008 (T-SQL 100) y versiones posteriores.
- Diagrama interactivo con distribución automática ELK.js, zoom, minimapa y selección de nodos.
- Vista `Código + Diagrama` con divisor accesible y sincronización bidireccional editor↔flujo.
- Temas claro, oscuro y seguimiento del sistema con persistencia local.
- Extracción estática de referencias a tablas/vistas, funciones de tabla, funciones escalares cualificadas por esquema y llamadas identificables a procedimientos.
- Exploración recursiva en la base actual; las tablas se representan como hojas y las dependencias externas no se recorren. Los objetos cifrados se muestran como hojas opacas y marcan el grafo como parcial; un objeto raíz cifrado genera un grafo parcial de un nivel con `sys.sql_expression_dependencies`.
- Linaje sintáctico entre orígenes y destinos identificables en DML, `SELECT INTO` y definiciones de vistas; el resultado indica cuándo no compone el efecto de procedimientos llamados.
- Análisis de impacto inverso recursivo desde metadatos (`sys.sql_expression_dependencies`) con límites de profundidad y nodos.
- Reglas de calidad T-SQL (`SELECT *`, `NOLOCK`/`READUNCOMMITTED`, `UPDATE`/`DELETE` sin `WHERE`, cursores y `RAISERROR`) con panel dedicado.
- Comparación del código activo contra una versión propuesta con diferencias de líneas, dependencias y hallazgos de calidad.
- Exportación de diagramas a Mermaid y Graphviz DOT.
- Panel de diagnósticos con saltos a líneas del código.
- Descarga y copia segura de la definición SQL.
- Token de acceso de aplicación, credenciales SQL no persistidas y red interna para el parser.
- Despliegue Docker Compose con frontend, API Rust y parser .NET separados.

## Alcance y precisión del análisis

El diagrama es un **grafo estático de flujo de control**, no una simulación. Las condiciones se muestran como ramas posibles, pero la aplicación no evalúa sus expresiones ni conoce los valores de variables. En `TRY/CATCH`, cada sentencia ejecutable conserva una salida de excepción posible que se conecta con el primer nodo del `CATCH`; las excepciones no capturadas terminan en una salida explícita. Esto expresa posibilidades estáticas, no predice qué instrucción fallará.

El análisis puede quedar incompleto con SQL dinámico, nombres de objetos construidos en tiempo de ejecución, `GOTO`, cursores, algunas formas de transferencia de control, destinos de sinónimos y permisos insuficientes. Los sinónimos se muestran como hojas y no se sigue su `base_object_name`. Las sentencias no reconocidas específicamente se conservan como nodos genéricos en lugar de desaparecer del diagrama. El linaje se marca como parcial cuando una llamada `EXEC` requiere componer el efecto de otro procedimiento, se detecta SQL dinámico, hay errores de sintaxis o no se puede identificar un destino.

Los objetos creados con `WITH ENCRYPTION` no exponen su definición en SQL Server y la aplicación no intenta descifrarlos. Se identifican con `OBJECT_ENCRYPTED` y su grafo de dependencias se marca como parcial; para el análisis del código fuente debe usarse control de versiones, SSDT, un DACPAC o la carga de un archivo `.sql` local.

El analizador no ejecuta procedimientos, vistas, funciones ni SQL arbitrario. Tampoco modifica objetos. El código fuente original se conserva; no se aplica formateo automático que pueda alterar el texto almacenado.

## Arquitectura

```text
Browser
  │ HTTPS (Dokploy / Traefik)
  ▼
Nginx (web)
  │ /api/*
  ▼
Rust API (Axum)
  ├── Tiberius ──► SQL Server remoto (solo metadatos/definiciones)
  └── HTTP interno
        ▼
      .NET 10 Parser Service
        └── Microsoft ScriptDom ──► AST / Control Flow Graph / dependencias / linaje
```

| Componente | Responsabilidad |
|---|---|
| `web/` | React, TypeScript, Monaco Editor, React Flow, ELK.js y suite E2E. |
| `backend/` | API Axum, autenticación por token, conexión SQL Server con Tiberius y orquestación. |
| `parser/` | Servicio .NET 10 con ScriptDom, constructor determinista de flujo y linaje. |
| `parser.tests/` | Pruebas de referencia, contrato JSON, benchmark y cobertura del parser. |
| `docs/` | API, arquitectura, seguridad, operación, roadmap y ADRs (`docs/adr/`). |
| `odd/tasks/` | Plan de mejora y fichas de cierre. |
| `docker-compose.yml` | Despliegue de los tres servicios sin publicar API ni parser al host. |

### Versiones principales fijadas

- Rust edition 2024; Axum 0.8.9; Tiberius 0.13.0 con TDS 7.3 y rustls.
- .NET 10; Microsoft.SqlServer.TransactSql.ScriptDom 180.154.0.
- React 19.3; Vite 8.4; Monaco Editor 0.58; React Flow 13.1; ELK.js 0.12.
- Frontend con `web/package-lock.json` y backend con `backend/Cargo.lock` versionados; imágenes base fijadas por digest en los Dockerfiles.

## Requisitos

- Docker Engine + Docker Compose v2 o Dokploy con soporte Docker Compose.
- Acceso de red desde el contenedor API al host SQL Server y su puerto TCP.
- SQL Server 2008/2008 R2 o posterior; para SQL Server 2008/2008 R2 selecciona T-SQL 100.
- Usuario SQL dedicado con permisos de conexión y `VIEW DEFINITION` en las bases exploradas.
- `SQL_ALLOWED_HOSTS` con una lista exacta de hosts/IP autorizados (opcionalmente `host:puerto`).
- `APP_ACCESS_TOKEN` de al menos 32 caracteres; se recomienda un secreto aleatorio de 64 caracteres hexadecimales o más.

Las conexiones a versiones antiguas requieren validar sus actualizaciones TLS. No se ofrece un modo que rebaje la conexión a SSL ni TLS obsoleto.

## Inicio local en Windows (Docker, Podman o WSL)

Desde la raíz del repositorio, cualquier usuario puede usar el lanzador `sql-studio.cmd` (PowerShell 5.1 o superior). Detecta automáticamente Docker local, Podman en WSL, Docker en WSL o Podman local; crea `.env` desde `.env.example` si falta, genera un `APP_ACCESS_TOKEN` aleatorio y administra únicamente `web`, `api` y `parser`. No inicia ni detiene contenedores SQL Server externos.

```powershell
.\sql-studio.cmd                  # inicia (construye si hace falta) y espera /health/ready
.\sql-studio.cmd start -NoBuild   # inicia sin reconstruir imágenes
.\sql-studio.cmd status           # muestra contenedores y comprueba /health/ready
.\sql-studio.cmd logs             # sigue los logs de web, api y parser
.\sql-studio.cmd stop             # detiene solo web, api y parser
.\sql-studio.cmd restart
.\sql-studio.cmd start -Runtime wsl-podman   # fuerza un runtime concreto
```

Opciones de `start`/`restart`: `-NoBuild`, `-NoWait`, `-Runtime auto|docker|podman|wsl-podman|wsl-docker` y `-Distro <nombre>`. Revisa `SQL_ALLOWED_HOSTS` en `.env` antes de conectar a tu SQL Server real. El servicio queda disponible en `http://localhost:<APP_PORT>` (`8088` por defecto) y el script muestra el token de acceso al iniciar.

## Inicio local con Docker

```bash
cp .env.example .env
# Genera un secreto: openssl rand -hex 32
# Configura APP_ACCESS_TOKEN y SQL_ALLOWED_HOSTS en .env

docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

Abre `http://localhost:8088` y utiliza el token `APP_ACCESS_TOKEN`.

```bash
docker compose logs -f web api parser
curl -i http://localhost:8088/health/ready
docker compose down
```

## Despliegue en Dokploy

1. Crea una aplicación **Docker Compose** apuntando al repositorio.
2. Usa `docker-compose.yml`; no incluyas `docker-compose.local.yml` en producción.
3. Configura `APP_ACCESS_TOKEN` y `SQL_ALLOWED_HOSTS` en las variables de entorno de Dokploy.
4. Asigna el dominio al servicio `web`, puerto interno `8080`.
5. Habilita HTTPS y conserva el acceso tras VPN o una política equivalente.
6. No publiques puertos del host para `api` ni `parser`; ambos deben permanecer en redes internas.
7. Valida la ruta de red desde `api` al host SQL Server y realiza pruebas de lectura.

Consulta `docs/DOKPLOY.md`, `docs/SECURITY.md`, `docs/DEPLOYMENT-CHECKLIST.md` y `docs/adr/` antes de producción.

## Configuración principal

| Variable | Requerida | Predeterminado | Uso |
|---|---:|---|---|
| `APP_ACCESS_TOKEN` | Sí | — | Token compartido para proteger la API (mínimo 32 caracteres). |
| `SQL_ALLOWED_HOSTS` | Sí | — | Lista separada por comas de hosts/IP exactos (opcionalmente `host:puerto`). |
| `API_BIND_ADDRESS` | No | `0.0.0.0:8080` | Escucha interna de la API. |
| `PARSER_BASE_URL` | No | `http://parser:8081` | Dirección interna del parser. |
| `PARSER_TIMEOUT_SECONDS` | No | `30` | Timeout de solicitudes al parser (1–120). |
| `PARSER_ANALYZE_TIMEOUT_SECONDS` | No | `25` | Timeout interno de análisis en el parser. |
| `PARSER_MAX_CONCURRENT_ANALYSES` | No | `2` | Máximo de análisis T-SQL concurrentes en el parser (1–16). |
| `PARSER_CACHE_MAX_ENTRIES` | No | `64` | Entradas máximas (LRU) de la caché de análisis deterministas del parser; `0` la desactiva (0–512). |
| `MAX_SQL_LENGTH` | No | `1000000` | Máximo de caracteres SQL por análisis. |
| `MAX_OBJECTS_PER_SEARCH` | No | `150` | Máximo de objetos por búsqueda. |
| `CORS_ALLOWED_ORIGIN` | No | `http://localhost:5173` | Origen permitido para desarrollo. |
| `LOG_FORMAT` | No | `json` | Formato de logs de la API: `json` o `text`. |
| `RUST_LOG` | No | `info,tower_http=warn` | Filtro de logs de Rust. |
| `RATE_LIMIT_REQUESTS_PER_MINUTE` | No | `120` | Tasa base del rate limiter por IP en la API. |
| `RATE_LIMIT_BURST` | No | `30` | Ráfaga permitida por IP en la API. |
| `MAX_CONCURRENT_REQUESTS` | No | `64` | Límite de solicitudes concurrentes en la API. |
| `REQUEST_TIMEOUT_SECONDS` | No | `110` | Timeout de solicitud en la API (91–300; debe superar el límite de 90 s de la exploración de dependencias). |
| `REAL_IP_FROM` | No | `127.0.0.1` | IP/CIDR del proxy inverso confiable (Traefik/Dokploy) para recuperar la IP real del cliente en Nginx. |
| `TRUST_PROXY_HEADERS` | No | `true` | Usa IP reenviada por proxy; poner `false` si la API se expone sin proxy. |
| `API_WORKER_THREADS` | No | `2` | Hilos worker de Tokio en la API (1–16). |
| `APP_PORT` | No | `8088` | Puerto host en el Compose local. |

No incluyas secretos en archivos versionados, capturas, logs ni variables `VITE_*`.

## Permisos mínimos SQL Server

Para cada base de datos que se explorará, concede a un usuario dedicado:

```sql
USE [NombreDeLaBase];
GO
GRANT CONNECT TO [sql_intelligence_reader];
GRANT VIEW DEFINITION TO [sql_intelligence_reader];
GO
```

No utilices `sa`, `sysadmin` ni cuentas de aplicaciones de negocio. Estos permisos no conceden por sí mismos lectura de datos de tablas ni ejecución de procedimientos.

## API

Todas las rutas `/api/*` requieren `Authorization: Bearer <APP_ACCESS_TOKEN>`.

| Método | Ruta | Función |
|---|---|---|
| GET | `/health` | Health check no autenticado (alias de liveness). |
| GET | `/health/live` | Liveness sin autenticación. |
| GET | `/health/ready` | Readiness; comprueba el parser interno. |
| GET | `/metrics` | Métricas Prometheus (solo red interna; `/metrics` público bloqueado en Nginx). |
| GET | `/api/auth/check` | Valida el token. |
| GET | `/api/sql/allowed-hosts` | Lista los hosts permitidos para el selector de servidor. |
| POST | `/api/sql/test` | Verifica conexión SQL Server. |
| POST | `/api/sql/objects` | Busca procedimientos, vistas y funciones. |
| POST | `/api/sql/object` | Recupera la definición. |
| POST | `/api/sql/definitions` | Busca texto dentro de definiciones de procedimientos, vistas y funciones. |
| POST | `/api/analyze` | Analiza T-SQL y devuelve flujo de control, dependencias, linaje, diagnósticos y hallazgos de calidad. |
| POST | `/api/sql/dependency-graph` | Recorre recursivamente las dependencias del objeto raíz con límites configurables. |
| POST | `/api/sql/impact` | Calcula el impacto inverso: objetos que referencian al objetivo de forma directa o transitiva. |

Consulta el contrato detallado y los códigos de error en `docs/API.md`. Para probar el analizador con un ejemplo que combina CTE, tabla origen/destino, función escalar y llamada a otro procedimiento, revisa `tests/v03-dependencies-lineage.sql` (fixture de análisis; no lo ejecutes sin adaptar los objetos).

## Alcance del linaje y del grafo recursivo

El linaje se infiere del AST y no representa filas movidas ni operaciones ejecutadas. Los SELECT sin destino se muestran como referencias de origen, pero no se crea un destino ficticio. El grafo recursivo sigue objetos con definición T-SQL en la misma base de datos; las referencias cross-database/cross-server se marcan como externas. Los nombres no calificados se resuelven usando el esquema predeterminado de la sesión y después `dbo`; otros nombres quedan sin resolver en vez de escoger arbitrariamente un esquema. SQL dinámico, sinónimos, referencias construidas en ejecución y permisos incompletos pueden ocultar relaciones.

## Validación

```bash
# Parser y pruebas de control de flujo / linaje / cobertura
dotnet test parser.tests/SqlAnalyzer.Tests.csproj --configuration Release --collect:"XPlat Code Coverage"
python3 parser.tests/check_coverage.py parser.tests/TestResults --min-line 78 --min-branch 74

# API Rust
cd backend && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test --all-targets && cargo build --release

# Frontend (calidad, cobertura, build y E2E)
cd web && npm ci
npm run lint
npm run coverage
npm run build
npm run e2e:smoke

# E2E completo contra el stack local (requiere SQL Server de prueba y variables E2E_*)
E2E_BASE_URL=http://localhost:8088 npm run e2e

# Compose
docker compose -f docker-compose.yml -f docker-compose.local.yml config --quiet
```

La suite E2E usa variables documentadas en `.env.e2e.example` (sin credenciales reales). `npm run e2e:smoke` no necesita SQL Server y corre en CI contra `vite preview`; el resto de escenarios requieren el stack local o CI con SQL Server de servicio.

Además de las pruebas automáticas, valida contra instancias SQL Server 2008 R2 y modernas, procedimientos representativos de Intelisis, permisos efectivos, TLS, límites de tamaño y red privada.

## Licencia

MIT. Consulta `LICENSE`.
