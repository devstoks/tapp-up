/**
 * Robô de carga rodando NO SEU COMPUTADOR (v30). O peso de simular centenas de celulares e tablets fica no seu processador e
 * na sua internet; a VPS só atende as chamadas (como num sábado de verdade) e mede a si mesma.
 *
 * Como usar: no painel da UPVO → Testes, marque "Rodar o robô no meu computador" e ligue. O painel mostra o comando pronto:
 *
 *   cd <pasta upvo-plataforma>/apps/api && npx tsx src/cli/robo-remoto.ts --painel https://painel.up-vo.com --teste <id> --chave <chave>
 *
 * Opcional: --alvo http://127.0.0.1:3000 para mandar as chamadas a outro endereço (ex.: a API do seu próprio Mac), mantendo o
 * nome da cópia de teste no cabeçalho Host. Sem --alvo, cada robô chama https://<cópia>.<domínio>, pela Cloudflare.
 *
 * O que ele faz: conecta no painel com a chave (o relógio do teste começa aí) → liga um robô (o mesmo worker.ts de sempre)
 * por empresa → a cada 2 s manda os números para o painel, que junta com as medidas da VPS e decide se é para parar
 * (proteção, botão "Parar"). Ctrl+C pede para os robôs pararem com calma (comandas encerradas); um segundo Ctrl+C sai na hora.
 */
import { rodarRemoto } from '../lib/loadtest/remoteClient.js'

function arg(nome: string) {
  const i = process.argv.indexOf(`--${nome}`)
  return i > 0 ? process.argv[i + 1] : undefined
}
const painel = (arg('painel') ?? '').replace(/\/+$/, '')
const teste = arg('teste') ?? ''
const chave = arg('chave') ?? ''
const alvo = arg('alvo')
if (!painel || !teste || !chave) {
  console.error('Uso: npx tsx src/cli/robo-remoto.ts --painel https://painel.dominio --teste <id> --chave <chave> [--alvo http://host:porta]')
  console.error('O comando pronto aparece no painel da UPVO → Testes, depois de ligar um teste com "Rodar o robô no meu computador".')
  process.exit(1)
}

async function falar<T>(caminho: string, corpo: unknown): Promise<T> {
  const r = await fetch(`${painel}/api/loadtest-remote/${teste}/${caminho}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-loadtest-key': chave, 'user-agent': 'TappUp-RoboCarga/2 (computador)' },
    body: JSON.stringify(corpo), signal: AbortSignal.timeout(20_000),
  })
  const txt = await r.text()
  let body: any = null
  try { body = JSON.parse(txt) } catch { /* resposta que não é JSON (Cloudflare, Nginx) */ }
  if (!r.ok) throw new Error(`${r.status} ${body?.error ?? txt.slice(0, 200)}`)
  return body as T
}

console.log(`Conectando em ${painel}...`)
const robo = rodarRemoto(falar, { alvo, log: (s) => console.log(s) })
let ctrlC = 0
process.on('SIGINT', () => {
  if (++ctrlC > 1) { console.log('Saindo agora.'); process.exit(130) }
  console.log('\nParando os robôs com calma (as comandas são encerradas). Ctrl+C de novo sai na hora...')
  robo.parar()
})
robo.fim.then(
  () => { console.log('Terminado. O resultado está no painel da UPVO → Testes.'); process.exit(0) },
  (e) => { console.error(`Não deu: ${(e as Error).message}`); process.exit(1) },
)
