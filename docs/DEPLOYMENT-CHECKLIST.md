# Checklist de despliegue

## Antes de desplegar

- [ ] Subir el repositorio a Git y revisar que no se haya incluido `.env` ni credenciales reales.
- [ ] Ejecutar el workflow de GitHub Actions y comprobar que los tres builds finalicen correctamente.
- [ ] Confirmar que el servidor Dokploy tenga salida TCP únicamente hacia los SQL Server necesarios.
- [ ] Confirmar que `SQL_ALLOWED_HOSTS` contiene los hostnames/IP exactos que se introducirán en la interfaz.
- [ ] Crear un login SQL dedicado, mapearlo en cada base y conceder solo `CONNECT` y `VIEW DEFINITION`.
- [ ] Verificar el certificado y la compatibilidad TLS del SQL Server. No habilitar TLS obsoleto para resolver errores de conexión.

## Configuración en Dokploy

- [ ] Crear aplicación Docker Compose y seleccionar `docker-compose.yml` como Compose Path.
- [ ] Configurar `APP_ACCESS_TOKEN` con `openssl rand -hex 32` o un secreto equivalente.
- [ ] Configurar `SQL_ALLOWED_HOSTS` con lista separada por comas, sin puertos ni comodines.
- [ ] Configurar el dominio exclusivamente para `web` en el puerto interno `8080`.
- [ ] Habilitar HTTPS y restringir el ingreso al dominio mediante VPN/firewall o control perimetral equivalente.
- [ ] No publicar ni asignar dominios a `api:8080` o `parser:8081`.
- [ ] Desplegar y comprobar el endpoint `/health`.

## Prueba funcional

- [ ] Acceder al dominio y validar el token de aplicación.
- [ ] Introducir host, puerto TCP, base de datos y credenciales SQL de solo lectura.
- [ ] Probar la conexión y comprobar que la versión del servidor se detecte correctamente.
- [ ] Buscar un procedimiento, una vista y una función T-SQL.
- [ ] Abrir sus definiciones y confirmar que el código coincide con `sys.sql_modules.definition`.
- [ ] Analizar un objeto que incluya SELECT, DML, IF/ELSE y TRY/CATCH; comparar los diagnósticos y bloques con el código original.
- [ ] Confirmar que seleccionar un nodo del diagrama lleva a la línea correspondiente del editor.
- [ ] Confirmar que el usuario SQL no puede ejecutar SP ni consultar datos de negocio.

## Antes de habilitar más usuarios

- [ ] Rotar el token compartido si se expuso durante pruebas.
- [ ] Mantener el acceso detrás de VPN/control perimetral.
- [ ] Revisar logs sin incluir contraseñas ni tokens.
- [ ] Planificar SSO, usuarios individuales, autorización por conexión, auditoría y rate limiting antes de un uso corporativo amplio.
