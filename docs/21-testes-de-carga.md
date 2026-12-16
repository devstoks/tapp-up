# 21 · Testes de carga (painel da UPVO → Testes)

Um robô que simula um dia cheio numa empresa: clientes chegando em grupos e em horários sorteados, lendo o QR,
entrando na mesa, pedindo (uma ou várias vezes), chamando o garçom, criando o cartão fidelidade, pedindo a conta,
pagando e avaliando. A equipe também é simulada: cozinha, garçom e caixa trabalham sozinhos, com a tela ao vivo aberta.
No fim, a tela mostra se o servidor e o sistema aguentaram, com gráficos, falhas explicadas e a linha do tempo.

## Onde fica

- Painel da UPVO → **Testes** (precisa da permissão **"Rodar o robô de testes de carga"**; o Dono sempre tem).
- Código: `apps/api/src/lib/loadtest/` (sandbox, runner, worker), `apps/api/src/routes/loadTests.ts`,
  `apps/api/src/shared/loadtest.ts` (configuração, modelos, curvas, explicações de erro) e `apps/web/src/panel/loadtest/`.

## Por que nunca atrapalha as outras empresas

1. **A empresa real não é tocada.** O robô trabalha numa **cópia de teste** da empresa escolhida (mesmo cardápio com as
   escolhas, mesmas mesas e mesmos ajustes). A cópia é outra empresa: os pedidos do teste não aparecem nos tablets, no
   caixa, nos relatórios nem na visão geral do painel. Ela some da lista de empresas e não entra nas cobranças
   (`companies.isLoadTest`).
2. **As outras empresas não veem nada**, porque os avisos ao vivo, as comandas e os pedidos são separados por empresa.
3. **O servidor é dividido, e por isso existe a proteção.** O teste para sozinho se: mais de X% de erros em 30 s,
   respostas acima de Y ms (p95) por 15 s, a API engasgando (atraso do event loop) por 15 s ou a memória passar de 92%.
   Também dá para parar à mão a qualquer momento. Um teste por vez.
4. O robô roda numa **linha de execução separada** (worker thread), para que simular centenas de celulares não trave o
   atendimento da API.

## A cópia de teste

- É criada no primeiro teste da empresa e **reaproveitada** nos próximos (cada teste encerra as sobras do anterior).
- "Recriar com o cardápio atual" faz uma cópia nova e cancela a antiga.
- "Descartar" cancela a cópia (sai do ar na hora).
- Os dados não são apagados porque os livros do sistema (log, fidelidade, caixa) só aceitam acréscimo. A cópia
  cancelada ocupa pouco e não aparece em lugar nenhum.
- O que não é copiado: **estoque** (marcaria produtos como esgotados no meio do teste) e **maquininhas**.
  Na cópia, a mesa sempre abre sozinha (o robô faz o papel do cliente).

## Como o movimento é simulado

- **Curva de movimento** (dia cheio, um pico, sempre cheio, ondas aleatórias): diz quantas pessoas a casa deveria ter
  em cada momento.
- **Chegadas sorteadas**: pela lei de Little (lotação = chegadas por segundo × tempo de visita), sai quantas pessoas
  deveriam chegar por segundo. Elas chegam por sorteio (Poisson), com um "humor do movimento" que muda a cada 20–60 s:
  num minuto chegam 2 grupos, no seguinte 9.
- **Grupos**: o primeiro abre a comanda (nome e quantas pessoas); os outros entram depois, cada um com o seu celular.
  Sem mesa livre, o grupo vai embora (o relatório conta "sem mesa").
- **Relógio acelerado**: os tempos são do restaurante (minutos de verdade). Com o relógio a 6x, 10 minutos de teste
  valem 1 hora de casa.
- **Internet**: "Wi-Fi da casa" põe todos com o mesmo endereço de internet, para testar os limites anti-abuso como num
  restaurante de verdade. "4G" dá um endereço para cada um.
- **Tablets caem e voltam**: as telas ao vivo da equipe reconectam de tempos em tempos, como no Wi-Fi de verdade.

## O que a tela de resultado mostra

- **Resultado**: veredito em frases (quebrou? quantos erros? rápido? a cozinha viu a tempo? processador no limite?
  ficou algo travado?).
- **Números**: pico de clientes, requisições, erros, p95, pedidos, contas pagas, quanto a cozinha demorou para ver o
  pedido e o pico de processador.
- **Gráficos** (um ponto a cada 5 s): movimento na casa × curva, chegadas, requisições e erros por segundo, tempo de
  resposta (p50/p95), processador e memória da máquina, atraso da API e banco, telas ao vivo (todas as empresas × só o
  teste), pedidos e contas pagas. Cada gráfico tem "Ver números" (tabela).
- **Onde falhou e por quê**: falhas agrupadas por tipo com a explicação (erro interno, sem resposta, proteção
  anti-abuso, conflito de regra...) e o registro de cada uma (quando, ação, rota, resposta, mensagem do sistema).
