# UPVO Plataforma (V2)

Plataforma única que atende **várias empresas** (cardápio digital por mesa e, depois, fidelidade, delivery, estoque…) e o **painel da UPVO**, que controla quem são as clientes, o que cada uma contratou, se pagou e tudo que foi mexido.

> Nome da marca ainda em aberto (TAPP ou TOCCA): hoje aparece como "UPVO" e muda em uma variável (`PLATFORM_BRAND`).

## O que já funciona (Dias 1 e 2)

| Peça | Estado |
|---|---|
| Painel da UPVO (celular e desktop): visão geral, empresas, recursos (flags), cobranças, atividade, equipe, conta | pronto |
| Cadastro de empresas, situação (em implantação / ativa / suspensa / cancelada) com efeito imediato | pronto |
| Liga/desliga de recursos por empresa + preço combinado + mensalidade calculada | pronto |
| Cobranças (mensalidade, implantação), dar baixa, atrasos | pronto |
| **Log de tudo** no banco: "@fit ligou o recurso Estoque na empresa X", "@matt subiu um update…" | pronto |
| Contas com permissões (dono, gerente, dev, suporte, financeiro + permissões soltas) | pronto |
| Reconhecimento da empresa pelo endereço (`empresa.seudominio`) + casca da página da empresa | pronto |
| Vários servidores: empresas em outra VPS gerenciadas pelo mesmo painel (cadastro de servidor, chave, mover empresa, online/sem sinal) | pronto (scripts de migração: Dia 4) |
| Exportar todos os dados de uma empresa (botão no painel) | pronto (equipe, cardápio, mesas, pedidos, pagamentos, avaliações; do Mercado Pago só metadados, nunca o token) |
| Docker (db, migrate, api, web) com papel limitado no banco | escrito, **não testado aqui** (ver `docs/04`) |
| **Dia 2 — Cardápio da empresa:** login do restaurante (link de primeiro acesso gerado no painel), categorias, produtos com até 3 fotos, mesas com QR/NFC, página do cliente estilo Instagram, cota de 5 GB visível nos dois painéis | pronto (`docs/06`) |
| **Dia 3 — Pedidos e equipe:** pedido pelo celular da mesa, comanda (D1–D5), grupos de opções, painel Cozinha / Comandas / Salão ao vivo (SSE), pagamentos (manual + Mercado Pago Point, conta de cada restaurante, webhook assinado), Sino do garçom, Wi-Fi na tela, Avaliações | pronto (`docs/07`); **Mercado Pago real ainda não testado**, só o de mentira (roteiro de homologação em `docs/07`, seção 12) |
| Subir na VPS, backup restaurado, scripts de migração, importador | **próxima etapa** — Dia 4 (`docs/03`) |
| **Caixa e relatórios** (fechamento de turno com contagem cega, faturamento, ticket médio, horários de pico) | pronto (`docs/10`) |
| **Estoque por ficha técnica** (insumos, ficha montada dentro do cadastro do produto, baixa automática quando a cozinha começa a preparar, saldo que **nunca fica negativo**, “Esgotado” para o cliente, entradas, perdas, contagem, alertas) | pronto (`docs/11`); preço do recurso ainda não definido |
| **Cadastro do produto em 3 passos** (informações, combos e opções com foto, insumos e estoque; prévia ao vivo; “sair sem salvar?”) e **jornada do cliente** (entrada com nº de pessoas, “para quem?”, forma de pagamento, Feed sem fim) | pronto (`docs/06` seção 7 e `docs/08`, atualização de 28/11) |
| **Fidelidade por carimbos** (cartão no celular da mesa com consentimento LGPD, carimbo automático ao pagar, prêmio trocado pelo atendente na comanda, ficha do cliente) | pronto (`docs/12`) |
| Delivery, IA, filiais | catálogo pronto, recurso ainda "em construção" |

## Estrutura

```
apps/api/        API (Node 22, Express 5, Prisma 7, PostgreSQL) — testes em src/*.test.ts
apps/web/        Front (React 19, Vite, Tailwind 4): painel da UPVO + lado da empresa
infra/nginx/     Nginx (porta de entrada, wildcard de subdomínios)
infra/db/        Script que cria o papel limitado da API no banco
infra/backup/    backup.sh e restore.sh
docs/            Leia na ordem: 00 → 07 (decisões grandes em docs/adr/)
docker-compose.yml       produção (VPS)
docker-compose.dev.yml   só o banco, para desenvolver
```

## Por onde começar

1. `docs/00-leia-primeiro.md` — em uma página: o que é, como pensamos, o que decidimos.
2. `docs/04-como-rodar.md` — colocar para rodar (desenvolvimento e VPS).
3. `docs/02-infraestrutura-e-custos.md` — a resposta sobre VPS × Supabase, nuvem, custo e "ficar no ar".
4. `docs/05-varios-servidores.md` — empresas em outra VPS, gerenciadas pelo mesmo painel.
5. `docs/06-dia-2-cardapio.md` — o cardápio da empresa: login do restaurante, fotos e cota, mesas/QR, e **por que** cada decisão.
6. `docs/07-dia-3-pedidos.md` — pedidos, comanda, cozinha, pagamentos e o painel ao vivo, com o **roteiro de homologação do Mercado Pago**. A escolha do tempo real está em `docs/adr/001-tempo-real-sse.md`.
