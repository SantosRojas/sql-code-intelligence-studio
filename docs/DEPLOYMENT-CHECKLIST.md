# Checklist de despliegue

## Antes de desplegar

- [ ] Revisar que no se hayan versionado `.env` ni credenciales reales (`.env.e2e.example` solo contiene marcadores).
- [ ] Ejecutar el workflow de GitHub Actions y comprobar que pasan los jobs `backend`, `parser`, `containers`, `frontend` y `e2e-smoke`.
- [ ] Confirmar que el servidor Dokploy tenga salida TCP únicamente hacia los SQL Server necesarios.
- [ ] Confirmar que `SQL_ALLOWED_HOSTS` contiene los hostnames/IP exactos que se introducirán en la interfaz (opcionalmente `host:puerto`).
- [ ] Crear un login SQL dedicado, mapearlo en cada base y conceder solo `CONNECT` y `VIEW DEFINITION`.
- [ ] Verificar el certificado y la compatibilidad TLS del SQL Server. No habilitar TLS obsoleto para resolver errores de conexión.

## Configuración en Dokploy

- [ ] Crear aplicación Docker Compose y seleccionar `docker-compose.yml` como Compose Path (`docker-compose.local.yml` es solo para desarrollo local).
- [ ] Configurar `APP_ACCESS_TOKEN` con `openssl rand -hex 32` o un secreto equivalente.
- [ ] Configurar `SQL_ALLOWED_HOSTS` con lista separada por comas, sin comodines.
- [ ] Configurar el dominio exclusivamente para `web` en el puerto interno `8080`.
- [ ] Habilitar HTTPS y restringir el ingreso al dominio mediante VPN/firewall o control perimetral equivalente.
- [ ] No publicar ni asignar dominios a `api:8080` o `parser:8081`.
- [ ] Revisar variables opcionales: `LOG_FORMAT=json`, `RATE_LIMIT_REQUESTS_PER_MINUTE=120`, `RATE_LIMIT_BURST=30`, `MAX_CONCURRENT_REQUESTS=64`, `REQUEST_TIMEOUT_SECONDS=110`, `PARSER_TIMEOUT_SECONDS=30`, `PARSER_ANALYZE_TIMEOUT_SECONDS=25`, `PARSER_MAX_CONCURRENT_ANALYSES=2`, `API_WORKER_THREADS=2`.
- [ ] Mantener `TRUST_PROXY_HEADERS=true` solo si la API queda detrás de Nginx/Traefik y nunca se expone directamente; si se publica sin proxy, usar `false`.
- [ ] Desplegar y comprobar `/health/live` (`200`), `/health/ready` (`200` con parser sano) y que `/metrics` responde `403` desde el dominio público.

## Verificación operativa

- [ ] Comprobar que `web`, `api` y `parser` aparecen `healthy` en Docker Compose (healthchecks cada 30 s; el arranque inicial puede tardar hasta ~30–40 s en reflejarse).
- [ ] Verificar con `docker stats` que el consumo en reposo es acorde a los límites y que Nginx mantiene un solo worker.
- [ ] Confirmar cabeceras de seguridad (`Content-Security-Policy`, `X-Frame-Options`, `Referrer-Policy`, `COOP`, `CORP`) y ausencia de errores de consola/CSP en el navegador.
- [ ] Verificar que una ráfaga de solicitudes a `/api/*` recibe `429` con `Retry-After`.
- [ ] Revisar que los logs JSON no incluyen contraseñas, tokens ni definiciones SQL completas.
- [ ] Validar el apagado ordenado (`stop_grace_period: 30s`) y el reinicio de la API sin perder readiness.

## Prueba funcional

- [ ] Acceder al dominio y validar el token de aplicación.
- [ ] Introducir host, puerto TCP, base de datos y credenciales SQL de solo lectura.
- [ ] Probar la conexión y comprobar que la versión del servidor se detecta correctamente.
- [ ] Buscar un procedimiento, una vista y una función T-SQL.
- [ ] Abrir sus definiciones y confirmar que el código coincide con `sys.sql_modules.definition`.
- [ ] Si existen objetos `WITH ENCRYPTION`, confirmar que se muestran como «Cifrado», que el panel explica la limitación sin parecer un error de conexión y que el grafo de dependencias se marca como parcial.
- [ ] Abrir un archivo `.sql` local o pegar T-SQL con «Analizar archivo .sql local» y confirmar que se identifica como fuente local y no requiere conexión SQL.
- [ ] Analizar un objeto que incluya SELECT, DML, IF/ELSE y TRY/CATCH; comparar diagnósticos y bloques con el código original.
- [ ] Confirmar que seleccionar un nodo del diagrama lleva a la línea correspondiente del editor y que la vista dividida sincroniza ambos paneles.
- [ ] Confirmar que el usuario SQL no puede ejecutar SP ni consultar datos de negocio.

## Antes de habilitar más usuarios

- [ ] Rotar el token compartido si se expuso durante pruebas.
- [ ] Mantener el acceso detrás de VPN/control perimetral.
- [ ] Revisar logs sin contraseñas ni tokens.
- [ ] Planificar SSO, usuarios individuales, autorización por conexión, auditoría, límite distribuido y alertas de métricas antes de un uso corporativo amplio.
