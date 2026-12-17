# 24 — Cloudflare (plano gratuito) e vídeos dos pratos no R2

Duas coisas neste guia, as duas no painel da Cloudflare, sem custo para começar:

1. **Cache da Cloudflare** para fotos e arquivos do app (tira peso da VPS sem mudar nada no código).
2. **Cloudflare R2** para guardar os **vídeos dos pratos** (até 15 s).

> Por que os vídeos vão para o R2 e as fotos não: os termos do plano gratuito da Cloudflare não deixam usar a rede
> dela para entregar **vídeo** que mora fora dela (na nossa VPS). Vídeo guardado **no próprio R2** pode. Fotos podem
> continuar na VPS, passando pelo cache.

---

## Parte 1 — Cache da Cloudflare (plano gratuito)

O que o servidor já faz (nada para configurar aqui):

| Caminho | Cabeçalho que a VPS manda | Quem guarda |
|---|---|---|
| `/assets/*` (JS, CSS com nome único) | `public, max-age=31536000, immutable` | Cloudflare e celular, 1 ano |
| `/api/tenant/media/<arquivo>.jpg/.png/.webp` (fotos) | `public, max-age=31536000, immutable` | Cloudflare e celular, 1 ano |
| `index.html` | `no-cache` | ninguém (sempre a versão nova) |
| resto de `/api/*` (JSON, tempo real) | sem cache | ninguém |

A Cloudflare já guarda sozinha arquivos `.js`, `.css`, `.jpg`, `.png` e `.webp` que vêm com cabeçalho público. Os passos
abaixo só deixam isso **garantido e explícito**, e desligam o que atrapalha o tempo real.

### 1.1 — Confira o básico (domínio `up-vo.com`)

1. **SSL/TLS › Visão geral**: modo **Completo (estrito)** — já está assim desde a subida na VPS.
2. **Speed › Otimização**: **Rocket Loader desligado** (ele reescreve o JavaScript do app e pode quebrar telas).
3. **Caching › Configuração**: *Nível de cache* = **Padrão**; *TTL do cache do navegador* = **Respeitar cabeçalhos existentes**.
4. **Caching › Tiered Cache**: ligue **Smart Tiered Cache** (gratuito: menos idas até a VPS).

### 1.2 — Regra de cache das fotos

**Caching › Cache Rules › Criar regra** (o plano gratuito tem até 10 regras):

- Nome: `Fotos do cardápio`
- Quando: *Campo* `URI Path` *operador* `starts with` *valor* `/api/tenant/media/`
- Então: **Eligible for cache** (Qualificado para cache)
  - *Edge TTL*: **Use cache-control header if present** (respeita o 1 ano que a VPS manda)
  - *Browser TTL*: **Respect origin**
  - *Cache key*: deixe o padrão (o endereço inclui o subdomínio da empresa, então cada casa tem o seu cache)
- Salvar e **implantar**.

### 1.3 — Regra para NÃO guardar a API

Mesma tela, outra regra, **colocada antes** (ordem importa só se um dia alguém mexer no nível de cache):

- Nome: `API sem cache`
- Quando: `URI Path` `starts with` `/api/` **e** `URI Path` `does not start with` `/api/tenant/media/`
- Então: **Bypass cache**

> O tempo real (SSE) já passa pela Cloudflare: a resposta é `text/event-stream` e o servidor manda um "ainda estou aqui" a
> cada 25 s, antes do limite de 100 s da Cloudflare.

### 1.4 — Como conferir

No celular ou no navegador, abra uma foto do cardápio (`https://<empresa>.up-vo.com/api/tenant/media/<arquivo>.jpg`) duas
vezes e veja os cabeçalhos da resposta (no Mac: `curl -sI <endereço>`). Na segunda vez deve aparecer `cf-cache-status: HIT`.

---

## Parte 2 — Vídeos dos pratos no Cloudflare R2

### Quanto custa (preços da Cloudflare em dez/2026)

- Os primeiros **10 GB guardados por mês são grátis**; depois, US$ 0,015 por GB por mês.
- **Saída (gente assistindo) é grátis**, sem limite. Esse é o motivo de usar o R2.
- Operações: envio de vídeo é "classe A" (1 milhão grátis/mês), cada vez que alguém assiste é "classe B" (10 milhões grátis/mês).

Conta de padaria: um vídeo de 10 s gravado em 1080p tem ~8 a 20 MB. 30 pratos com vídeo ≈ 0,5 GB por casa.
**10 GB grátis ≈ 20 casas com 30 vídeos cada.** Depois disso, ~US$ 0,01 por casa por mês. Os vídeos contam na cota de
espaço da casa (5 GB por padrão), igual às fotos.

### 2.1 — Criar o bucket

1. Painel da Cloudflare › **R2 Object Storage** › (na primeira vez pede um cartão, mesmo no gratuito) › **Create bucket**.
2. Nome: `tappup-midia` (minúsculas). Localização: **Automatic**. Classe: **Standard**. Criar.

