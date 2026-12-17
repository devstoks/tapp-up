/**
 * Painel da UPVO → Testes: o robô de carga.
 *
 *   GET    /load-tests/meta           modelos prontos, curvas de movimento e a configuração padrão
 *   GET    /load-tests/machine        a máquina onde a API roda (é ela que o teste mede)
 *   GET    /load-tests/companies      empresas que podem ser testadas (e se já têm cópia de teste)
 *   GET    /load-tests                histórico de testes
 *   POST   /load-tests                liga um teste { targets: [{ companyId, clientesPico? }], config, recreate, remoto? }
 *                                      remoto: o robô roda no computador de alguém (routes/loadTestRemote.ts); devolve a chave uma vez
 *   GET    /load-tests/:id            tudo de um teste (ao vivo enquanto roda)
 *   GET    /load-tests/:id/report.md  relatório em Markdown para mandar a um agente de IA
 *   POST   /load-tests/sandboxes/:id/enter     código de uso único para abrir o painel da cópia ("ver como a casa")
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
import { buildReport } from '../lib/loadtest/report.js'
import { MAX_EMPRESAS, PRESETS, PROFILES, curvaPreview, loadTestConfigSchema, targetsSchema } from '../shared/loadtest.js'

export function loadTestRoutes(ctx: Ctx) {
  const { db, loadTests } = ctx
  const r = Router()
  r.use(requirePermission('tests.run'))

  r.get('/meta', (_req, res) => {
    res.json({
      presets: PRESETS,
      profiles: PROFILES.map((p) => ({ id: p, curve: curvaPreview(p) })),
      defaults: loadTestConfigSchema.parse({ duracaoMin: 10, clientesPico: 50 }),
      maxEmpresas: MAX_EMPRESAS,
    })
  })

  r.get('/machine', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ machine: await loadTests.machine() })
  })

  r.get('/companies', async (_req, res) => {
    res.json({ companies: await testableCompanies(db) })
  })

  r.get('/', async (_req, res) => {
    await loadTests.recover()
    const rows = await db.loadTestRun.findMany({
      orderBy: { startedAt: 'desc' }, take: 50,
      select: {
        id: true, status: true, config: true, startedAt: true, endedAt: true, endReason: true, summary: true, targets: true, server: true,
        source: { select: { id: true, name: true } }, sandbox: { select: { slug: true } }, createdBy: { select: { handle: true } },
      },
    })
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      running: loadTests.running,
      runs: rows.map((x) => {
        const s = x.summary as Record<string, unknown> | null
        const tg = Array.isArray(x.targets) ? (x.targets as { sourceName: string }[]) : null
        const srv = x.server as { hostname?: string; ambiente?: string } | null
        return {
          companies: tg ? tg.map((t) => t.sourceName) : x.source ? [x.source.name] : [],
          machine: srv ? { hostname: srv.hostname, ambiente: srv.ambiente } : null,
          id: x.id, status: x.status, config: x.config, startedAt: x.startedAt, endedAt: x.endedAt, endReason: x.endReason,
          company: x.source, sandboxSlug: x.sandbox?.slug ?? null, by: x.createdBy?.handle ?? null,
          headline: s ? { req: s.req, pctErro: s.pctErro, errosGraves: s.errosGraves, p95Tipico: s.p95Tipico, clientesPico: s.clientesPico, cpuPico: s.cpuPico } : null,
        }
      }),
    })
  })

  r.post('/', async (req, res) => {
    // "companyId" sozinho ainda vale (uma empresa, como na versão anterior da tela).
    const body = parse(z.object({
      companyId: z.string().uuid().optional(), targets: targetsSchema.optional(), config: loadTestConfigSchema, recreate: z.boolean().default(false),
      remoto: z.boolean().default(false),
    }).refine((b) => b.targets || b.companyId, { message: 'Escolha pelo menos uma empresa.', path: ['targets'] }), req.body)
    const targets = body.targets ?? [{ companyId: body.companyId! }]
    const { id, chave } = await loadTests.start({ targets, config: body.config, recreate: body.recreate, actor: actorOf(req), ip: req.ip, remoto: body.remoto })
    // A chave do robô no computador só aparece aqui, uma vez (o servidor guarda só o resumo dela).
    res.status(201).json({ id, ...(chave ? { chave } : {}) })
  })

  r.get('/:id', async (req, res) => {
    const id = uuidParam(req.params.id)
    const x = await db.loadTestRun.findUnique({
      where: { id },
      include: { source: { select: { id: true, name: true, slug: true } }, sandbox: { select: { id: true, slug: true, name: true, status: true } }, createdBy: { select: { handle: true, name: true } } },
    })
    if (!x) throw new HttpError(404, 'Teste não encontrado.', 'NOT_FOUND')
    const live = loadTests.live(id)
    const sum = x.summary as { porEmpresa?: unknown; atividade?: unknown; totais?: unknown } | null
    // Teste antigo (uma empresa, antes de existir a lista): monta a lista com a empresa e a cópia.
    const targets = live?.targets ?? (Array.isArray(x.targets) ? x.targets : x.source && x.sandbox
      ? [{ sourceId: x.source.id, sourceName: x.source.name, sourceSlug: x.source.slug, sandboxId: x.sandbox.id, sandboxSlug: x.sandbox.slug, sandboxName: x.sandbox.name, clientesPico: (x.config as { clientesPico?: number }).clientesPico ?? 0, mesas: null, cor: 0 }]
      : [])
    // A cópia ainda está no ar? (descartada = o botão "ver como a casa" some)
    const vivas = new Set((await db.company.findMany({ where: { id: { in: (targets as { sandboxId: string }[]).map((t) => t.sandboxId) }, status: { not: 'CANCELED' } }, select: { id: true } })).map((c) => c.id))
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      run: {
        id: x.id, status: x.status, config: x.config, startedAt: x.startedAt, endedAt: x.endedAt, endReason: x.endReason,
        company: x.source, sandbox: x.sandbox, by: x.createdBy,
        summary: x.summary,
        series: live?.series ?? x.series, actions: live?.actions ?? x.actions, failures: live?.failures ?? x.failures, timeline: live?.timeline ?? x.timeline,
        totais: live?.totais ?? sum?.totais ?? null,
        live: live != null,
        remoto: live?.remoto ?? null,
        target: { host: x.sandbox ? `${x.sandbox.slug}.${ctx.cfg.baseDomain}` : null },
        targets: (targets as { sandboxId: string }[]).map((t) => ({ ...t, sandboxAlive: vivas.has(t.sandboxId) })),
        server: live?.server ?? x.server ?? null,
        porEmpresa: live?.porEmpresa ?? sum?.porEmpresa ?? [],
        atividade: live?.atividade ?? sum?.atividade ?? [],
      },
    })
  })

  r.get('/:id/report.md', async (req, res) => {
    const id = uuidParam(req.params.id)
    const x = await db.loadTestRun.findUnique({ where: { id }, include: { source: { select: { name: true, slug: true } }, sandbox: { select: { slug: true } } } })
    if (!x) throw new HttpError(404, 'Teste não encontrado.', 'NOT_FOUND')
    const live = loadTests.live(id)
    const md = buildReport(live ? { ...x, series: live.series, actions: live.actions, failures: live.failures, timeline: live.timeline, server: live.server, summary: { ...(x.summary as object ?? {}), porEmpresa: live.porEmpresa } } : x)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="teste-de-carga-${x.startedAt.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md"`)
    res.send(md)
  })

  r.post('/sandboxes/:id/enter', async (req, res) => {
    const out = await loadTests.entryCode(uuidParam(req.params.id), actorOf(req), req.ip)
    res.json(out)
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
