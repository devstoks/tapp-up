import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { FailLimiter, LoginGuard } from '../lib/limiter.js'
import {
  ALL_PERMISSIONS, FEATURE_CATALOG, ROLE_PRESETS, dueDateFor, effectivePermissions, monthlyBreakdown, resolveHost, slugProblem, slugify,
  suggestSetupFeeCents, todayInSaoPaulo,
} from './catalog.js'

describe('implantação sugerida (tabela da especificação V2)', () => {
  it('6 meses paga inteira; 12 meses paga metade', () => {
    assert.equal(suggestSetupFeeCents(0, 6), 69000)
    assert.equal(suggestSetupFeeCents(20, 6), 69000)
    assert.equal(suggestSetupFeeCents(21, 6), 99000)
    assert.equal(suggestSetupFeeCents(50, 6), 99000)
    assert.equal(suggestSetupFeeCents(51, 6), 139000)
    assert.equal(suggestSetupFeeCents(20, 12), 34500)
    assert.equal(suggestSetupFeeCents(30, 12), 49500)
    assert.equal(suggestSetupFeeCents(60, 12), 69500)
  })
})

describe('mensalidade = base + recursos ligados', () => {
  const company = { basePriceCents: 7990 }
  it('só o base', () => assert.equal(monthlyBreakdown(company, []).totalCents, 7990))
  it('todos os pacotes pagos somam R$ 579,70', () => {
    const on = ['loyalty', 'delivery', 'ai'].map((featureKey) => ({ featureKey, enabled: true, priceCents: null }))
    assert.equal(monthlyBreakdown(company, on).totalCents, 57970)
  })
  it('recurso desligado não cobra; incluso no base (preço 0) não gera linha', () => {
    const b = monthlyBreakdown(company, [
      { featureKey: 'loyalty', enabled: false, priceCents: null },
      { featureKey: 'waiter_bell', enabled: true, priceCents: null },
    ])
    assert.equal(b.totalCents, 7990)
    assert.equal(b.lines.length, 1)
  })
  it('preço combinado com a empresa vale mais que o de tabela', () => {
    assert.equal(monthlyBreakdown(company, [{ featureKey: 'loyalty', enabled: true, priceCents: 15000 }]).totalCents, 22990)
  })
  it('recurso ligado sem preço definido fica FORA do total e vira aviso', () => {
    const b = monthlyBreakdown(company, [{ featureKey: 'stock', enabled: true, priceCents: null }])
    assert.equal(b.totalCents, 7990)
    assert.deepEqual(b.unpriced, ['Estoque'])
  })
  it('vencimento nunca passa do dia 28', () => {
    assert.equal(dueDateFor('2026-12', 31), '2026-12-28')
    assert.equal(dueDateFor('2026-02', 10), '2026-02-10')
    assert.equal(dueDateFor('2026-02', 0), '2026-02-01')
  })
})

describe('catálogo coerente', () => {
  it('chaves de recursos são únicas', () => {
    const keys = FEATURE_CATALOG.map((f) => f.key)
    assert.equal(new Set(keys).size, keys.length)
  })
  it('todo papel só usa permissões que existem', () => {
    for (const r of Object.values(ROLE_PRESETS)) for (const p of r.permissions) assert.ok(ALL_PERMISSIONS.includes(p), p)
  })
  it('OWNER sempre tem tudo; os outros só o que está na lista (ignorando chaves inventadas)', () => {
    assert.equal(effectivePermissions({ role: 'OWNER', permissions: [] }).length, ALL_PERMISSIONS.length)
    assert.deepEqual(effectivePermissions({ role: 'SUPPORT', permissions: ['companies.read', 'inventada'] }), ['companies.read'])
  })
})

