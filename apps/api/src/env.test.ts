import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { loadConfig } from './env.js'

const base = { DATABASE_URL: 'postgresql://x:y@localhost/z', JWT_SECRET: 'a'.repeat(40), BASE_DOMAIN: 'exemplo.com.br', NODE_ENV: 'production', PIN_PEPPER: 'p'.repeat(40) }

describe('configuração do servidor (env)', () => {
  it('padrão é o servidor principal, sem chave nem endereço central', () => {
    const c = loadConfig({ ...base })
    assert.equal(c.role, 'main')
    assert.equal(c.controlUrl, null)
    assert.equal(c.nodeToken, null)
  })

  it('modo servidor exige o endereço do principal (https em produção) e a chave', () => {
    assert.throws(() => loadConfig({ ...base, NODE_ROLE: 'node' }), /CONTROL_URL[\s\S]*NODE_TOKEN/)
    assert.throws(() => loadConfig({ ...base, NODE_ROLE: 'node', CONTROL_URL: 'http://painel.exemplo.com.br', NODE_TOKEN: 'x'.repeat(40) }), /https/)
    assert.throws(() => loadConfig({ ...base, NODE_ROLE: 'node', CONTROL_URL: 'https://painel.exemplo.com.br', NODE_TOKEN: 'curta' }), /incompleto/)
    const ok = loadConfig({ ...base, NODE_ROLE: 'node', CONTROL_URL: 'https://painel.exemplo.com.br/', NODE_TOKEN: ` ${'t'.repeat(40)} ` })
    assert.equal(ok.role, 'node')
    assert.equal(ok.controlUrl, 'https://painel.exemplo.com.br')
    assert.equal(ok.nodeToken, 't'.repeat(40))
  })

  it('em desenvolvimento aceita http para testar localmente; papel inválido é recusado', () => {
    const dev = loadConfig({ ...base, NODE_ENV: 'development', NODE_ROLE: 'node', CONTROL_URL: 'http://painel.localhost:3333', NODE_TOKEN: 'k'.repeat(40) })
    assert.equal(dev.controlUrl, 'http://painel.localhost:3333')
    assert.throws(() => loadConfig({ ...base, NODE_ROLE: 'filial' }), /NODE_ROLE/)
  })
})
