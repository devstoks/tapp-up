/**
 * Testes de carga (painel → Testes): o robô roda de verdade, contra a própria API, numa cópia de teste da empresa.
 * Garante: a empresa real não recebe nada; a cópia some das listas; o robô completa visitas sem erro grave;
 * parar funciona; só quem tem a permissão usa.
 */
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { createHarness, PASSWORD, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL

describe('testes de carga (robô)', { skip: !adminUrl && 'defina TEST_DATABASE_URL' }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let C: Co
  let fotoProduto = ''
  const panel = (method: string, path: string, body?: unknown, cookie?: string) => h.call(method, `/api/platform/load-tests${path}`, { cookie: cookie ?? h.panel, ...(body === undefined ? {} : { body }) })
  // Relógio do restaurante 60x mais rápido: 20 s de teste = 20 min de casa.
  const rapido = { duracaoMin: 0.34, clientesPico: 10, perfil: 'constante', velocidade: 60, grupo: [1, 3], rede: '4g',
    tempos: { olharCardapio: [0.2, 0.5], entrePedidos: [0.5, 1.5], ateAConta: [0.3, 1], preparo: [0.5, 2], levarAMesa: [0.1, 0.3], atenderChamado: [0.1, 0.3], caixa: [0.2, 0.6] },
    chances: { maisUmPedido: 0.5, chamarGarcom: 0.5, fidelidade: 0.5, avaliar: 0.8 } }

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('carga-real', { features: ['waiter_bell', 'reviews', 'loyalty', 'staff_panel', 'stock'] })
    B = await h.mkCompany('carga-vizinha')
    const cat = await h.mkCategory(A, 'Cafés')
    const p1 = await h.mkProduct(A, cat, { name: 'Espresso', priceCents: 800 })
    await h.mkProduct(A, cat, { name: 'Pão de queijo', priceCents: 900 })
    // Produto com escolha obrigatória: o robô precisa saber escolher.
    const g = await h.db.optionGroup.create({ data: { companyId: A.id, productId: p1, name: 'Leite', minSelect: 1, maxSelect: 1 } })
    await h.db.optionChoice.createMany({ data: [{ companyId: A.id, groupId: g.id, name: 'Integral' }, { companyId: A.id, groupId: g.id, name: 'Vegetal', priceDeltaCents: 200 }] })
    for (let i = 1; i <= 6; i++) await h.mkTable(A, String(i))
    await h.adm(A, 'PUT', '/loyalty/program', { body: { active: true, stampsNeeded: 5, rewardLabel: 'Café grátis', rewardCents: 800, minPurchaseCents: 0 } })
    // A cara da casa: logo, foto do produto, banner e vitrine (a cópia tem que sair igual).
    const { writeImage } = await import('./lib/files.js')
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)])
    const logo = await writeImage(h.cfg, A.id, png, 'png')
    fotoProduto = await writeImage(h.cfg, A.id, png, 'png')
    await h.db.storedFile.createMany({ data: [
      { companyId: A.id, kind: 'BRAND_LOGO', fileName: logo, mime: 'image/png', bytes: png.length },
      { companyId: A.id, kind: 'PRODUCT_IMAGE', fileName: fotoProduto, mime: 'image/png', bytes: png.length, productId: p1 },
    ] })
    const ban = await h.db.banner.create({ data: { companyId: A.id, title: 'Promo do dia', action: 'PRODUCT', productId: p1 } })
    const vit = await h.db.showcase.create({ data: { companyId: A.id, kind: 'CUSTOM', title: 'Mais pedidos', mode: 'MANUAL', productIds: [p1] } })
    await h.db.companySettings.upsert({ where: { companyId: A.id }, update: { menuLayout: [`s:${vit.id}`, `c:${cat}`] }, create: { companyId: A.id, menuLayout: [`s:${vit.id}`, `c:${cat}`] } })
    void ban
    C = await h.mkCompany('carga-segunda', { features: ['waiter_bell', 'staff_panel'] })
    const catC = await h.mkCategory(C, 'Lanches')
    await h.mkProduct(C, catC, { name: 'X-Tudo', priceCents: 2500 })
    for (let i = 1; i <= 4; i++) await h.mkTable(C, String(i))
  })
  after(async () => { await h.ctx.loadTests.waitIdle(); await h?.close() })

  it('meta: modelos prontos e curvas de movimento', async () => {
    const r = await panel('GET', '/meta')
    assert.equal(r.status, 200)
    assert.ok(r.body.presets.some((p: any) => p.id === 'dia-cheio'))
    assert.equal(r.body.profiles.length, 4)
    assert.equal(r.body.profiles[0].curve.length, 61)
  })

  it('lista as empresas que podem ser testadas', async () => {
    const r = await panel('GET', '/companies')
    const a = r.body.companies.find((c: any) => c.id === A.id)
    assert.equal(a.tables, 6)
    assert.equal(a.products, 2)
    assert.equal(a.sandbox, null)
  })

  it('roda o robô numa cópia: a empresa real não recebe nada', async () => {
    const r = await panel('POST', '', { companyId: A.id, config: rapido })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const again = await panel('POST', '', { companyId: B.id, config: rapido })
    assert.equal(again.status, 409) // um teste por vez
    const live = await panel('GET', `/${r.body.id}`)
    assert.equal(live.body.run.live, true)
    await h.ctx.loadTests.waitIdle()

    const d = (await panel('GET', `/${r.body.id}`)).body.run
    assert.equal(d.status, 'DONE', d.endReason)
    assert.equal(d.live, false)
    assert.ok(d.series.length >= 3, 'uma janela a cada 5 s')
    const s = d.summary
    assert.ok(s.req > 30, `requisições: ${s.req}`)
    assert.equal(s.errosGraves, 0, JSON.stringify(d.failures.slice(0, 5)))
    assert.ok(s.totais.pedidos > 0)
    assert.ok(s.totais.comandasPagas > 0, JSON.stringify(s.totais))
    assert.ok(d.actions.some((a: any) => a.acao === 'cliente: fazer pedido' && a.erros === 0), JSON.stringify(d.actions.find((a: any) => a.acao === 'cliente: fazer pedido')))
    assert.ok(d.timeline.length >= 2)
    assert.ok(d.series[0].cpuApi != null && d.series[0].conexoesAoVivo >= 0)

    // Isolamento: nada na empresa real nem na vizinha; tudo na cópia.
    assert.equal(await h.db.order.count({ where: { companyId: A.id } }), 0)
    assert.equal(await h.db.order.count({ where: { companyId: B.id } }), 0)
    const sandbox = await h.db.company.findUniqueOrThrow({ where: { id: d.sandbox.id } })
    assert.equal(sandbox.isLoadTest, true)
    assert.equal(sandbox.loadTestOfId, A.id)
    assert.ok((await h.db.order.count({ where: { companyId: sandbox.id } })) > 0)
    // A cópia não herda o estoque (marcaria produto esgotado no meio do teste).
    assert.equal(await h.db.companyFeature.count({ where: { companyId: sandbox.id, featureKey: 'stock' } }), 0)

    // Some das listas do painel.
    const list = await h.call('GET', '/api/platform/companies', { cookie: h.panel })
    assert.ok(!list.body.companies.some((c: any) => c.id === sandbox.id))
    const hist = await panel('GET', '')
    assert.equal(hist.body.runs[0].id, r.body.id)
    assert.equal(hist.body.running, null)
  })

  it('o segundo teste reaproveita a cópia; parar funciona', async () => {
    const first = (await panel('GET', '/companies')).body.companies.find((c: any) => c.id === A.id).sandbox
    assert.ok(first)
    const r = await panel('POST', '', { companyId: A.id, config: { ...rapido, duracaoMin: 5 } })
    assert.equal(r.status, 201)
    await new Promise((ok) => setTimeout(ok, 6000))
    assert.equal((await panel('POST', `/${r.body.id}/stop`)).status, 200)
    await h.ctx.loadTests.waitIdle()
    const d = (await panel('GET', `/${r.body.id}`)).body.run
    assert.equal(d.status, 'STOPPED')
    assert.match(d.endReason, /Parado à mão/)
    assert.equal(d.sandbox.id, first.id)
    assert.equal((await panel('DELETE', `/${r.body.id}`)).status, 200)
  })

  it('recriar a cópia cancela a antiga; descartar tira do ar', async () => {
    const old = (await panel('GET', '/companies')).body.companies.find((c: any) => c.id === A.id).sandbox
    const r = await panel('POST', '', { companyId: A.id, config: { ...rapido, duracaoMin: 0.25, clientesPico: 2 }, recreate: true })
    assert.equal(r.status, 201)
    await h.ctx.loadTests.waitIdle()
    assert.equal((await h.db.company.findUniqueOrThrow({ where: { id: old.id } })).status, 'CANCELED')
    const fresh = (await panel('GET', '/companies')).body.companies.find((c: any) => c.id === A.id).sandbox
    assert.notEqual(fresh.id, old.id)
    assert.equal((await panel('POST', `/sandboxes/${fresh.id}/discard`)).status, 200)
    assert.equal((await panel('GET', '/companies')).body.companies.find((c: any) => c.id === A.id).sandbox, null)
    // Descartar uma empresa REAL por aqui é impossível.
    assert.equal((await panel('POST', `/sandboxes/${A.id}/discard`)).status, 404)
  })

  it('casa cheia: os celulares dos clientes não ocupam as vagas de tela ao vivo da equipe (achado do robô)', async () => {
    const tables = (await h.adm(A, 'GET', '/tables')).body.tables as { qrCode: string }[]
    const phones = []
    for (let i = 0; i < 32; i++) phones.push(await h.openStream(A, { path: `/api/tenant/table/${tables[i % tables.length]!.qrCode}/stream`, cookie: '' }))
    assert.ok(phones.every((p) => p.status === 200))
    const kitchen = await h.openStream(A)
    assert.equal(kitchen.status, 200)
    kitchen.close()
    for (const p of phones) p.close()
  })

  it('várias empresas ao mesmo tempo: cada uma na sua cópia, com a cara da casa; ver como a casa; relatório para IA', async () => {
    const maq = await panel('GET', '/machine')
    assert.equal(maq.status, 200)
    assert.ok(maq.body.machine.processador.nucleos >= 1 && maq.body.machine.hostname)

    const r = await panel('POST', '', { targets: [{ companyId: A.id, clientesPico: 6 }, { companyId: C.id, clientesPico: 4 }], config: { ...rapido, duracaoMin: 0.3 } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const live = (await panel('GET', `/${r.body.id}`)).body.run
    assert.equal(live.live, true)
    assert.equal(live.targets.length, 2)
    const tA = live.targets.find((t: any) => t.sourceId === A.id), tC = live.targets.find((t: any) => t.sourceId === C.id)
    assert.ok(tA && tC && tA.sandboxId !== tC.sandboxId)
    assert.ok(live.server.hostname)

    // A cópia tem logo, a foto do produto (no disco também), o banner, a vitrine e a ordem do cardápio apontando para ela mesma.
    const files = await h.db.storedFile.findMany({ where: { companyId: tA.sandboxId } })
    assert.deepEqual(files.map((f) => f.kind).sort(), ['BRAND_LOGO', 'PRODUCT_IMAGE'])
    assert.ok(!files.some((f) => f.fileName === fotoProduto), 'nome novo no disco')
    const { existsSync } = await import('node:fs')
    const { join } = await import('node:path')
    assert.ok(files.every((f) => existsSync(join(h.cfg.uploadDir, tA.sandboxId, f.fileName))))
    const prodCopia = await h.db.product.findFirstOrThrow({ where: { companyId: tA.sandboxId, name: 'Espresso' } })
    assert.equal(files.find((f) => f.kind === 'PRODUCT_IMAGE')!.productId, prodCopia.id)
    const banner = await h.db.banner.findFirstOrThrow({ where: { companyId: tA.sandboxId } })
    assert.equal(banner.productId, prodCopia.id)
    const vit = await h.db.showcase.findFirstOrThrow({ where: { companyId: tA.sandboxId } })
    assert.deepEqual(vit.productIds, [prodCopia.id])
    const cfgCopia = await h.db.companySettings.findUniqueOrThrow({ where: { companyId: tA.sandboxId } })
    const catCopia = await h.db.category.findFirstOrThrow({ where: { companyId: tA.sandboxId } })
    assert.deepEqual(cfgCopia.menuLayout, [`s:${vit.id}`, `c:${catCopia.id}`])

    // Ver como a casa: código de uso único, só na cópia certa.
    const code = (await panel('POST', `/sandboxes/${tA.sandboxId}/enter`)).body.code as string
    assert.ok(code)
    const errado = await h.t(tC.sandboxSlug, 'GET', `/api/tenant/auth/load-test-enter?code=${code}`)
    assert.equal(errado.status, 401) // gastou o código na casa errada
    const code2 = (await panel('POST', `/sandboxes/${tA.sandboxId}/enter`)).body.code as string
    const entrou = await h.t(tA.sandboxSlug, 'GET', `/api/tenant/auth/load-test-enter?code=${code2}`)
    assert.equal(entrou.status, 302)
    assert.equal(entrou.headers.location, '/admin')
    const me = await h.t(tA.sandboxSlug, 'GET', '/api/tenant/auth/me', { cookie: entrou.cookie })
    assert.equal(me.status, 200)
    assert.match(me.body.user.name, /Observador/)
    assert.equal((await h.t(tA.sandboxSlug, 'GET', `/api/tenant/auth/load-test-enter?code=${code2}`)).status, 401) // uma vez só
    // Empresa de verdade nunca: nem gera código.
    assert.equal((await panel('POST', `/sandboxes/${A.id}/enter`)).status, 404)

    await h.ctx.loadTests.waitIdle()
    const d = (await panel('GET', `/${r.body.id}`)).body.run
    assert.equal(d.status, 'DONE', d.endReason)
    assert.equal(d.summary.errosGraves, 0, JSON.stringify(d.failures.slice(0, 5)))
    assert.equal(d.porEmpresa.length, 2)
    for (const e of d.porEmpresa) assert.ok(e.req > 0 && e.pedidos > 0, JSON.stringify(e))
    assert.equal(d.summary.req, d.porEmpresa.reduce((n: number, e: any) => n + e.req, 0))
    assert.ok(d.series.some((p: any) => p.porEmpresa && Object.keys(p.porEmpresa).length === 2))
    assert.ok(d.atividade.length > 0 && d.atividade.some((x: any) => x.tipo === 'pedido'))
    assert.equal(await h.db.order.count({ where: { companyId: { in: [A.id, C.id] } } }), 0)

    const rep = await panel('GET', `/${r.body.id}/report.md`)
    assert.equal(rep.status, 200)
    assert.match(String(rep.headers['content-type']), /text\/markdown/)
    const md = rep.raw.toString('utf8')
    assert.match(md, /## Máquina onde o teste rodou/)
    assert.match(md, /## Cada empresa/)
    assert.match(md, /## Pedido de análise/)
    assert.ok(!md.includes(code2) && !/company_token|jwt/i.test(md))
    const hist = (await panel('GET', '')).body.runs[0]
    assert.equal(hist.companies.length, 2)
  })

  it('robô no computador: chave de uso único, IP simulado só na cópia, números chegam ao painel, parar funciona', async () => {
    const { rodarRemoto } = await import('./lib/loadtest/remoteClient.js')
    const r = await panel('POST', '', { companyId: C.id, config: rapido, remoto: true })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const chave: string = r.body.chave
    assert.ok(chave && chave.length >= 30)
    const remoto = (caminho: string, body: unknown, k = chave, host?: string) => h.call('POST', `/api/loadtest-remote/${r.body.id}/${caminho}`, { body, headers: { 'x-loadtest-key': k }, ...(host ? { host } : {}) })
    // Esperando o computador: o painel mostra que ainda não conectou.
    let live = (await panel('GET', `/${r.body.id}`)).body.run
    assert.equal(live.remoto.conectado, false)
    assert.equal((await remoto('connect', {}, 'x'.repeat(32))).status, 403) // chave errada
    assert.equal((await remoto('connect', {}, chave, `carga-segunda.localhost:${h.port}`)).status, 404) // só no endereço do painel
    assert.equal((await remoto('ingest', { lotes: [] })).status, 409) // antes de conectar
    // O computador (aqui, este mesmo processo) conecta e roda.
    const falar = async (caminho: string, corpo: unknown) => {
      const x = await remoto(caminho, corpo)
      if (x.status !== 200) throw new Error(`${x.status} ${JSON.stringify(x.body)}`)
      return x.body
    }
    const robo = rodarRemoto(falar as never, { alvo: h.ctx.loadTests.target!, intervaloMs: 500 })
    await new Promise((ok) => setTimeout(ok, 1500))
    assert.equal((await remoto('connect', {})).status, 409) // um computador por teste
    live = (await panel('GET', `/${r.body.id}`)).body.run
    assert.equal(live.remoto.conectado, true)
    await robo.fim
    await h.ctx.loadTests.waitIdle()
    const d = (await panel('GET', `/${r.body.id}`)).body.run
    assert.equal(d.status, 'DONE', d.endReason)
    assert.ok(d.summary.req > 20, `poucas chamadas: ${d.summary.req}`)
    assert.equal(d.summary.errosGraves, 0, JSON.stringify(d.failures.slice(0, 5)))
    assert.ok(d.series.length >= 2)
    // Acabou: a chave não vale mais para nada.
    assert.equal((await remoto('ingest', { lotes: [] })).status, 404)
  })

  it('robô no computador que nunca conecta: parar encerra na hora', async () => {
    const r = await panel('POST', '', { companyId: C.id, config: rapido, remoto: true })
    assert.equal(r.status, 201)
    assert.equal((await panel('POST', `/${r.body.id}/stop`)).status, 200)
    await h.ctx.loadTests.waitIdle()
    assert.equal((await panel('GET', `/${r.body.id}`)).body.run.status, 'STOPPED')
  })

  it('valida a configuração e exige a permissão', async () => {
    assert.equal((await panel('POST', '', { targets: [{ companyId: A.id }, { companyId: A.id }], config: rapido })).status, 400)
    assert.equal((await panel('POST', '', { targets: [], config: rapido })).status, 400)
    assert.equal((await panel('POST', '', { companyId: A.id, config: { duracaoMin: 500, clientesPico: 10 } })).status, 400)
    assert.equal((await panel('POST', '', { companyId: A.id, config: { duracaoMin: 1, clientesPico: 10, tempos: { preparo: [5, 1] } } })).status, 400)
    const { ROLE_PRESETS } = await import('./shared/catalog.js')
    const { hashPassword } = await import('./lib/passwords.js')
    await h.db.platformUser.create({ data: { handle: 'suporte', name: 'Suporte', email: 'suporte@teste.com', role: 'SUPPORT', passwordHash: await hashPassword(PASSWORD), permissions: ROLE_PRESETS.SUPPORT.permissions, mustChangePassword: false } })
    const cookie = (await h.call('POST', '/api/platform/auth/login', { body: { identifier: 'suporte', password: PASSWORD } })).cookie!
    assert.equal((await panel('GET', '', undefined, cookie)).status, 403)
  })
})
