/**
 * Catálogo da plataforma: permissões, papéis, recursos (flags) e regras de preço.
 * É a ÚNICA fonte de verdade: o painel (web) recebe isto pela API (/api/platform/meta) em vez de copiar listas.
 * Para lançar um recurso novo: 1) acrescente em FEATURE_CATALOG, 2) marque `ready: true` quando estiver pronto.
 */

// ───────────────────────── Permissões ─────────────────────────

export const PERMISSIONS = [
  { key: 'companies.read', label: 'Ver empresas' },
  { key: 'companies.write', label: 'Criar e editar dados das empresas' },
  { key: 'companies.status', label: 'Ativar, suspender e cancelar empresas' },
  { key: 'companies.access', label: 'Gerar o link de acesso do dono do restaurante (dá controle total do cardápio da empresa)' },
  { key: 'companies.export', label: 'Exportar todos os dados de uma empresa (arquivo para levar para outro lugar)' },
  { key: 'features.write', label: 'Ligar e desligar recursos (flags)' },
  { key: 'billing.read', label: 'Ver cobranças' },
  { key: 'billing.write', label: 'Gerar cobranças, dar baixa e mexer em preços' },
  { key: 'audit.read', label: 'Ver o log de atividades' },
  { key: 'audit.write', label: 'Registrar atualizações no log' },
  { key: 'servers.manage', label: 'Gerenciar servidores (cadastrar, trocar chave, mover empresas entre servidores)' },
  { key: 'team.manage', label: 'Gerenciar a equipe da UPVO (contas e acessos)' },
  { key: 'tests.run', label: 'Rodar o robô de testes de carga (numa cópia de teste da empresa)' },
] as const

export type Permission = (typeof PERMISSIONS)[number]['key']
export const ALL_PERMISSIONS: Permission[] = PERMISSIONS.map((p) => p.key)
export const isPermission = (k: unknown): k is Permission => ALL_PERMISSIONS.includes(k as Permission)

export type Role = 'OWNER' | 'MANAGER' | 'DEVELOPER' | 'SUPPORT' | 'FINANCE'

/** Modelos de acesso. Ao criar uma conta, a lista do papel é copiada para o usuário e pode ser ajustada depois. */
export const ROLE_PRESETS: Record<Role, { label: string; description: string; permissions: Permission[] }> = {
  OWNER: { label: 'Dono', description: 'Pode tudo, sempre. Não dá para restringir.', permissions: ALL_PERMISSIONS },
  MANAGER: {
    label: 'Gerente',
    description: 'Cuida das empresas, recursos e cobranças. Não mexe na equipe.',
    permissions: ['companies.read', 'companies.write', 'companies.status', 'features.write', 'billing.read', 'billing.write', 'audit.read', 'audit.write'],
  },
  DEVELOPER: {
    label: 'Desenvolvedor',
    description: 'Liga recursos e registra atualizações. Não vê nem altera cobranças.',
    permissions: ['companies.read', 'features.write', 'audit.read', 'audit.write'],
  },
  SUPPORT: { label: 'Suporte', description: 'Só consulta empresas e o log.', permissions: ['companies.read', 'audit.read'] },
  FINANCE: {
    label: 'Financeiro',
    description: 'Vê empresas e cuida das cobranças.',
    permissions: ['companies.read', 'billing.read', 'billing.write', 'audit.read'],
  },
}

export const ROLES = Object.keys(ROLE_PRESETS) as Role[]

/** OWNER sempre tem tudo; os demais valem só o que está na lista deles (e ignoramos chaves desconhecidas). */
export function effectivePermissions(user: { role: Role | string; permissions: string[] }): Permission[] {
  if (user.role === 'OWNER') return [...ALL_PERMISSIONS]
  return user.permissions.filter(isPermission)
}

// ───────────────────────── Recursos (flags) ─────────────────────────

