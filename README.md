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
- Reutilización de una conexión SQL por recorrido, en vez de abrir una conexión por cada objeto.
- Límites duros de profundidad (6) y tamaño (150 nodos); valores iniciales de 3 niveles y 60 nodos.
- Referencias externas, no resueltas, tablas y sinónimos identificados por estado.
- Resolución de nombres no calificados limitada al esquema predeterminado y `dbo`, sin selección arbitraria de esquemas homónimos.
- Límite total de 90 segundos para cada exploración recursiva.
- Análisis estático de linaje para INSERT, UPDATE, DELETE, MERGE, SELECT INTO y CREATE VIEW.
- Vistas «Mapa recursivo» y «Linaje» construidas con React Flow y ELK.js.
- Pruebas de referencia para linaje y nombres de dependencias.

## Funcionalidades

- Conexión manual a SQL Server mediante host, puerto TCP, base de datos y autenticación SQL.
- Prueba de conexión y detección de versión del servidor.
- Búsqueda de procedimientos T-SQL, vistas y funciones T-SQL por esquema o nombre.
- Recuperación de definiciones desde `sys.objects`, `sys.schemas` y `sys.sql_modules`.
- Editor Monaco de solo lectura con resaltado SQL, plegado, búsqueda y navegación por líneas.
- Selección de gramática ScriptDom compatible con SQL Server 2008 (T-SQL 100) y versiones posteriores.
- Diagrama interactivo con distribución automática ELK.js, zoom, minimapa y selección de nodos.
- Extracción estática de referencias a tablas/vistas, funciones de tabla, funciones escalares cualificadas por esquema y llamadas identificables a procedimientos.
- Exploración recursiva en la base actual; las tablas se representan como hojas y las dependencias externas no se recorren.
- Linaje sintáctico entre orígenes y destinos identificables en DML, `SELECT INTO` y definiciones de vistas; el resultado indica cuándo no compone el efecto de procedimientos llamados.
- Panel de diagnósticos con saltos a líneas del código.
- Descarga y copia de la definición SQL.
- Token de acceso de aplicación, credenciales SQL no persistidas y red interna para el parser.
- Despliegue Docker Compose con frontend, API Rust y parser .NET separados.

## Alcance y precisión del análisis

El diagrama es un **grafo estático de flujo de control**, no una simulación. Las condiciones se muestran como ramas posibles, pero la aplicación no evalúa sus expresiones ni conoce los valores de variables. En `TRY/CATCH`, cada sentencia ejecutable conserva una salida de excepción posible que se conecta con el primer nodo del `CATCH`; las excepciones no capturadas terminan en una salida explícita. Esto expresa posibilidades estáticas, no predice qué instrucción fallará.

El análisis puede quedar incompleto con SQL dinámico, nombres de objetos construidos en tiempo de ejecución, `GOTO`, cursores, algunas formas de transferencia de control, destinos de sinónimos y permisos insuficientes. Los sinónimos se muestran como hojas y no se sigue su `base_object_name`. Las sentencias no reconocidas específicamente se conservan como nodos genéricos en lugar de desaparecer del diagrama. El linaje se marca como parcial cuando una llamada `EXEC` requiere componer el efecto de otro procedimiento, se detecta SQL dinámico, hay errores de sintaxis o no se puede identificar un destino.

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
  ├── Tiberius ───────────────► SQL Server remoto (solo metadatos/definiciones)
  └── HTTP interno
        ▼
      .NET 10 Parser Service
        └── Microsoft ScriptDom ─► AST / Control Flow Graph / dependencias