describe('endereços das empresas (slug)', () => {
  it('aceita nomes normais e recusa reservados e malformados', () => {
    assert.equal(slugProblem('cafe-central'), null)
    assert.ok(slugProblem('painel'))
    assert.ok(slugProblem('api'))
    assert.ok(slugProblem('ab'))
    assert.ok(slugProblem('-cafe'))
    assert.ok(slugProblem('cafe-'))
    assert.ok(slugProblem('cafe--bom'))
    assert.ok(slugProblem('Café'))
    assert.ok(slugProblem('a'.repeat(41)))
  })
  it('gera o endereço a partir do nome', () => {
    assert.equal(slugify('Café da Praça!'), 'cafe-da-praca')
    assert.equal(slugify('  Bar & Grill  '), 'bar-grill')
  })
})

describe('qual cara mostrar pelo endereço (resolveHost)', () => {
  const prod = { baseDomain: 'tapp.com.br', panelSubdomain: 'painel', isProd: true }
  const dev = { baseDomain: 'localhost', panelSubdomain: 'painel', isProd: false }
  it('produção', () => {
    assert.deepEqual(resolveHost('painel.tapp.com.br', prod), { kind: 'panel' })
    assert.deepEqual(resolveHost('CafeCentral.tapp.com.br:443', prod), { kind: 'tenant', slug: 'cafecentral' })
    assert.deepEqual(resolveHost('tapp.com.br', prod), { kind: 'unknown' }) // o endereço puro é a landing page
    assert.deepEqual(resolveHost('www.tapp.com.br', prod), { kind: 'unknown' }) // reservado
    assert.deepEqual(resolveHost('a.b.tapp.com.br', prod), { kind: 'unknown' })
    assert.deepEqual(resolveHost('cafe.outrodominio.com', prod), { kind: 'unknown' })
    assert.deepEqual(resolveHost('cafe.tapp.com.br.evil.com', prod), { kind: 'unknown' })
    assert.deepEqual(resolveHost('127.0.0.1:3333', prod), { kind: 'unknown' })
    assert.deepEqual(resolveHost(undefined, prod), { kind: 'unknown' })
  })
  it('desenvolvimento', () => {
    assert.deepEqual(resolveHost('painel.localhost:5173', dev), { kind: 'panel' })
    assert.deepEqual(resolveHost('cafe-demo.localhost:5173', dev), { kind: 'tenant', slug: 'cafe-demo' })
    assert.deepEqual(resolveHost('localhost:5173', dev), { kind: 'panel' })
    assert.deepEqual(resolveHost('127.0.0.1:3333', dev), { kind: 'panel' })
  })
})

describe('datas', () => {
  it('"hoje" segue o calendário de São Paulo, não o do servidor (UTC)', () => {
    // 01:00 UTC de 26/11 ainda é 22:00 de 25/11 em São Paulo
    assert.equal(todayInSaoPaulo(new Date('2026-11-26T01:00:00Z')), '2026-11-25')
    assert.equal(todayInSaoPaulo(new Date('2026-11-26T12:00:00Z')), '2026-11-26')
  })
})

describe('limite de tentativas de login', () => {
  it('bloqueia na 5ª falha do mesmo usuário+IP e libera depois da janela', () => {
    const g = new LoginGuard()
    const t0 = 1_000_000
    for (let i = 0; i < 5; i++) {
      assert.equal(g.blockedFor('matt', '1.1.1.1', t0), 0)
      g.fail('matt', '1.1.1.1', t0)
    }
    assert.ok(g.blockedFor('matt', '1.1.1.1', t0) > 0)
    assert.equal(g.blockedFor('matt', '2.2.2.2', t0), 0) // outro IP não é afetado
    assert.equal(g.blockedFor('matt', '1.1.1.1', t0 + 16 * 60e3), 0)
  })
  it('sucesso zera o contador do par', () => {
    const g = new LoginGuard()
    for (let i = 0; i < 4; i++) g.fail('fit', '3.3.3.3')
    g.success('fit', '3.3.3.3')
    g.fail('fit', '3.3.3.3')
    assert.equal(g.blockedFor('fit', '3.3.3.3'), 0)
  })
  it('FailLimiter respeita o máximo', () => {
    const l = new FailLimiter(2, 1000)
    l.fail('a', 0)
    assert.equal(l.blockedFor('a', 0), 0)
    l.fail('a', 0)
    assert.ok(l.blockedFor('a', 0) > 0)
  })
})
