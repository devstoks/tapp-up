# Dia 2 — Cardápio da empresa

Este documento explica **o que foi feito e, principalmente, por que foi feito assim**. Quando houve mais de um caminho, os outros estão listados para você poder discordar com conhecimento de causa.

## O que existe agora

| Peça | Onde |
|---|---|
| Login próprio do restaurante (dono e equipe) em `empresa.seudominio/admin` | `routes/tenantAuth.ts`, `lib/companyAuth.ts` |
| Link de primeiro acesso, gerado no painel da UPVO | `lib/setup.ts`, `routes/companies.ts`, `routes/node.ts` |
| Categorias e produtos (preço, descrição, tempo de preparo "de–a", "serve de–a", até 3 fotos) | `routes/tenantMenu.ts` |
| Fotos no disco do servidor da empresa, com limite de tipo, tamanho e **cota de 5 GB** | `lib/files.ts`, `lib/storageUsage.ts` |
| Mesas com QR e NFC (criar em lote, trocar código, imprimir) | `routes/tenantAdmin.ts` |
| Página do cliente no estilo feed/Stories do Instagram | `apps/web/src/tenant/PublicMenu.tsx` |
| Barra de espaço no painel do restaurante **e** no painel da UPVO | `StorageBar.tsx`, `CompanyDetail.tsx` |
| Exportação da empresa agora inclui equipe (sem senhas), cardápio, mesas e a lista das fotos | `lib/exportPackage.ts` |

Rotas (todas em `/api/tenant`, endereço da empresa):

| Rota | Quem acessa |
|---|---|
| `GET /menu`, `GET /table/:code`, `GET /media/:arquivo` | qualquer cliente (público) |
| `POST /auth/login`, `/auth/logout`, `/auth/password`, `/auth/activate`, `GET /auth/me` | restaurante |
| `/admin/categories`, `/admin/products`, `/admin/products/:id/photos` | dono e equipe |
| `/admin/tables`, `/admin/storage` | dono e equipe |
| `/admin/team` | só o dono |

Tudo que está em `/admin` passa por **duas portas**: empresa ativa (`requireActiveTenant`) e usuário do restaurante logado (`requireCompanyUser`). Empresa suspensa não consegue nem logar nem editar, e o cardápio público também sai do ar.

---

## 1. Por que o restaurante tem um login separado do painel da UPVO

**A pergunta:** o dono da Terrasse pode usar o mesmo tipo de conta que você e o Fit usam?

**Não.** Quem entra no painel da UPVO tem poder sobre *todas* as empresas. Se as contas fossem da mesma tabela, um erro de permissão no futuro daria a um dono de restaurante acesso a outras empresas. Então são mundos separados:

| | Painel da UPVO | Restaurante |
|---|---|---|
| Tabela | `platform_users` | `company_users` (tem `companyId`) |
| Cookie | `token` | `company_token` |
| Dentro do JWT | `aud: "platform"` | `aud: "company"` e `cid` = id da empresa |
| Endereço | `painel.…` | `empresa.…` |

**O detalhe que mais importa (`cid`):** o JWT do restaurante carrega o id da empresa para a qual foi emitido. A API compara esse `cid` com a empresa que o **endereço** indica. Se alguém copiar o cookie da Terrasse e mandar para `padaria.seudominio`, os dois não batem e o acesso é negado. O usuário também é relido do banco a cada pedido: desativar uma conta derruba o acesso na hora (mesma ideia do painel).

**Papéis:** `OWNER` (cardápio + mesas + equipe) e `STAFF` (cardápio + mesas). O dono não consegue desativar a si mesmo nem rebaixar o último dono (a empresa nunca fica sem dono).

**Limite de tentativas (`LoginGuard`, o mesmo do painel):** três contadores ao mesmo tempo, numa janela de 15 min: 5 erros para a mesma conta **vindo do mesmo IP**, 20 erros para a mesma conta **vindo de qualquer IP**, 30 erros por IP. Cada um fecha um buraco: só o primeiro deixaria o atacante trocar de IP para recomeçar; só o segundo deixaria qualquer pessoa travar a conta de um dono de propósito com poucos erros; o terceiro segura quem testa muitas contas de um lugar só. A conta é identificada por `empresa|e-mail`, então o mesmo e-mail em dois restaurantes não se mistura.

## 2. O link de primeiro acesso (por que não "senha temporária")

