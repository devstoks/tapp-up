/**
 * Painel da UPVO → Testes: o robô de carga.
 *
 *   GET    /load-tests/meta           modelos prontos, curvas de movimento e a configuração padrão
 *   GET    /load-tests/companies      empresas que podem ser testadas (e se já têm cópia de teste)
 *   GET    /load-tests                histórico de testes
 *   POST   /load-tests                liga um teste { companyId, config, recreate }
 *   GET    /load-tests/:id            tudo de um teste (ao vivo enquanto roda)
 *   POST   /load-tests/:id/stop       para agora
 *   DELETE /load-tests/:id            apaga o registro de um teste já terminado
 *   POST   /load-tests/sandboxes/:id/discard   descarta a cópia de teste de uma empresa
 *
 * Tudo exige a permissão "tests.run". O teste nunca toca a empresa real: roda numa cópia (lib/loadtest/sandbox.ts).
 */
import { Router } from 'express'
import { z } from 'zod'
import type { Ctx } from '../app.js'
import { actorOf, requirePermission } from '../lib/auth.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import { discardSandbox, testableCompanies } from '../lib/loadtest/sandbox.js'
import { PRESETS, PROFILES, curvaPreview, loadTestConfigSchema } from '../shared/loadtest.js'

export function loadTestRoutes(ctx: Ctx) {
  const { db, loadTests } = ctx
  const r = Router()
  r.use(requirePermission('tests.run'))

  r.get('/meta', (_req, res) => {
    res.json({
      presets: PRESETS,
      profiles: PROFILES.map((p) => ({ id: p, curve: curvaPreview(p) })),
      defaults: loadTestConfigSchema.parse({ duracaoMin: 10, clientesPico: 50 }),
    })
  })

  r.get('/companies', async (_req, res) => {
    res.json({ companies: await testableCompanies(db) })
  })

  r.get('/', async (_req, res) => {
    await loadTests.recover()
    const rows = await db.loadTestRun.findMany({
      orderBy: { startedAt: 'desc' }, take: 50,
      select: {
        id: true, status: true, config: true, startedAt: true, endedAt: true, endReason: true, summary: true,
        source: { select: { id: true, name: true } }, sandbox: { select: { slug: true } }, createdBy: { select: { handle: true } },
      },
    })
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      running: loadTests.running,
      runs: rows.map((x) => {
        const s = x.summary as Record<string, unknown> | null
        return {
          id: x.id, status: x.status, config: x.config, startedAt: x.startedAt, endedAt: x.endedAt, endReason: x.endReason,
          company: x.source, sandboxSlug: x.sandbox?.slug ?? null, by: x.createdBy?.handle ?? null,
          headline: s ? { req: s.req, pctErro: s.pctErro, errosGraves: s.errosGraves, p95Tipico: s.p95Tipico, clientesPico: s.clientesPico, cpuPico: s.cpuPico } : null,
        }
      }),
    })
  })

  r.post('/', async (req, res) => {
    const body = parse(z.object({ companyId: z.string().uuid('Escolha a empresa.'), config: loadTestConfigSchema, recreate: z.boolean().default(false) }), req.body)
    const id = await loadTests.start({ sourceId: body.companyId, config: body.config, recreate: body.recreate, actor: actorOf(req), ip: req.ip })
    res.status(201).json({ id })
  })

  r.get('/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const x = await db.loadTestRun.findUnique({
      where: { id },
      include: { source: { select: { id: true, name: true, slug: true } }, sandbox: { select: { id: true, slug: true, name: true, status: true } }, createdBy: { select: { handle: true, name: true } } },
    })
    if (!x) throw new HttpError(404, 'Teste não encontrado.', 'NOT_FOUND')
    const live = loadTests.live(id)
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      run: {
        id: x.id, status: x.status, config: x.config, startedAt: x.startedAt, endedAt: x.endedAt, endReason: x.endReason,
        company: x.source, sandbox: x.sandbox, by: x.createdBy,
        summary: x.summary,
        series: live?.series ?? x.series, actions: live?.actions ?? x.actions, failures: live?.failures ?? x.failures, timeline: live?.timeline ?? x.timeline,
        totais: live?.totais ?? (x.summary as { totais?: unknown } | null)?.totais ?? null,
        live: live != null,
        target: { host: x.sandbox ? `${x.sandbox.slug}.${ctx.cfg.baseDomain}` : null },
      },
    })
  })

  r.post('/:id/stop', (req, res) => {
    loadTests.stop(uuidParam(req.params.id), actorOf(req))
    res.json({ ok: true })
  })

  r.delete('/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    if (loadTests.running?.id === id) throw new HttpError(409, 'Pare o teste antes de apagar.', 'TEST_RUNNING')
    await db.loadTestRun.deleteMany({ where: { id } })
    res.json({ ok: true })
  })

  r.post('/sandboxes/:id/discard', async (req, res) => {
    if (loadTests.running) throw new HttpError(409, 'Espere o teste atual terminar.', 'TEST_RUNNING')
    const c = await discardSandbox(db, uuidParam(req.params.id), actorOf(req), req.ip)
    ctx.tenants.invalidate(c.slug)
    res.json({ ok: true })
  })

  return r
}
