# ADR 001 — Tempo real da equipe: SSE (e não WebSocket nem polling)

**Estado:** decidido em 26/11/2026 · **Quem decidiu:** Chefe, depois de ver as alternativas abaixo · **Onde está no código:** `apps/api/src/lib/events.ts` (o "hub"), `apps/api/src/routes/tenantStaff.ts` (`GET /admin/stream`), `apps/web/src/tenant/admin/staff/live.tsx` (o lado da tela)

> ADR = *Architecture Decision Record*: um registro curto de **uma** decisão, com o motivo e o que ficou de fora. Serve para, daqui a seis meses, ninguém (nem você) precisar adivinhar por que foi assim.

## O problema

A cozinha precisa ver o pedido **no instante** em que o cliente aperta "Enviar". O garçom precisa ver "Mesa 4 chamou" e "a mesa 2 pediu a conta". Quando o pagamento é aprovado na maquininha, a comanda precisa fechar sozinha na tela do atendente. Tudo isso sem ninguém apertar F5.

## As alternativas

| Opção | Como funciona | A favor | Contra |
|---|---|---|---|
| **Polling** (perguntar de tempos em tempos) | A tela faz `GET /orders` a cada N segundos | Simplicíssimo; funciona em qualquer rede e proxy | Atraso de até N segundos; com N pequeno, muitas requisições à toa (10 tablets × 1 requisição a cada 3 s ≈ 290 mil por dia, quase todas "nada mudou") |
| **SSE** (*Server-Sent Events*) | A tela abre **uma** requisição que o servidor nunca termina e vai escrevendo avisos nela | É HTTP comum: passa por Cloudflare/Nginx, usa o mesmo login (cookie), o navegador **reconecta sozinho**; sem biblioteca | Só do servidor para a tela (o que precisamos); o servidor mantém uma conexão aberta por tela |
| **WebSocket** (ex.: socket.io) | Canal de duas vias | Bidirecional; muito usado | Precisa de biblioteca nos dois lados, cuidado extra no proxy (`Upgrade`), e a gente **não precisa** do caminho da tela para o servidor (isso já é `POST` comum) |
| **Postgres `LISTEN/NOTIFY` ou Redis pub/sub** | O banco/serviço distribui os avisos entre vários processos | Necessário se a mesma empresa for atendida por mais de um processo da API | Peça a mais para operar. Hoje é 1 processo por servidor, então não compensa |

## A decisão

**SSE**, com o aviso carregando **quase nada**: só "mudou alguma coisa" (`order.created`, `order.updated`, `tab.paid`, `payment.attention`, `call.created`…), com o id do que mudou.

### A regra de ouro: o aviso é só um sino

A tela **não** monta a lista a partir dos avisos. Quando um aviso chega, ela **busca a lista de novo na API**, que é a fonte da verdade. Consequências boas:

- **Um aviso perdido não faz mal.** O Wi-Fi do tablet caiu por 20 s? Ao reconectar, a tela recebe um aviso `hello` e recarrega tudo.
- **Nada de "estado duplicado" para ficar dessincronizado.** Existe um só lugar onde a lista mora: o banco.
- **O servidor não precisa guardar histórico de avisos** (nada de "me manda o que perdi desde o id 4012").
- Vários avisos em sequência (um pedido com 5 itens, dois pagamentos juntos) viram **uma** busca só: a tela espera 250 ms antes de recarregar.

Por segurança, mesmo com tudo funcionando a tela também recarrega **a cada 60 s** (a cada 15 s se a conexão caiu) e **quando a aba volta a ficar visível** (tablet que dormiu). É o cinto *e* o suspensório: o ao vivo dá a rapidez, a busca periódica garante a correção.

## Como ficou

**No servidor** (`lib/events.ts`): um `EventHub` na memória, com `subscribe(empresa, função)` e `publish(empresa, evento)`. Quem muda algo (criar pedido, mudar estado, aprovar pagamento) chama `events.publish(...)` **depois** de a transação do banco terminar. Assim ninguém é avisado de algo que ainda pode ser desfeito. O hub entrega só a quem está conectado **naquela empresa**.

