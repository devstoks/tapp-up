/**
 * Testes da v16: identidade da empresa (nicho + cor), logo/banner pela UPVO, assistente de primeiros passos,
 * tutorial visto e cardápio de exemplo. HTTP de verdade + Postgres de verdade.
 * Rodar:  TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/postgres npm test
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { TenantCache, remoteTenantLoader } from './lib/tenant.js'
import { BRAND_PRESETS, DEFAULT_PRESET_ID, NICHES, effectivePresetId, isNicheKey, isPresetId } from './shared/identity.js'
import { createHarness, PASSWORD, type Co } from './testing/harness.js'

const adminUrl = process.env.TEST_DATABASE_URL
const skip = adminUrl ? false : 'defina TEST_DATABASE_URL (um Postgres onde dá para criar bancos) para rodar estes testes'

const png = (size = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(size - 8)])

// Contraste WCAG entre duas cores #RRGGBB.
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe('catálogo de nichos e cores (sem banco)', () => {
  it('tem 24 cores com ids únicos e hex válidos', () => {
    assert.equal(BRAND_PRESETS.length, 24)
    assert.equal(new Set(BRAND_PRESETS.map((p) => p.id)).size, 24)
    for (const p of BRAND_PRESETS) for (const hex of [p.main, p.deep, p.soft, p.night, p.night2]) assert.match(hex, /^#[0-9A-F]{6}$/, `${p.id} ${hex}`)
  })

  it('a cor do cardápio do cliente (night) fica legível no fundo escuro e com o texto escuro dos botões (contraste ≥ 7)', () => {
    for (const p of BRAND_PRESETS) {
      assert.ok(contrast(p.night, '#0F0D0C') >= 7, `${p.id}: night sobre o fundo = ${contrast(p.night, '#0F0D0C').toFixed(2)}`)
      assert.ok(contrast(p.night, '#1A120C') >= 7, `${p.id}: texto escuro sobre night = ${contrast(p.night, '#1A120C').toFixed(2)}`)
      assert.ok(contrast(p.night2, '#1A120C') >= 7, `${p.id}: texto escuro sobre night2 = ${contrast(p.night2, '#1A120C').toFixed(2)}`)
    }
  })

  it('o tom escuro (deep) lê bem como TEXTO sobre branco e sobre o fundo suave (contraste ≥ 4,5)', () => {
    for (const p of BRAND_PRESETS) {
      assert.ok(contrast(p.deep, '#FFFFFF') >= 4.5, `${p.id}: deep sobre branco = ${contrast(p.deep, '#FFFFFF').toFixed(2)}`)
      assert.ok(contrast(p.deep, p.soft) >= 4.5, `${p.id}: deep sobre soft = ${contrast(p.deep, p.soft).toFixed(2)}`)
    }
  })

  it('10 nichos, cada um com 3 categorias e itens válidos para o cardápio', () => {
    assert.equal(NICHES.length, 10)
    assert.equal(new Set(NICHES.map((n) => n.key)).size, 10)
    for (const n of NICHES) {
      assert.equal(n.categories.length, 3, n.key)
      assert.equal(new Set(n.categories.map((c) => c.name)).size, 3, `${n.key}: categorias repetidas`)
      for (const c of n.categories) {
        assert.ok(c.items.length >= 3, `${n.key}/${c.name}`)
        assert.ok(c.name.length <= 40)
        for (const i of c.items) {
          assert.ok(i.name.length >= 1 && i.name.length <= 80, i.name)
          assert.ok(i.description.length <= 500, i.name)
          assert.ok(Number.isInteger(i.priceCents) && i.priceCents >= 1, i.name)
          assert.ok(i.prepMin >= 1 && i.prepMax >= i.prepMin && i.prepMax <= 480, i.name)
          assert.ok((i.servesMin ?? 1) <= (i.servesMax ?? 1), i.name)
        }
      }
    }
  })

  it('cor efetiva: a da empresa vale; sem ela, a da UPVO; sem nenhuma (ou id desconhecido), a padrão', () => {
    assert.equal(effectivePresetId('azul', 'tomate'), 'azul')
    assert.equal(effectivePresetId(null, 'tomate'), 'tomate')
    assert.equal(effectivePresetId(null, null), DEFAULT_PRESET_ID)
    assert.equal(effectivePresetId('rosa-choque', 'tomate'), 'tomate')
    assert.ok(isPresetId('vinho') && !isPresetId('rosa-choque') && isNicheKey('pizzaria') && !isNicheKey('oficina'))
  })

  it('servidor central antigo (sem niche/brandPreset) continua atendendo: valem os padrões', async () => {
    const old = { id: 'x', slug: 'cafe', name: 'Café', status: 'ACTIVE', storageQuotaMb: 5120, features: ['wifi'] }
    const fetchImpl = (async () => new Response(JSON.stringify(old), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
    const cache = new TenantCache(remoteTenantLoader({ controlUrl: 'http://central', nodeToken: 'k' } as never, fetchImpl))
    const t = await cache.get('cafe')
    assert.equal(t?.niche, null)
    assert.equal(t?.brandPreset, DEFAULT_PRESET_ID)
    assert.deepEqual(t?.features, ['wifi'])
  })

  it('servidor central novo manda nicho e cor', async () => {
    const body = { id: 'x', slug: 'cafe', name: 'Café', status: 'ACTIVE', storageQuotaMb: 5120, features: [], niche: 'padaria', brandPreset: 'menta' }
    const fetchImpl = (async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
    const t = await new TenantCache(remoteTenantLoader({ controlUrl: 'http://central', nodeToken: 'k' } as never, fetchImpl)).get('cafe')
    assert.equal(t?.niche, 'padaria')
    assert.equal(t?.brandPreset, 'menta')
  })
})

describe('primeiros passos (Postgres real)', { skip }, () => {
  let h: Awaited<ReturnType<typeof createHarness>>
  let A: Co
  let B: Co
  let staffA: Co

  const co = (c: Co, method: string, path: string, body?: unknown) => h.adm(c, method, path, body === undefined ? {} : { body })
  const panelCall = (method: string, path: string, o: { body?: unknown; raw?: Buffer; contentType?: string; cookie?: string } = {}) => h.call(method, path, { cookie: h.panel, ...o })
  const mkPanelUser = async (handle: string, role: 'SUPPORT' | 'MANAGER') => {
    const { ROLE_PRESETS } = await import('./shared/catalog.js')
    const { hashPassword } = await import('./lib/passwords.js')
    await h.db.platformUser.create({ data: { handle, name: handle, email: `${handle}@teste.com`, role, passwordHash: await hashPassword(PASSWORD), permissions: ROLE_PRESETS[role].permissions, mustChangePassword: false } })
    return (await h.call('POST', '/api/platform/auth/login', { body: { identifier: handle, password: PASSWORD } })).cookie!
  }

  before(async () => {
    h = await createHarness(adminUrl!)
    A = await h.mkCompany('pp-a', { features: ['wifi', 'reviews'] })
    B = await h.mkCompany('pp-b')
    staffA = await h.mkStaff(A)
  })
  after(async () => { await h?.close() })

  describe('painel da UPVO: nicho e cor da empresa', () => {
    it('o catálogo chega ao painel pelo /meta', async () => {
      const r = await panelCall('GET', '/api/platform/meta')
      assert.equal(r.status, 200)
      assert.equal(r.body.niches.length, 10)
      assert.deepEqual(r.body.niches[0], { key: 'cafeteria', label: 'Cafeteria', categories: ['Cafés', 'Salgados', 'Doces'], items: [{ name: 'Cappuccino', priceCents: 1200 }, { name: 'Pão de queijo', priceCents: 900 }] })
      assert.equal(r.body.brandPresets.length, 24)
    })

    it('cria empresa já com nicho e cor; sem informar, fica sem nicho e com a cor padrão', async () => {
      const a = await panelCall('POST', '/api/platform/companies', { body: { name: 'Pizza do Zé', slug: 'pp-pizza', niche: 'pizzaria', brandPreset: 'tomate' } })
      assert.equal(a.status, 201, JSON.stringify(a.body))
      const da = await panelCall('GET', `/api/platform/companies/${a.body.company.id}`)
      assert.equal(da.body.company.niche, 'pizzaria')
      assert.equal(da.body.company.brandPreset, 'tomate')
      const b = await panelCall('POST', '/api/platform/companies', { body: { name: 'Sem Nicho', slug: 'pp-sem' } })
      const db_ = await panelCall('GET', `/api/platform/companies/${b.body.company.id}`)
      assert.equal(db_.body.company.niche, null)
      assert.equal(db_.body.company.brandPreset, 'laranja')
    })

    it('recusa nicho e cor que não existem', async () => {
      assert.equal((await panelCall('POST', '/api/platform/companies', { body: { name: 'Oficina', slug: 'pp-of', niche: 'oficina' } })).status, 400)
      assert.equal((await panelCall('POST', '/api/platform/companies', { body: { name: 'Rosa', slug: 'pp-rosa', brandPreset: 'rosa-choque' } })).status, 400)
      assert.equal((await panelCall('PATCH', `/api/platform/companies/${A.id}`, { body: { niche: 'oficina' } })).status, 400)
      assert.equal((await panelCall('PATCH', `/api/platform/companies/${A.id}`, { body: { brandPreset: '#ff0000' } })).status, 400)
    })

    it('muda nicho e cor depois; registra no log; a empresa enxerga na hora (cache invalidado)', async () => {
      const before = await co(A, 'GET', '/onboarding')
      assert.equal(before.body.identity.niche, null)
      assert.equal(before.body.identity.presetId, 'laranja')
      const r = await panelCall('PATCH', `/api/platform/companies/${A.id}`, { body: { niche: 'cafeteria', brandPreset: 'cafe' } })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      const after_ = await co(A, 'GET', '/onboarding')
      assert.equal(after_.body.identity.niche.key, 'cafeteria')
      assert.equal(after_.body.identity.niche.label, 'Cafeteria')
      assert.equal(after_.body.identity.niche.categories.length, 3)
      assert.equal(after_.body.identity.niche.items.length, 2)
      assert.equal(after_.body.identity.presetId, 'cafe')
      const log = await h.db.auditLog.findFirst({ where: { companyId: A.id, action: 'company.updated' }, orderBy: { createdAt: 'desc' } })
      assert.match(log!.summary, /niche, brandPreset/)
      const clear = await panelCall('PATCH', `/api/platform/companies/${A.id}`, { body: { niche: null } })
      assert.equal(clear.status, 200)
      assert.equal((await co(A, 'GET', '/onboarding')).body.identity.niche, null)
      await panelCall('PATCH', `/api/platform/companies/${A.id}`, { body: { niche: 'cafeteria' } })
    })

    it('a lista de empresas mostra nicho e cor', async () => {
      const r = await panelCall('GET', '/api/platform/companies')
      const row = r.body.companies.find((c: { slug: string }) => c.slug === 'pp-a')
      assert.equal(row.niche, 'cafeteria')
      assert.equal(row.brandPreset, 'cafe')
    })
  })

  describe('painel da UPVO: logo e banner da empresa', () => {
    it('envia, troca e remove o logo; a própria empresa enxerga o mesmo arquivo', async () => {
      const up = await panelCall('POST', `/api/platform/companies/${B.id}/brand/logo`, { raw: png(), contentType: 'image/png' })
      assert.equal(up.status, 201, JSON.stringify(up.body))
      assert.equal(up.body.brand.editable, true)
      assert.match(up.body.brand.logo.path, /^\/api\/tenant\/media\/[a-f0-9]{32}\.png$/)
      const detail = await panelCall('GET', `/api/platform/companies/${B.id}`)
      assert.equal(detail.body.brand.logo.path, up.body.brand.logo.path)
      assert.equal(detail.body.brand.banner, null)
      const own = await co(B, 'GET', '/brand')
      assert.equal(own.body.brand.logo.url, up.body.brand.logo.path)
      const served = await h.t(B.slug, 'GET', up.body.brand.logo.path)
      assert.equal(served.status, 200)
      // O painel da UPVO mostra o logo a partir de outro endereço: o navegador só exibe se a imagem liberar isso.
      assert.equal(served.headers['cross-origin-resource-policy'], 'cross-origin')
      // A lista de empresas traz o caminho do logo (miniatura); quem não tem recebe null.
      const list = await panelCall('GET', '/api/platform/companies')
      const rows = list.body.companies as { id: string; logoPath: string | null }[]
      assert.equal(rows.find((r) => r.id === B.id)?.logoPath, up.body.brand.logo.path)
      assert.equal(rows.find((r) => r.id === A.id)?.logoPath, null)

      const second = await panelCall('POST', `/api/platform/companies/${B.id}/brand/logo`, { raw: png(3000), contentType: 'image/png' })
      assert.equal(second.status, 201)
      assert.notEqual(second.body.brand.logo.path, up.body.brand.logo.path)
      assert.equal((await h.t(B.slug, 'GET', up.body.brand.logo.path)).status, 404) // o arquivo antigo saiu

      const del = await panelCall('DELETE', `/api/platform/companies/${B.id}/brand/logo`)
      assert.equal(del.status, 200)
      assert.equal(del.body.brand.logo, null)
    })

    it('banner também; e a UPVO não envia arquivo que não é imagem', async () => {
      assert.equal((await panelCall('POST', `/api/platform/companies/${B.id}/brand/banner`, { raw: png(), contentType: 'image/png' })).status, 201)
      const fake = await panelCall('POST', `/api/platform/companies/${B.id}/brand/banner`, { raw: Buffer.from('não sou imagem, só texto comprido o bastante'), contentType: 'image/png' })
      assert.equal(fake.status, 415)
      assert.equal((await panelCall('POST', `/api/platform/companies/${B.id}/brand/capa`, { raw: png(), contentType: 'image/png' })).status, 404)
    })

    it('a empresa não é afetada por arquivo de outra, e o envio entra no log', async () => {
      assert.equal((await co(A, 'GET', '/brand')).body.brand.logo, null)
      const log = await h.db.auditLog.findFirst({ where: { companyId: B.id, action: 'company.brand_changed' } })
      assert.ok(log)
    })

    it('empresa em servidor secundário: 409 (os arquivos moram lá)', async () => {
      const srv = await panelCall('POST', '/api/platform/servers', { body: { name: 'Servidor Sul', slug: 'sul', publicHost: '203.0.113.20' } })
      assert.equal(srv.status, 201, JSON.stringify(srv.body))
      const c = await panelCall('POST', '/api/platform/companies', { body: { name: 'Lá Longe', slug: 'pp-longe', serverId: srv.body.server.id } })
      assert.equal(c.status, 201, JSON.stringify(c.body))
      const r = await panelCall('POST', `/api/platform/companies/${c.body.company.id}/brand/logo`, { raw: png(), contentType: 'image/png' })
      assert.equal(r.status, 409)
      const d = await panelCall('GET', `/api/platform/companies/${c.body.company.id}`)
      assert.deepEqual(d.body.brand, { editable: false, logo: null, banner: null, favicon: null })
    })

    it('quem só consulta (Suporte) não envia nem remove', async () => {
      const support = await mkPanelUser('sara', 'SUPPORT')
      assert.equal((await h.call('POST', `/api/platform/companies/${B.id}/brand/logo`, { cookie: support, raw: png(), contentType: 'image/png' })).status, 403)
      assert.equal((await h.call('DELETE', `/api/platform/companies/${B.id}/brand/banner`, { cookie: support })).status, 403)
      assert.equal((await h.call('PATCH', `/api/platform/companies/${B.id}`, { cookie: support, body: { niche: 'bar' } })).status, 403)
      assert.equal((await h.call('GET', `/api/platform/companies/${B.id}`, { cookie: support })).status, 200)
    })
  })

  describe('cor da marca no painel da empresa', () => {
    it('o dono escolhe a cor dele; ela vale mais que a da UPVO; "voltar" devolve a da UPVO', async () => {
      const put = await co(A, 'PUT', '/settings', { brandPreset: 'violeta' })
      assert.equal(put.status, 200, JSON.stringify(put.body))
      assert.equal(put.body.identity.presetId, 'violeta')
      assert.equal(put.body.identity.companyPresetId, 'violeta')
      assert.equal(put.body.identity.upvoPresetId, 'cafe')
      assert.equal((await co(A, 'GET', '/settings')).body.identity.presetId, 'violeta')

      // a UPVO muda a dela: não atropela a escolha da empresa
      await panelCall('PATCH', `/api/platform/companies/${A.id}`, { body: { brandPreset: 'azul' } })
      assert.equal((await co(A, 'GET', '/settings')).body.identity.presetId, 'violeta')

      const back = await co(A, 'PUT', '/settings', { brandPreset: null })
      assert.equal(back.body.identity.presetId, 'azul')
      assert.equal(back.body.identity.companyPresetId, null)
    })

    it('a UPVO vê a cor própria da empresa e pode apagá-la ("Usar a cor da UPVO na empresa")', async () => {
      await co(A, 'PUT', '/settings', { brandPreset: 'marinho' })
      await panelCall('PATCH', `/api/platform/companies/${A.id}`, { body: { brandPreset: 'terracota' } })
      const d1 = await panelCall('GET', `/api/platform/companies/${A.id}`)
      assert.equal(d1.body.company.brandPreset, 'terracota')
      assert.equal(d1.body.company.companyBrandPreset, 'marinho')
      assert.equal((await h.t(A.slug, 'GET', '/api/public/surface')).body.tenant.identity.presetId, 'marinho')

      assert.equal((await panelCall('PATCH', `/api/platform/companies/${A.id}`, { body: { brandPreset: 'terracota', clearCompanyBrandPreset: true } })).status, 200)
      assert.equal((await panelCall('GET', `/api/platform/companies/${A.id}`)).body.company.companyBrandPreset, null)
      assert.equal((await h.t(A.slug, 'GET', '/api/public/surface')).body.tenant.identity.presetId, 'terracota')
      assert.equal((await co(A, 'GET', '/settings')).body.identity.presetId, 'terracota')
      assert.equal((await panelCall('PATCH', `/api/platform/companies/${A.id}`, { body: { clearCompanyBrandPreset: false } })).status, 400)
    })

    it('quem abre o endereço da empresa já recebe a cor que vale e o logo (para pintar sem piscar)', async () => {
      await co(A, 'PUT', '/settings', { brandPreset: 'petroleo' })
      const s1 = await h.t(A.slug, 'GET', '/api/public/surface')
      assert.equal(s1.body.surface, 'tenant')
      const petroleo = BRAND_PRESETS.find((p) => p.id === 'petroleo')!
      assert.deepEqual(
        { presetId: s1.body.tenant.identity.presetId, main: s1.body.tenant.identity.main, deep: s1.body.tenant.identity.deep, soft: s1.body.tenant.identity.soft, night: s1.body.tenant.identity.night, night2: s1.body.tenant.identity.night2 },
        { presetId: 'petroleo', main: petroleo.main, deep: petroleo.deep, soft: petroleo.soft, night: petroleo.night, night2: petroleo.night2 },
      )
      assert.equal(s1.body.tenant.identity.logoUrl, null)
      await co(A, 'PUT', '/settings', { brandPreset: null }) // volta para a da UPVO
      assert.notEqual((await h.t(A.slug, 'GET', '/api/public/surface')).body.tenant.identity.presetId, 'petroleo')
      // com o logo enviado pela UPVO, o endereço dele vem junto
      const up = await panelCall('POST', `/api/platform/companies/${A.id}/brand/logo`, { raw: png(), contentType: 'image/png' })
      assert.equal((await h.t(A.slug, 'GET', '/api/public/surface')).body.tenant.identity.logoUrl, up.body.brand.logo.path)
      await panelCall('DELETE', `/api/platform/companies/${A.id}/brand/logo`)
    })

    it('recusa cor inventada; equipe não muda; empresa vizinha não é afetada', async () => {
      assert.equal((await co(A, 'PUT', '/settings', { brandPreset: 'rosa-choque' })).status, 400)
      assert.equal((await co(staffA, 'PUT', '/settings', { brandPreset: 'tomate' })).status, 403)
      assert.equal((await co(B, 'GET', '/settings')).body.identity.presetId, 'laranja')
    })

    it('mexer só na cor não apaga os outros ajustes', async () => {
      await co(A, 'PUT', '/settings', { serviceFeeBps: 1200, wifiName: 'CasaWifi', wifiPassword: 'segredo123' })
      await co(A, 'PUT', '/settings', { brandPreset: 'menta' })
      const s = (await co(A, 'GET', '/settings')).body.settings
      assert.equal(s.serviceFeeBps, 1200)
      assert.equal(s.wifiName, 'CasaWifi')
    })
  })

  describe('assistente de configuração inicial', () => {
    it('empresa nova: o dono vê o assistente pendente; a equipe não', async () => {
      const own = await co(A, 'GET', '/onboarding')
      assert.equal(own.status, 200, JSON.stringify(own.body))
      assert.equal(own.body.setup.pending, true)
      assert.equal(own.body.setup.completedAt, null)
      assert.deepEqual(own.body.features, { wifi: true, reviews: true })
      assert.equal((await co(staffA, 'GET', '/onboarding')).body.setup.pending, false)
      assert.equal((await co(B, 'GET', '/onboarding')).body.features.wifi, false) // sem o recurso, o assistente não pergunta de Wi-Fi
    })

    it('mostra o que já está pronto (para o assistente pular passos feitos)', async () => {
      const p0 = (await co(B, 'GET', '/onboarding')).body.progress
      assert.deepEqual(p0, { tables: 0, categories: 0, products: 0, people: 1, wifi: false, googleReview: false })
      await co(B, 'POST', '/tables', { from: 1, to: 4 })
      await co(B, 'PUT', '/settings', { googleReviewUrl: 'https://g.page/r/exemplo' })
      const p1 = (await co(B, 'GET', '/onboarding')).body.progress
      assert.equal(p1.tables, 4)
      assert.equal(p1.googleReview, true)
      const p2 = (await co(A, 'GET', '/onboarding')).body.progress
      assert.equal(p2.wifi, true)
      assert.equal(p2.people, 2) // dono + funcionário
    })

    it('o assistente recebe a lista de tipos de negócio com o cardápio de exemplo de cada um', async () => {
      const niches = (await co(B, 'GET', '/onboarding')).body.niches as { key: string; label: string; categories: string[]; items: unknown[] }[]
      assert.equal(niches.length, NICHES.length)
      assert.ok(niches.every((n) => n.label && n.categories.length === 3 && n.items.length === 2))
    })

    it('só o dono conclui; concluir é idempotente e some o assistente nas próximas vezes', async () => {
      assert.equal((await co(staffA, 'POST', '/onboarding/complete')).status, 403)
      assert.equal((await co(A, 'GET', '/onboarding')).body.setup.pending, true)
      assert.equal((await co(A, 'POST', '/onboarding/complete')).status, 200)
      const done = (await co(A, 'GET', '/onboarding')).body.setup
      assert.equal(done.pending, false)
      assert.ok(done.completedAt)
      await co(A, 'POST', '/onboarding/complete')
      assert.equal((await co(A, 'GET', '/onboarding')).body.setup.completedAt, done.completedAt) // a data original não muda
      assert.equal((await co(B, 'GET', '/onboarding')).body.setup.pending, true) // outra empresa segue pendente
    })

    it('concluir não apaga ajustes que o assistente já gravou', async () => {
      await co(B, 'PUT', '/settings', { serviceFeeBps: 800 })
      await co(B, 'POST', '/onboarding/complete')
      assert.equal((await co(B, 'GET', '/settings')).body.settings.serviceFeeBps, 800)
      assert.equal((await co(B, 'GET', '/onboarding')).body.progress.googleReview, true)
    })

    it('sem login não entra', async () => {
      assert.equal((await h.t(A.slug, 'GET', '/api/tenant/admin/onboarding')).status, 401)
      assert.equal((await h.t(A.slug, 'POST', '/api/tenant/admin/onboarding/complete')).status, 401)
    })
  })

  describe('tutorial visto (por pessoa)', () => {
    it('cada pessoa vê o tutorial uma vez; terminar o seu não muda o do colega', async () => {
      assert.equal((await co(A, 'GET', '/onboarding')).body.tutorial.seen, false)
      assert.equal((await co(staffA, 'GET', '/onboarding')).body.tutorial.seen, false)
      assert.equal((await co(staffA, 'POST', '/tutorial/seen')).status, 200)
      const s = await co(staffA, 'GET', '/onboarding')
      assert.equal(s.body.tutorial.seen, true)
      assert.ok(s.body.tutorial.seenAt)
      assert.equal((await co(A, 'GET', '/onboarding')).body.tutorial.seen, false)
    })

    it('é idempotente (a data da primeira vez não muda) e o /me já informa', async () => {
      const first = (await co(staffA, 'GET', '/onboarding')).body.tutorial.seenAt
      await co(staffA, 'POST', '/tutorial/seen')
      assert.equal((await co(staffA, 'GET', '/onboarding')).body.tutorial.seenAt, first)
      const me = await h.t(staffA.slug, 'GET', '/api/tenant/auth/me', { cookie: staffA.cookie })
      assert.ok(me.body.user.tutorialSeenAt)
      const meOwner = await h.t(A.slug, 'GET', '/api/tenant/auth/me', { cookie: A.cookie })
      assert.equal(meOwner.body.user.tutorialSeenAt, null)
    })
  })

  describe('cardápio de exemplo', () => {
    it('cria as categorias e os produtos do nicho da empresa quando o cardápio está vazio', async () => {
      const r = await co(A, 'POST', '/onboarding/sample-menu', {})
      assert.equal(r.status, 201, JSON.stringify(r.body))
      assert.deepEqual(r.body, { categories: 3, products: 9 })
      const cats = (await co(A, 'GET', '/categories')).body.categories as { name: string; productCount: number }[]
      assert.deepEqual(cats.map((c) => c.name).sort(), ['Cafés', 'Doces', 'Salgados'])
      assert.ok(cats.every((c) => c.productCount === 3))
      const prods = (await co(A, 'GET', '/products')).body.products as { name: string; priceCents: number; active: boolean; prepMinMinutes: number }[]
      const cap = prods.find((p) => p.name === 'Cappuccino')!
      assert.equal(cap.priceCents, 1200)
      assert.equal(cap.active, true)
      assert.ok(cap.prepMinMinutes >= 1)
      assert.equal((await co(A, 'GET', '/onboarding')).body.progress.products, 9)
    })

    it('o cardápio de exemplo aparece para o cliente na mesa', async () => {
      const t = await h.mkTable(A, 'PP1')
      const menu = await h.t(A.slug, 'GET', `/api/tenant/table/${t.qrCode}`)
      assert.equal(menu.status, 200, JSON.stringify(menu.body))
    })

    it('recusa se o cardápio já tem itens (nada é criado em dobro)', async () => {
      const again = await co(A, 'POST', '/onboarding/sample-menu', {})
      assert.equal(again.status, 409)
      assert.equal(again.body.code, 'MENU_NOT_EMPTY')
      assert.equal(((await co(A, 'GET', '/products')).body.products as unknown[]).length, 9)
    })

    it('dois cliques ao mesmo tempo criam uma vez só', async () => {
      const C = await h.mkCompany('pp-c')
      const [x, y] = await Promise.all([co(C, 'POST', '/onboarding/sample-menu', { niche: 'bar' }), co(C, 'POST', '/onboarding/sample-menu', { niche: 'bar' })])
      assert.deepEqual([x.status, y.status].sort(), [201, 409])
      assert.equal(((await co(C, 'GET', '/products')).body.products as unknown[]).length, 9)
      assert.equal(((await co(C, 'GET', '/categories')).body.categories as unknown[]).length, 3)
    })

    it('sem nicho na empresa, o dono escolhe na hora; sem escolher, pede; nicho inventado é recusado', async () => {
      assert.equal((await co(B, 'GET', '/onboarding')).body.identity.niche, null)
      const none = await co(B, 'POST', '/onboarding/sample-menu', {})
      assert.equal(none.status, 400)
      assert.equal((await co(B, 'POST', '/onboarding/sample-menu', { niche: 'oficina' })).status, 400)
      const ok = await co(B, 'POST', '/onboarding/sample-menu', { niche: 'sorveteria' })
      assert.equal(ok.status, 201, JSON.stringify(ok.body))
      const cats = (await co(B, 'GET', '/categories')).body.categories as { name: string }[]
      assert.ok(cats.some((c) => c.name === 'Sorvetes'))
    })

    it('equipe não cria; outra empresa não é afetada; o log registra', async () => {
      const D = await h.mkCompany('pp-d')
      const staffD = await h.mkStaff(D)
      assert.equal((await co(staffD, 'POST', '/onboarding/sample-menu', { niche: 'bar' })).status, 403)
      assert.equal(((await co(D, 'GET', '/products')).body.products as unknown[]).length, 0)
      const log = await h.db.auditLog.findFirst({ where: { companyId: A.id, action: 'company.sample_menu_created' } })
      assert.match(log!.summary, /cardápio de exemplo \(Cafeteria\)/)
    })
  })

  describe('visão geral da UPVO (dados reais)', () => {
    it('traz a saúde do servidor, os números de hoje e os avisos', async () => {
      const r = await panelCall('GET', '/api/platform/overview')
      assert.equal(r.status, 200, JSON.stringify(r.body))
      assert.equal(r.body.system.db.ok, true)
      assert.ok(r.body.system.uptimeSec >= 0)
      assert.ok(r.body.system.cpu.cores >= 1)
      assert.equal(r.body.ordersByHour.length, 24)
      assert.equal(r.body.servers.primary !== null, true)
      assert.ok(Array.isArray(r.body.servers.extra))
      assert.ok(Array.isArray(r.body.attention))
    })

    it('conta os pedidos de hoje (por hora e no total) e as mesas abertas; cancelado não conta', async () => {
      const E = await h.mkCompany('pp-vg')
      const cat = await h.mkCategory(E)
      const prod = await h.mkProduct(E, cat, { priceCents: 1000 })
      const before = (await panelCall('GET', '/api/platform/overview')).body
      const t = await h.mkTable(E, 'VG1')
      const p = h.phone(E, t.qrCode)
      await p.enter()
      const o = await p.order({ tabId: null, partySize: 1, items: [{ productId: prod, quantity: 2, choices: [] }] })
      assert.equal(o.status, 201, JSON.stringify(o.body))
      const after = (await panelCall('GET', '/api/platform/overview')).body
      assert.equal(after.today.orders, before.today.orders + 1)
      assert.equal(after.today.salesCents, before.today.salesCents + 2000)
      assert.equal(after.today.openTabs, before.today.openTabs + 1)
      const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
      assert.equal(sum(after.ordersByHour), after.today.orders)
      await h.db.order.updateMany({ where: { companyId: E.id }, data: { status: 'CANCELED', canceledAt: new Date(), cancelReason: 'teste' } })
      const canceled = (await panelCall('GET', '/api/platform/overview')).body
      assert.equal(canceled.today.orders, before.today.orders)
    })

    it('o valor vendido só aparece para quem também vê cobranças', async () => {
      const support = await mkPanelUser('suzana', 'SUPPORT')
      const r = await h.call('GET', '/api/platform/overview', { cookie: support })
      assert.equal(r.status, 200)
      assert.equal(r.body.today.salesCents, null)
      assert.equal(typeof r.body.today.orders, 'number')
    })

    it('avisa de empresa sem logo e de link de acesso que ninguém usou', async () => {
      const made = await panelCall('POST', '/api/platform/companies', { body: { name: 'Doce Gelo', slug: 'pp-gelo', niche: 'sorveteria' } })
      const id = made.body.company.id as string
      await panelCall('POST', `/api/platform/companies/${id}/access`)
      const ov = (await panelCall('GET', '/api/platform/overview')).body
      const mine = (ov.attention as { id: string; title: string; to: string | null }[]).filter((a) => a.id.endsWith(id))
      assert.ok(mine.some((a) => a.id === `acc-${id}` && /ainda não entrou/.test(a.title)))
      assert.ok(mine.some((a) => a.id === `logo-${id}` && a.to === `/empresas/${id}/identidade`))
      // com o logo enviado, o aviso de logo some
      assert.equal((await panelCall('POST', `/api/platform/companies/${id}/brand/logo`, { raw: png(), contentType: 'image/png' })).status, 201)
      const ov2 = (await panelCall('GET', '/api/platform/overview')).body
      assert.ok(!(ov2.attention as { id: string }[]).some((a) => a.id === `logo-${id}`))
    })

    it('servidor extra sem sinal vira aviso; com sinal recente, não', async () => {
      const srv = (await panelCall('GET', '/api/platform/servers')).body.servers.find((x: { slug: string }) => x.slug === 'sul')
      const ov = (await panelCall('GET', '/api/platform/overview')).body
      assert.ok((ov.attention as { id: string }[]).some((a) => a.id === `srv-${srv.id}`))
      const extra = ov.servers.extra.find((x: { id: string }) => x.id === srv.id)
      assert.equal(extra.online, false)
      await h.db.server.update({ where: { id: srv.id }, data: { lastSeenAt: new Date() } })
      const ov2 = (await panelCall('GET', '/api/platform/overview')).body
      assert.ok(!(ov2.attention as { id: string }[]).some((a) => a.id === `srv-${srv.id}`))
      assert.equal(ov2.servers.extra.find((x: { id: string }) => x.id === srv.id).online, true)
    })
  })
})
