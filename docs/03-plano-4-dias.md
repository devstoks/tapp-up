# Plano dos 4 dias (proposta)

Prazo: quarta 25/11 → sábado 28/11. A ideia é cortar em partes pequenas que **funcionam sozinhas**, para sempre haver algo entregável.

| Dia | Entrega | Pronto quando |
|---|---|---|
| **1 — qua 25/11** ✔ | **Fundação:** pasta nova, Docker, banco único, API, painel da UPVO, log, contas com permissões, casca da empresa, documentação | Você entra no painel, cadastra uma empresa, liga um recurso, suspende e vê tudo no log. |
| **2 — qui 26/11** ✔ | **Cardápio da empresa (porte da V1):** categorias, produtos, mesas/QR, página do cliente por subdomínio; tudo com `companyId` e protegido por empresa ativa | `terrasse.localhost` mostra o cardápio **da** Terrasse e não o de outra empresa; empresa suspensa sai do ar. **Entregue** com login do restaurante, até 3 fotos por produto e cota de 5 GB visível (`06-dia-2-cardapio.md`). Os grupos de opções ficaram para o Dia 3. |
| **3 — sex 27/11** ✔ | **Pedidos e equipe (porte da V1):** pedido, comanda, painel do funcionário, tempo real, **grupos de opções do produto** (preço final sempre calculado no servidor); recursos "incluídos" (sino, Wi-Fi, avaliações) ligados por flag; webhook de pagamento (fora do bloqueio de suspensão) | Pedido de ponta a ponta numa empresa de teste, com a flag desligando/ligando o recurso. **Entregue** (adiantado, em 26/11) com tempo real por SSE, Salão, pagamento manual e Mercado Pago Point com a conta de cada restaurante (`07-dia-3-pedidos.md`). O Mercado Pago foi testado só contra um de mentira. |
| **4 — sáb 28/11** (parte técnica pronta em 27/11; falta a subida em VPS real: `09-dia-4-subir-na-vps.md`) | **Subir na VPS + folga:** servidor, domínio e Cloudflare, backup com cópia fora da VPS **e restauração testada**, ajustes finais. **Scripts de migração entre servidores** (`infra/migrar.sh exportar` e `instalar.sh`, ver abaixo) | Painel e uma empresa de verdade no ar com HTTPS; backup restaurado com sucesso; uma empresa de teste migrada de uma instalação para outra. |

**Exportar empresa (botão):** entregue no Dia 1 com cadastro, recursos, cobranças e log. A cada módulo portado (cardápio e mesas já entraram no dia 2; pedidos no dia 3), incluir a tabela em `lib/exportPackage.ts` e um teste. O **importador** entra no Dia 4 junto com os scripts de migração (versão completa, com mídia, depois).

**Vários servidores (base entregue no Dia 1):** tela Servidores, chave por servidor, mover empresa de lugar, "online" por sinal de vida (`05-varios-servidores.md`). No **Dia 4** entram os scripts que fazem a migração inteira sem você mexer em código: `infra/migrar.sh exportar` pergunta se leva **uma empresa, várias ou todas** (filial sempre vai com a empresa dela) e gera um arquivo só; `./instalar.sh arquivo.tar.gz` na VPS nova instala o Docker, gera as senhas, sobe tudo e importa os dados. Só depende de você: contratar a VPS, apontar o DNS e rodar os dois comandos. Isso exige o importador, então o importador **sobe para o Dia 4** (só das tabelas que já existirem até lá).

Depois (fora dos 4 dias): fidelidade, estoque (e definir o preço dele), delivery, IA, filiais, domínio próprio por empresa, upload de mídia com a cota de 5 GB aplicada, cobrança automática.

## Riscos para o prazo

1. **O porte da V1 (dias 2 e 3) é o maior risco.** Depende do quanto o código da V1 está acoplado a "uma empresa só". Se apertar, o corte é: dia 3 entrega só pedidos, e o painel do funcionário e os recursos incluídos passam para depois do dia 4.
2. ~~**Pagamento (Mercado Pago)**: de quem é a conta?~~ **Decidido:** de cada restaurante. Resta a homologação com credenciais de teste e uma maquininha (`07-dia-3-pedidos.md`, seção 12).
3. **Deploy no dia 4** é onde aparecem os imprevistos (DNS, certificado). Por isso o dia 4 é só subida e folga, sem funcionalidade nova.
4. **Docker** ainda não rodou (o ambiente de desenvolvimento não baixa imagens): o primeiro `docker compose up` pode pedir um ajuste pequeno, e a pasta de fotos `data/uploads` é o ponto provável de permissão. O **Nginx** (incluindo o bloco do SSE), o backup/restauração e a migração entre servidores foram testados fora do Docker em 27/11 (`09-dia-4-subir-na-vps.md`).