```

| Componente | Responsabilidad |
|---|---|
| `web/` | React, TypeScript, Monaco Editor, React Flow y ELK.js. |
| `backend/` | API Axum, autenticación por token, conexión SQL Server con Tiberius y orquestación. |
| `parser/` | Servicio .NET 10 con ScriptDom y constructor determinista de flujo. |
| `parser.tests/` | Pruebas de referencia para flujo de control, dependencias y linaje T-SQL. |
| `docker-compose.yml` | Despliegue de los tres servicios sin publicar API ni parser al host. |

### Versiones principales fijadas

- Rust edition 2024; Axum 0.8.9; Tiberius 0.13.0 con TDS 7.3 y rustls.
- .NET 10; Microsoft.SqlServer.TransactSql.ScriptDom 180.154.0.
- React 19.3; Vite 8.4; Monaco Editor 0.58; React Flow 13.1; ELK.js 0.12.

Para despliegues reproducibles, versiona `web/package-lock.json` y `backend/Cargo.lock` generados por CI después de la primera resolución validada.

## Requisitos

- Docker Engine + Docker Compose v2 o Dokploy con soporte Docker Compose.
- Acceso de red desde el contenedor API al host SQL Server y su puerto TCP.
- SQL Server 2008/2008 R2 o posterior; para SQL Server 2008/2008 R2 selecciona T-SQL 100.
- Usuario SQL dedicado con permisos de conexión y `VIEW DEFINITION` en las bases exploradas.
- `SQL_ALLOWED_HOSTS` con una lista exacta de hosts/IP autorizados.
- `APP_ACCESS_TOKEN` de al menos 32 caracteres; se recomienda un secreto aleatorio de 64 caracteres hexadecimales o más.

Las conexiones a versiones antiguas requieren validar sus actualizaciones TLS. No se ofrece un modo que rebaje la conexión a SSL ni TLS obsoleto.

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

Consulta `docs/DOKPLOY.md`, `docs/SECURITY.md` y `docs/DEPLOYMENT-CHECKLIST.md` antes de producción.

## Configuración principal

| Variable | Requerida | Predeterminado | Uso |
|---|---:|---|---|
| `APP_ACCESS_TOKEN` | Sí | — | Token compartido para proteger la API. |
| `SQL_ALLOWED_HOSTS` | Sí | — | Lista separada por comas de hosts/IP exactos permitidos. |
| `API_BIND_ADDRESS` | No | `0.0.0.0:8080` | Escucha interna de la API. |
| `PARSER_BASE_URL` | No | `http://parser:8081` | Dirección interna del parser. |
| `PARSER_TIMEOUT_SECONDS` | No | `30` | Timeout del análisis. |
| `MAX_SQL_LENGTH` | No | `1000000` | Máximo de caracteres SQL por análisis. |
| `MAX_OBJECTS_PER_SEARCH` | No | `150` | Máximo de objetos por búsqueda. |
| `CORS_ALLOWED_ORIGIN` | No | `http://localhost:5173` | Origen permitido para desarrollo. |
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
| GET | `/health` | Health check no autenticado. |
| GET | `/api/auth/check` | Valida el token. |
| POST | `/api/sql/test` | Verifica conexión SQL Server. |
| POST | `/api/sql/objects` | Busca procedimientos, vistas y funciones. |
| POST | `/api/sql/object` | Recupera la definición. |
| POST | `/api/analyze` | Analiza T-SQL y devuelve flujo de control, dependencias, linaje y diagnósticos. |
| POST | `/api/sql/dependency-graph` | Recorre recursivamente las dependencias del objeto raíz con límites configurables. |

Consulta el contrato detallado en `docs/API.md`. Para probar el analizador con un ejemplo que combina CTE, tabla origen/destino, función escalar y llamada a otro procedimiento, revisa `tests/v03-dependencies-lineage.sql` (fixture de análisis; no lo ejecutes sin adaptar los objetos).

## Alcance del linaje y del grafo recursivo

El linaje se infiere del AST y no representa filas movidas ni operaciones ejecutadas. Los SELECT sin destino se muestran como referencias de origen, pero no se crea un destino ficticio. El grafo recursivo sigue objetos con definición T-SQL en la misma base de datos; las referencias cross-database/cross-server se marcan como externas. Los nombres no calificados se resuelven usando el esquema predeterminado de la sesión y después `dbo`; otros nombres quedan sin resolver en vez de escoger arbitrariamente un esquema. SQL dinámico, sinónimos, referencias construidas en ejecución y permisos incompletos pueden ocultar relaciones.

## Validación

```bash
# Parser y pruebas de control de flujo
dotnet test parser.tests/SqlAnalyzer.Tests.csproj --configuration Release

# API
cd backend && cargo test --all-targets && cargo build --release

# Frontend (pruebas unitarias con cobertura y build de producción)
cd web && npm ci && npm run test && npm run coverage && npm run build
```

Además de las pruebas automáticas, valida contra instancias SQL Server 2008 R2 y modernas, procedimientos representativos de Intelisis, permisos efectivos, TLS, límites de tamaño y red privada.

## Licencia

MIT. Consulta `LICENSE`.
