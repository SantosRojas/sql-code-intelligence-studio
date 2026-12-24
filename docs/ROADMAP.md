# Roadmap técnico

## v0.1.0 — Primera versión vertical

- [x] Conexiones SQL Server y prueba de conexión.
- [x] Búsqueda y lectura de procedimientos, vistas y funciones.
- [x] Editor Monaco con resaltado y navegación.
- [x] Parser ScriptDom con gramáticas T-SQL 100–180.
- [x] Dependencias estáticas iniciales.
- [x] Compose y guía de despliegue Dokploy.

## v0.2.0 — Grafo de flujo de control (incluida)

- [x] Modelo intermedio de nodos, salidas y conexiones independiente del AST ScriptDom.
- [x] Ramas IF/ELSE con conexiones etiquetadas.
- [x] Ciclos WHILE y aristas de retorno.
- [x] Enrutamiento de BREAK y CONTINUE al ciclo más cercano.
- [x] TRY/CATCH conectando las salidas de excepción posibles al bloque CATCH.
- [x] Bloques BEGIN/END y convergencias de flujo normal.
- [x] RETURN y THROW como terminaciones de flujo; RAISERROR conserva salida posible según severidad y contexto.
- [x] Detección de código potencialmente inalcanzable.
- [x] Nodos genéricos para sentencias no clasificadas específicamente.
- [x] Límites de nodos/aristas y estado de análisis completo/parcial.
- [x] Pruebas golden/contractuales para los patrones principales.
- [x] UI con estilos diferenciados por semántica de arista y nodos sintéticos.

## v0.3.0 — Dependencias, linaje y operación (implementado)

### Dependencias y linaje

- [x] Dependencias directas con partes de nombre estructuradas (servidor/base/esquema/objeto) para referencias AST reconocidas.
- [x] Navegación recursiva BFS de procedimientos, vistas y funciones con profundidad máxima y deduplicación de ciclos.
- [x] Límites duros de profundidad y tamaño del grafo; referencias externas/no resueltas visibles.
- [x] Data lineage sintáctico básico para INSERT, UPDATE, DELETE, MERGE, SELECT INTO y CREATE VIEW.
- [x] Vistas interactivas para mapa recursivo y linaje de datos.
- [x] Reconocimiento de funciones escalares cualificadas por esquema mediante `MultiPartIdentifierCallTarget`.
- [x] Detección y representación de sinónimos como hojas (sin expandir todavía su destino base).
- [x] Vista dividida código/diagrama con sincronización bidireccional editor↔flujo y divisor accesible.
- [x] Temas claro/oscuro/sistema, persistencia de preferencias y bootstrap compatible con CSP.

### Endurecimiento, observabilidad y calidad

- [x] Errores tipados (`AppError`) con códigos estables y validación de DTO antes de abrir conexiones TDS.
- [x] Logs JSON opcionales (`LOG_FORMAT`), `X-Request-Id`/`traceparent` propagados de Nginx a API y parser, y redacción verificada de secretos.
- [x] `/health/live`, `/health/ready` y `/metrics` Prometheus en API y parser; `/metrics` bloqueado públicamente en Nginx.
- [x] Rate limiting configurable en API (`429` + `Retry-After`) y límite de ráfaga en Nginx; límites de concurrencia y timeout de solicitudes.
- [x] Healthchecks nativos sin dependencias externas, límites CPU/RAM/pids, `read_only`, `stop_grace_period` y rotación de logs.
- [x] Imágenes base fijadas por digest, builds con caché de dependencias, CI con lint/tests/cobertura/auditoría y build de las tres imágenes.
- [x] Suite E2E Playwright versionada con axe-core, smoke sin SQL y documentación viva con ADRs (`docs/adr/`).

### Pendiente de evolución

- [ ] Reconocimiento de formas menos comunes de referencias y llamadas a funciones no cualificadas.
- [ ] Resolución opcional, explícitamente autorizada, de dependencias cross-database.
- [ ] Análisis de columnas, alias, CTE y expresiones de transformación.
- [ ] Detección más fina de SQL dinámico, manteniendo cualquier resultado inferido claramente etiquetado.
- [ ] Rate limiting distribuido si se despliegan varias réplicas de la API (el límite actual es por instancia y por IP en Nginx).

## v0.4.0 — Experiencia de análisis

- [ ] Formateador T-SQL que preserve módulos, comentarios, literales e hints.
- [x] Sincronización bidireccional precisa entre nodos y rangos del código.
- [x] Vista dividida código/diagrama.
- [ ] Exportación SVG/PNG/PDF.
- [ ] Documentación técnica automática.
- [ ] Comparación de versiones de objetos.

## v1.0.0 — Preparación corporativa

- [ ] OIDC/SSO y usuarios individuales.
- [ ] Roles por conexión/servidor/base de datos.
- [ ] Auditoría de acceso sin persistir secretos.
- [ ] Secret manager y bóveda de conexiones.
- [ ] Políticas de salida más estrictas y allowlist por CIDR/puerto.
- [ ] Observabilidad OTLP, trazas completas y retención configurable.
- [ ] Pruebas de carga, fuzzing del parser y pruebas de seguridad.
- [ ] Soporte de otros motores mediante adaptadores separados.

## Criterios de aceptación del grafo

Un grafo se marca completo cuando el parser no reporta errores y el constructor no alcanza límites internos. Completo significa que el texto se pudo analizar y traducir con las reglas implementadas; **no** significa que el motor conozca el resultado de las condiciones o excepciones en tiempo de ejecución. El comportamiento no evaluable debe explicitarse en notas y nunca presentarse como certeza.

## Próxima versión: 0.4.0

- Navegación desde los nodos del mapa a las definiciones de objetos relacionados.
- Linaje avanzado por columnas, alias, CTE y expresiones de transformación.
- Resolución opcional, explícita y controlada del destino base de sinónimos y referencias cross-database.
- Exportación de grafos a SVG/PNG y documentación de dependencias.
- Pruebas diferenciales con una colección realista de procedimientos T-SQL y distintas versiones de SQL Server.
