# Modelo de seguridad

## Alcance vigente en la versión 0.3

La aplicación está pensada para una red privada (VPN) y una primera etapa de uso interno. Incluye un token compartido de acceso a la API, credenciales SQL temporales en memoria y controles de abuso, pero **todavía no implementa identidad individual, SSO, roles por usuario ni auditoría de quién accedió a cada objeto**. No debe publicarse abiertamente en Internet solo porque tenga un token.

## Controles implementados

- `APP_ACCESS_TOKEN` obligatorio, con longitud mínima de 32 caracteres y comparación en tiempo constante.
- Validación de DTOs (longitudes, puertos, niveles de compatibilidad y límites del grafo) antes de abrir conexiones TDS.
- API y parser sin puertos publicados al host en Docker Compose; el parser solo es accesible por la red interna `parser-internal`.
- Frontend servido por Nginx; solamente el servicio `web` debe recibir tráfico de Traefik/Dokploy.
- Contenedores con `no-new-privileges`, filesystem de solo lectura, `cap_drop: ALL`, límites de CPU/RAM/pids, `stop_grace_period` y rotación de logs.
- Imágenes base fijadas por digest y builds con caché de dependencias; CI valida Compose y construye las tres imágenes.
- Consultas de metadatos parametrizadas y estáticas; no existe endpoint de ejecución SQL. El usuario SQL recomendado solo recibe `CONNECT` y `VIEW DEFINITION`.
- Timeouts de conexión/autenticación/consulta y límite de 90 s en la exploración recursiva.
- Rate limiting en dos capas: Nginx limita ráfagas por IP (`120 r/m`, `burst=30`) y la API aplica token bucket por IP (`RATE_LIMIT_REQUESTS_PER_MINUTE`, `RATE_LIMIT_BURST`) con `429` y `Retry-After`; además hay límite de concurrencia y timeout de solicitud.
- Límites de tamaño de request en Nginx (2 MiB), Kestrel (2 MiB) y validación de `MAX_SQL_LENGTH`.
- Cabeceras HTTP: CSP estricta sin `'unsafe-eval'` (`script-src 'self'`), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin` y `Cross-Origin-Resource-Policy: same-origin`.
- `/metrics` queda bloqueado públicamente en Nginx (`403`) y solo es accesible desde la red interna; la API y el parser no publican puertos al host.
- Validación de certificados activada por defecto; `trustServerCertificate` es una opción explícita del usuario.
- TDS 7.3 con TLS cifrado; no se habilitan protocolos obsoletos como alternativa de compatibilidad.
- Cada sesión se identifica con `Application Name`; las contraseñas SQL viven en memoria del estado del servidor solo durante la solicitud y nunca se registran.

## Telemetría y datos registrados

- **API (Rust):** logs JSON o texto con `service`, `version`, `request_id`, `method`, `route`, `status`, `latency_ms` y `trace_id` cuando llega `traceparent`. Los detalles internos de errores se sanitizan (`AppError::log_detail`: sin saltos de línea, redacción de patrones `password=`, `token=`, `Bearer …`, etc. y truncado a 300 caracteres) y nunca se devuelven al cliente.
- **Parser (.NET):** logs de consola estructurados con `request_id` y duración; se registra longitud/hash del SQL, nunca el texto completo ni credenciales.
- **Nginx:** logs JSON por solicitud con `request_id`, método, URI, estado y duración; no registra cuerpos ni cabeceras de autorización.
- **Métricas:** etiquetas de baja cardinalidad (método, ruta normalizada, estado, resultado). No se etiquetan hosts SQL, bases, usuarios ni nombres de objeto.
- **Prohibido en logs:** `APP_ACCESS_TOKEN`, `Authorization`, contraseñas SQL, cadenas de conexión y definiciones completas. Hay pruebas automatizadas que capturan logs y comprueban la ausencia de secretos.

### Notas de CSP

- `script-src 'self'`: Vite genera scripts externos y `theme-init.js` es un archivo versionado; no se requiere `'unsafe-eval'` ni scripts inline.
- `style-src 'self' 'unsafe-inline'`: necesario para los estilos dinámicos de Monaco Editor y React Flow; se mantiene acotado a estilos y no permite ejecución de scripts.
- `worker-src 'self' blob:`: Monaco instancia su worker local empaquetado.

### Notas de proxy y rate limiting

- `TRUST_PROXY_HEADERS=true` (valor por defecto) hace que la API use `X-Real-IP`/`X-Forwarded-For` para el rate limiting. Es correcto únicamente detrás de Nginx/Traefik; **nunca** publiques la API directamente al host o a Internet con este valor. Si se expone la API sin proxy, configura `TRUST_PROXY_HEADERS=false`.
- El rate limiter de la API es en memoria y por instancia. Con varias réplicas el límite efectivo se multiplica; se recomienda límite en el proxy perimetral o un almacén distribuido antes de escalar horizontalmente.

## Requisitos operativos obligatorios

1. Mantener el dominio detrás de VPN o control de acceso equivalente.
2. Configurar HTTPS válido en Dokploy/Traefik y no publicar `api`/`parser`.
3. Establecer `APP_ACCESS_TOKEN` con `openssl rand -hex 32` o un gestor de secretos.
4. No reutilizar cuentas `sa`, `sysadmin` ni usuarios de aplicación.
5. Conceder solamente `CONNECT` y `VIEW DEFINITION` en las bases permitidas.
6. Para SQL Server 2008/2008 R2, comprobar build/actualizaciones que habilitan TLS 1.2 antes de conectar. No desactivar cifrado ni permitir TLS 1.0/1.1 como solución alternativa.
7. Restringir por firewall desde el host Dokploy a los servidores SQL y puertos TCP requeridos.
8. No publicar los puertos 8080 (API) ni 8081 (parser).
9. No activar `trustServerCertificate` salvo que la infraestructura use un certificado autofirmado que no sea posible validar de otra forma.
10. Rotar el token compartido si un usuario deja de necesitar acceso.
11. Mantener imágenes base y dependencias actualizadas; Dependabot propone actualizaciones semanales.
12. Revisar `/health/ready` y las métricas desde la red interna; no reexponer `/metrics` en Nginx sin autenticación adicional.

## Riesgos pendientes antes de un despliegue corporativo amplio

- Reemplazar el token compartido por OIDC/SSO o un proveedor de identidad institucional.
- Añadir usuarios, grupos y permisos por servidor/base de datos.
- Implementar auditoría de acceso a definiciones sin registrar contraseñas ni texto sensible de más.
- Proteger secretos en memoria y considerar un broker de credenciales del lado servidor.
- Añadir allowlist por CIDR/puerto y resolución DNS fijada si el entorno necesita un control más estricto; la versión 0.3 valida nombres/IP exactos, pero la política de salida del firewall sigue siendo necesaria.
- Llevar el rate limiting a un mecanismo distribuido o por token antes de múltiples réplicas.
- Añadir pruebas de penetración y revisión continua de dependencias antes de exponerlo a más usuarios.

## Nota sobre SQL dinámico

El analizador recibe texto y nunca lo ejecuta. Un objeto puede formar nombres dinámicamente (`EXEC(@sql)`) y el analizador estático no puede determinar su destino con seguridad. La ausencia de una dependencia en el diagrama no demuestra que la dependencia no exista.

## Restricción de destinos SQL

`SQL_ALLOWED_HOSTS` es obligatorio y acepta una lista separada por comas de nombres DNS/IP exactos, opcionalmente con `:puerto` (y `[IPv6]:puerto`). No admite comodines, URLs ni nombres de instancia. El backend valida el host recibido antes de abrir el socket TCP. Complementa esta defensa con reglas de salida de red en el host/VPN para permitir únicamente los servidores SQL y puertos necesarios. La allowlist es por hostname/IP, no por rango CIDR.
