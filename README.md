# UPVO Plataforma (V2)

Plataforma única que atende **várias empresas** (cardápio digital por mesa e, depois, fidelidade, delivery, estoque…) e o **painel da UPVO**, que controla quem são as clientes, o que cada uma contratou, se pagou e tudo que foi mexido.

> Nome da marca ainda em aberto (TAPP ou TOCCA): hoje aparece como "UPVO" e muda em uma variável (`PLATFORM_BRAND`).

## O que já funciona (Dia 1 — fundação)

| Peça | Estado |
|---|---|
| Painel da UPVO (celular e desktop): visão geral, empresas, recursos (flags), cobranças, atividade, equipe, conta | pronto |
| Cadastro de empresas, situação (em implantação / ativa / suspensa / cancelada) com efeito imediato | pronto |
| Liga/desliga de recursos por empresa + preço combinado + mensalidade calculada | pronto |
| Cobranças (mensalidade, implantação), dar baixa, atrasos | pronto |
| **Log de tudo** no banco: "@fit ligou o recurso Estoque na empresa X", "@matt subiu um update…" | pronto |
| Contas com permissões (dono, gerente, dev, suporte, financeiro + permissões soltas) | pronto |
| Reconhecimento da empresa pelo endereço (`empresa.seudominio`) + casca da página da empresa | pronto |
| Docker (db, migrate, api, web) com papel limitado no banco | escrito, **não testado aqui** (ver `docs/04`) |
| Cardápio, pedidos, comanda, pagamentos da V1 | **próxima etapa** (`docs/03`) |
| Fidelidade, estoque, delivery, IA, filiais | catálogo pronto, recurso ainda "em construção" |

## Estrutura

```
apps/api/        API (Node 22, Express 5, Prisma 7, PostgreSQL) — testes em src/*.test.ts
apps/web/        Front (React 19, Vite, Tailwind 4): painel da UPVO + lado da empresa
infra/nginx/     Nginx (porta de entrada, wildcard de subdomínios)
infra/db/        Script que cria o papel limitado da API no banco
infra/backup/    backup.sh e restore.sh
docs/            Leia na ordem: 00 → 04
docker-compose.yml       produção (VPS)
docker-compose.dev.yml   só o banco, para desenvolver
```

## Por onde começar

1. `docs/00-leia-primeiro.md` — em uma página: o que é, como pensamos, o que decidimos.
2. `docs/04-como-rodar.md` — colocar para rodar (desenvolvimento e VPS).
3. `docs/02-infraestrutura-e-custos.md` — a resposta sobre VPS × Supabase, nuvem, custo e "ficar no ar".
