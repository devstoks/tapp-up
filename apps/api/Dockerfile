# syntax=docker/dockerfile:1
# API da plataforma. Três "alvos" no mesmo arquivo:
#   build   → instala tudo e compila (também serve de base para o migrate)
#   migrate → só roda "prisma migrate deploy" e termina (o docker-compose usa antes de subir a API)
#   runtime → imagem final, enxuta, sem ferramentas de desenvolvimento. É o padrão (último alvo).

FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
# "prisma generate" não conecta no banco, mas exige que DATABASE_URL exista; esta é só de mentira, vale apenas neste comando.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npm run build

FROM build AS migrate
CMD ["npx", "prisma", "migrate", "deploy"]

FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Fotos das empresas ficam aqui (o docker-compose liga esta pasta a uma pasta da VPS). Precisa pertencer ao usuário "node",
# que é quem roda a API: sem isto o upload falharia com "permissão negada".
RUN mkdir -p /data/uploads && chown -R node:node /data
ENV UPLOAD_DIR=/data/uploads
USER node
EXPOSE 3333
CMD ["node", "dist/server.js"]