**O problema:** como o dono recebe a primeira senha? No painel da UPVO você vê uma senha temporária. Para o restaurante, isso significaria **você saber a senha dele** (e mandar por WhatsApp, onde fica gravada).

**A solução:** você gera um **link** na página da empresa (botão *Gerar link de acesso*, permissão `companies.access`). Ele abre `https://terrasse.seudominio/admin/ativar#<código>` e o dono escolhe nome, e-mail e **a própria senha**. Você nunca vê a senha.

Como o link é protegido:

- O código tem 192 bits aleatórios. Ele aparece **uma vez** para você; no banco fica só o **hash sha256** (`setupCodeHash`). Se alguém ler o banco, não consegue refazer o link.
- Vale 72 horas e **uma única vez**. O consumo é uma atualização atômica (`UPDATE … WHERE hash = … AND usado = false`): dois cliques simultâneos não funcionam os dois.
- O código vai depois do `#` (fragmento). **O navegador nunca envia o fragmento ao servidor**: ele não aparece em log de Nginx, nem em histórico de proxy. O front lê o código no navegador e o manda no corpo de um `POST`.
- Gerar outro link invalida o anterior. Como o resgate faz *upsert* por (empresa, e-mail), o mesmo botão serve de **recuperação de senha** do dono.

**Por que não e-mail de "esqueci a senha"?** Exigiria servidor de e-mail, domínio verificado e tratamento de entrega, tudo isso para o dia 2. O link manual resolve o piloto e continua sendo o plano B depois. É uma decisão reversível: um fluxo por e-mail pode ser acrescentado sem mexer em quem já existe.

**Servidor secundário:** se a empresa mora em outra VPS, quem guarda o código é o servidor principal (o painel); o servidor da empresa consome o código chamando `POST /api/node/tenants/:slug/setup` com a chave do servidor. Assim o hash fica num só lugar e o link continua funcionando igual.

## 3. Fotos: onde ficam e como ficam seguras

**Decisão sua:** até 3 fotos por produto, gravadas no disco do servidor da empresa, cota de 5 GB. Alternativas que existem (para você saber o que escolheu):

| Opção | Bom | Ruim |
|---|---|---|
| **Disco da VPS** (escolhido) | simples, sem custo extra, sem conta em outro serviço | backup precisa copiar a pasta; se a VPS acabar, as fotos acabam junto |
| Banco de dados (bytea) | backup único | banco incha; consultas lentas |
| Armazenamento de objetos (R2/S3) | escala, CDN | mais uma conta, mais uma chave, mais uma conta a pagar |

Ficou no disco, com um desenho que facilita migrar para R2 depois: só `lib/files.ts` conhece o disco.

### Como o upload é protegido

1. **Corpo binário puro** (`express.raw`), não `multipart`. Menos código e menos superfície de ataque; o tipo aceito é só `image/jpeg`, `image/png`, `image/webp`, até 5 MB.
2. **Magic bytes:** o `Content-Type` é só o que o cliente *diz*. A API olha os primeiros bytes do arquivo (`FF D8 FF` = JPEG, `89 50 4E 47…` = PNG, `RIFF…WEBP` = WebP) e **rejeita se não baterem**. SVG e GIF ficam de fora de propósito: SVG pode carregar JavaScript.
3. **Nome aleatório** gerado pelo servidor; o nome que o cliente manda é ignorado. Não existe "path traversal" (`../../etc/passwd`) porque o cliente nunca escolhe parte do caminho.
4. **Pasta por empresa:** `<UPLOAD_DIR>/<id da empresa>/<arquivo>`.
5. **Servir:** a rota `/media/:arquivo` usa uma expressão regular estrita no nome, e a pasta vem da **empresa do endereço**. Pedir a foto da Terrasse pelo endereço da Padaria dá 404, mesmo sabendo o nome do arquivo. Vai com `nosniff` (o navegador não "adivinha" outro tipo) e cache `immutable` (o nome nunca é reaproveitado).
6. **No navegador**, antes de enviar, a foto é redimensionada (1600 px) e recodificada em JPEG. Isso economiza o plano de dados do restaurante e **remove os metadados EXIF**, que podem conter a localização GPS de onde a foto foi tirada. (É uma conveniência: a defesa de verdade é a do servidor.)

### A cota de 5 GB e a corrida entre dois uploads