- **Cada ação**: vezes, erros, p50/p95/p99/máximo.
- **Linha do tempo** e **Como foi executado** (toda a configuração). "Baixar dados" salva tudo em JSON.

## Achado no primeiro uso

Com a casa cheia (mais de 30 celulares conectados), o tablet da cozinha que caía do Wi-Fi não conseguia voltar
(`429 STREAM_LIMIT`): o limite de telas ao vivo contava também os celulares dos clientes. **Corrigido**: o limite agora vale
só para os tablets da equipe (`routes/tenantStaff.ts`). O teste `testes-de-carga.test.ts` garante que não volta.

## Limites conhecidos

- Só para empresas do servidor principal (é onde o robô roda).
- O robô chama a API direto, sem passar pelo Nginx: mede a API e o banco, não a internet nem o Nginx.
- O processador medido é o da máquina inteira, então inclui o próprio robô (em testes grandes, o robô também pesa).
- Para testar de fora, pela internet, use uma ferramenta externa (k6, por exemplo) apontando para uma cópia de teste.

## v25 — várias empresas, "ver como a casa" e relatório para IA

### Onde o teste roda (de onde vêm os números)
O robô roda **dentro da API que atende o painel aberto**. Painel aberto em `painel.up-vo.com` → mede a **VPS**.
Painel aberto em `localhost`/`painel.localhost` → mede o **computador**. A tela mostra a máquina no topo
(nome, núcleos, memória, disco, tamanho do banco, versão) e avisa em amarelo quando é ambiente de desenvolvimento.
Cada teste guarda a máquina em `load_test_runs.server`. Endpoint: `GET /api/platform/load-tests/machine`.
Os números (processador, memória, carga, conexões do banco) são lidos do sistema do servidor (`/proc`), nunca do navegador.
O robô chama a API pelo endereço local: a internet e o HTTPS (nginx/Cloudflare) **não** entram na conta.

### Várias empresas ao mesmo tempo
- Até **8** empresas por teste, cada uma com o seu número de clientes no pico (sugestão = mesas × tamanho médio do grupo).
- Um robô (worker) por empresa, todos juntos; o runner fecha um ponto a cada 5 s somando as empresas e também
  empresa por empresa (`series[].porEmpresa`). Os tempos de cada robô vêm em faixas (histograma) para os percentis
  somarem certo.
- Cada empresa tem uma **cor fixa** (ordem em que foi marcada) em todos os gráficos, na lista e nos cartões.
- `POST /api/platform/load-tests` aceita `{ targets: [{ companyId, clientesPico? }], config, recreate }`
  (o antigo `{ companyId }` continua valendo). Coluna nova `load_test_runs.targets`.
- Resultado por empresa em `summary.porEmpresa` (pedidos, pagas, erros, p50/p95/p99, sem mesa, cozinha viu, sobras).

### A cópia tem a cara da casa
A cópia agora leva logo, capa, ícone da aba, fotos dos produtos/opções/categorias, banners, vitrines e a ordem do
cardápio (ids remapeados). As fotos são **link** no disco (mesmo arquivo, nome novo): não gastam espaço.
Cópias antigas (v24, sem fotos) são refeitas sozinhas no próximo teste.

### Ver como a casa
No cartão de cada casa: **Ver como a casa** abre o painel da cópia (`teste-xxxx.up-vo.com/admin`) já logado como
"Observador (painel UPVO)" — dá para ver o Salão, a Cozinha, as mesas e os pedidos chegando sozinhos (bom para
apresentar um dia cheio a um cliente). Como funciona: `POST /load-tests/sandboxes/:id/enter` gera um código de uso
único (2 min, só para cópias de teste) → a aba abre `GET /api/tenant/auth/load-test-enter?code=…` na cópia, que grava
o cookie e manda para `/admin`. Empresa real nunca abre por aqui. **Cardápio** abre o cardápio da cópia como o cliente vê.

### Acontecendo agora
Lista ao vivo do que os robôs fazem (chegou um grupo, pediu X, cozinha começou, pronto, entregue, chamou o garçom,
pediu a conta, pagou, avaliou, casa lotada), no máximo 3 por segundo por empresa. Os últimos 100 ficam guardados.

### Relatório para IA
Botões **Relatório para IA** (baixa `.md`) e **Copiar relatório** (cola direto no chat). Endpoint
`GET /load-tests/:id/report.md`. Leva: contexto do sistema, máquina, configuração, resultado geral e por empresa,
linha do tempo resumida (até 48 linhas), cada ação, falhas agrupadas com exemplos, momentos marcantes e um pedido
de análise pronto (gargalo, capacidade estimada, falhas reais × efeito da simulação, o que otimizar, infraestrutura,
próximos testes). Sem token, senha ou dado de cliente real.
