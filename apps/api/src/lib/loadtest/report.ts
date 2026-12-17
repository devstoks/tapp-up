/**
 * Relatório de um teste de carga em Markdown, feito para colar num agente de IA (ChatGPT, Claude, Gemini...) e pedir
 * uma análise. Leva o contexto do sistema, a máquina onde rodou, a configuração, o resultado de cada empresa, os
 * gráficos em forma de tabela (resumidos), as ações, as falhas agrupadas e a linha do tempo, e termina com um pedido
 * de análise pronto. Nada de senha, token ou dado de cliente real: só números da cópia de teste.
 */
import type { SeriesPoint } from '../../shared/loadtest.js'
import type { ServerInfo } from './machine.js'

type Run = {
  id: string; status: string; startedAt: Date; endedAt: Date | null; endReason: string | null
  config: unknown; summary: unknown; series: unknown; actions: unknown; failures: unknown; timeline: unknown
  targets: unknown; server: unknown
  source?: { name: string; slug: string } | null; sandbox?: { slug: string } | null
}

const STATUS: Record<string, string> = { RUNNING: 'rodando', DONE: 'concluído', STOPPED: 'parado à mão', ABORTED: 'parado pela proteção', FAILED: 'falhou' }
const n = (v: unknown, suf = '') => (v == null || v === '' ? '—' : `${typeof v === 'number' ? v.toLocaleString('pt-BR') : String(v)}${suf}`)
const esc = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
const tempo = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const tabela = (cab: string[], linhas: (string | number | null | undefined)[][]) =>
  [`| ${cab.join(' | ')} |`, `|${cab.map(() => '---').join('|')}|`, ...linhas.map((l) => `| ${l.map((c) => esc(c ?? '—')).join(' | ')} |`)].join('\n')

/** Junta os pontos de 5 s em no máximo `max` linhas: somas para contagens, máximo para picos. */
function resumirSerie(s: SeriesPoint[], max = 48) {
  if (!s.length) return []
  const k = Math.max(1, Math.ceil(s.length / max))
  const out: { t0: number; t1: number; clientes: number; rps: number; erros: number; graves: number; p95: number; cpu: number | null; mem: number | null; carga: number | null; atraso: number | null; banco: number | null; conexoes: number | null; aoVivo: number }[] = []
  for (let i = 0; i < s.length; i += k) {
    const g = s.slice(i, i + k)
    const mx = (f: (x: SeriesPoint) => number | null | undefined) => { const v = g.map(f).filter((x): x is number => typeof x === 'number'); return v.length ? Math.max(...v) : null }
    const prev = i > 0 ? s[i - 1]!.t : 0
    const seg = Math.max(1, g.at(-1)!.t - prev)
    out.push({
      t0: prev, t1: g.at(-1)!.t, clientes: mx((x) => x.clientes) ?? 0, rps: Math.round((g.reduce((a, x) => a + x.req, 0) / seg) * 10) / 10,
      erros: g.reduce((a, x) => a + x.erros, 0), graves: g.reduce((a, x) => a + x.errosGraves, 0), p95: mx((x) => x.p95) ?? 0,
      cpu: mx((x) => x.cpu), mem: mx((x) => x.memoria), carga: mx((x) => x.carga), atraso: mx((x) => x.atrasoP99), banco: mx((x) => x.bancoMs), conexoes: mx((x) => x.bancoConexoes), aoVivo: mx((x) => x.conexoesAoVivo) ?? 0,
    })
  }
  return out
}

