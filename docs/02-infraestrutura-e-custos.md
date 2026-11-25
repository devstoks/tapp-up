# Infraestrutura, nuvem e custos

> Valores conferidos em 25/11/2026 em páginas públicas. Promoção de VPS muda e **renova mais cara**: confirme na página do plano antes de pagar.

## Resposta curta

**Comece com uma VPS (Hostinger KVM 4, datacenter em São Paulo) rodando Docker Compose com PostgreSQL próprio, Cloudflare na frente, e backup com cópia fora da VPS.** Não use Supabase agora. Não crie um container por empresa. Quando crescer, as mídias vão para o Cloudflare R2 e o banco pode ir para um PostgreSQL gerenciado **mudando só uma variável** (`DATABASE_URL`), porque usamos PostgreSQL puro.

## VPS × Supabase

| | VPS + Docker + PostgreSQL | Supabase |
|---|---|---|
| O que resolve | Hospeda **tudo**: front, API, banco | Só o **banco** (e extras: login, storage, realtime) |
| A API (Express, Socket.IO, webhook do Mercado Pago) | roda na própria VPS | **continua precisando de uma hospedagem** além do Supabase → você paga as duas coisas |
| Custo | um valor fixo por mês | Pro a partir de US$ 25/mês + computação e consumo acima do incluído; o plano grátis **pausa o projeto após 1 semana sem uso** |
| Esforço agora | quase nenhum: é o que a V1 já faz | reescrever autenticação/acesso a dados para usar os recursos dele, ou usar só o banco (e então o ganho é pequeno) |
| Quem cuida de backup, atualização, segurança | você | ele (parte disso) |
| Preso ao fornecedor? | não | só se usar os recursos extras dele |

Pesa a favor da VPS agora: prazo de 4 dias, stack igual à da V1, custo previsível e **sem trabalho de reescrita**. Pesa a favor do Supabase/banco gerenciado **no futuro**: backup e recuperação do banco feitos por terceiros, quando houver receita para pagar por isso. Como o sistema usa PostgreSQL puro, essa troca depois é barata.

## Qual nuvem

Para clientes no Rio, **servidor no Brasil** reduz a latência. A Hostinger tem datacenter em São Paulo, e o plano **KVM 4 tem 4 vCPU, 16 GB de RAM, 200 GB NVMe e 16 TB de tráfego** — folgado para começar. Referência de preço de um site de comparação: perto de **R$ 49/mês no período promocional (contrato longo)** e **cerca de R$ 130/mês na renovação** (em dólar: US$ 12,99 → US$ 28,99). O "R$ 59,99" do documento 2 não bate com isso; trate-o como aproximação. Planejar o orçamento pelo valor de **renovação** evita susto.

Alternativas em São Paulo existem (Vultr, Akamai/Linode, UltaHost), geralmente mais caras para a mesma memória. Serviços grandes (AWS, Google Cloud, Azure) funcionam, mas custam mais e pedem mais conhecimento; não compensam neste estágio.

## Custo mensal estimado no começo

| Item | Custo |
|---|---|
| VPS KVM 4 | ~R$ 49 (promo) a ~R$ 130 (renovação) |
| Domínio (.com.br) | cerca de R$ 40 por **ano** (confira) |
| Cloudflare (DNS, HTTPS, proteção) plano grátis | R$ 0 |
| Cópia dos backups fora da VPS (R2, dentro dos 10 GB grátis) | R$ 0 no começo |
| **Total** | **~R$ 50 a 130/mês** |

## Fotos e vídeos: cota de 5 GB por empresa

A cota de 5 GB por empresa fica **registrada** em cada empresa (`storageQuotaMb`, editável no painel). **A aplicação da cota** (recusar upload quando passar) entra junto com o upload de mídia, que é etapa futura; hoje nada ocupa espaço.

Início: arquivos no disco da VPS. Cabe para algumas dezenas de empresas, mas lembre que o disco também guarda o banco e os backups. Ponto de virada: **por volta de 20 empresas usando a cota cheia (100 GB)**, mova as mídias para o **Cloudflare R2**. Preços do R2: US$ 0,015 por GB-mês, 10 GB grátis, **sem taxa de saída de dados**. Exemplo: 100 GB ≈ (100 − 10) × 0,015 ≈ **US$ 1,35/mês**; 500 GB (100 empresas com a cota cheia) ≈ US$ 7,35/mês, mais as operações de leitura/gravação, que no começo ficam no grátis. O código de upload deve ser escrito com uma camada de "armazenamento" trocável, para essa mudança não exigir reescrita.

## "Sempre no ar": o que é realista

Alta disponibilidade de verdade (dois servidores, um assume se o outro cai) tem custo e complexidade que não fazem sentido no dia 1. O caminho em degraus:

1. **Agora — recuperação rápida.** Tudo em código (`docker-compose.yml`), backup do banco **todo dia com cópia fora da VPS** (`infra/backup/backup.sh`), restauração **testada** (`restore.sh`), Cloudflare na frente com TTL baixo. Se a VPS morrer, em cerca de **30 a 60 minutos** (meta, não garantia) você sobe uma nova, restaura o último backup e aponta o DNS. Perda máxima: o que entrou desde o último backup (ajuste a frequência: de hora em hora é barato).
2. **Quando houver receita — servidor reserva "morno".** Uma segunda VPS menor, em outro datacenter, com o Compose pronto e o banco restaurado por rotina (ou réplica do PostgreSQL). Troca manual do DNS em minutos.
3. **Quando fizer sentido — banco gerenciado + duas cópias da API** atrás de um balanceador (Cloudflare Load Balancing é pago). Aí sim "cai um e o outro segura".

O que **protege as empresas hoje, sem servidor extra:** a API guarda a empresa em cache por 15 s e continua atendendo se o banco der um solavanco curto; o Docker reinicia sozinho um container que cair (`restart: unless-stopped`).

## Cloudflare e domínio: como fica

- Domínio da plataforma (ainda não decidido; TAPP ou TOCCA): aponte o DNS para a Cloudflare.
- Dois registros: `painel` e um **curinga** `*` apontando para o IP da VPS (proxy ligado). Empresa nova **não exige mexer no DNS**.
- Certificado: o certificado gratuito da Cloudflare cobre `dominio.com.br` e `*.dominio.com.br` (um nível), suficiente para `empresa.dominio.com.br`. Use o modo **"Full (strict)"** com um *Origin Certificate* instalado no Nginx para o trecho Cloudflare → VPS também ir criptografado. (Nesta versão o Nginx escuta só na porta 80, então no início só o modo "Flexible" funciona; ligar o HTTPS na origem é um passo do dia 4, documentado em `04-como-rodar.md`.)
- **Domínio próprio de cada empresa** (`cardapio.restaurante.com.br`) fica como plano avançado, depois: exige certificado por domínio e uma tabela de domínios; a arquitetura já comporta, mas não está feito.

## Por que NÃO um container por empresa

Com 50 empresas × (front + API + banco) seriam 150 containers: memória, portas, atualização e backup multiplicados por 50, e cada versão nova precisaria ser aplicada 50 vezes. No modelo atual: **uma versão, um deploy**, qualquer número de empresas; o isolamento é feito por `companyId` e testado. O Docker continua útil: empacota db, API e web de forma padronizada e reproduzível em qualquer VPS.
