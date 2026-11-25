# Vários servidores, um painel só

Quando uma VPS não bastar (ou um cliente grande pedir um servidor só dele), as empresas podem morar em **outra VPS** e você continua gerenciando **tudo pelo painel da UPVO**, o mesmo de sempre. Esta página explica como funciona, como ligar um segundo servidor e o que acontece se algo falhar.

> **Estado:** a base está pronta e testada (cadastro de servidor, chave, mover empresa de lugar, aviso de "online", tela no painel). Os **scripts que levam os dados de uma VPS para outra** (exportar e instalar) são o **Dia 4**; até lá o passo "levar os dados" é manual (ver "Mover uma empresa").

## O modelo em uma figura

```
                     painel.tapp.com.br  (servidor PRINCIPAL)
                     ┌─────────────────────────────────────┐
                     │ painel da UPVO + banco de controle:  │
                     │ empresas, recursos, cobranças, log,  │
                     │ contas e a lista de servidores       │
                     └───────────────▲─────────────────────┘
                                     │  "esta empresa pode atender? quais recursos?"
                                     │  (HTTPS + chave do servidor, a cada 15 s por empresa)
        ┌────────────────────────────┴───────────────┐
        │                                            │
 servidor principal                          servidor "Rio" (secundário)
 cardápios das empresas A, B, C              cardápios das empresas D, E
 dados delas no banco principal              dados delas no banco DO Rio
```

- **Um painel só.** Suspender, ligar recurso, cobrar, ver o log: tudo no painel principal, para qualquer empresa, esteja onde estiver.
- **Cada empresa mora em exatamente um servidor** (e a filial vai junto com a empresa dela).
- **Os dados do cardápio, pedidos e fotos ficam no servidor da empresa**, perto dos clientes dela. O servidor principal guarda só o controle.
- O servidor secundário **não tem painel**: só atende cardápios. Quem tenta abrir `painel.…` nele recebe "não encontrado".

## Como o servidor secundário decide se atende uma empresa

A cada acesso a `rio-cafe.tapp.com.br` ele pergunta ao painel principal (com a chave dele): "essa empresa mora aqui? está ativa? quais recursos?". A resposta fica em cache por 15 segundos.

| Situação | O que acontece |
|---|---|
| Empresa suspensa/cancelada no painel | O servidor passa a bloquear em até 15 s (igual ao principal). |
| Recurso ligado/desligado | Vale em até 15 s. |
| Painel principal fora do ar | O servidor **continua atendendo com o último dado que sabe** (o cardápio não cai). Mas ninguém consegue mudar nada até o painel voltar. Empresa que o servidor nunca viu: erro 503 "tente em instantes". |
| Chave revogada, trocada ou servidor desativado | O servidor para de atender **todas** as empresas dele (aparece no log do servidor: "o painel central recusou a chave"). |
| Empresa movida para outro servidor | O servidor antigo para de atendê-la em até 15 s. |

## Ligar um segundo servidor (passo a passo)

1. **Contrate a VPS** (Ubuntu 24.04) e instale Docker, como na VPS principal (`04-como-rodar.md`, seção 2).
2. No painel: **Servidores → Novo servidor.** Dê um nome ("Servidor Rio"), um apelido curto (`rio`) e o IP da VPS. A chave aparece **uma vez**, já com as 3 linhas prontas.
3. Na VPS nova, copie o projeto, faça `cp .env.example .env`, preencha os segredos de sempre (`POSTGRES_PASSWORD`, `UPVO_APP_PASSWORD`, `JWT_SECRET`, `BASE_DOMAIN` **igual ao do principal**) e cole as 3 linhas:
   ```
   NODE_ROLE=node
   CONTROL_URL=https://painel.tapp.com.br
   NODE_TOKEN=upvo_node_…
   ```
4. `docker compose up -d --build`. Em até 1 minuto o painel mostra o servidor como **Online** (o servidor manda um "estou vivo" por minuto e informa a versão).
5. Não crie conta de painel nessa VPS: ela não tem painel. As contas ficam só no principal.

Se o servidor secundário não subir, o motivo aparece em `docker compose logs api` (as variáveis erradas são nomeadas: "CONTROL_URL não está definido", "NODE_TOKEN parece incompleto").

## Mover uma empresa para outro servidor

No painel: empresa → aba **Resumo → Mover para outro servidor**. Ao confirmar:

