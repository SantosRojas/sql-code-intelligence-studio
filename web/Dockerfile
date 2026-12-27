FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . ./
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.29-alpine@sha256:0c79d56aee561a1d81c63f00eee5fb5fe29279560cdc55e91425133104c7fbe6
# The official entrypoint renders real-ip.conf.template at startup with envsubst.
# Write the generated snippet to /tmp because the container root filesystem is
# read-only in Compose; /etc/nginx/snippets ships static files from the image.
ENV REAL_IP_FROM=127.0.0.1 \
    NGINX_ENVSUBST_OUTPUT_DIR=/tmp
COPY nginx-main.conf /etc/nginx/nginx.conf
COPY nginx-security-headers.conf /etc/nginx/snippets/sql-studio-security-headers.conf
COPY real-ip.conf.template /etc/nginx/templates/real-ip.conf.template
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
