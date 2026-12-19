# 26 — Robô no computador + ajustes da v30

## Por que

Até a v29 o robô de carga rodava **dentro da própria API**, em linhas de execução (worker threads). No teste de 30 min da v28
(3.520 pessoas no pico) uma parte do processador da VPS ia para simular os celulares, então a VPS media a si mesma com o peso
do robô nas costas. Com o robô no computador, a VPS faz só o que faria num sábado de verdade: atender.

## Como usar

1. Painel da UPVO → Testes → escolha as empresas e marque **Rodar o robô no meu computador**. Ligue.
2. As cópias de teste são preparadas e a tela do teste mostra um comando com uma **chave de uso único**. Ele só aparece na aba
   onde o teste foi ligado (o servidor guarda só o resumo da chave).
3. No terminal do Mac, na pasta da cópia local (a do `npm run dev`), rode o comando:
   `cd upvo-plataforma/apps/api && npx tsx src/cli/robo-remoto.ts --painel https://painel.up-vo.com --teste <id> --chave <chave>`
4. O relógio do teste começa quando o computador conecta. Se ninguém conectar em 15 min, o teste se encerra sozinho.
5. Ctrl+C para com calma (as comandas são encerradas); um segundo Ctrl+C sai na hora. O botão **Parar** e a proteção da VPS
   também valem: o "parar" chega ao computador na resposta seguinte (até 2 s).

## Como funciona

- `routes/loadTestRemote.ts` (só no servidor principal, só no endereço do painel, sem login: quem prova é a chave):
  - `POST /api/loadtest-remote/:id/connect` entrega o que cada robô precisa (mesas, QR, tokens da equipe da cópia, configuração);
  - `POST /api/loadtest-remote/:id/ingest` recebe os números a cada 2 s e responde `{ parar }`.
- `lib/loadtest/remoteClient.ts` liga o mesmo `worker.ts` de sempre, um por empresa, apontando para `https://<cópia>.up-vo.com`
  (pela Cloudflare e pelo Nginx, como um celular). `cli/robo-remoto.ts` é só a casca de terminal.
- O servidor continua medindo processador, memória, banco, atraso e telas ao vivo dele mesmo e aplica a mesma proteção.
  Se o computador ficar **45 s sem mandar notícias**, o teste termina como falha com o que já chegou.
- **Endereço de internet simulado:** o Nginx sobrescreve o `X-Forwarded-For` (ninguém consegue forjar o próprio IP), então
  todas as chamadas do robô chegariam com o IP do seu Mac e os limites por endereço (entrar na mesa, login) travariam. O robô
  manda `x-loadtest-key` + `x-loadtest-ip`; a API só aceita o IP simulado quando a chave é a do teste que está rodando **e** o
  endereço chamado é uma das cópias daquele teste. Numa empresa de verdade o cabeçalho é ignorado.

## O que muda na leitura dos números

- Os tempos medidos incluem o caminho pela internet (sua casa → Cloudflare → VPS). Some ~30–80 ms em relação ao robô interno.
- A sua internet de upload e o seu Mac viram parte do teste: centenas de telas ao vivo abertas do mesmo IP e milhares de
  chamadas por minuto. Se o seu Mac ou a sua rede engasgarem, os números pioram sem ser culpa da VPS (veja o "Atraso" e o
  processador da VPS: se eles estão tranquilos e as respostas lentas, o gargalo é do lado do robô).
- A Cloudflare pode desconfiar de muito tráfego de um IP só (desafio de robô). Se aparecerem erros 403/429 vindos dela
  (resposta em HTML), desligue o "Bot Fight Mode" durante o teste ou rode o robô por um período mais curto.

## Os outros ajustes da v30

- **Consulta de segurança só quando o ao vivo fica em silêncio.** O celular perguntava "e a minha comanda?" a cada 60 s mesmo
  com o ao vivo funcionando (38% das chamadas no teste da v28). Agora o servidor manda um `event: ping` a cada 25 s e o
  celular só consulta se ficar mais de 70 s sem nenhum sinal. Sem `EventSource`, continua como antes.
- **"Avisos sem estado" explicados.** Eram os tablets da equipe (avisos de mudança) e os "olá" de conexão, não um defeito.
  O relatório agora separa: avisos ao vivo no total, avisos nos celulares e quantos já vieram com o estado da mesa.
- **Travas mais estreitas.** Pedir a conta e reabrir a mesa pelo celular travam só aquela mesa (antes, a empresa inteira).
  As ações da equipe e dos pagamentos numa comanda passaram a travar também a mesa dela (`lockTableOfTab`), na ordem
  empresa → mesa, para nunca brigarem com o cliente da mesma mesa.
- **Painel da casa mais leve.** Cada área do painel (cardápio, mesas, equipe, relatórios...) carrega só quando é aberta
  (492 KB → 208 KB no primeiro carregamento). Os cartões da cozinha e as mesas do salão só se redesenham quando mudam.
- **Desfoque em aparelho fraco.** Em celulares com ≤ 4 GB ou ≤ 4 núcleos (ou `?lite=1`), o cardápio troca o desfoque de
  fundo por uma cor sólida um pouco mais escura; também respeita "reduzir transparência" do sistema.

## v30b — o que o primeiro teste com o robô no computador achou (17/12)

**Nginx sem conexões.** Com ~1.750 pessoas (20 casas), o Nginx da VPS passou a responder 500 para tudo. No log:
`1024 worker_connections are not enough` e `accept4() failed (24: No file descriptors available)`. A API e o banco ainda tinham
folga: o gargalo era a configuração padrão da imagem do Nginx (1.024 conexões por processo, 1.024 arquivos abertos).
Cada tela ao vivo ocupa duas conexões no Nginx (aparelho + API), então ~1.000 aparelhos ao vivo já esgotavam.
O robô interno nunca viu isso porque chamava a API direto, sem passar pelo Nginx; **celular de verdade passa**, então esse era
o teto real da plataforma até a v30.

Correção: `infra/nginx/nginx.conf` próprio (16.384 conexões por processo, `worker_rlimit_nofile 65535`) e `ulimits nofile 65535`
nos contêineres `web` e `api` no `docker-compose.yml`. Conferir depois de atualizar:
`docker compose exec web sh -c 'ulimit -n; grep worker_connections /etc/nginx/nginx.conf'`.

**Pedido com a internet caindo no meio do envio.** O servidor já reconhecia o reenvio pela chave do pedido (`idempotencyKey`)
e devolvia o pedido existente em vez de duplicar. Faltava:
- a chave sobreviver a recarregar a página: agora fica guardada no aparelho junto com o carrinho;
- tentar de novo sozinho quando a falha é de conexão (sem resposta, ou 5xx sem o código da API): até 3 vezes, com a mesma chave;
- não dizer "falhou" quando não dá para saber: a mensagem pede para conferir a comanda (que é atualizada na hora) e avisa
  que tocar em Enviar de novo não duplica.
