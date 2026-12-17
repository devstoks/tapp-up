# 23 · Cache ao vivo e otimizações de carga (v27)

Achado do teste de carga na VPS KVM 2 (11 casas, 639 pessoas): o processador ficou em ~89% a partir de ~450 pessoas.
Quase 40% de todas as requisições eram **"cliente: ver a comanda"** (GET `/api/tenant/table/:code/tab`): cada mudança
numa mesa avisa todos os celulares dela, e cada um remontava a comanda inteira (~15 leituras no banco).

## O que mudou

### 1. Cache ao vivo (`apps/api/src/lib/liveCache.ts`)
- Guarda leituras repetidas por poucos segundos e **vence na hora** quando algo muda: todo aviso publicado no EventHub
  aumenta a "versão" do que tocou (mesa, comanda ou a empresa inteira). Leitura guardada só vale com a mesma versão.
- Leituras que chegam juntas (os 4 celulares da mesa, os 3 tablets da casa) viram **uma busca só**.
- Segurança extra: qualquer ação do cliente numa mesa, qualquer alteração no painel da casa (exceto o movimento do dia,
  que já publica avisos certeiros) e qualquer alteração no painel da UPVO também vencem o que está guardado.
- **Chave de emergência:** `LIVE_CACHE=0` no `.env` da API desliga o cache (tudo volta a ler do banco, como antes).

Onde é usado:
| Leitura | Guardado | Vence quando |
|---|---|---|
| Comanda do cliente (GET `/tab`) — partes da empresa, da mesa e da comanda | 10 s / 5 s / 5 s | aviso da mesa/comanda, ajustes, estoque, painel |
| Código do QR/NFC → mesa | 30 s | desativar, apagar ou trocar o código da mesa |
| Cardápio do cliente (GET `/menu`) | 60 s | qualquer alteração no painel da casa (na hora); logo/recursos pelo painel da UPVO |
| Listas da equipe: pedidos, comandas, chamados, salão | 3 s | qualquer aviso da empresa ou ação da equipe |

As ações do cliente (entrar, pedir, pedir a conta…) continuam respondendo direto do banco: quem acabou de agir sempre vê fresco.

### 2. No celular do cliente
- Antes, cada celular baixava o **cardápio inteiro a cada 30 s** só para conferir o tema. Agora o tema vem no estado da
  mesa (que já se atualiza pelo aviso ao vivo). Fora da mesa (vitrine sem QR), confere a cada 5 min.

### 3. No painel da casa
- Leituras iguais ao mesmo tempo (os números do menu + a Visão do dia + a Cozinha pedindo a mesma lista) viram uma ida ao servidor.
- O resumo de faturamento da **Visão do dia** recalcula no máximo a cada 20 s com a casa cheia (antes: a cada pedido/pagamento).

### 4. Robô de carga mais fiel ao app
- Celular: busca a comanda quando chega o aviso (juntando rajadas de 120 ms) e a cada 15 s por segurança, mandando o ETag.
- Tablets: releem a lista quando chega aviso (250 ms) e a cada 60 s, como o app; entre uma leitura e outra agem pela lista que já têm
  (antes o robô relia tudo a cada 2 s, o que o app real não faz).
- "A cozinha viu o pedido" agora mede também no fluxo com balcão (do envio do caixa até a cozinha receber).
- Quedas de conexão parada (ECONNRESET) não aparecem mais como erro grave: o robô larga conexões paradas antes do servidor
  e repete a leitura uma vez, como o navegador.
- A versão do sistema aparece no relatório: `atualizar-vps.sh` passa `APP_VERSION` (nome do pacote) para a API.

## Medição (mesma máquina de 2 núcleos, 4 casas × 75 pessoas = 300 no pico, relógio 6×, 2 min)
| | v26 (antes) | v27 sem cache | v27 com cache |
|---|---|---|---|
| Processador com a casa cheia (mediana) | 39% | 35% | **16%** |
| p95 com a casa cheia | 119 ms | 89 ms | **19 ms** |
| Pior p95 | 372 ms | 231 ms | **74 ms** |
| "Ver a comanda" p50 / p95 | 17 / 144 ms | 21 / 89 ms | **7 / 17 ms** |
| Erros graves | 3 | 0 | 0 |
| Leituras servidas pelo cache | — | — | 83% |

## v28 — depois dos testes de carga na VPS

Os relatórios da v27 mostraram que, com chegada muito rápida de gente, o gargalo deixou de ser o processador e passou a
ser a **fila para falar com o banco** (10 conexões; "SELECT 1" chegando a 1,9 s). Três ajustes:

1. **Mais conexões com o banco**: 10 → **25** (`DB_POOL_MAX`, entre 2 e 90). O Postgres aceita 100; sobra para o
   robô de carga, migrações e backup.
2. **"Entrar na mesa" trava só a mesa**, não a empresa inteira (`lockTable`, `hashtext('mesa:'||id)`). Duas mesas da
   mesma casa entram ao mesmo tempo. Quem precisa das duas travas (fazer pedido) pega sempre na mesma ordem:
   **empresa, depois mesa** — assim nunca uma espera a outra em círculo. A garantia de "uma comanda aberta por mesa"
   continua no índice único `tabs_one_active_per_table`.
3. **O aviso ao vivo já leva o estado da mesa.** Antes: o aviso chegava e cada celular perguntava "e aí, o que mudou?".
   Agora o servidor espera 150 ms (junta avisos seguidos), monta o estado **daquele** celular (com o cache) e manda junto
   (`event: state`). O celular aplica direto, sem nova pergunta. Celular sem identificação, ou que ainda precisa entrar
   na comanda, recebe o aviso simples (`event: sync`) e pergunta como antes. A "pergunta de segurança" do celular
   passou de 20 s para **60 s** (só serve se o aviso se perder).
   O relatório do robô mostra quantos avisos já chegaram com o estado ("Avisos ao vivo recebidos / já com o estado da mesa").