A soma do espaço usado é `SUM(bytes)` na tabela `stored_files`. O cuidado está em **duas fotos chegando ao mesmo tempo** com 4,99 GB usados: as duas leem "cabe", as duas gravam, e a cota estoura.

Solução: dentro da transação, antes de checar a cota, a API pega um **bloqueio consultivo** do PostgreSQL por empresa: `pg_advisory_xact_lock(hashtext(companyId))`. O segundo upload espera o primeiro terminar e só então soma. O bloqueio some sozinho no fim da transação (por isso `_xact_`). Existe um teste que dispara uploads simultâneos, e eu verifiquei que **sem** o bloqueio o teste falha (teste de mutação), para ter certeza de que ele protege de verdade.

**Ordem das operações:** a linha no banco e o arquivo no disco não cabem numa transação só. A API grava o arquivo primeiro e, se a transação falhar, apaga o arquivo; no sentido contrário (apagar foto), apaga a linha primeiro e o arquivo depois. O pior caso é um arquivo órfão no disco (ocupa espaço, não aparece para ninguém), nunca uma linha apontando para uma foto que não existe.

### Como o painel da UPVO enxerga o espaço de cada empresa

O servidor principal só sabe quanto ocupa o que está no **seu** disco. Para empresas em outros servidores:

- Cada servidor secundário manda `usage[]` (id da empresa, bytes, arquivos) no sinal de vida que já enviava a cada 60 s.
- O principal valida que cada empresa citada **pertence mesmo àquele servidor** e grava `storageUsedBytes`, `storageFiles` e `storageReportedAt` na tabela `companies`.
- No principal, o número é atualizado depois de cada mudança de foto e a cada 10 min (para corrigir qualquer diferença).
- Empresa que o servidor não citou conta como 0; campo ausente no sinal (servidor antigo) deixa o valor como estava.

Na tela da empresa (UPVO) o número aparece "medido agora" (empresa no principal) ou com a hora da última medição.

## 4. Integridade entre empresas: chaves estrangeiras compostas

As tabelas de empresa **não** têm chave estrangeira para `companies` (se a empresa mora em outro servidor, a linha dela não existe no banco local; ver `05-varios-servidores.md`). Então como impedir um produto da Terrasse de apontar para uma categoria da Padaria?

Com **chave estrangeira composta**: `products (categoryId, companyId) → categories (id, companyId)`. O banco só aceita se o `companyId` dos dois lados for igual. O mesmo vale para `stored_files → products` (apagar o produto apaga as fotos do banco junto, e o arquivo no disco é removido pela API). Já a categoria é protegida com `Restrict`: o banco não deixa apagar uma categoria que ainda tem produtos. As mesas só dependem da empresa, então têm apenas índices únicos por empresa (número, QR e NFC). Mesmo que um bug no código esquecesse o filtro, o PostgreSQL recusa. É um cinto de segurança por baixo do código.

Os testes de "guarda do schema" garantem que ninguém crie por engano uma tabela com FK para `companies` fora das exceções combinadas.

## 5. Mesas, QR e NFC

- Cada mesa tem `qrCode` e `nfcCode` aleatórios de 72 bits (12 caracteres). Não são o número da mesa: quem lê "Mesa 3" na parede não consegue adivinhar o código da Mesa 4 (nem o da mesa de outro restaurante).
- Criar mesas em lote (até 200 por vez, máximo 500 por empresa). O número da mesa é único dentro da empresa (duas empresas podem ter "Mesa 1").
- **Trocar códigos:** se a plaquinha foi fotografada, perdida ou o dono quer encerrar um QR vazado, o botão gera códigos novos; os antigos deixam de funcionar. A mesa continua a mesma.
- A rota pública `GET /table/:code` tem limite de requisições por IP, porque é a única que recebe um "palpite" de código.
- **O QR é desenhado no navegador** (biblioteca `qrcode`), não no servidor: sem fila de geração, e a página de impressão funciona mesmo com internet ruim depois de carregada. O QR aponta para `https://empresa.seudominio/m/<código>`.
- A página `/admin/mesas/imprimir` já vem com CSS de impressão (esconde menus, 2 por linha, não corta cartões ao meio).

## 6. A página do cliente (estilo Instagram)