export function buildReport(run: Run): string {
  const cfg = (run.config ?? {}) as Record<string, any>
  const sum = (run.summary ?? {}) as Record<string, any>
  const series = (Array.isArray(run.series) ? run.series : []) as SeriesPoint[]
  const actions = (Array.isArray(run.actions) ? run.actions : []) as { acao: string; n: number; erros: number; p50: number; p95: number; p99: number; max: number }[]
  const failures = (Array.isArray(run.failures) ? run.failures : []) as { s: number; acao: string; metodo: string; rota: string; status: number; code: string | null; msg: string | null; titulo: string; empresa?: string }[]
  const timeline = (Array.isArray(run.timeline) ? run.timeline : []) as { s: number; texto: string; tipo: string; empresa?: string }[]
  const srv = run.server as ServerInfo | null
  const empresas = (Array.isArray(sum.porEmpresa) ? sum.porEmpresa : []) as Record<string, any>[]
  const t = (sum.totais ?? {}) as Record<string, any>
  const L: string[] = []

  L.push(`# Relatório de teste de carga — Tapp Up`)
  L.push('')
  L.push(`Teste \`${run.id}\` · ${STATUS[run.status] ?? run.status} · início ${run.startedAt.toISOString()}${run.endedAt ? ` · fim ${run.endedAt.toISOString()}` : ''} · duração medida ${tempo(sum.duracaoS ?? series.at(-1)?.t ?? 0)}`)
  if (run.endReason) L.push(`\nMotivo do fim: ${run.endReason}`)
  L.push('')

  L.push('## Contexto do sistema')
  L.push(`- **Tapp Up**: SaaS multiempresa de cardápio digital por mesa (QR/NFC) para restaurantes, bares e cafeterias. O cliente lê a plaquinha da mesa no celular, entra na comanda da mesa (com as outras pessoas do grupo), faz pedidos, chama o garçom, pede a conta e avalia. A equipe usa tablets: cozinha (recebido → preparando → pronto), garçom (entregar, atender chamados) e caixa (enviar à cozinha quando o pedido passa pelo balcão, cobrar, fechar a comanda).`)
  L.push(`- **Arquitetura**: monorepo; API Node 22 + Express 5 + Prisma 7 + PostgreSQL 16, um processo Node por servidor; front React 19 + Vite. Cada empresa é um subdomínio (\`<empresa>.${srv?.dominio ?? 'dominio'}\`). Tempo real por Server-Sent Events (uma conexão aberta por celular na mesa e por tablet da equipe). Docker Compose atrás de um proxy reverso com HTTPS.`)
  L.push(`- **Como o teste funciona**: para cada empresa escolhida o sistema cria uma *cópia de teste* (mesmo cardápio, fotos, mesas e ajustes; a empresa real nunca é tocada). Um robô por empresa roda numa *worker thread* dentro da própria API e chama a API pelo endereço local (\`127.0.0.1\`) com o nome da cópia no cabeçalho Host — portanto mede o servidor inteiro (API + banco), mas **não** mede a internet nem o proxy/TLS. Chegadas seguem uma curva de movimento com sorteio de Poisson; cada pessoa tem seu "celular" com conexão ao vivo; a equipe tem os 3 tablets ao vivo, que caem e reconectam de tempos em tempos.`)
  L.push(`- **Proteção**: o teste para sozinho se o erro passar de ${n(cfg.protecao?.erroMaxPct, '%')} em 30 s, se o p95 passar de ${n(cfg.protecao?.respostaMaxMs, ' ms')} por 15 s, se o event loop atrasar mais de ${n(cfg.protecao?.atrasoMaxMs, ' ms')} por 15 s ou se a memória chegar a 92%.`)
  L.push('')

  L.push('## Máquina onde o teste rodou')
  if (srv) {
    L.push(tabela(['Item', 'Valor'], [
      ['Nome da máquina', srv.hostname], ['Ambiente', srv.ambiente], ['Domínio / painel', `${srv.dominio} / ${srv.painel}`],
      ['Papel', `servidor ${srv.papel}${srv.servidor ? ` (${srv.servidor.nome})` : ''}`], ['Dentro de container', srv.container ? 'sim (Docker)' : 'não'],
      ['Sistema', srv.sistema], ['Processador', `${srv.processador.modelo} — ${srv.processador.nucleos} núcleos`],
      ['Memória total', `${Math.round((srv.memoriaTotalMb / 1024) * 10) / 10} GB`], ['Disco', srv.disco ? `${srv.disco.usadoGb} de ${srv.disco.totalGb} GB usados` : '—'],
      ['Node', srv.node], ['Versão do Tapp Up', srv.versao],
      ['PostgreSQL', `${srv.banco.versao ?? '—'} · banco com ${n(srv.banco.tamanhoMb, ' MB')} · máximo de ${n(srv.banco.maxConexoes)} conexões`],
    ]))
    if (srv.ambiente !== 'produção') L.push('\n> Atenção: este teste rodou num ambiente de **desenvolvimento** (provavelmente o computador do desenvolvedor), não na VPS de produção.')
  } else L.push('Teste antigo: a máquina não foi registrada.')
  L.push('')

  L.push('## Configuração')
  L.push(tabela(['Item', 'Valor'], [
    ['Duração', `${n(cfg.duracaoMin)} min de relógio`], ['Aceleração', `${n(cfg.velocidade)}× (1 = tempo real; 6 = uma hora de restaurante em 10 min)`],
    ['Curva de movimento', cfg.perfil], ['Clientes no pico (padrão por empresa)', cfg.clientesPico], ['Tamanho dos grupos', cfg.grupo?.join(' a ')], ['Rede dos clientes', cfg.rede],
    ['Pedidos por pessoa (máx.)', cfg.maxPedidosPorPessoa],
    ['Tempos (min de restaurante)', cfg.tempos ? Object.entries(cfg.tempos).map(([k, v]) => `${k} ${(v as number[]).join('–')}`).join('; ') : '—'],
    ['Chances', cfg.chances ? Object.entries(cfg.chances).map(([k, v]) => `${k} ${Math.round((v as number) * 100)}%`).join('; ') : '—'],
  ]))
  L.push('')

  L.push('## Resultado geral')
  L.push(tabela(['Medida', 'Valor'], [
    ['Requisições', n(sum.req)], ['Por segundo (média / pico)', `${n(sum.rpsMedio)} / ${n(sum.rpsPico)}`], ['Erros', `${n(sum.erros)} (${n(sum.pctErro, '%')})`],
    ['Erros graves (5xx / conexão caída)', n(sum.errosGraves)], ['p95 típico / pior janela', `${n(sum.p95Tipico, ' ms')} / ${n(sum.p95Pior, ' ms')}`],
    ['Clientes ao mesmo tempo (pico, somando empresas)', n(sum.clientesPico)], ['Processador da máquina (pico)', n(sum.cpuPico, '%')], ['Carga média 1 min ÷ núcleos (pico)', n(sum.cargaPico, '%')],
    ['Memória da máquina (pico)', n(sum.memPico, '%')], ['Atraso do event loop p99 (pico)', n(sum.atrasoPico, ' ms')], ['Consulta simples no banco (pico)', n(sum.bancoPico, ' ms')],
    ['Conexões no banco (pico)', n(sum.bancoConexoesPico)], ['Telas ao vivo abertas no servidor (pico)', n(sum.aoVivoPico)],
    ['Pessoas / grupos / sem mesa', `${n(t.pessoas)} / ${n(t.grupos)} / ${n(t.semMesa)}`], ['Pedidos / comandas pagas / conta não fechou', `${n(t.pedidos)} / ${n(t.comandasPagas)} / ${n(t.contaNaoFechou)}`],
    ['Cozinha viu o pedido (p50 / p95)', `${n(t.cozinhaViuP50, ' ms')} / ${n(t.cozinhaViuP95, ' ms')}`], ['Conexões ao vivo abertas / falhas / quedas simuladas', `${n(t.aoVivoAbertas)} / ${n(t.aoVivoFalhas)} / ${n(t.aoVivoQuedas)}`],
    ['Avisos ao vivo recebidos (tablets + celulares)', n(t.avisosRecebidos)],
    ['Avisos nos celulares / já com o estado da mesa', t.avisosCelular != null ? `${n(t.avisosCelular)} / ${n(t.estadosRecebidos)}` : n(t.estadosRecebidos)],
  ]))
  if (Array.isArray(sum.veredito) && sum.veredito.length) {
    L.push('\nVeredito automático do sistema:')
    for (const v of sum.veredito as { tipo: string; texto: string }[]) L.push(`- [${v.tipo === 'ok' ? 'ok' : v.tipo === 'atencao' ? 'atenção' : 'ruim'}] ${v.texto}`)
  }
  L.push('')

  L.push('## Cada empresa')
  if (empresas.length) {
    L.push(tabela(['Empresa', 'Mesas', 'Clientes no pico', 'Requisições', 'Erros', 'Graves', 'p50', 'p95', 'p99', 'Pedidos', 'Pagas', 'Sem mesa', 'Cozinha viu p95', 'Travado no fim'],
      empresas.map((e) => [e.nome, e.mesas, e.clientesPico, e.req, `${e.erros} (${e.pctErro}%)`, e.errosGraves, `${e.p50} ms`, `${e.p95} ms`, `${e.p99} ms`, e.pedidos, e.comandasPagas, e.semMesa, e.cozinhaViuP95 != null ? `${e.cozinhaViuP95} ms` : '—',
        e.sobras ? `${e.sobras.pedidosParados ?? '—'} pedidos, ${e.sobras.comandasAbertas ?? '—'} comandas` : '—'])))
  } else L.push(`Uma empresa: ${run.source?.name ?? '—'} (cópia ${run.sandbox?.slug ?? '—'}).`)
  L.push('')

  L.push('## Linha do tempo (pontos de 5 s resumidos)')
  const rs = resumirSerie(series)
  if (rs.length) {
    L.push('Contagens são somadas no trecho; o resto é o pior valor do trecho. cpu/mem/carga = máquina inteira.')
    L.push(tabela(['Trecho', 'Clientes', 'Req/s', 'Erros', 'Graves', 'p95 ms', 'CPU %', 'Mem %', 'Carga %', 'Event loop ms', 'Banco ms', 'Conexões banco', 'Telas ao vivo'],
      rs.map((r) => [`${tempo(r.t0)}–${tempo(r.t1)}`, r.clientes, r.rps, r.erros, r.graves, r.p95, r.cpu, r.mem, r.carga, r.atraso, r.banco, r.conexoes, r.aoVivo])))
  } else L.push('Sem pontos medidos.')
  L.push('')

  L.push('## Cada ação')
  if (actions.length) {
    L.push(tabela(['Ação', 'Vezes', 'Erros', 'p50 ms', 'p95 ms', 'p99 ms', 'Máx ms'], [...actions].sort((a, b) => b.n - a.n).map((a) => [a.acao, a.n, a.erros, a.p50, a.p95, a.p99, a.max])))
  } else L.push('Nenhuma ação registrada.')
  L.push('')

  L.push('## Falhas')
  if (Array.isArray(sum.diagnostico) && sum.diagnostico.length) {
    L.push('Agrupadas por tipo, com a explicação do sistema:')
    for (const d of sum.diagnostico as { titulo: string; porque: string; grave: boolean; total: number; acoes: string[] }[]) L.push(`- **${d.titulo}** — ${d.total}× ${d.grave ? '(GRAVE) ' : ''}em: ${d.acoes.join(', ')}. ${d.porque}`)
  } else L.push('Nenhuma falha.')
  if (failures.length) {
    // um exemplo de cada tipo (ação + status + código), para não repetir 300 linhas iguais
    const vistos = new Map<string, { f: (typeof failures)[number]; n: number }>()
    for (const f of failures) { const k = `${f.empresa ?? ''}|${f.acao}|${f.status}|${f.code ?? ''}`; const v = vistos.get(k); if (v) v.n++; else vistos.set(k, { f, n: 1 }) }
    L.push('\nExemplos (um por tipo):')
    L.push(tabela(['Quando', 'Empresa', 'Ação', 'Chamada', 'Status', 'Código', 'Mensagem', 'Vezes na amostra'],
      [...vistos.values()].slice(0, 40).map(({ f, n: q }) => [tempo(f.s), f.empresa ?? '—', f.acao, `${f.metodo} ${f.rota}`, f.status || 'rede', f.code ?? '—', f.msg ?? f.titulo, q])))
  }
  L.push('')

  L.push('## Momentos marcantes')
  for (const m of timeline.slice(0, 80)) L.push(`- ${tempo(m.s)} ${m.tipo === 'ruim' ? '[ruim] ' : m.tipo === 'atencao' ? '[atenção] ' : ''}${m.empresa ? `(${m.empresa}) ` : ''}${m.texto}`)
  L.push('')

  L.push('## Pedido de análise')
  L.push(`Você é um engenheiro de performance e confiabilidade. Analise o teste acima e responda em português, direto ao ponto:
1. O servidor aguentou? Qual o primeiro gargalo a aparecer (processador, memória, banco, event loop do Node, conexões ao vivo) e em que momento/carga?
2. Estime quantos clientes simultâneos (somando as empresas) esta máquina aguenta com p95 abaixo de 500 ms e erro abaixo de 1%, e quantas empresas do tamanho das testadas cabem nela. Diga quanta confiança você tem e o que falta medir.
3. As falhas: quais são problemas reais do sistema e quais são efeito da simulação (ex.: casa lotada, conta pedida duas vezes)? Para as reais, qual a causa provável e a correção?
4. As ações mais lentas: o que pode estar deixando cada uma lenta (consultas no banco, índices, payload grande, Server-Sent Events) e o que otimizar primeiro.
5. O que mudar na infraestrutura (tamanho da VPS, pool de conexões do Prisma/Postgres, limites, réplicas) e a partir de quantos clientes.
6. Quais testes rodar em seguida para confirmar (mais clientes, mais empresas, tempo real sem aceleração, rede 4G/Wi-Fi).
Lembre que o robô chama a API pelo endereço local: a latência da internet e do proxy HTTPS não está incluída.`)
  L.push('')
  return L.join('\n')
}