1. o painel registra no log ("@matt mudou a empresa X do servidor A para o servidor B");
2. o servidor antigo **para de atender** a empresa em até 15 s;
3. o servidor novo **passa a atendê-la**.

Isso troca **onde** ela é atendida, **não move os dados**. Por isso, **antes de confirmar**:

- **Dados:** leve os dados para o servidor novo. Hoje o botão **Exportar dados** gera o pacote JSON (cadastro, recursos, cobranças, log). Quando o cardápio e os pedidos existirem, o **Dia 4** entrega os scripts que fazem isso sem você mexer em código (ver abaixo).
- **DNS:** o `*` da Cloudflare aponta para o IP do servidor principal. Para a empresa que mora em outra VPS, crie um registro **próprio** (`rio-cafe` → IP da VPS nova). Um registro específico vence o `*`. A janela de confirmação lembra isso.

Para escolher o servidor já ao **criar** a empresa, use o campo "Servidor" no formulário (só aparece para quem tem permissão de servidores e quando existe mais de um servidor ativo).

## Quem pode o quê

Permissão nova: **`servers.manage`** (cadastrar, editar, trocar chave, desativar servidor e mover empresas). Só o Dono tem por padrão. Qualquer pessoa com `companies.read` **vê** a lista de servidores, sem as chaves.

Tudo vai para o log: "@matt cadastrou o servidor Servidor Rio (rio)", "@matt trocou a chave do servidor Servidor Rio", "@matt desativou o servidor…". **A chave nunca é gravada no log nem no banco**: só um hash (SHA-256). Por isso ela não pode ser "recuperada"; se perder, **Trocar chave** gera outra (a antiga morre na hora).

## Regras para quem for programar os próximos módulos (importante)

1. **Tabelas de dados do restaurante** (categorias, produtos, mesas, pedidos…) usam `companyId` como um **UUID simples, SEM chave estrangeira para `companies`**. Motivo: no servidor secundário a tabela `companies` existe mas está vazia (quem manda é o painel principal); uma FK impediria de gravar. Há um teste que falha se alguém criar essa FK. As tabelas do painel (`company_features`, `charges`, `audit_logs`) são as únicas permitidas.
2. Toda tabela nova com `companyId` entra no exportador (`lib/exportPackage.ts`), com teste.
3. Código do lado da empresa **nunca** consulta `companies`/`company_features` direto: usa `req.tenant` (que vem do cache, local no principal e remoto no secundário).
4. Webhooks de pagamento continuam fora do bloqueio de suspensão (`requireActiveTenant`).
5. **Fotos ficam no disco do servidor da empresa** (`UPLOAD_DIR`). Ao mover uma empresa, copie também `<UPLOAD_DIR>/<id da empresa>/` (o JSON só leva a lista).
6. **Espaço usado:** o servidor secundário informa `usage[]` no sinal de vida; o painel principal só aceita empresas que pertencem àquele servidor. Servidor antigo (sem o campo) não zera nada.
7. **Primeiro acesso do dono:** o link é gerado e tem o hash guardado no principal; o servidor secundário consome o código em `POST /api/node/tenants/:slug/setup` com a chave do servidor (o dono continua abrindo `empresa.dominio/admin/ativar#…` normalmente).

## O que ainda NÃO existe

- **Scripts de migração (Dia 4):** `infra/migrar.sh exportar` pergunta se você quer levar **uma empresa**, **várias** ou **todas** (as filiais vão sempre com a empresa dela) e gera **um arquivo só** (código + dados + mídia + modelo de configuração). Na VPS nova, `./instalar.sh arquivo.tar.gz` instala o Docker, gera as senhas, sobe tudo e importa os dados. O que fica manual: contratar a VPS, apontar o DNS, e rodar os dois comandos.
- **Importador** do pacote JSON (Dia 4) e **empacotar os arquivos das fotos** dentro do arquivo de migração (o pacote JSON já traz a lista; os arquivos hoje se copiam com a pasta `data/uploads`).
- **Destacar uma filial como empresa nova** (separar da rede): operação futura, diferente de "mover empresa".
- **Alta disponibilidade** do painel principal: se ele cair, os cardápios seguem no ar (cache), mas nada pode ser alterado. É o ponto único de falha *de gestão* (não de atendimento); o backup externo do dia 4 cobre a recuperação.
