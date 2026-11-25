// apps/api/prisma.config.ts — Prisma 7: onde está o schema, onde ficam as migrations e qual banco usar.
import 'dotenv/config'
import { defineConfig, env } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: env('DATABASE_URL') },
})
