# 22 · Empresas de teste (gerar / clonar) e apagar várias

## Gerar empresas de teste
Painel da UPVO → **Empresas → Gerar empresas de teste** (ou, dentro de uma empresa, **Clonar**).

- Escolha a **empresa base** e quantas mesas cada empresa nova terá:
  - *Todas iguais* (N empresas com M mesas), *Crescendo* (de A até B em passos iguais),
    *Sorteado* (cada uma com um número sorteado entre A e B) ou *Lista* (`5, 10, 20, 40`).
- No máximo **30 por vez**, de 1 a 300 mesas cada. Nome: `<nome> · teste 1, 2…`; endereço: `<começo>-1, -2…`
  (padrão `<endereço-da-base>-t`). A numeração continua de onde parou.
- Cada empresa nova leva cardápio (com escolhas), fotos, banners, vitrines, ordem do cardápio, ajustes, recursos
  (menos estoque e maquininhas) e fidelidade. Começa vazia: sem pedidos, clientes, caixa ou equipe.
  As fotos são **link** no disco (não gastam espaço).
- Ficam no ar (`ACTIVE`), com a etiqueta **Teste** (`companies.isClone`, `cloneOfId`), mensalidade 0 e fora da
  Visão geral. Aparecem em **Testes** com o botão **Marcar as de teste** (até 20 empresas por teste de carga).
- Só empresas do servidor principal podem ser base (as fotos moram no servidor de cada empresa).
- API: `POST /api/platform/companies/:id/clone { mesas: number[], nome?, prefixo? }` (permissão `companies.write`).
- Código: `apps/api/src/lib/companyCopy.ts` (a mesma cópia usada pelo robô de carga), `apps/web/src/panel/GerarEmpresas.tsx`.

## Apagar várias de uma vez
Na lista de Empresas: marque as caixinhas (ou **Selecionar todas** / **Só as de teste**) → **Apagar N**.

- Os livros do sistema são só de acréscimo (auditoria, caixa, fidelidade, estoque) e o histórico precisa ficar, então
  **nada é removido do banco**: a empresa é cancelada (sai do ar na hora), ganha `archivedAt` e some de todas as
  listas, da Visão geral e dos Testes. O endereço fica reservado. As cópias do robô de carga dela também saem do ar.
- Se houver alguma **empresa de verdade** na seleção, é preciso digitar **APAGAR**.
- Não deixa apagar uma empresa que está num teste de carga rodando.
- API: `POST /api/platform/companies/archive { ids: uuid[] (até 200), confirmacao? }` (permissão `companies.status`).
