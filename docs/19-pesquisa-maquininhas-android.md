# 19 · Pesquisa: o painel do garçom dentro de uma maquininha Android

Data: 09/12/2026. Pergunta do Chefe: dá para rodar o nosso sistema (pedidos, comanda, PIN, cobrança) dentro de uma maquininha com tela e Android, de modo que o garçom atenda, lance o pedido e cobre no mesmo aparelho? E dá para simular isso antes de investir?

## Resposta curta
- **Dá, mas não pela porta da frente que parece óbvia.** Maquininhas "smart" são Android, só que cada adquirente tranca o aparelho: o app precisa ser **Android nativo**, passar por **homologação** da empresa e usar o **SDK dela** para cobrar. Não é abrir o navegador e entrar em `painel.up-vo.com`.
- **A SumUp Smart (o link que você mandou) é a pior candidata para isso**: não achei nenhuma página dizendo que ela aceita app de terceiros, e a lista de aparelhos do SDK oficial da SumUp traz Solo, Solo Lite, Air, 3G e PIN+, sem a Smart. Para ter certeza, só perguntando para a SumUp.
- **O melhor caminho em etapas** (do mais barato ao mais fechado): (1) celular Android barato com o painel + Pix; (2) **Mercado Pago Point com a API de Orders**: o painel manda a cobrança para a maquininha pela internet, sem app dentro dela; (3) **SmartApp** no Point Smart (app nativo que vira a tela principal da maquininha). **A etapa 2 já existe no sistema**: Ajustes → Mercado Pago escolhe a maquininha Point e a comanda tem "cobrar na maquininha" (`POST /tabs/:id/point`, API de Orders, pagamento fica pendente até o aviso do Mercado Pago confirmar). O que falta para o garçom é só ter um celular/tablet com o painel (PIN) e uma Point Smart em modo PDV.

## O que cada fabricante permite (fontes no fim)
| Maquininha | App próprio? | Como cobra | Observações |
|---|---|---|---|
| **SumUp Smart** | Não confirmado | App da própria SumUp | Tela 6,5", Wi-Fi e 4G, impressora. Preço varia por fonte: 12× R$ 14,90 (≈ R$ 178,80) na página oficial, R$ 190,80 na loja online. Taxas também variam por fonte e por data: confira no contrato. |
| **Mercado Pago Point Smart 1/2 e Pro 2** | **Sim, de dois jeitos** | (a) **API de Orders** (nuvem, modo PDV); (b) **SmartApp** nativo | (a) Cria a cobrança no servidor, ela chega sozinha na maquininha indicada, o cliente aproxima o cartão e o resultado volta por notificação. Vale 15 min por padrão. (b) App privado, só para a empresa, vira a interface principal; exige falar com o time de negócios do Mercado Pago, kit de desenvolvimento, Android Studio e envio do APK para homologação. Android sem serviços do Google. |
| **Cielo Smart (ex-LIO)** | Sim, nativo | Integração por deeplink/SDK | **WebView não é permitido** na Cielo Smart nova: um "embrulho" do nosso site não passa. Loja de apps própria (Cielo Store). Terminal de teste pelo portal do desenvolvedor. |
| **Stone (POS Android)** | Sim, nativo | SDK Android da Stone | Modelos citados nos plugins: Positivo L300/L400, Ingenico APOS A8, Sunmi P2, Gertec GPOS700X. Exige entrar no programa de parcerias e homologar. |
| **PagBank Moderninha Smart / Smart 2** | Sim, nativo | PlugPagServiceWrapper (SDK) | Biblioteca oficial no GitHub; modelos A930 e P2 citados. |

## Por que "colocar o site dentro" não basta
1. **Homologação:** em todas, a versão do app que cobra precisa ser aprovada pela empresa.
2. **Nativo:** o jeito comum é um app Android que chama o app de pagamento do aparelho e recebe o resultado. A Cielo proíbe WebView, e o Mercado Pago restringe permissões e bibliotecas de terceiros.
3. **Sem Google:** os terminais do Mercado Pago rodam um Android sem Play Services; push do Firebase não funciona. O nosso aviso ao vivo é SSE (conexão aberta), que funciona, mas Android pode derrubar o app em segundo plano.
4. **Um app por adquirente:** o que funciona na Stone não roda na Cielo nem no Mercado Pago.

## Caminhos para o UPVO
- **Etapa 1 (agora, sem custo de hardware novo):** o painel como PWA num celular Android barato do garçom (PIN já existe), cobrança por Pix do Mercado Pago (já existe) ou dinheiro/cartão na maquininha que o restaurante já tem, registrando o pagamento na comanda.
- **Etapa 2 (já feita; falta só testar com maquininha de verdade):** o botão de cobrar na maquininha da comanda. O servidor cria uma order na API do Mercado Pago apontando para o terminal Point da casa; o cliente aproxima o cartão; o aviso do Mercado Pago aprova o pagamento na comanda sozinho (conta do restaurante, segredo criptografado, webhook e conferência do valor no servidor). O garçom usa o celular e a maquininha separados, mas **sem digitar valor** e sem conferir recibo: a cobrança nasce da comanda.
- **Etapa 3 (a maquininha como único aparelho):** SmartApp no Point Smart ou app nativo por adquirente. É um projeto à parte: app Android (Kotlin ou React Native), push/aviso ao vivo sem Google, impressão pelo SDK, homologação e suporte. Só vale com clientes pagando e um adquirente escolhido.

## Como simular antes de investir
- **Simulação de tela:** uma moldura de maquininha (6,5" em pé) no painel da UPVO que abre o painel do garçom do restaurante de demonstração dentro dela, com PIN, avisos e um "Cobrar" que mostra a tela "aproxime o cartão" e aprova. Serve para mostrar para o dono do restaurante e testar o fluxo e o tamanho dos botões. Não fala com maquininha de verdade.
- **Teste de verdade, barato:** conta Mercado Pago + um Point Smart em modo PDV e a API de Orders em modo teste (credenciais de teste).
- **Dúvidas para mandar por escrito antes de comprar qualquer aparelho:** (1) o aparelho aceita app próprio e como se homologa? (2) existe terminal de teste/desenvolvimento? (3) taxa e aluguel mudam quando o app é de terceiro? (4) dá para imprimir comanda pelo SDK?

## Fontes
- SumUp Smart: página da loja SumUp Brasil (store.sumup.com, produto `card_reader.smart_android`) e páginas de produto e de imprensa da SumUp; comparadores de taxas (valores divergem entre fontes).
- SDK Android SumUp (developer.sumup.com): aparelhos suportados Solo, Solo Lite, Air, 3G, PIN+.
- Mercado Pago Developers: SmartApps (visão geral, ambiente de desenvolvimento, restrições) e Point (processamento de pagamentos, API de Orders, modos PDV e self-service).
- Cielo: repositório `DeveloperCielo/LIO-SDK-Sample-Integracao-Local` (aviso sobre WebView) e portal do desenvolvedor.
- Stone: conteúdo oficial sobre SDK Android e pacotes de Flutter da comunidade (modelos compatíveis e programa de parcerias).
- PagBank: repositório `pagseguro/pagseguro-sdk-plugpagservicewrapper`.
- Conversa de desenvolvedores no TabNews (maquininha smart = app Android que chama o app de pagamento; homologação obrigatória).