**A rota** `GET /api/tenant/admin/stream` (precisa de login do restaurante e de empresa ativa):

- responde `text/event-stream` e **não termina**;
- manda `retry: 3000` (o navegador tenta de novo em 3 s se cair), um `hello` ao conectar e um comentário `: ping` a cada **25 s** (impede que Nginx, Cloudflare e o Wi-Fi derrubem uma conexão parada);
- manda `X-Accel-Buffering: no` (o Nginx não segura a resposta);
- **limite de 30 telas ao vivo por empresa** (429 acima disso) para uma tela com defeito não esgotar o servidor;
- a cada **30 min** o servidor encerra a conexão de propósito, e o navegador reconecta: nessa reconexão o login é conferido de novo. Funcionário desligado ou empresa suspensa **perdem o ao vivo em até 30 min**, sem precisar de nenhum mecanismo extra de "derrubar conexões".

**Na tela** (`staff/live.tsx`): **uma** conexão para o painel inteiro (`LiveProvider`), e cada tela só "assina". Detalhes que importam:

- O navegador só reconecta sozinho em **queda de rede**. Se o servidor **recusa** (login vencido: 401; limite de telas: 429), ele desiste. Por isso o `LiveProvider` trata esse caso: confere o login (um 401 devolve a tela de entrar, sem ficar parada com cara de "ao vivo") e tenta de novo com espera crescente (3 s → 30 s).
- A tela mostra o estado: **"Ao vivo"** ou **"Reconectando… atualizando a cada 15 s"**. A equipe precisa saber quando a tela pode estar atrasada.
- O som de pedido novo é gerado no próprio aparelho (Web Audio), sem arquivo. Navegadores só liberam áudio depois de um toque na tela; por isso há o botão **Som** (ver `staff/sound.ts`).

## O que ficou de fora (e quando revisitar)

1. **Mais de um processo da API para a mesma empresa.** O hub vive na memória do processo: um aviso publicado no processo A não chega a quem está conectado no processo B. Hoje é **1 processo por servidor**, então basta. Quando isso mudar, troque **só o `events.ts`** por Postgres `LISTEN/NOTIFY` (sem serviço novo) ou Redis. O resto do código não muda, porque ele só conhece `publish` e `subscribe`.
2. **O lado do cliente (celular da mesa) não usa SSE.** Ele consulta `GET /table/:code/tab` a cada poucos segundos, com `ETag`: se nada mudou, a resposta é um 304 quase vazio. Motivo: o cliente fica 40 minutos no celular, com a tela apagando e voltando, no 4G do restaurante; uma conexão presa por cliente seria cara e frágil. O polling com ETag é barato e se recupera sozinho. Se um dia o custo pesar, SSE no cliente é o próximo passo natural.
3. **HTTP/1.1 limita 6 conexões por endereço no navegador.** Cada aba do painel usa **uma** delas para o SSE. Atrás da Cloudflare (HTTP/2) o limite não existe; sem ela, mais de ~5 abas do painel abertas ao mesmo tempo no mesmo navegador começam a ficar lentas. Na prática: **uma aba por aparelho**.
4. **Entrega "exatamente uma vez".** Não existe. Pode haver um aviso repetido ou perdido; a busca periódica e o `hello` cobrem os dois casos (buscar a lista de novo é sempre seguro).

## Configuração obrigatória no Nginx

O bloco já está em `infra/nginx/default.conf` (`location = /api/tenant/admin/stream`): `proxy_buffering off`, `proxy_http_version 1.1`, `proxy_set_header Connection ''` e `proxy_read_timeout 1h`. **Sem isso o ao vivo "funciona" no seu computador e falha em produção** (avisos chegam em blocos, com atraso de dezenas de segundos). O Nginx **não foi testado aqui**: no primeiro deploy, abra a Cozinha, faça um pedido pelo celular e confira que ele aparece em poucos segundos.
