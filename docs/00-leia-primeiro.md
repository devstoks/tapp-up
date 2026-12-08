# Leia primeiro

## Em uma frase
Uma **plataforma única** onde cada restaurante é uma "empresa" (um endereço próprio, como `terrasse.seudominio.com.br`), e um **painel da UPVO** onde você controla todas elas: quem contratou o quê, quem pagou, o que ligar ou desligar — com tudo registrado.

## As três ideias que sustentam tudo

1. **Uma instalação, muitas empresas (multi-tenant).** Não sobe um servidor ou container por empresa. Existe **um** sistema e **um** banco; cada linha do banco sabe de qual empresa é. O endereço da barra do navegador diz quem é a empresa (`terrasse.…`), e quem decide isso é o servidor — nunca o navegador do cliente. O Docker serve para **empacotar as peças** (banco, API, site), não para separar empresas.
2. **Recursos são "chaves" (flags).** Delivery, fidelidade, estoque, IA, filiais já existem no catálogo, cada um com preço. Ligar ou desligar uma chave por empresa muda o que ela enxerga **e** o que entra na mensalidade. O **estoque** (`11-estoque.md`) e a **fidelidade** (`12-fidelidade.md`) já estão prontos; delivery, IA e filiais ainda não: a chave existe, o recurso entra depois, sem mexer na estrutura.
3. **Nada muda sem deixar rastro.** Cada alteração vira uma frase no registro (log) dentro do mesmo banco, na mesma operação que fez a mudança: se a mudança falha, o log não é escrito; se a mudança vale, o log vale. O registro não pode ser editado nem apagado pela API.

## O que cada pessoa vê

- **Você e o Fit (painel):** `painel.seudominio.com.br`. Entram com conta própria. O que cada um pode fazer é restrito por permissões.
- **O restaurante e os clientes dele:** `empresa.seudominio.com.br`. O dono entra em `/admin` com login próprio (a primeira senha ele mesmo cria, por um link que você gera no painel) e cuida do cardápio, das fotos e das mesas; o cliente vê o cardápio lendo o QR da mesa, no visual noturno da v13 (tela inicial, lista com fotos e Feed de cada produto: ver `14-novo-fluxo-do-cliente.md`; o visual da V1 está em `08-visual-da-v1-no-v2.md`). Para subir numa VPS e mover empresas entre servidores: `09-dia-4-subir-na-vps.md`. Caixa do dia e relatórios do dono: `10-caixa-e-relatorios.md`. Estoque por ficha técnica: `11-estoque.md`. Clube de fidelidade por carimbos (cartão no celular da mesa, prêmio trocado na comanda): `12-fidelidade.md`. A janela da comanda por pessoas (quem pediu o quê, parte de cada um, cartão de fidelidade por pessoa) e a nova barra lateral: `13-comanda-por-pessoas.md`. O **novo fluxo do cliente** (Entrada — quantas pessoas / "você é uma destas pessoas da mesa?" — → Início → lista com fotos → Feed do produto → escolhas → revisão → comanda, visual noturno) e como testar no celular: `14-novo-fluxo-do-cliente.md`. O **painel novo (visual claro premium)** e a **proposta de backend** (a Visão do dia do dono já existe em `/admin/hoje`): `15-proposta-backend-painel.md`. O **PIN da equipe** (tablet do balcão: "Quem está usando?", Equipe e PINs, sessão de balcão, `PIN_PEPPER`): `17-pin-da-equipe.md`. A **nova versão** (painel da UPVO novo, cor e logo da empresa, assistente de primeiros passos e passeio simulado por cargo): `18-nova-versao-upvo-e-primeiros-passos.md`.
- **Empresa suspensa (parou de pagar):** o cardápio sai do ar **na hora** (mensagem educada para o cliente final). Os dados ficam guardados. Reativar também é imediato.

## Decisões já tomadas (e por quê)

| Decisão | Motivo |
|---|---|
| Multi-tenant, não "um Docker por empresa" | 50 empresas × 3 containers = gargalo de memória e trabalho de manutenção; no multi-tenant, empresa nova = uma linha no banco. Foi o que o documento 2 recomendou. |
| VPS + Docker Compose + PostgreSQL próprio | É o que a V1 já usa (Express, Prisma, Socket.IO, webhooks do Mercado Pago). Migrar para Supabase exigiria reescrever partes do back-end. Detalhes em `02-infraestrutura-e-custos.md`. |
| Um banco só (nosso e das empresas) | Pedido seu. Separa-se por `companyId`; o painel da UPVO e as empresas dividem o mesmo PostgreSQL. |
| Mesma stack da V1 | Nada novo para aprender: Node 22, Express, Prisma, React, Vite, Tailwind. |
| Várias VPS, um painel só (empresa mora em um servidor; os dados ficam nele) | Você pediu continuar gerenciando por um sistema só mesmo com empresas em outra VPS. O painel principal guarda o controle; o servidor secundário pergunta a ele se a empresa está ativa. Ver `05-varios-servidores.md`. |
| Dinheiro sempre em centavos inteiros | Evita erro de arredondamento. |

## O que ainda NÃO existe

Delivery, IA e filiais (o catálogo existe, o recurso ainda não); pagamento online pelo celular do cliente (hoje o cliente paga na maquininha ou no caixa); estorno de pagamento da Point dentro do sistema (hoje é no app do Mercado Pago); vídeos (as fotos e a cota de 5 GB por empresa já funcionam); cobrança automática (hoje você gera e dá baixa no painel); domínio próprio por empresa (plano avançado, depois).

## Glossário rápido

- **Empresa / tenant:** um restaurante cliente.
- **Flag / recurso:** uma funcionalidade que pode ser ligada ou desligada por empresa.
- **Painel:** o sistema interno da UPVO.
- **Migration:** arquivo que altera a estrutura do banco de forma versionada.
- **Papel do banco (`upvo_app`):** usuário limitado do PostgreSQL que a API usa em produção (ver `01-arquitetura.md`).