export type FeatureDef = {
  key: string
  label: string
  description: string
  /** Preço de tabela por mês, em centavos. 0 = incluso no pacote base. null = ainda não definido. */
  priceCents: number | null
  /** true quando o recurso já existe no sistema. Ligar um recurso "não pronto" só registra a contratação. */
  ready: boolean
}

export const FEATURE_CATALOG: FeatureDef[] = [
  { key: 'waiter_bell', label: 'Sino do garçom', description: 'Botão "chamar garçom" na mesa e alerta nos tablets da equipe.', priceCents: 0, ready: true },
  { key: 'wifi', label: 'Wi-Fi na tela', description: 'Mostra o nome e a senha do Wi-Fi com botão de copiar.', priceCents: 0, ready: true },
  { key: 'reviews', label: 'Avaliações', description: 'Nota e comentário do cliente, com alerta para a gerência em nota baixa.', priceCents: 0, ready: true },
  { key: 'staff_panel', label: 'Painel do funcionário', description: 'Mesas, pedidos prontos e chamados nos tablets e celulares da equipe.', priceCents: 0, ready: true },
  { key: 'loyalty', label: 'Clube de fidelidade', description: 'Cartão de carimbos: o cliente cria o cartão no celular, cada comanda paga vale um carimbo e o atendente troca os carimbos por desconto. (Níveis, indicação e carteira do celular ainda não existem.)', priceCents: 22990, ready: true },
  { key: 'delivery', label: 'Delivery próprio', description: 'Pedidos para entrega com taxa por distância, cozinha e acompanhamento.', priceCents: 16990, ready: false },
  { key: 'ai', label: 'Pacote IA', description: '650 créditos por mês: respostas a avaliações, chat do cardápio, prato em 3D e vídeo.', priceCents: 10000, ready: false },
  { key: 'stock', label: 'Estoque', description: 'Ficha técnica por produto e baixa automática de estoque quando a cozinha começa a preparar. (Preço ainda não definido.)', priceCents: null, ready: true },
  { key: 'pos_on_terminal', label: 'Cobrar na própria maquininha', description: 'O sistema roda dentro de uma maquininha Android e cobra nela mesma (Ajustes → Maquininhas). Em breve.', priceCents: 0, ready: false },
  { key: 'pos_forward', label: 'Mandar a cobrança para outra maquininha', description: 'Quem está numa maquininha com o sistema manda a cobrança para outra maquininha da casa (Ajustes → Maquininhas). Em breve.', priceCents: 0, ready: false },
  { key: 'branches', label: 'Filiais', description: 'Visão do dono sobre todas as unidades da rede. (Preço ainda não definido.)', priceCents: null, ready: false },
]

export const FEATURE_KEYS = FEATURE_CATALOG.map((f) => f.key)
export const featureDef = (key: string): FeatureDef | undefined => FEATURE_CATALOG.find((f) => f.key === key)

// ───────────────────────── Empresas ─────────────────────────

/** Endereços que não podem virar empresa (já têm outro uso). */
export const RESERVED_SLUGS = new Set([
  'painel', 'admin', 'api', 'www', 'app', 'static', 'assets', 'mail', 'email', 'ftp', 'status', 'docs', 'suporte', 'ajuda',
  'login', 'cdn', 'dev', 'staging', 'test', 'teste', 'demo', 'landing', 'blog', 'upvo', 'tapp', 'tocca', 'localhost',
])

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/ // 3 a 40 caracteres

export function slugProblem(slug: string): string | null {
  if (!SLUG_RE.test(slug)) return 'Use de 3 a 40 letras minúsculas, números e hífen (sem começar nem terminar com hífen).'
  if (slug.includes('--')) return 'Não use dois hífens seguidos.'
  if (RESERVED_SLUGS.has(slug)) return 'Este endereço é reservado. Escolha outro.'
  return null
}

/** "Café da Praça!" → "cafe-da-praca" */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
}

// ───────────────────────── Preços ─────────────────────────

