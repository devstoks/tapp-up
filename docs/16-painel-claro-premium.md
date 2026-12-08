# 16 · Painel do restaurante: visual "claro premium"

O `/admin` (dono e equipe, tablet e celular) tem um visual próprio, claro e limpo. **O cardápio do cliente (v13 noturno) e o `/panel` da UP-VO não mudam.** Este documento explica como o visual funciona, para você (e eu) aplicarmos nas telas que faltam sem reaprender nada.

## Como o visual é ligado só no /admin

1. `AdminApp` coloca a classe `adm` na tag `<html>` enquanto o `/admin` está aberto e tira ao sair (`useAdminTheme`). Tem que ser no `<html>` porque modais e avisos são desenhados pelo React **fora** da página e só herdariam as cores se a classe estivesse no topo.
2. Em `index.css`, `html.adm { ... }` **troca o valor das variáveis** que o painel já usava (`--color-page`, `--color-ink`, `--color-brand`...). Nenhuma tela precisou mudar de classe para ganhar a cara nova.
3. O que é de verdade novo (azul "em pagamento", laranja de acento, bolinhas de estado) são tokens **novos**, sem efeito fora do `/admin`.

## Paleta

| Papel | Valor | Observação |
|---|---|---|
| Fundo da página | `#F2F2F5` | `--color-page` / `--color-soft` |
| Cartão | `#FFFFFF`, raio 22 px, sombra `0 1px 2px rgba(0,0,0,.04), 0 10px 30px rgba(0,0,0,.05)` | sem borda grossa (`.ui-card`, `--adm-shadow`) |
| Texto / secundário | `#1D1D1F` / `#6E6E73` | secundário passa de 4,5:1 sobre o fundo |
| Botão principal | `#1D1D1F`, letra branca, 46–54 px | `--color-brand` virou o preto da tinta |
| Botão secundário | `#F2F2F5`, sem borda | |
| Laranja da marca | `#F08A24` (`accent`) | só detalhe: logo, ícone ativo do menu, barras em destaque. Texto laranja sobre branco: `#B2560A` (`accent-ink`) |
| Fonte | DM Sans (já carregada) | títulos também; a serifada Fraunces só no cardápio do cliente |

### Cores de estado (iguais no Salão, Comandas, Cozinha e Visão do dia; sempre bolinha + palavra)

| Estado | Bolinha | Texto | Fundo claro |
|---|---|---|---|
| Livre | tracejado `#C7C7CC` | cinza | |
| Aberta | `#34C759` | `#1A7F37` | `#E3F3E8` |
| Pediu a conta | `#FF9F0A` | `#A35C00` | `#FFF1DB` |
| Em pagamento | `#0A84FF` | `#0062CC` | `#E3EEFD` (azul; **não** é mais a cor da marca) |
| Alerta | `#E5484D` | `#C4271C` | `#FDE4E4` |

Tokens: `bg-dot-ok|warn|info|bad|free`, `text-ok|warn|info|bad`, `bg-ok-soft|warn-soft|info-soft|bad-soft`.

## Peças prontas (use estas nas telas novas)

| Peça | Onde | Para quê |
|---|---|---|
| `StateChip`, `StateDot`, `STATE`, `uiState(tabStatus)` | `admin/kit.tsx` | Estado da mesa/comanda: sempre a mesma cor e a palavra |
| `IconSquare` | `admin/kit.tsx` | Ícone no quadradinho colorido do grupo (`day` laranja, `house` verde, `mgmt` azul) |
| `SegTabs` | `admin/kit.tsx` | Escolher entre poucas opções ("Todas / Ocupadas / Chamando") |
| `Initial` | `admin/kit.tsx` | Bolinha com a inicial da pessoa |
| `Sidebar`, `MobileBar`, `MorePage` | `admin/Sidebar.tsx` | O menu (um componente só; a lista de grupos é montada no `AdminApp`) |
| `AuthShell`, `FieldGroup`, `GroupField` | `admin/AuthShell.tsx` | Telas de entrada (painel escuro + formulário agrupado) |
| `Button`, `Card`, `Badge` (tom `info`) | `panel/ui.tsx` | Já herdam o visual: botão primário preto, cartão com sombra |
| `TabSide` | `staff/TabSide.tsx` | Resumo da comanda no painel fixo do Salão |
| `Today` (Visão do dia) | `staff/Today.tsx` | Home do dono: 4 números, vendas por hora, "Precisa de você" (ver abaixo) |

