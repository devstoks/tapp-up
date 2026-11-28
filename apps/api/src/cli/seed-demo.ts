/**
 * Cria uma empresa de DEMONSTRAÇÃO já com cardápio, opções, mesas e Wi-Fi, para você testar sem digitar tudo.
 *
 *   1) A API precisa estar rodando (npm run dev em apps/api) e você precisa de uma conta da UPVO (npm run user:create).
 *   2) npm run seed:demo -- --handle matt
 *      (pede a senha da sua conta da UPVO; ou use --password / a variável UPVO_PASSWORD)
 *
 * Opcional: --slug cafe-demo --name "Café Demo" --web-port 5173
 *
 * Como funciona: o script usa as MESMAS rotas que o painel usa (entra como você, cria a empresa, liga os recursos,
 * gera o link de primeiro acesso, ativa a conta do dono e cadastra o cardápio). Por isso, se algo estiver errado
 * no sistema, o script também mostra o erro — ele serve de teste. Só roda em desenvolvimento (BASE_DOMAIN=localhost).
 */
import 'dotenv/config'
import http from 'node:http'
import readline from 'node:readline'
import { loadConfig } from '../env.js'
import { parseArgs } from './args.js'

const { flags } = parseArgs(process.argv.slice(2))
let cfg: ReturnType<typeof loadConfig>
try {
  cfg = loadConfig()
} catch (e) {
  console.error('\n✘ ' + (e instanceof Error ? e.message : e))
  process.exit(1)
}

if (process.env.NODE_ENV === 'production' || cfg.baseDomain !== 'localhost') {
  console.error('Este script cria dados de teste e só roda em desenvolvimento (BASE_DOMAIN=localhost).')
  process.exit(1)
}

const handle = (flags.handle ?? '').toLowerCase().replace(/^@/, '')
const slug = (flags.slug ?? 'cafe-demo').toLowerCase()
const companyName = flags.name ?? 'Café Demo'
const webPort = flags['web-port'] ?? '5173'
if (!handle) {
  console.error('Uso: npm run seed:demo -- --handle matt   (o @ da sua conta da UPVO)')
  process.exit(1)
}

/** Pergunta a senha sem mostrá-la na tela. */
function askPassword(): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    const w = rl as unknown as { _writeToOutput: (s: string) => void }
    process.stdout.write(`Senha da conta @${handle}: `)
    w._writeToOutput = () => {}
    rl.question('', (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
  })
}

type Reply = { status: number; json: any; cookie?: string }

/** Chama a API na porta dela dizendo, pelo cabeçalho Host, de qual "site" (painel ou empresa) a chamada vem. */
function call(sub: string, method: string, path: string, opts: { body?: unknown; cookie?: string } = {}): Promise<Reply> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body)
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: cfg.port,
        method,
        path,
        headers: {
          host: `${sub}.${cfg.baseDomain}:${webPort}`,
          ...(payload ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) } : {}),
          ...(opts.cookie ? { cookie: opts.cookie } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          let json: unknown = null
          try {
            json = JSON.parse(Buffer.concat(chunks).toString())
          } catch {
            /* resposta sem corpo */
          }
          const setCookie = res.headers['set-cookie']?.[0]
          resolve({ status: res.statusCode ?? 0, json, cookie: setCookie?.split(';')[0] })
        })
      },
    )
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

function ok(r: Reply, what: string): Reply {
  if (r.status >= 300) {
    const msg = r.json?.error?.message ?? r.json?.message ?? JSON.stringify(r.json)
    throw new Error(`${what}: ${r.status} ${msg}`)
  }
  return r
}

