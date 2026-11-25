/**
 * Lê e confere as variáveis de ambiente ANTES de o servidor subir.
 * Só mostra os NOMES das variáveis com problema, nunca os valores (segredos não vão para o terminal).
 */
export type Config = {
  port: number
  isProd: boolean
  databaseUrl: string
  jwtSecret: string
  /** Domínio das empresas. Produção: "tapp.com.br". Desenvolvimento: "localhost". */
  baseDomain: string
  /** Subdomínio do painel da UPVO: painel.<baseDomain> */
  panelSubdomain: string
  /** Nome provisório da marca (ainda não decidimos TAPP ou TOCCA). Só aparece nas telas. */
  brand: string
  /** Quantos proxies existem na frente da API (nginx = 1). Define de onde sai o IP de quem acessa. */
  trustProxy: number
  sessionHours: number
}

const WEAK = new Set(['secret', 'changeme', 'change-me', 'senha', 'password', '123456', 'jwt_secret', 'your-secret', 'segredo'])

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const isProd = env.NODE_ENV === 'production'
  const errors: string[] = []
  const has = (k: string) => typeof env[k] === 'string' && env[k]!.trim() !== ''

  if (!has('DATABASE_URL')) errors.push('DATABASE_URL não está definido')
  if (!has('JWT_SECRET')) errors.push('JWT_SECRET não está definido (segredo para assinar a sessão)')
  else if (isProd) {
    const s = env.JWT_SECRET!.trim()
    if (s.length < 32 || WEAK.has(s.toLowerCase())) errors.push('JWT_SECRET fraco: use pelo menos 32 caracteres aleatórios')
  }
  if (isProd && !has('BASE_DOMAIN')) errors.push('BASE_DOMAIN não está definido (ex.: tapp.com.br)')
  if (isProd && env.BASE_DOMAIN === 'localhost') errors.push('BASE_DOMAIN não pode ser "localhost" em produção')

  if (errors.length) {
    throw new Error(`Configuração inválida. Corrija o .env:\n  - ${errors.join('\n  - ')}`)
  }

  return {
    port: Number(env.PORT ?? 3333),
    isProd,
    databaseUrl: env.DATABASE_URL!,
    jwtSecret: env.JWT_SECRET!.trim(),
    baseDomain: (env.BASE_DOMAIN ?? 'localhost').trim().toLowerCase(),
    panelSubdomain: (env.PANEL_SUBDOMAIN ?? 'painel').trim().toLowerCase(),
    brand: (env.PLATFORM_BRAND ?? 'UPVO').trim(),
    trustProxy: Number(env.TRUST_PROXY ?? (isProd ? 1 : 0)),
    sessionHours: Number(env.SESSION_HOURS ?? 8),
  }
}