### 2.2 — Endereço público do bucket (`midia.up-vo.com`)

1. Entre no bucket › **Settings** › **Custom Domains** › **Connect Domain**.
2. Digite `midia.up-vo.com` › Continue › Connect. A Cloudflare cria o DNS sozinha (o domínio já está nela).
3. Espere o status ficar **Active** (1 a 5 minutos).

> Não ligue o "r2.dev subdomain" (é só para testes e tem limite de velocidade).

Regra de cache para os vídeos (opcional, recomendado): **Caching › Cache Rules › Criar regra**
`Hostname` `equals` `midia.up-vo.com` → **Eligible for cache**, Edge TTL **Use cache-control header if present**.
(Cada vídeo sobe com `public, max-age=31536000, immutable`; o nome é sorteado e o arquivo nunca muda.)

### 2.3 — Chave de acesso só para este bucket

1. **R2 Object Storage** › **Manage API tokens** (ou *API › Manage API Tokens*) › **Create API token** (tipo *Account*).
2. Nome: `tappup-api-vps`. Permissão: **Object Read & Write**. *Specify bucket*: **só** `tappup-midia`. TTL: sem prazo.
3. Criar. A tela mostra **uma única vez**: *Access Key ID* e *Secret Access Key*. Mostra também o endereço
   `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` — o `<ACCOUNT_ID>` é o seu Account ID.

> A chave secreta vai **direto no `.env` da VPS**. Não mande no chat, não cole no git, não deixe em print.

### 2.4 — Colocar no `.env` da VPS

No terminal do Mac:

```bash
ssh root@SEU_IP_DA_VPS
```

Na VPS:

```bash
nano /opt/upvo/.env
```

Acrescente (com os seus valores):

```
R2_ACCOUNT_ID=seu_account_id
R2_ACCESS_KEY_ID=sua_access_key_id
R2_SECRET_ACCESS_KEY=sua_secret_access_key
R2_BUCKET=tappup-midia
R2_PUBLIC_URL=https://midia.up-vo.com
```

Salvar (`Ctrl+O`, `Enter`, `Ctrl+X`) e reiniciar só a API:

```bash
cd /opt/upvo && docker compose up -d api
```

### 2.5 — Como conferir

1. Painel da casa › Cardápio › editar um produto › **Vídeo do prato** › escolher um vídeo de até 15 s › Salvar.
2. No R2 (bucket › Objects) aparece uma pasta com o id da empresa e o arquivo `.mp4`.
3. No cardápio do cliente, o vídeo aparece **antes das fotos**, sem som, repetindo.

Sem o R2 configurado, o vídeo fica no disco da VPS (`data/uploads/<empresa>/`). Serve para testar, mas **não use assim
em produção** (regra da Cloudflare acima). Vídeos que subirem antes do R2 continuam no disco até serem trocados.

---

## Regras do vídeo (o servidor confere lendo o próprio arquivo)

| Regra | Por quê | O que a tela diz |
|---|---|---|
| MP4 ou MOV | é o que sai da câmera do celular | "Envie o vídeo como ele sai da câmera do celular" |
| H.264 (não HEVC/H.265) | HEVC não toca em muitos Android | iPhone: *Ajustes › Câmera › Formatos › "Mais compatível"* |
| Até 15 s (folga de 0,5 s) | vídeo curto mostrando o prato | "O limite é 15 segundos: corte no próprio celular" |
| Até 40 MB | 15 s em 1080p cabem com folga | "Grave em 1080p (não em 4K)" |
| 1 por produto | o vídeo é a "capa animada" | "Apague o atual para enviar outro" |

O servidor **não converte** vídeo (converter come processador da VPS que atende todas as casas). Por isso as regras acima.

No cardápio: o vídeo toca **só quando está na tela** (os outros ficam parados e baixam só o começo), sem som
(o navegador só deixa tocar sozinho vídeo sem som) e com a primeira foto do prato aparecendo enquanto carrega.
No modo "Feed" (stories), o vídeo passa inteiro antes de ir para a foto seguinte.

## Onde está no código

- `apps/api/src/lib/video.ts` — leitura do MP4 (duração, codec), envio/remoção no R2, endereço público.
- `apps/api/src/routes/tenantMenu.ts` — `POST/DELETE /api/tenant/admin/products/:id/video`.
- `apps/api/src/routes/tenantPublic.ts` — `video` no produto do cardápio.
- `apps/web/src/tenant/admin/product/VideoPicker.tsx` — escolher/trocar/tirar no editor do produto.
- `apps/web/src/tenant/customer/FeedSlide.tsx` — `VideoSlide` (tocar só na tela).
- `infra/nginx/upvo-app.inc` — só a rota de envio do vídeo aceita corpo de até 45 MB.
- Migrações `20261217000000_video_do_prato` e `20261217000100_video_do_prato_regras`.
