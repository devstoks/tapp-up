# syntax=docker/dockerfile:1
# Front-end: compila o React e entrega os arquivos pelo Nginx, que também repassa /api para a API.
# O contexto do build é a RAIZ do projeto (precisa enxergar apps/web e infra/nginx) — o docker-compose já cuida disso.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
RUN npm run build

FROM nginx:1.27-alpine AS runtime
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY infra/nginx/upvo-app.inc /etc/nginx/upvo-app.inc
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80 443
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
