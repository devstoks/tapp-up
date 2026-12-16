/**
 * Testes de carga — o que o painel configura e o que o robô entende.
 * É a ÚNICA fonte de verdade: o painel recebe os modelos prontos (presets), as curvas de movimento e as explicações
 * de erro pela API (GET /api/platform/load-tests/meta), em vez de copiar listas.
 */
import { z } from 'zod'

// ───────────────────────── Configuração ─────────────────────────

const faixa = (min: number, max: number, padrao: [number, number]) =>
  z.tuple([z.number().min(min).max(max), z.number().min(min).max(max)])
    .refine(([a, b]) => a <= b, 'O mínimo precisa ser menor ou igual ao máximo.')
    .default(padrao)
const chance = (padrao: number) => z.number().min(0).max(1).default(padrao)

export const PROFILES = ['dia-cheio', 'constante', 'pico', 'ondas'] as const
export type Profile = (typeof PROFILES)[number]
export const NETWORKS = ['misto', 'wifi', '4g'] as const

export const loadTestConfigSchema = z.object({
  /** Quanto tempo o teste dura de verdade (relógio). */
  duracaoMin: z.number().min(0.25, 'O teste precisa ter pelo menos 15 segundos.').max(120, 'No máximo 2 horas.'),
  /** Quantas pessoas no máximo ao mesmo tempo dentro da casa. */
  clientesPico: z.number().int().min(1).max(400, 'No máximo 400 clientes ao mesmo tempo.'),
  /** Como o movimento varia durante o teste. */
  perfil: z.enum(PROFILES).default('dia-cheio'),
  /**
   * Acelerar o relógio do restaurante: 1 = tempo real; 6 = uma hora de restaurante cabe em 10 minutos de teste.
   * Os tempos abaixo são do RESTAURANTE (minutos de verdade lá dentro); o robô divide pela aceleração.
   */
  velocidade: z.number().min(1).max(60).default(1),
  /** Tamanho dos grupos que chegam juntos (cada pessoa com o seu celular). */
  grupo: faixa(1, 10, [1, 4]),
  /** Rede dos clientes: "wifi" = todos no Wi-Fi da casa (o mesmo endereço de internet); "4g" = cada um no seu; "misto" = 60% Wi-Fi. */
  rede: z.enum(NETWORKS).default('misto'),
  /** Tempos do restaurante, em MINUTOS (sorteados entre o mínimo e o máximo a cada vez). */
  tempos: z.object({
    olharCardapio: faixa(0, 60, [1, 4]), // sentou → primeiro pedido
    entrePedidos: faixa(0, 120, [4, 15]), // entre um pedido e o próximo
    ateAConta: faixa(0, 120, [3, 12]), // último pedido → pedir a conta
    preparo: faixa(0, 120, [4, 15]), // cozinha: recebeu → pronto
    levarAMesa: faixa(0, 30, [0.3, 2]), // pronto → entregue
    atenderChamado: faixa(0, 30, [0.3, 2]), // chamou o garçom → atendido
    caixa: faixa(0, 30, [0.5, 3]), // pediu a conta → pago
  }).prefault({}),
  /** Chances de cada coisa acontecer numa visita (0 a 1). */
  chances: z.object({
    maisUmPedido: chance(0.55), // depois de cada pedido, chance de pedir de novo
    chamarGarcom: chance(0.35),
    fidelidade: chance(0.3),
    avaliar: chance(0.5),
  }).prefault({}),
  maxPedidosPorPessoa: z.number().int().min(1).max(10).default(4),
  /** Proteção: o teste para sozinho se o servidor começar a sofrer (para não atrapalhar as outras empresas). */
  protecao: z.object({
    erroMaxPct: z.number().min(1).max(100).default(20), // % de erros nos últimos 30 s
    respostaMaxMs: z.number().min(200).max(60_000).default(4000), // p95 por 3 janelas seguidas
    atrasoMaxMs: z.number().min(50).max(10_000).default(800), // atraso do servidor (event loop) por 3 janelas seguidas
  }).prefault({}),
})
export type LoadTestConfig = z.infer<typeof loadTestConfigSchema>

/** Modelos prontos (o painel mostra como botões). */
export const PRESETS: { id: string; label: string; description: string; config: Partial<LoadTestConfig> }[] = [
  {
    id: 'rapido', label: 'Teste rápido', description: '2 minutos, 15 clientes, relógio 10x mais rápido. Para ver se está tudo funcionando.',
    config: { duracaoMin: 2, clientesPico: 15, perfil: 'constante', velocidade: 10 },
  },
  {
    id: 'normal', label: 'Movimento normal', description: '10 minutos com o movimento de um dia comum: a casa vai enchendo e esvaziando devagar.',
    config: { duracaoMin: 10, clientesPico: 25, perfil: 'pico', velocidade: 6 },
  },
  {
    id: 'dia-cheio', label: 'Dia cheio', description: '10 minutos que valem 1 hora de casa cheia: dois picos (almoço e noite), chegadas em ordem aleatória.',
    config: { duracaoMin: 10, clientesPico: 50, perfil: 'dia-cheio', velocidade: 6 },
  },
  {
    id: 'sexta', label: 'Sexta lotada', description: '15 minutos de ondas imprevisíveis: grupos grandes chegando em rajadas, todo mundo no Wi-Fi da casa.',
    config: { duracaoMin: 15, clientesPico: 80, perfil: 'ondas', velocidade: 6, grupo: [2, 6], rede: 'wifi' },
  },
  {
    id: 'tempo-real', label: 'Tempo real', description: '30 minutos no relógio de verdade, sem acelerar: o mais parecido com um turno real.',
    config: { duracaoMin: 30, clientesPico: 50, perfil: 'dia-cheio', velocidade: 1 },
  },
]