/** Implantação sugerida: 0–20 mesas R$ 690; 21–50 R$ 990; 51+ R$ 1.390. Contrato de 12 meses = metade; 6 meses = inteira. */
export function suggestSetupFeeCents(tables: number, contractMonths: number | null): number {
  const full = tables <= 20 ? 69000 : tables <= 50 ? 99000 : 139000
  return contractMonths === 12 ? Math.round(full / 2) : full
}

export type ChargeLine = { key: string; label: string; amountCents: number }

export type MonthlyBreakdown = {
  lines: ChargeLine[]
  totalCents: number
  /** Recursos ligados sem preço definido: ficam FORA do total e aparecem como aviso. */
  unpriced: string[]
}

/** Mensalidade = pacote base + cada recurso ligado (preço combinado com a empresa, senão o de tabela). */
export function monthlyBreakdown(
  company: { basePriceCents: number },
  features: { featureKey: string; enabled: boolean; priceCents: number | null }[],
): MonthlyBreakdown {
  const lines: ChargeLine[] = [{ key: 'base', label: 'Pacote base (página da mesa, cardápio e sino)', amountCents: company.basePriceCents }]
  const unpriced: string[] = []
  for (const f of features) {
    if (!f.enabled) continue
    const def = featureDef(f.featureKey)
    if (!def) continue
    const price = f.priceCents ?? def.priceCents
    if (price === null) unpriced.push(def.label)
    else if (price > 0) lines.push({ key: def.key, label: def.label, amountCents: price })
  }
  return { lines, totalCents: lines.reduce((s, l) => s + l.amountCents, 0), unpriced }
}

/** Vencimento de "2026-12" no dia combinado (1 a 28 para nunca cair em mês curto). */
export function dueDateFor(month: string, billingDay: number): string {
  const day = Math.min(Math.max(Math.trunc(billingDay), 1), 28)
  return `${month}-${String(day).padStart(2, '0')}`
}

/** Nome curto de um servidor (aparece em comandos e no log): minúsculas, números e hífen. */
export function serverSlugProblem(slug: string): string | null {
  if (!/^[a-z][a-z0-9-]{1,29}$/.test(slug)) return 'Use de 2 a 30 caracteres: letras minúsculas, números e hífen, começando por letra.'
  if (slug === 'principal') return 'O nome "principal" é reservado ao servidor principal.'
  return null
}

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

/** Data de hoje em São Paulo ("2026-11-25"). Vencimento é sempre medido pelo calendário daqui, não pelo do servidor. */
export function todayInSaoPaulo(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now)
}

// ───────────────────────── Endereço (host) ─────────────────────────

export type HostTarget = { kind: 'panel' } | { kind: 'tenant'; slug: string } | { kind: 'unknown' }

/**
 * Descobre, pelo endereço que o navegador digitou, se é o painel da UPVO ou o cardápio de uma empresa.
 *   painel.tapp.com.br     → painel
 *   cafecentral.tapp.com.br → empresa "cafecentral"
 *   painel.localhost / cafecentral.localhost → idem, para desenvolvimento
 * O endereço "puro" (tapp.com.br, localhost, IP) só abre o painel fora de produção; em produção ele é a landing page.
 */
export function resolveHost(
  hostHeader: string | undefined,
  opts: { baseDomain: string; panelSubdomain: string; isProd: boolean },
): HostTarget {
  const host = (hostHeader ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
  if (!host) return { kind: 'unknown' }
  const base = opts.baseDomain.toLowerCase()

  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')
  if (host === base || isIp) return opts.isProd ? { kind: 'unknown' } : { kind: 'panel' }

  if (!host.endsWith(`.${base}`)) return { kind: 'unknown' }
  const sub = host.slice(0, -(base.length + 1))
  if (sub.includes('.')) return { kind: 'unknown' } // só um nível: a.b.tapp.com.br não vale
  if (sub === opts.panelSubdomain) return { kind: 'panel' }
  if (slugProblem(sub)) return { kind: 'unknown' }
  return { kind: 'tenant', slug: sub }
}
