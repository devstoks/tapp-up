# 20 · Modo demonstração (dados de mentira para mostrar o sistema)

> **Para quê:** mostrar o sistema "vivo" a um possível cliente sem esperar três meses de movimento. Em uma empresa (a sua, de teste) você liga o modo e ela ganha meses de comandas, pedidos, clientes de fidelidade e avaliações fictícias, mais algumas mesas abertas **agora**. Desligou, tudo some.
> **Quem usa:** só o **dono da plataforma** (você e o sócio). Nem quem tem permissão de ligar recursos enxerga o botão.
> **Onde cada passo roda** está escrito junto de cada comando.

## 1. Como ligar (uma vez, na VPS)

Por segurança o botão vem **bloqueado**. Produção de verdade nunca gera dado falso por acidente.

1. **No terminal da VPS** (`ssh root@SEU_IP`), na pasta do projeto (`cd /opt/upvo`):
   ```bash
   nano .env            # acrescente (ou troque) a linha:  ENABLE_DEMO_DATA=1
   docker compose up -d api
   ```
2. **No navegador**, painel da UPVO → *Empresas* → escolha a empresa → aba **Resumo** → card **Modo demonstração**.

> Use em uma empresa **sua** (de teste). Não ligue em cliente que já usa de verdade: a faixa "Modo demonstração" aparece para todos da empresa e os números dos relatórios passam a incluir os fictícios.

## 2. O que o botão faz

- **Gerar dados de demonstração** (escolha de 1 a 6 meses, padrão 3). Usa o cardápio e as mesas que a empresa **já tem**. Se a empresa está vazia, ele cria sozinho um **cardápio de exemplo** (do nicho dela) e **10 mesas**; esses dois ficam como cadastro normal mesmo depois de desligar a demonstração.
  - Comandas fechadas (pagas e algumas canceladas), com 1 a 4 pessoas, vários pedidos, pagamento em Pix, cartão, dinheiro e maquininha (algumas contas divididas), movimento maior no fim de semana e nos horários de almoço e jantar.
  - Clientes de fidelidade com histórico de compras e avaliações (nota e comentário).
  - **Mesas em uso agora:** comandas abertas em andamento (pedidos recebidos, preparando, prontos), só em mesas livres.
  - Tudo é marcado `isDemo`. A empresa vê uma faixa amarela **"Modo demonstração"** no topo do painel, e o Histórico mostra a etiqueta *Demonstração* nas comandas fictícias.
- **Baixar planilha:** CSV só das comandas fictícias (para você conferir os números da demonstração).
- **Desligar e apagar dados fictícios:** apaga **somente** o que tem a marca de demonstração (comandas, pedidos, pagamentos, clientes, avaliações) e tira a faixa. O que foi criado de verdade não é tocado.
- Com a demonstração ligada, **exportar os dados da empresa fica bloqueado** (erro `DEMO_ON`): o arquivo misturaria dado falso com real.

## 3. Como é feito por dentro (para consertar ou remover)

| Peça | Onde |
|---|---|
| Chave de segurança do servidor | `ENABLE_DEMO_DATA=1` no `.env` → `apps/api/src/env.ts` (`demoData`) |
| Rotas (só OWNER da plataforma) | `apps/api/src/routes/platformDemo.ts`, montada em `app.ts` junto de `/companies` |
| Gerador, contagem e limpeza | `apps/api/src/demo/random.ts` e `demo/generate.ts` |
| "Está ligado?" | linha em `company_features` com a chave `demo_data` (fora do catálogo, não entra na cobrança) |
| Marca nos dados | colunas `isDemo` em `tabs` e `loyalty_customers` (o resto é apagado pelas comandas) |
| Bloqueio da exportação | `apps/api/src/lib/exportPackage.ts` (409 `DEMO_ON`) |
| Etiqueta no Histórico | `lib/tabHistory.ts` (`isDemo`, filtro `onlyDemo`) e `staff/History.tsx` |
| Tela no painel da UPVO | `apps/web/src/panel/DemoCard.tsx` (uma linha em `CompanyDetail.tsx`) |
| Faixa na empresa | `apps/web/src/tenant/admin/DemoBanner.tsx` (duas linhas em `AdminApp.tsx`) |
| Testes | `apps/api/src/v17.test.ts` (grupo "modo demonstração") |

Detalhes que importam:
- Só roda em empresa cujo servidor é o **principal**; empresa em outra VPS recebe aviso (`DEMO_OTHER_SERVER`).
- Os números de pedido seguem a sequência da empresa e os pagamentos respeitam a chave de idempotência, então nada colide com dados reais.
- As mesas abertas "agora" usam o índice de uma comanda ativa por mesa: só entram em mesas livres.

## 4. Como remover o recurso por completo (se um dia não quiser mais)

1. Desligue em todas as empresas (botão **Desligar e apagar**) — isso já limpa os dados.
2. Apague: `apps/api/src/demo/` (pasta), `apps/api/src/routes/platformDemo.ts`, `apps/web/src/panel/DemoCard.tsx`, `apps/web/src/tenant/admin/DemoBanner.tsx`, o grupo "modo demonstração" de `v17.test.ts`.
3. Tire as linhas que os usavam: em `app.ts` (import e `secured.use('/companies', platformDemoRoutes(ctx))`), `env.ts` (`demoData`), `lib/exportPackage.ts` (a recusa `DEMO_ON`), `panel/CompanyDetail.tsx` (`<DemoCard/>`), `tenant/admin/AdminApp.tsx` (`<DemoBanner/>`), `ENABLE_DEMO_DATA` no `docker-compose.yml` e `.env.example`.
4. Opcional: as colunas `isDemo` podem ficar (inofensivas, sempre `false`); para tirá-las, crie uma migration nova com `ALTER TABLE ... DROP COLUMN "isDemo"`. **Não edite** a migration antiga `20261209120000_...`.

## 5. Simulador de maquininha (fora desta rodada)

A pesquisa sobre rodar o sistema dentro de maquininhas Android está em `19-pesquisa-maquininhas-android.md`. Dá para **simular** o formato (tela pequena, vertical, só com Salão/pagamento) abrindo o painel no navegador em 390×844 ou 480×800; um "moldura de maquininha" dentro do painel ficou como próxima ideia, só se você quiser apresentar assim.
