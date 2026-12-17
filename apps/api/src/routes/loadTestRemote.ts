/**
 * Robô de carga rodando no computador de alguém (v30): o computador simula os celulares e os tablets e chama a API pela
 * internet, como um cliente de verdade; a VPS só atende e mede a si mesma. Ver docs/26-robo-no-computador.md.
 *
 *   POST /api/loadtest-remote/:id/connect   o computador se conecta (liga o relógio do teste) e recebe o que cada robô precisa
 *   POST /api/loadtest-remote/:id/ingest    a cada ~2 s: os números dos robôs { lotes: [{ i, msgs }] } → { parar }
 *
 * Sem login: quem prova que pode é a chave do teste (cabeçalho x-loadtest-key), criada ao ligar o teste no painel e mostrada
 * uma vez só. Só existe no servidor principal, no endereço do painel, e só enquanto aquele teste está rodando.
 * Fica antes do leitor de JSON geral (limite de 100 kb) porque um lote com os histogramas pode passar disso.
 */
import express, { Router } from 'express'
import { z } from 'zod'
import type { Ctx } from '../app.js'
import { HttpError, parse, uuidParam } from '../lib/errors.js'
import type { WorkerMsg } from '../lib/loadtest/worker.js'

const TIPOS = new Set(['janela', 'falha', 'marco', 'atividade', 'fim'])

export function loadTestRemoteRoutes(ctx: Ctx) {
  const r = Router()
  r.use(express.json({ limit: '8mb' }))
  r.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
  const chave = (req: express.Request) => {
    const k = req.get('x-loadtest-key')
    if (!k || k.length < 20 || k.length > 100) throw new HttpError(401, 'Falta a chave do teste.', 'NO_KEY')
    return k
  }

  r.post('/:id/connect', (req, res) => {
    res.json(ctx.loadTests.remoteConnect(uuidParam(req.params.id), chave(req)))
  })

  r.post('/:id/ingest', (req, res) => {
    const body = parse(z.object({
      lotes: z.array(z.object({ i: z.number().int().min(0).max(100), msgs: z.array(z.object({ t: z.string() }).passthrough()).max(20_000) })).max(100),
    }), req.body)
    const lotes = body.lotes.map((l) => ({ i: l.i, msgs: l.msgs.filter((m) => TIPOS.has(m.t)) as unknown as WorkerMsg[] }))
    res.json(ctx.loadTests.remoteIngest(uuidParam(req.params.id), chave(req), lotes))
  })

  return r
}