- **Categorias = "stories":** os anéis no topo; tocar numa categoria rola até ela.
- **Produto = post:** carrossel de fotos com rolagem magnética, preço com a fonte de destaque, chips de tempo de preparo e porção.
- Só aparecem **produtos ativos**; categoria sem produto ativo some. Ao ler o QR de uma mesa, aparece o selo "Mesa N".
- Tipografia: Fraunces (títulos e preço) + DM Sans (texto), instaladas como pacotes (`@fontsource-variable/*`) e não por link do Google, para não depender de serviço externo nem enviar o IP do cliente a terceiros.
- (Dia 3: o botão de pedir agora existe, ver `07-dia-3-pedidos.md`.) No Dia 2 ele ainda **não existia**: entrava no Dia 3 junto com os pedidos. Ficou aqui só o que o dia 2 prometeu: ver o cardápio, saber de qual mesa.

---

## Limitações conhecidas (sem esconder)

1. **Sem grupos de opções** (tamanho, adicionais, ponto da carne): *entregues no Dia 3 (`07-dia-3-pedidos.md`, seção 5)*; ficaram para lá junto com os pedidos, porque o preço final precisa ser calculado no servidor a partir das opções, e isso só faz sentido com o pedido existindo.
2. **Sem vídeo e sem GIF.** A cota de 5 GB já é verificada, mas hoje só conta fotos.
3. **Arquivos órfãos:** se a API cair entre gravar o arquivo e confirmar no banco, sobra um arquivo sem linha. Não aparece e não conta na cota, mas ocupa disco. Uma limpeza periódica é simples de escrever (listar a pasta, comparar com `stored_files`) e fica para depois.
4. **Backup das fotos:** o `backup.sh` agora copia `data/uploads` com `rclone copy`, mas só se `BACKUP_RCLONE_REMOTE` estiver configurado. Foto apagada pelo restaurante continua na cópia (de propósito, ver comentário no script).
5. **Docker e Nginx continuam sem teste de ponta a ponta** (não havia Docker rodando no ambiente). O Compose foi validado só na leitura (`docker compose config`). A permissão da pasta `data/uploads` (usuário 1000) é o ponto mais provável de pedir ajuste no primeiro `up`.
6. **Recuperação de senha do restaurante** é manual (você gera outro link).
7. **Equipe do restaurante** não tem "esqueci a senha" próprio: quem recupera é o dono (redefinindo) ou você, pelo link.
8. O **importador** ainda não existe (Dia 4), então a exportação do cardápio já sai no pacote, mas ainda não volta para outro servidor sozinha. As **fotos** (arquivos) entram no pacote só como lista de metadados; copiar os arquivos fica a cargo dos scripts do Dia 4.

## Como testar no seu computador

```bash
cd apps/web && npm install               # novas dependências (qrcode e as fontes)
cd ../api
npm run db:generate
npm run db:deploy                        # migration 20261126000000_cardapio_da_empresa
# opcional: UPLOAD_DIR=/caminho/para/as/fotos no .env (padrão: ./uploads)
npm run dev                              # reinicie a API
```

1. Painel (`painel.localhost:5173`) → Empresas → sua empresa → **Gerar link de acesso**.
2. Abra o link (`empresa.localhost:5173/admin/ativar#…`), crie nome, e-mail e senha.
3. Cardápio → Nova categoria → Novo produto → envie 1 a 3 fotos.
4. Mesas → Adicionar mesas → Imprimir todos os QR (ou copie o link de uma mesa e abra no celular).
5. Volte ao painel da UPVO: a empresa mostra o espaço usado (Resumo e lista).
6. Suspenda a empresa no painel: o cardápio e o `/admin` param na hora.

Testes automáticos: `TEST_DATABASE_URL=postgresql://upvo:upvo_dev_senha@localhost:5432/postgres npm test` (83 testes; 28 deles são do cardápio).

## Regras para os próximos módulos

- Tabela nova de empresa: `companyId` (UUID, **sem FK** para `companies`), FK **composta** `(id, companyId)` para as irmãs, entrada em `lib/exportPackage.ts` e teste.
- Rota nova do restaurante: dentro de `/admin` (já vem com empresa ativa + login). Rota pública: leia a empresa do **contexto** (`req.tenant`), nunca do corpo.
- Tudo que mexe em arquivo passa por `lib/files.ts` e sempre pela checagem de cota.
- Dinheiro continua em centavos inteiros; o front converte na borda (`parseBrl`/`brl`).
