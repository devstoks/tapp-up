# Leia primeiro

## Em uma frase
Uma **plataforma única** onde cada restaurante é uma "empresa" (um endereço próprio, como `terrasse.seudominio.com.br`), e um **painel da UPVO** onde você controla todas elas: quem contratou o quê, quem pagou, o que ligar ou desligar — com tudo registrado.

## As três ideias que sustentam tudo

1. **Uma instalação, muitas empresas (multi-tenant).** Não sobe um servidor ou container por empresa. Existe **um** sistema e **um** banco; cada linha do banco sabe de qual empresa é. O endereço da barra do navegador diz quem é a empresa (`terrasse.…`), e quem decide isso é o servidor — nunca o navegador do cliente. O Docker serve para **empacotar as peças** (banco, API, site), não para separar empresas.
2. **Recursos são "chaves" (flags).** Delivery, fidelidade, estoque, IA, filiais já existem no catálogo, cada um com preço. Ligar ou desligar uma chave por empresa muda o que ela enxerga **e** o que entra na mensalidade. Ainda não há delivery ou estoque pronto: a chave existe, o recurso entra depois, sem mexer na estrutura.
3. **Nada muda sem deixar rastro.** Cada alteração vira uma frase no registro (log) dentro do mesmo banco, na mesma operação que fez a mudança: se a mudança falha, o log não é escrito; se a mudança vale, o log vale. O registro não pode ser editado nem apagado pela API.

## O que cada pessoa vê

- **Você e o Fit (painel):** `painel.seudominio.com.br`. Entram com conta própria. O que cada um pode fazer é restrito por permissões.
- **O restaurante e os clientes dele:** `empresa.seudominio.com.br`. Hoje é só a casca; o cardápio da V1 entra na próxima etapa.
- **Empresa suspensa (parou de pagar):** o cardápio sai do ar **na hora** (mensagem educada para o cliente final). Os dados ficam guardados. Reativar também é imediato.

## Decisões já tomadas (e por quê)

| Decisão | Motivo |
|---|---|
| Multi-tenant, não "um Docker por empresa" | 50 empresas × 3 containers = gargalo de memória e trabalho de manutenção; no multi-tenant, empresa nova = uma linha no banco. Foi o que o documento 2 recomendou. |
| VPS + Docker Compose + PostgreSQL próprio | É o que a V1 já usa (Express, Prisma, Socket.IO, webhooks do Mercado Pago). Migrar para Supabase exigiria reescrever partes do back-end. Detalhes em `02-infraestrutura-e-custos.md`. |
| Um banco só (nosso e das empresas) | Pedido seu. Separa-se por `companyId`; o painel da UPVO e as empresas dividem o mesmo PostgreSQL. |
| Mesma stack da V1 | Nada novo para aprender: Node 22, Express, Prisma, React, Vite, Tailwind. |
| Dinheiro sempre em centavos inteiros | Evita erro de arredondamento. |

## O que ainda NÃO existe

Cardápio, pedidos, comanda e pagamentos da V1 nesta pasta; fidelidade e estoque; upload de fotos/vídeos (já há o limite de 5 GB por empresa registrado, mas nada aplica ainda); cobrança automática (hoje você gera e dá baixa no painel); domínio próprio por empresa (plano avançado, depois).

## Glossário rápido

- **Empresa / tenant:** um restaurante cliente.
- **Flag / recurso:** uma funcionalidade que pode ser ligada ou desligada por empresa.
- **Painel:** o sistema interno da UPVO.
- **Migration:** arquivo que altera a estrutura do banco de forma versionada.
- **Papel do banco (`upvo_app`):** usuário limitado do PostgreSQL que a API usa em produção (ver `01-arquitetura.md`).
