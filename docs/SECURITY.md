# Modelo de seguridad

## Alcance vigente en la versión 0.3

La base de controles se incorporó en 0.1 y sigue vigente en 0.3. La aplicación está pensada para una red privada (VPN) y una primera etapa de uso interno. Incluye una clave compartida de acceso a la API y conexiones SQL temporales, pero **todavía no implementa identidad individual, SSO, roles por usuario ni auditoría de quién accedió a cada objeto**. No debe publicarse abiertamente en Internet solo porque tenga un token.

## Controles implementados

- `APP_ACCESS_TOKEN` obligatorio, con longitud mínima de 32 caracteres.
- Comparación de token con tiempo constante.
- API y parser sin puertos publicados al host en Docker Compose.
- Parser accesible solo a través de la red interna `parser-internal`.
- Frontend servido por Nginx; solamente el servicio `web` debe recibir tráfico de Traefik.
- Contenedores con `no-new-privileges`, filesystem de solo lectura y sin capacidades Linux adicionales.
- Credenciales SQL transmitidas por HTTPS y no escritas en logs ni persistidas por la aplicación.
- Contraseñas mantenidas en el estado en memoria del navegador y enviadas solo para la operación solicitada.
- Consultas metadata parametrizadas y SQL estático.
- Límite de tamaño de solicitudes, límite de objetos por búsqueda y timeouts de conexión/consulta.
- Validación de certificados activada por defecto; la opción de confiar en certificados autofirmados es explícita.
- TDS 7.3 y TLS cifrado; no se habilitan protocolos TLS obsoletos como alternativa de compatibilidad.
- Cada sesión se identifica con `Application Name`; la API carece de endpoint de ejecución y usa consultas estáticas parametrizadas.
- No existe una ruta para ejecutar SQL, SP, vistas ni funciones.

## Requisitos operativos obligatorios

1. Mantener el dominio detrás de VPN o control de acceso equivalente.
2. Configurar HTTPS válido en Dokploy/Traefik.
3. Establecer `APP_ACCESS_TOKEN` con `openssl rand -hex 32` o un gestor de secretos.
4. No reutilizar cuentas `sa`, `sysadmin` ni usuarios de aplicación.
5. Conceder solamente `CONNECT` y `VIEW DEFINITION` en las bases permitidas.
6. Para SQL Server 2008/2008 R2, comprobar build/actualizaciones que habilitan TLS 1.2 antes de conectar. No desactivar cifrado ni permitir TLS 1.0/1.1 como solución alternativa.
7. Restringir por firewall desde el host Dokploy a los servidores SQL y puertos TCP requeridos.
8. No publicar los puertos 8080 (API) ni 8081 (parser).
9. No activar `trustServerCertificate` salvo que la infraestructura use un certificado autofirmado que no sea posible validar de otra forma.
10. Rotar el token compartido si un usuario deja de necesitar acceso.
11. Mantener imágenes base y dependencias actualizadas.

## Riesgos pendientes antes de un despliegue corporativo amplio

- Reemplazar el token compartido por OIDC/SSO o un proveedor de identidad institucional.
- Añadir usuarios, grupos y permisos por servidor/base de datos.
- Implementar auditoría de acceso a definiciones sin registrar contraseñas ni texto sensible de más.
- Proteger secretos en memoria y considerar un broker de credenciales del lado servidor.
- Añadir allowlist por CIDR/puerto y resolución DNS fijada si el entorno necesita un control más estricto; la versión 0.3 valida nombres/IP exactos, pero la política de salida del firewall sigue siendo necesaria.
- Implementar rate limiting, bloqueo temporal y métricas de seguridad.
- Añadir pruebas de penetración y revisión de dependencias antes de exponerlo a más usuarios.

## Nota sobre SQL dinámico

El analizador recibe texto y nunca lo ejecuta. Un objeto puede formar nombres dinámicamente (`EXEC(@sql)`) y el analizador estático no puede determinar su destino con seguridad. La ausencia de una dependencia en el diagrama no demuestra que la dependencia no exista.


## Restricción de destinos SQL

`SQL_ALLOWED_HOSTS` es obligatorio y acepta una lista separada por comas de nombres DNS/IP exactos. No admite comodines, URLs ni nombres de instancia. El backend valida el host recibido antes de abrir el socket TCP. Complementa esta defensa con reglas de salida de red en el host/VPN para permitir únicamente los servidores SQL y puertos necesarios. La allowlist es por hostname/IP, no por rango CIDR.
