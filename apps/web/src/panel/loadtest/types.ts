/** Formatos que a API devolve em /platform/load-tests (ver apps/api/src/routes/loadTests.ts e shared/loadtest.ts). */
export type Faixa = [number, number]
export type Profile = 'dia-cheio' | 'constante' | 'pico' | 'ondas'
export type LoadConfig = {
  duracaoMin: number
  clientesPico: number
  perfil: Profile
  velocidade: number
  grupo: Faixa
  rede: 'misto' | 'wifi' | '4g'
  tempos: { olharCardapio: Faixa; entrePedidos: Faixa; ateAConta: Faixa; preparo: Faixa; levarAMesa: Faixa; atenderChamado: Faixa; caixa: Faixa }
  chances: { maisUmPedido: number; chamarGarcom: number; fidelidade: number; avaliar: number }
  maxPedidosPorPessoa: number
  protecao: { erroMaxPct: number; respostaMaxMs: number; atrasoMaxMs: number }
}
export type LoadMeta = {
  presets: { id: string; label: string; description: string; config: Partial<LoadConfig> }[]
  profiles: { id: Profile; curve: number[] }[]
  defaults: LoadConfig
}
export type TestableCompany = { id: string; name: string; slug: string; status: string; tables: number; products: number; sandbox: { id: string; slug: string; createdAt: string } | null }
export type RunStatus = 'RUNNING' | 'DONE' | 'STOPPED' | 'ABORTED' | 'FAILED'
export type RunRow = {
  id: string; status: RunStatus; config: LoadConfig; startedAt: string; endedAt: string | null; endReason: string | null
  company: { id: string; name: string } | null; sandboxSlug: string | null; by: string | null
  headline: { req: number; pctErro: number; errosGraves: number; p95Tipico: number | null; clientesPico: number; cpuPico: number | null } | null
}
export type Point = {
  t: number; clientes: number; alvo: number; chegadas: number; semMesa: number; req: number; erros: number; errosGraves: number
  p50: number; p95: number; max: number; pedidos: number; pagos: number; aoVivo: number
  cpu: number | null; cpuApi: number | null; memoria: number | null; memApiMb: number | null; atrasoP99: number | null; bancoMs: number | null; conexoesAoVivo: number
}
export type ActionStat = { acao: string; n: number; erros: number; p50: number; p95: number; p99: number; max: number; falhas: Record<string, number> }
export type Failure = { s: number; acao: string; metodo: string; rota: string; status: number; code: string | null; msg: string | null; titulo: string; porque: string; grave: boolean }
export type Marco = { s: number; texto: string; tipo: 'info' | 'atencao' | 'ruim' }
export type Totais = {
  pessoas: number; grupos: number; semMesa: number; visitasCompletas: number; pedidos: number; comandas: number; comandasPagas: number
  contaNaoFechou: number; chamados: number; fidelidade: number; avaliacoes: number; pagamentos: number; recebidoCentavos: number
  aoVivoAbertas: number; aoVivoFalhas: number; aoVivoQuedas: number; avisosRecebidos: number
  cozinhaViuP50: number | null; cozinhaViuP95: number | null; req: number; erros: number; errosGraves: number
}
export type Summary = {
  duracaoS: number; clientesPico: number; rpsPico: number; rpsMedio: number; req: number; erros: number; errosGraves: number; pctErro: number
  p95Tipico: number | null; p95Pior: number | null; cpuPico: number | null; memPico: number | null; atrasoPico: number | null; bancoPico: number | null
  totais: Totais | null; sobras: { pedidosParados: number | null; comandasAbertas: number | null } | null
  veredito: { tipo: 'ok' | 'atencao' | 'ruim'; texto: string }[]
  diagnostico: { titulo: string; porque: string; grave: boolean; total: number; acoes: string[] }[]
}
export type RunDetail = {
  id: string; status: RunStatus; config: LoadConfig; startedAt: string; endedAt: string | null; endReason: string | null
  company: { id: string; name: string; slug: string } | null
  sandbox: { id: string; slug: string; name: string; status: string } | null
  by: { handle: string; name: string } | null
  summary: Summary | null
  series: Point[]; actions: ActionStat[]; failures: Failure[]; timeline: Marco[]; totais: Totais | null
  live: boolean
  target: { host: string | null }
}
