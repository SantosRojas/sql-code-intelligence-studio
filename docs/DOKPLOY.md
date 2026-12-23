# Despliegue en Dokploy

## Modelo de red previsto

- `web`: único servicio con dominio en Dokploy (puerto de contenedor 8080).
- `api`: no publicar puertos; accesible desde `web` por la red Compose `public-app`.
- `parser`: no publicar puertos; accesible únicamente por la red interna `parser-internal`.
- `api` puede salir por TCP hacia SQL Server remoto.

Dokploy puede adjuntar automáticamente el servicio elegido a `dokploy-network` cuando se configura un dominio desde su pestaña **Domains**. No es necesario exponer puertos del host; configura el destino del dominio como servicio `web`, puerto 8080.

## Procedimiento

1. Crear un proyecto y una aplicación **Docker Compose** desde el repositorio Git.
2. Usar `docker-compose.yml` como Compose Path.
3. Definir `APP_ACCESS_TOKEN` desde Environment del proyecto (no editar `.env` dentro del repositorio).
4. Mantener `PARSER_BASE_URL=http://parser:8081`.
5. Crear un dominio para `web` y seleccionar el puerto 8080. No asignes dominios a `api` ni `parser`.
6. Activar HTTPS/certificado en Dokploy.
7. Aplicar restricción de ingreso por VPN / firewall / política de red.
8. Confirmar que el host SQL es enrutable desde el servidor/contenedor Dokploy.
9. Desplegar y revisar logs de los servicios `api`, `parser` y `web`.
10. Validar `https://tu-dominio/health`; debe responder `status=ok`.
11. Abrir la aplicación, introducir el token y probar conexión SQL.

## Consideraciones de Dokploy y VPN

El certificado HTTPS y la exposición de red son responsabilidades distintas. HTTPS cifra la conexión, pero no hace privado el dominio. Mantén el acceso al dominio limitado a la VPN o añade una capa de acceso autenticado en el perímetro.

Para servicios privados que solo viven en una red/VPN y no son públicamente resolubles, valida de antemano que el método de certificado elegido puede completar la validación. Una dirección DNS privada no hace que HTTP-01 de Let's Encrypt funcione desde Internet; considera DNS-01 con un proveedor compatible o una CA interna, según tu política.

## Diagnóstico

```bash
docker compose ps
docker compose logs --tail=200 web
docker compose logs --tail=200 api
docker compose logs --tail=200 parser
```

Verifica desde el entorno del servidor que hay conectividad al host y puerto TCP de SQL Server. No uses `ports:` para publicar API ni parser en producción.

## Recursos de referencia

- [Dokploy: Docker Compose](https://docs.dokploy.com/docs/core/docker-compose)
- [Dokploy: Domains para Docker Compose](https://docs.dokploy.com/docs/core/docker-compose/domains)
- [Dokploy: Networks](https://docs.dokploy.com/docs/core/networks)


## Variables obligatorias

Configura `APP_ACCESS_TOKEN` con un secreto generado (por ejemplo, `openssl rand -hex 32`) y `SQL_ALLOWED_HOSTS` con hosts/IP exactos separados por comas. No uses `*`. Mantén la salida de red del contenedor API restringida a los destinos SQL autorizados.


El servicio web usa la imagen `nginxinc/nginx-unprivileged` y escucha en el puerto interno `8080`. Configura el dominio de Dokploy apuntando a `web:8080`; no agregues un mapeo de puerto público en la sección Ports. El Compose local usa `8088:8080` solo para pruebas en una máquina de desarrollo.
