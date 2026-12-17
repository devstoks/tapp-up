/**
 * Lê e confere as variáveis de ambiente ANTES de o servidor subir.
 * Só mostra os NOMES das variáveis com problema, nunca os valores (segredos não vão para o terminal).
 */
import { createHmac } from 'node:crypto'
import { resolve } from 'node:path'
import { parseSecretsKey } from './lib/secrets.js'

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
  /**
   * "main" = servidor principal: tem o painel da UPVO e guarda o cadastro de todas as empresas (padrão).
   * "node" = servidor secundário: só atende as empresas que moram nele e pergunta ao principal se cada uma está ativa.
   */
  role: 'main' | 'node'
  /** Só no modo servidor: endereço do painel do servidor principal (ex.: https://painel.tapp.com.br). */
  controlUrl: string | null
  /** Só no modo servidor: a chave que o painel gerou para este servidor. */
  nodeToken: string | null
  /** Pasta (caminho absoluto) onde ficam as fotos das empresas deste servidor: <uploadDir>/<id da empresa>/<arquivo>. */
  uploadDir: string
  /** Chave (32 bytes) que criptografa segredos de terceiros guardados no banco (token do Mercado Pago). Sem ela, conectar o Mercado Pago fica indisponível. */
  secretsKey?: Buffer | null
  /**
   * "Pimenta" do PIN da equipe: o PIN (só 4 números = 10 mil combinações) é misturado a ela (HMAC-SHA256) antes do bcrypt. Sem ela, quem
   * vazasse o banco quebraria todos os PINs em segundos. Produção: obrigatória (32+ caracteres). Fora dela, se faltar, deriva do JWT_SECRET.
   * Trocar a pimenta invalida todos os PINs (cada pessoa precisa de um PIN novo); em migração entre servidores, use a MESMA nos dois.
   */
  pinPepper: string
  /**
   * Liga o MODO DEMONSTRAÇÃO no painel da UPVO (dados fictícios de 3 meses para mostrar o sistema a um cliente). Desligado por padrão:
   * só com ENABLE_DEMO_DATA=1 no .env. Para tirar o recurso do sistema por completo, veja docs/20-modo-demonstracao.md.
   */
  demoData?: boolean
  /** Duração da sessão aberta por PIN (um turno). Mais longa que a de senha de propósito: o bloqueio por inatividade é da tela. */
  pinSessionHours: number
  /**
   * Cloudflare R2 para os VÍDEOS dos pratos (o plano gratuito do Cloudflare não permite entregar vídeo que mora fora dele).
   * Vazio = os vídeos ficam no disco do servidor (bom para desenvolvimento). Ver docs/24-cloudflare-e-videos.md.
   */
  r2?: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicUrl: string; endpoint: string } | null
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
  if (isProd) {
    if (!has('PIN_PEPPER')) errors.push('PIN_PEPPER não está definido (segredo que protege os PINs da equipe; gere com: openssl rand -hex 32)')
    else if (env.PIN_PEPPER!.trim().length < 32 || WEAK.has(env.PIN_PEPPER!.trim().toLowerCase())) errors.push('PIN_PEPPER fraco: use pelo menos 32 caracteres aleatórios')
  }
  if (isProd && !has('BASE_DOMAIN')) errors.push('BASE_DOMAIN não está definido (ex.: tapp.com.br)')
  if (isProd && env.BASE_DOMAIN === 'localhost') errors.push('BASE_DOMAIN não pode ser "localhost" em produção')

  const role = (env.NODE_ROLE ?? 'main').trim().toLowerCase()
  if (role !== 'main' && role !== 'node') errors.push('NODE_ROLE deve ser "main" ou "node"')
  let controlUrl: string | null = null
  if (role === 'node') {
    if (!has('CONTROL_URL')) errors.push('CONTROL_URL não está definido (endereço do painel do servidor principal)')
    else {
      try {
        const u = new URL(env.CONTROL_URL!.trim())
        if (isProd && u.protocol !== 'https:') errors.push('CONTROL_URL deve começar com https:// em produção')
        controlUrl = u.origin
      } catch {
        errors.push('CONTROL_URL não é um endereço válido')
      }
    }
    if (!has('NODE_TOKEN')) errors.push('NODE_TOKEN não está definido (a chave gerada no painel, em Servidores)')
    else if (env.NODE_TOKEN!.trim().length < 32) errors.push('NODE_TOKEN parece incompleto (copie a chave inteira do painel)')
  }

  // Opcional: sem ela o servidor sobe normal, só não deixa conectar o Mercado Pago (não há onde guardar o token com segurança).
  let secretsKey: Buffer | null = null
  if (has('SECRETS_KEY')) {
    try {
      secretsKey = parseSecretsKey(env.SECRETS_KEY)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'SECRETS_KEY inválida')
    }
  }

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
    role: role === 'node' ? 'node' : 'main',
    controlUrl,
    nodeToken: role === 'node' ? env.NODE_TOKEN!.trim() : null,
    uploadDir: resolve(has('UPLOAD_DIR') ? env.UPLOAD_DIR!.trim() : './uploads'),
    secretsKey,
    pinPepper: has('PIN_PEPPER') ? env.PIN_PEPPER!.trim() : createHmac('sha256', env.JWT_SECRET!.trim()).update('upvo:pin-pepper:v1').digest('hex'),
    pinSessionHours: Number(env.PIN_SESSION_HOURS ?? 12),
    demoData: env.ENABLE_DEMO_DATA === '1',
    r2: has('R2_BUCKET') && has('R2_ACCESS_KEY_ID') && has('R2_SECRET_ACCESS_KEY') && has('R2_PUBLIC_URL') && (has('R2_ACCOUNT_ID') || has('R2_ENDPOINT'))
      ? {
        accountId: (env.R2_ACCOUNT_ID ?? '').trim(),
        accessKeyId: env.R2_ACCESS_KEY_ID!.trim(),
        secretAccessKey: env.R2_SECRET_ACCESS_KEY!.trim(),
        bucket: env.R2_BUCKET!.trim(),
        publicUrl: env.R2_PUBLIC_URL!.trim().replace(/\/+$/, ''),
        endpoint: has('R2_ENDPOINT') ? env.R2_ENDPOINT!.trim() : `https://${env.R2_ACCOUNT_ID!.trim()}.r2.cloudflarestorage.com`,
      }
      : null,
  }
}