## Regras de legibilidade (valem para toda tela nova)

Alvo de toque ≥ 44 px; campos com 16 px (o iPhone não dá zoom); contraste 4,5:1 no texto; botão só com ícone leva `aria-label`; estado nunca só por cor (bolinha **e** palavra); nada de rolagem horizontal em 390 px.

## O que já está no visual novo e o que falta

Feito: menu lateral e celular, Salão com painel de comanda, Cozinha em 3 colunas, tela Entrar (e ativação), **Visão do dia** (home do dono), **Quem está usando? / Equipe e PINs** (PIN da equipe: `17-pin-da-equipe.md`). A janela completa da comanda herdou as cores (e o azul de "Em pagamento"). **Falta** repetir o padrão em Comandas, Caixa, Cardápio, Estoque, Clientes, Relatórios e Ajustes: hoje elas só ganharam as cores novas.

## Visão do dia (`/admin/hoje`, só o dono)

É a tela inicial do **dono** (`/admin` leva para ela; a equipe continua caindo na Cozinha e nem vê o item no menu; `/admin/hoje` para a equipe volta para a Cozinha). Nada de API nova: tudo vem de rotas que já existiam.

| Bloco | De onde vem | Regra |
|---|---|---|
| Faturamento hoje | `GET /reports/summary` (de hoje a hoje) | Comandas **pagas** hoje (mesma definição dos Relatórios) |
| Ticket médio · "por pessoa" | idem | Por comanda; por pessoa só das comandas que informaram a mesa |
| Mesas ocupadas "5 de 16" | `GET /tabs` + `GET /tables` | Comandas ativas ÷ mesas cadastradas |
| Na cozinha | `GET /orders` | Pedidos **Novos + Preparando** (Pronto já saiu da cozinha). "O mais antigo há X min": cinza, âmbar ≥ 8 min, vermelho ≥ 15 min |
| Vendas por hora | `byHour` do relatório | Valor dos **pedidos feitos** em cada hora (sem cancelados, inclui comandas ainda abertas). Mostra da primeira venda até agora (mínimo 6 colunas). Pico em laranja `#F08A24`, o resto em pêssego; valor ao passar o mouse/tocar/Tab; "Ver em tabela" para quem prefere números |
| Mais pedido · formas de pagamento | `topProducts`, `byMethod` | Cartão junta a maquininha da casa e a do Mercado Pago (a API não separa crédito de débito nos pagamentos) |
| Precisa de você | comandas, estoque, avaliações, caixa | Contas pedidas (mais antiga primeiro) · insumos para repor (até 3 + "mais N") · avaliações de 1–2 estrelas das últimas 24 h · caixa com pagamentos de dia anterior sem fechar. Cada linha leva à tela certa (a conta abre a comanda da mesa no Salão: `/admin/salao?mesa=7`) |

Tudo atualiza ao vivo (SSE) e a cada 60 s. Horário e saudação são os de São Paulo, nunca os do aparelho. No celular, "Precisa de você" vem **antes** do gráfico (é o que pede ação) e a barra de baixo ganha o atalho "Hoje".

Limites conscientes: **"Aberto agora" no topo do menu não existe** (o sistema não sabe o horário da casa; mostramos "Ao vivo"); o pêssego das colunas apagadas tem contraste baixo contra o branco, por isso o valor sempre aparece em texto e na tabela.