// ───────────────────────── Curvas de movimento ─────────────────────────

const sino = (x: number, centro: number, largura: number) => Math.exp(-((x - centro) ** 2) / (2 * largura ** 2))

/** Gerador de números "aleatórios" com semente (as ondas de um teste podem ser refeitas igualzinho). */
export function sorteador(semente: number) {
  let s = semente >>> 0 || 1
  return () => {
    s ^= s << 13; s >>>= 0
    s ^= s >>> 17
    s ^= s << 5; s >>>= 0
    return s / 4294967296
  }
}

/**
 * Lotação desejada (0 a 1) no ponto `x` do teste (0 = início, 1 = fim).
 * Multiplicada pelo número máximo de clientes, vira "quantas pessoas a casa deveria ter agora".
 */
export function curva(perfil: Profile, semente: number): (x: number) => number {
  switch (perfil) {
    case 'constante':
      return (x) => Math.min(1, x / 0.08) // enche rápido e fica cheio
    case 'pico':
      return (x) => 0.12 + 0.88 * sino(x, 0.5, 0.2)
    case 'dia-cheio':
      return (x) => Math.min(1, 0.2 + 0.85 * Math.max(sino(x, 0.3, 0.11), sino(x, 0.74, 0.12)))
    case 'ondas': {
      const r = sorteador(semente)
      const ondas = Array.from({ length: 5 + Math.floor(r() * 3) }, () => ({ c: 0.05 + r() * 0.9, l: 0.03 + r() * 0.06, a: 0.45 + r() * 0.55 }))
      return (x) => Math.min(1, 0.18 + ondas.reduce((m, o) => Math.max(m, o.a * sino(x, o.c, o.l)), 0))
    }
  }
}

/** Pontos para desenhar a curva no painel (prévia). */
export const curvaPreview = (perfil: Profile, semente = 7, pontos = 60) => {
  const f = curva(perfil, semente)
  return Array.from({ length: pontos + 1 }, (_, i) => Math.round(f(i / pontos) * 100) / 100)
}

// ───────────────────────── Por que falhou ─────────────────────────

/** Explicação em português para cada tipo de falha (o painel mostra junto da falha). */
export function explicarFalha(status: number, code: string | null): { titulo: string; porque: string; grave: boolean } {
  if (status === 0) {
    if (code === 'TEMPO_ESGOTADO') return { titulo: 'Sem resposta a tempo', porque: 'O servidor demorou mais de 30 s para responder. Sinal de sobrecarga: processador no limite, banco lento ou fila de requisições.', grave: true }
    if (code === 'ECONNREFUSED') return { titulo: 'Conexão recusada', porque: 'O servidor não aceitou a conexão: a API pode ter caído ou reiniciado.', grave: true }
    return { titulo: 'Conexão caiu', porque: `A conexão foi cortada no meio (${code ?? 'erro de rede'}). Costuma acontecer quando o servidor está sobrecarregado ou reiniciou.`, grave: true }
  }
  if (status >= 500) return { titulo: 'Erro dentro do servidor', porque: 'A API quebrou ao atender (erro 5xx). É defeito do sistema ou do banco: veja o log do servidor no horário da falha.', grave: true }
  if (status === 429) return { titulo: 'Proteção anti-abuso', porque: 'Um limite de tentativas barrou a pessoa (ex.: muitas entradas do mesmo Wi-Fi, chamar o garçom várias vezes). Se acontece com movimento normal, o limite está apertado para casa cheia.', grave: false }
  if (status === 401) return { titulo: 'Sessão expirada', porque: 'O acesso da equipe ou do aparelho venceu no meio do teste.', grave: false }
  if (status === 403) return { titulo: 'Sem permissão', porque: 'O cargo usado não pode fazer esta ação (ver Equipe e acessos da empresa).', grave: false }
  if (status === 404) return { titulo: 'Não encontrado', porque: 'O item sumiu antes da ação (ex.: pedido cancelado, mesa desativada) ou o endereço está errado.', grave: false }
  if (status === 409) return { titulo: 'Conflito de regra', porque: `O sistema recusou por uma regra do negócio${code ? ` (${code})` : ''}: ex.: a comanda já fechou, a conta já foi pedida. Em poucas quantidades é normal (duas pessoas tocando ao mesmo tempo).`, grave: false }
  if (status === 400) return { titulo: 'Dados recusados', porque: `O sistema não aceitou o que foi enviado${code ? ` (${code})` : ''}. Costuma ser produto com escolha obrigatória diferente do esperado, ou um campo inválido.`, grave: false }
  return { titulo: `Resposta ${status}`, porque: 'Resposta inesperada do servidor.', grave: false }
}

// ───────────────────────── O que vai no gráfico ─────────────────────────

/** Um ponto da série (janela de 5 s). */
export type SeriesPoint = {
  /** segundos desde o início */
  t: number
  /** pessoas dentro da casa / lotação desejada pela curva */
  clientes: number
  alvo: number
  /** chegadas de pessoas nesta janela; pessoas que foram embora sem mesa */
  chegadas: number
  semMesa: number
  req: number
  erros: number
  errosGraves: number
  p50: number
  p95: number
  max: number
  pedidos: number
  pagos: number
  aoVivo: number
  /** servidor */
  cpu: number | null // % da máquina toda
  cpuApi: number | null // % de um núcleo usado pela API (inclui o robô)
  memoria: number | null // % da máquina toda
  memApiMb: number | null
  atrasoP99: number | null // ms (event loop da API)
  bancoMs: number | null
  conexoesAoVivo: number // telas ao vivo abertas no servidor (todas as empresas)
}