try {
  const password = flags.password ?? process.env.UPVO_PASSWORD ?? (await askPassword())

  let login: Reply
  try {
    login = await call('painel', 'POST', '/api/platform/auth/login', { body: { identifier: handle, password } })
  } catch {
    throw new Error(`Não consegui falar com a API na porta ${cfg.port}. Ela está rodando? (cd apps/api && npm run dev)`)
  }
  ok(login, 'Login na UPVO')
  const panel = login.cookie
  if (!panel) throw new Error('Login sem cookie. Se a conta é nova, entre uma vez pelo painel e troque a senha temporária.')

  const exists = (await call('painel', 'GET', '/api/platform/companies', { cookie: panel })).json?.companies?.some?.((c: { slug: string }) => c.slug === slug)
  if (exists) {
    throw new Error(`A empresa "${slug}" já existe. Para criar outra demonstração, use outro nome: npm run seed:demo -- --handle ${handle} --slug cafe-demo2`)
  }

  const company = ok(await call('painel', 'POST', '/api/platform/companies', { cookie: panel, body: { name: companyName, slug } }), 'Criar empresa').json.company
  for (const key of ['waiter_bell', 'reviews', 'wifi', 'staff_panel']) {
    ok(await call('painel', 'PUT', `/api/platform/companies/${company.id}/features/${key}`, { cookie: panel, body: { enabled: true } }), `Ligar recurso ${key}`)
  }

  const ownerEmail = `dono@${slug}.com`
  const ownerPassword = 'Demo12345!'
  const link = ok(await call('painel', 'POST', `/api/platform/companies/${company.id}/access`, { cookie: panel }), 'Gerar link de acesso').json
  const activated = ok(
    await call(slug, 'POST', '/api/tenant/auth/activate', { body: { code: link.code, name: 'Dono da Demo', email: ownerEmail, password: ownerPassword } }),
    'Ativar a conta do dono',
  )
  const owner = activated.cookie
  const admin = (method: string, path: string, body?: unknown) => call(slug, method, `/api/tenant/admin${path}`, { cookie: owner, body })

  const cafes = ok(await admin('POST', '/categories', { name: 'Cafés' }), 'Categoria Cafés').json.category.id
  const salgados = ok(await admin('POST', '/categories', { name: 'Salgados' }), 'Categoria Salgados').json.category.id
  const doces = ok(await admin('POST', '/categories', { name: 'Doces' }), 'Categoria Doces').json.category.id

  const product = async (name: string, categoryId: string, priceCents: number, description: string) =>
    ok(await admin('POST', '/products', { name, categoryId, priceCents, description, prepMinMinutes: 5, prepMaxMinutes: 10, servesMin: 1, servesMax: 1 }), `Produto ${name}`).json.product.id as string

  const cappuccino = await product('Cappuccino', cafes, 1250, 'Espresso, leite vaporizado e espuma cremosa.')
  await product('Espresso', cafes, 700, 'Curto e intenso.')
  await product('Café coado', cafes, 600, 'Passado na hora.')
  await product('Pão de queijo', salgados, 800, 'Quentinho, saindo do forno.')
  await product('Coxinha', salgados, 900, 'Massa leve, recheio de frango.')
  await product('Brigadeiro', doces, 500, 'Chocolate belga, enrolado na hora.')
  await product('Bolo de cenoura', doces, 1100, 'Fatia generosa com cobertura de chocolate.')

  // O Cappuccino mostra os dois tipos de grupo: um OBRIGATÓRIO (Tamanho) e um OPCIONAL com limite (Adicionais).
  ok(
    await admin('PUT', `/products/${cappuccino}/options`, {
      groups: [
        { name: 'Tamanho', minSelect: 1, maxSelect: 1, choices: [{ name: 'Pequeno', priceDeltaCents: 0 }, { name: 'Grande', priceDeltaCents: 300 }] },
        { name: 'Adicionais', minSelect: 0, maxSelect: 2, choices: [{ name: 'Chantilly', priceDeltaCents: 200 }, { name: 'Calda de caramelo', priceDeltaCents: 150 }] },
      ],
    }),
    'Opções do Cappuccino',
  )

  for (const n of ['1', '2', '3', '4']) ok(await admin('POST', '/tables', { number: n }), `Mesa ${n}`)
  ok(await admin('PUT', '/settings', { wifiName: 'CafeDemo-Clientes', wifiPassword: 'bemvindo2026', googleReviewUrl: 'https://g.page/r/cafe-demo/review' }), 'Wi-Fi e link do Google')
  const staff = ok(await admin('POST', '/team', { name: 'Caio Caixa', email: `caio@${slug}.com` }), 'Conta de atendente').json
  const tables: { number: string; qrCode: string }[] = ok(await admin('GET', '/tables'), 'Listar mesas').json.tables

  const site = `http://${slug}.localhost:${webPort}`
  console.log(`
Pronto! Empresa "${companyName}" criada, com 3 categorias, 7 produtos, mesas 1 a 4, Wi-Fi e os recursos extras ligados.

1) Painel do restaurante (como DONO):   ${site}/admin
     e-mail: ${ownerEmail}
     senha:  ${ownerPassword}
2) Painel como ATENDENTE (para testar a equipe):
     e-mail: caio@${slug}.com
     senha temporária: ${staff.tempPassword}   (o sistema pede para trocar no primeiro acesso)
3) Cardápio do cliente, simulando o QR de cada mesa (abra no celular ou numa janela estreita):`)
  for (const t of tables) console.log(`     Mesa ${t.number}: ${site}/m/${t.qrCode}`)
  console.log(`
Dica: abra o painel (/admin → Cozinha) numa janela e a mesa 1 em outra. Faça um pedido e veja chegar ao vivo.
A 1ª tela do cliente (banner, botão Cardápio, sino, Wi-Fi) usa o logo e o banner da loja: envie os seus em Ajustes → Marca da loja.
Para criar outra demonstração: npm run seed:demo -- --handle ${handle} --slug cafe-demo2
`)
} catch (e) {
  console.error('\n✘ ' + (e instanceof Error ? e.message : e))
  process.exitCode = 1
}
