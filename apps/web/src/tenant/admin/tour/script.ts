/**
 * O roteiro do passeio simulado: cada passo diz em que tela estamos, o que está acontecendo "de mentira" e POR QUÊ.
 * Tudo aqui é só dado: nada vai para a API, nada toca nos pedidos, mesas ou valores de verdade da empresa.
 * Os nomes dos itens vêm do tipo de negócio da empresa (2 itens de exemplo), então o passeio serve para café, pizzaria, bar...
 *
 * REGRA: o passeio só mostra o que a empresa TEM. Menu, telas e passos saem de `Flags` (os recursos ligados e o jeito da casa
 * trabalhar): sem Estoque ligado, não há "Estoque" no menu nem passo sobre ele; sem Salão, as mesas aparecem em Comandas; e assim por diante.
 * O passeio também é por CARGO: dono, balcão, garçom e cozinha veem cada um o seu turno.
 */
import { brl } from '../../../lib/format'

export type Page = 'hoje' | 'salao' | 'comandas' | 'cozinha' | 'balcao' | 'levar' | 'caixa' | 'cardapio' | 'estoque'
/** O que a pessoa precisa tocar no passo (o item fica destacado). Sem alvo: o botão grande do passo é o caminho. */
export type Target = 'mesa5' | 'start' | 'ready' | 'receber' | 'switch' | 'insumo' | 'send' | 'atendi' | 'deliver'

/** O que esta empresa tem. Vem dos recursos ligados no painel da UPVO e do ajuste "Para onde vai o pedido do cliente". */
export type Flags = {
  /** Recurso "Salão" (mapa das mesas). Sem ele, as mesas ficam em Comandas. */
  salon: boolean
  /** Recurso "Chamar o garçom". */
  bell: boolean
  /** Recurso "Estoque". */
  stock: boolean
  /** O pedido do cliente passa pelo balcão antes da cozinha. */
  viaCounter: boolean
}
export const flagsFrom = (features: readonly string[], viaCounter: boolean): Flags => ({
  salon: features.includes('staff_panel'), bell: features.includes('waiter_bell'), stock: features.includes('stock'), viaCounter,
})

export type Toast = 'novo' | 'conta' | 'chamado' | 'balcao' | 'pronto' | 'ocupada'

/** Foto do que a loja de mentira mostra em cada passo. */
export type Snap = {
  /** 'balcao' = o pedido chegou e espera o envio; 'novo' = já está na coluna Novos da cozinha. */
  order: 'none' | 'balcao' | 'novo' | 'preparo' | 'pronto' | 'entregue'
  bill: 'none' | 'pediu' | 'pago'
  /** Janela da comanda da Mesa 5 aberta. */
  panel: boolean
  /** O 2º item do cardápio foi desligado. */
  paused: boolean
  toast: null | Toast
  /** Número que aparece no ícone do menu de cada tela. */
  badges: Partial<Record<Page, number>>
  /** A Mesa 5 ainda está livre (o cliente não sentou). */
  m5free: boolean
  /** A Mesa 5 está chamando o garçom. */
  call: boolean
}
const NONE: Snap = { order: 'none', bill: 'none', panel: false, paused: false, toast: null, badges: {}, m5free: false, call: false }
const S = (o: Partial<Snap>): Snap => ({ ...NONE, ...o })

export type Item = { name: string; priceCents: number }
/** Os dois itens do pedido de mentira e a conta. */
export type Sample = { a: Item; b: Item; totalCents: number; total: string; order: string }
export const DEFAULT_ITEMS: Item[] = [{ name: 'Cappuccino', priceCents: 1200 }, { name: 'Pão de queijo', priceCents: 900 }]

export function makeSample(items?: Item[] | null): Sample {
  const a = items?.[0] ?? DEFAULT_ITEMS[0]!
  const b = items?.[1] ?? DEFAULT_ITEMS[1]!
  const totalCents = a.priceCents * 2 + b.priceCents
  return { a, b, totalCents, total: brl(totalCents), order: `2 × ${a.name} e 1 × ${b.name}` }
}

export type Step = {
  page: Page
  /** Relógio de mentira ("Sábado · 12:42"): ajuda a sentir o passar do turno. */
  time: string
  title: string
  text: string
  /** "Por que isso acontece?": a explicação para quem nunca usou um sistema assim. */
  why?: string
  /** Toca o som do aviso ao chegar neste passo (se o som estiver ligado). `urgent` = o toque mais agudo, de mesa chamando. */
  ding?: 'normal' | 'urgent'
  /** Mostra o botão "Ouvir o som do aviso". */
  sound?: boolean
  target?: Target
  next: string
  snap: Snap
}

export type TourRole = 'owner' | 'counter' | 'waiter' | 'kitchen'

export const ROLE_NAME: Record<TourRole, string> = { owner: 'do Dono', counter: 'do Balcão', waiter: 'do Garçom', kitchen: 'da Cozinha' }

/** Os menus de cada cargo, como no painel de verdade, já sem o que a empresa não tem. A Cozinha não tem menu: é uma tela só. */
export function menuFor(role: TourRole, f: Flags): { title?: string; pages: Page[] }[] {
  const salon: Page[] = f.salon ? ['salao'] : []
  const counter: Page[] = f.viaCounter ? ['balcao'] : []
  if (role === 'owner') return [{ title: 'No dia a dia', pages: ['hoje', ...counter, ...salon, 'cozinha', 'comandas', 'caixa'] }, { title: 'Minha casa', pages: ['cardapio', ...(f.stock ? (['estoque'] as Page[]) : [])] }]
  // O cargo Balcão tem uma tela só (pedido novo, em preparo e saiu da cozinha): sem "Cozinha" separada.
  if (role === 'counter') return [{ pages: ['balcao', ...salon, 'comandas', 'caixa'] }]
  if (role === 'waiter') return [{ title: 'No salão', pages: [...(f.salon ? salon : (['comandas'] as Page[])), 'levar'] }]
  return []
}

/** Para o cargo Balcão a cozinha é uma parte da própria tela "Balcão": o passo vai para ela e o número do menu também. */
const inBalcao = (st: Step): Step => {
  if (st.page !== 'cozinha') return st
  const { cozinha, ...rest } = st.snap.badges
  return { ...st, page: 'balcao', snap: { ...st.snap, badges: cozinha ? { ...rest, balcao: cozinha } : rest } }
}

/** A tela onde as mesas aparecem: o Salão, ou Comandas quando a empresa não tem o recurso Salão. */
const floor = (f: Flags): Page => (f.salon ? 'salao' : 'comandas')

// ───────── Peças reutilizadas pelos roteiros ─────────

/** Do pedido na cozinha até "pronto": igual para quem cozinha e para quem acompanha. */
function kitchenSteps(s: Sample, o: { intro: string; why: string; kitchenOwner: boolean }): Step[] {
  return [
    { page: 'cozinha', time: 'Sábado · 12:42', title: 'Chegou um pedido da Mesa 5', text: o.intro, why: o.why, ding: 'normal', sound: true, next: 'Entendi, e agora?', snap: S({ order: 'novo', toast: 'novo', badges: { cozinha: 1 } }) },
    { page: 'cozinha', time: 'Sábado · 12:43', title: 'Comece a preparar', text: 'Toque em Começar a preparar. Isso avisa a todos que o pedido já foi visto.', why: 'O cliente passa a ver "Em preparo" no celular.', target: 'start', next: 'Começar a preparar', snap: S({ order: 'novo', badges: { cozinha: 1 } }) },
    { page: 'cozinha', time: 'Sábado · 12:47', title: 'Quando terminar, toque em Pronto', text: `O pedido foi para a coluna Preparando. Terminou ${s.order}? Toque em Marcar como pronto.`, target: 'ready', next: 'Marcar como pronto', snap: S({ order: 'preparo' }) },
    { page: 'cozinha', time: 'Sábado · 12:50', title: 'Pronto para levar à mesa', text: o.kitchenOwner ? 'Na coluna Pronto fica o que já pode ir para a mesa. Quem leva é avisado. Depois da entrega, o pedido sai daqui.' : 'Na coluna Pronto todo mundo vê o que já pode ir para a mesa. Depois que o garçom entrega, o pedido sai daqui.', next: 'Passar 20 minutos', snap: S({ order: 'pronto' }) },
  ]
}

/** Da conta pedida até a mesa livre. `who` muda só as palavras (quem recebe o aviso). */
function billSteps(s: Sample, f: Flags, who: 'owner' | 'staff'): Step[] {
  const page = floor(f)
  const own = who === 'owner'
  return [
    { page, time: 'Sábado · 13:10', title: 'A Mesa 5 pediu a conta', text: `O cliente tocou em Pedir a conta no celular. A mesa ficou âmbar e ${own ? 'você recebeu' : 'apareceu'} um aviso. Toque na Mesa 5.`, why: 'Assim ninguém precisa ficar acenando para chamar o garçom. A cor âmbar diz: esta mesa quer pagar.', ding: 'urgent', sound: true, target: 'mesa5', next: 'Abrir a Mesa 5', snap: S({ order: 'entregue', bill: 'pediu', toast: 'conta' }) },
    { page, time: 'Sábado · 13:11', title: 'A comanda e o pagamento', text: `Aqui estão os itens e o total: ${s.total}. Escolha como o cliente vai pagar. Vamos usar o Pix.`, why: own ? 'Pix e cartão online caem direto na sua conta do Mercado Pago. A UPVO nunca segura o dinheiro da sua loja.' : 'Pix e cartão online caem direto na conta do Mercado Pago do dono. A UPVO nunca segura o dinheiro da loja.', target: 'receber', next: 'Receber no Pix', snap: S({ order: 'entregue', bill: 'pediu', panel: true }) },
  ]
}

export function buildSteps(role: TourRole, s: Sample, f: Flags): Step[] {
  const home = floor(f)
  const paid = (next: string, text: string): Step => ({ page: home, time: 'Sábado · 13:12', title: 'Pagou. Mesa livre', text, next, snap: S({ order: 'entregue', bill: 'pago' }) })

  // ───── Cozinha: uma tela só ─────
  if (role === 'kitchen') {
    return [
      { page: 'cozinha', time: 'Sábado · 12:40', title: 'Esta é a sua tela', text: 'Você só precisa dela: os pedidos chegando, da esquerda para a direita. Não tem menu porque o seu trabalho é a cozinha. Agora está calmo: só a Mesa 7 está sendo preparada.', next: 'Esperar um pedido', snap: S({}) },
      ...kitchenSteps(s, {
        kitchenOwner: false,
        intro: 'O cliente pediu pelo celular, escaneando o QR Code da mesa. Repare nos avisos que apareceram juntos.',
        why: `O som chama quem está longe do tablet e o pedido novo ganha um cartão na coluna Novos. Assim ninguém precisa ficar olhando a tela o tempo todo.${f.viaCounter ? ' Nesta casa o pedido passa pelo balcão primeiro: ele só chega aqui depois que o balcão envia.' : ''}`,
      }),
      { page: 'cozinha', time: 'Sábado · 13:15', title: 'Foi isso, o resto é com o salão', text: 'Cuidar da conta, do pagamento e das mesas é com o garçom e o balcão. Você só precisa de uma coisa: deixar o som ligado e tocar nos botões dos pedidos.', next: 'Terminar o tutorial', snap: S({ order: 'entregue' }) },
    ]
  }

  // ───── Garçom ─────
  if (role === 'waiter') {
    return [
      { page: home, time: 'Sábado · 12:30', title: f.salon ? 'Você começa pelo Salão' : 'Você começa pelas Comandas', text: f.salon ? 'É o mapa da casa: cada quadrado é uma mesa, com a cor da situação. A Mesa 5 está Livre agora.' : 'É a lista das contas abertas, uma por mesa. A Mesa 5 ainda não está na lista: ninguém sentou.', next: 'Esperar um cliente', snap: S({ m5free: true }) },
      { page: home, time: 'Sábado · 12:36', title: 'A Mesa 5 foi ocupada', text: 'Um cliente sentou, escaneou o QR Code e abriu a comanda. Você recebeu um aviso.', why: 'Assim você sabe que a mesa tem gente sem precisar ficar olhando o salão. Tudo que o cliente pedir entra nessa comanda.', ding: 'normal', sound: true, next: f.bell ? 'Esperar um chamado' : 'Esperar o pedido', snap: S({ toast: 'ocupada' }) },
      ...(f.bell ? [
        { page: home, time: 'Sábado · 12:39', title: 'A Mesa 5 chamou o garçom', text: 'O cliente tocou em Chamar o garçom. A mesa ficou em alerta e o aviso mais agudo tocou. Vá até a mesa e toque em Já atendi.', why: 'O chamado aparece para todos os garçons. Quem toca em Já atendi tira o aviso dos outros: ninguém atende a mesma mesa duas vezes.', ding: 'urgent' as const, sound: true, target: 'atendi' as const, next: 'Já atendi', snap: S({ call: true, toast: 'chamado' }) },
        { page: home, time: 'Sábado · 12:41', title: 'Chamado atendido', text: 'O alerta sumiu da tela de todo mundo. A mesa voltou ao normal.', next: 'Esperar o pedido ficar pronto', snap: S({}) },
      ] : []),
      { page: 'levar', time: 'Sábado · 12:50', title: 'Um pedido ficou pronto', text: `A cozinha terminou o pedido da Mesa 5 (${s.order}) e você foi avisado. Leve à mesa e toque em Entregue na mesa.`, why: 'Comida pronta esfria rápido. O aviso chama quem está livre, e o tempo no cartão mostra há quanto tempo o pedido espera para ser levado.', ding: 'normal', sound: true, target: 'deliver', next: 'Entregue na mesa', snap: S({ order: 'pronto', toast: 'pronto', badges: { levar: 1 } }) },
      { page: 'levar', time: 'Sábado · 12:52', title: 'Entregue', text: 'O pedido saiu da lista Para levar. Se a mesa pedir mais, um novo aviso chega.', next: 'Passar 20 minutos', snap: S({ order: 'entregue' }) },
      ...billSteps(s, f, 'staff'),
      paid('Terminar o tutorial', 'A comanda foi fechada e a Mesa 5 voltou a Livre, pronta para o próximo cliente. Esse foi o caminho de uma mesa, do cliente sentar até pagar.'),
    ]
  }

  // ───── Balcão ─────
  if (role === 'counter') {
    // O Balcão NÃO vê a fila da cozinha: o pedido enviado some da tela até a cozinha começar a preparar ("Em preparo"), e volta em "Saiu da cozinha".
    const afterSend: Step[] = [
      { page: 'balcao', time: 'Sábado · 12:44', title: f.viaCounter ? 'Agora o pedido é da cozinha' : 'O pedido foi para a cozinha', text: 'O pedido saiu da sua tela: a fila da cozinha é da cozinha, o Balcão não a vê. Só aparece aqui um aviso de quantos pedidos aguardam lá.', why: 'Assim a tela do balcão fica limpa: nela só tem o que você pode fazer algo ou precisa acompanhar.', next: 'Passar alguns minutos', snap: S({ order: 'novo' }) },
      { page: 'balcao', time: 'Sábado · 12:47', title: 'A cozinha começou a fazer', text: 'Quando a cozinha começa, o pedido aparece na coluna Em preparo. É só para você acompanhar.', next: 'Passar mais alguns minutos', snap: S({ order: 'preparo' }) },
      { page: 'balcao', time: 'Sábado · 12:50', title: 'Saiu da cozinha', text: 'Na coluna Saiu da cozinha fica o que já pode ir para a mesa. Quem leva é avisado. Depois da entrega, o pedido sai daqui.', next: 'Passar 20 minutos', snap: S({ order: 'pronto' }) },
    ]
    const start: Step[] = f.viaCounter
      ? [
        { page: 'balcao', time: 'Sábado · 12:40', title: 'Você começa pelo Balcão', text: 'Os pedidos dos clientes chegam aqui primeiro. Você confere e envia para a cozinha. Agora não há nenhum esperando.', next: 'Esperar um pedido', snap: S({}) },
        { page: 'balcao', time: 'Sábado · 12:42', title: 'Chegou um pedido da Mesa 5', text: `O cliente pediu ${s.order} pelo celular. Veja os avisos que apareceram juntos.`, why: 'Nesta casa o pedido passa pelo balcão antes da cozinha. Por isso a cozinha ainda não o vê: ele só chega lá depois que você enviar. O dono pode mudar isso em Ajustes.', ding: 'normal', sound: true, next: 'Entendi, e agora?', snap: S({ order: 'balcao', toast: 'balcao', badges: { balcao: 1 } }) },
        { page: 'balcao', time: 'Sábado · 12:43', title: 'Envie para a cozinha', text: 'Confira o pedido e toque em Enviar para a cozinha.', why: 'Se algo estiver errado, dá para cancelar aqui, com um motivo, antes de a cozinha perder tempo.', target: 'send', next: 'Enviar para a cozinha', snap: S({ order: 'balcao', badges: { balcao: 1 } }) },
        ...afterSend,
      ]
      : [
        { page: 'balcao', time: 'Sábado · 12:40', title: 'Você começa pelo Balcão', text: 'Nesta casa o pedido do cliente vai direto para a cozinha. Daqui você acompanha só o que está em preparo e o que já saiu. Agora está calmo: só a Mesa 7 está sendo preparada.', next: 'Esperar um pedido', snap: S({}) },
        { page: 'balcao', time: 'Sábado · 12:42', title: 'A Mesa 5 pediu', text: `O cliente pediu ${s.order} pelo celular. O pedido foi direto para a cozinha.`, why: 'A cozinha recebe o aviso e o som. O Balcão não vê a fila de pedidos novos: só o que a cozinha já começou.', next: 'Entendi, e agora?', snap: S({ order: 'novo' }) },
        { page: 'balcao', time: 'Sábado · 12:47', title: 'A cozinha começou a fazer', text: 'Quando a cozinha começa, o pedido aparece na coluna Em preparo. É só para você acompanhar.', next: 'Passar mais alguns minutos', snap: S({ order: 'preparo' }) },
        { page: 'balcao', time: 'Sábado · 12:50', title: 'Saiu da cozinha', text: 'Na coluna Saiu da cozinha fica o que já pode ir para a mesa. Quem leva é avisado. Depois da entrega, o pedido sai daqui.', next: 'Passar 20 minutos', snap: S({ order: 'pronto' }) },
      ]
    return [
      ...start.map(inBalcao),
      ...billSteps(s, f, 'staff'),
      paid('Ver o Caixa', 'A comanda foi fechada e a Mesa 5 voltou a Livre, pronta para o próximo cliente. O valor já entrou no Caixa.'),
      { page: 'caixa', time: 'Sábado · 18:00', title: 'O Caixa soma o dia', text: 'Aqui você vê quanto entrou em Pix, cartão e dinheiro. No fim do expediente, toque em Fechar caixa para conferir o que tem na gaveta.', why: 'Fechar todo dia evita diferença que ninguém sabe de onde veio.', next: 'Terminar o tutorial', snap: S({ order: 'entregue', bill: 'pago' }) },
    ]
  }

  // ───── Dono ─────
  const arrive: Step[] = f.viaCounter
    ? [
      { page: home, time: 'Sábado · 12:42', title: 'Chegou um pedido da Mesa 5', text: `O cliente pediu ${s.order} pelo celular. Veja os avisos que apareceram juntos.`, why: 'Nesta casa o pedido passa pelo balcão antes da cozinha: o aviso e o número no menu Balcão chamam quem está lá. A cozinha só vê o pedido depois que o balcão enviar. Você escolhe isso em Ajustes.', ding: 'normal', sound: true, next: 'Abrir o Balcão', snap: S({ order: 'balcao', toast: 'balcao', badges: { balcao: 1 } }) },
      { page: 'balcao', time: 'Sábado · 12:43', title: 'O balcão confere e envia', text: 'Quem está no balcão confere o pedido e toca em Enviar para a cozinha. Faça você mesmo agora.', target: 'send', next: 'Enviar para a cozinha', snap: S({ order: 'balcao', badges: { balcao: 1 } }) },
      ...kitchenSteps(s, { kitchenOwner: true, intro: 'O pedido saiu do Balcão e caiu na coluna Novos da Cozinha, com som para quem está lá.', why: 'O cliente passa a ver "Em preparo" no celular depois que a cozinha começa.' }),
    ]
    : [
      { page: home, time: 'Sábado · 12:42', title: 'Chegou um pedido da Mesa 5', text: `O cliente pediu ${s.order} pelo celular. Veja os três avisos que apareceram juntos.`, why: 'O som chama quem está longe da tela. A notificação no canto diz qual mesa pediu. A bolinha no menu Cozinha mostra quantos pedidos esperam lá. Se o som estiver desligado, o pedido chega do mesmo jeito, só sem o aviso.', ding: 'normal', sound: true, next: 'Abrir a Cozinha', snap: S({ order: 'novo', toast: 'novo', badges: { cozinha: 1 } }) },
      { page: 'cozinha', time: 'Sábado · 12:43', title: 'A Cozinha recebe o pedido', text: 'Todo pedido novo cai na coluna Novos. Toque em Começar a preparar para avisar que alguém já viu.', why: f.stock ? 'O cliente passa a ver "Em preparo" no celular e os insumos saem do estoque sozinhos, conforme a ficha técnica.' : 'O cliente passa a ver "Em preparo" no celular.', target: 'start', next: 'Começar a preparar', snap: S({ order: 'novo', badges: { cozinha: 1 } }) },
      { page: 'cozinha', time: 'Sábado · 12:47', title: 'Quando terminar, toque em Pronto', text: `O pedido foi para a coluna Preparando. Terminou ${s.order}? Toque em Marcar como pronto.`, target: 'ready', next: 'Marcar como pronto', snap: S({ order: 'preparo' }) },
      { page: 'cozinha', time: 'Sábado · 12:50', title: 'Pronto para levar à mesa', text: 'Na coluna Pronto todo mundo vê o que já pode ir para a mesa. Depois que o garçom entrega, o pedido sai daqui.', next: 'Passar 20 minutos', snap: S({ order: 'pronto' }) },
    ]

  const steps: Step[] = [
    { page: 'hoje', time: 'Sábado · 12:40', title: 'Esta é a tela Hoje', text: 'É o resumo da loja em tempo real: quanto vendeu, quantas mesas estão ocupadas e o que está na cozinha. Os avisos importantes (conta pedida, estoque acabando, nota baixa) ficam em Notificações, em vermelho ou âmbar.', why: 'Só o dono vê esta tela, com os valores. Cada pessoa da equipe começa pela tela do seu cargo.', next: f.salon ? 'Ir para o Salão' : 'Ir para as Comandas', snap: S({}) },
    f.salon
      ? { page: 'salao', time: 'Sábado · 12:41', title: 'O Salão é o mapa da casa', text: 'Cada quadrado é uma mesa. A cor diz a situação, sempre com uma bolinha e uma palavra: Livre, Aberta, Pediu a conta ou Em pagamento.', why: 'Mesa Aberta é quando o cliente já sentou e abriu a comanda pelo QR Code. Tudo que ele pedir entra nessa mesa.', next: 'Esperar um pedido', snap: S({}) }
      : { page: 'comandas', time: 'Sábado · 12:41', title: 'Comandas são as contas abertas', text: 'Cada linha é uma mesa com a conta em andamento, com a situação ao lado: Aberta, Pediu a conta ou Em pagamento.', why: 'A comanda abre quando o cliente senta e lê o QR Code da mesa. Tudo que ele pedir entra nela.', next: 'Esperar um pedido', snap: S({}) },
    ...arrive,
    ...billSteps(s, f, 'owner'),
    paid('Ver o Caixa', 'A comanda foi fechada e a Mesa 5 voltou a Livre. O valor já entrou em Hoje e no Caixa.'),
    { page: 'caixa', time: 'Sábado · 18:00', title: 'O Caixa soma o dia', text: 'Aqui você vê quanto entrou em Pix, cartão e dinheiro. No fim do expediente, toque em Fechar caixa para conferir o que tem na gaveta.', why: 'Fechar todo dia evita diferença que ninguém sabe de onde veio.', next: 'Ver o Cardápio', snap: S({ order: 'entregue', bill: 'pago' }) },
    { page: 'cardapio', time: 'Sábado · 18:05', title: 'Acabou? Desligue o item', text: `Imagine que "${s.b.name}" acabou. Toque na chave desse item para tirar do cardápio do cliente na hora.`, target: 'switch', next: 'Desligar o item', snap: S({ order: 'entregue', bill: 'pago' }) },
    { page: 'cardapio', time: 'Sábado · 18:06', title: 'Sumiu para o cliente', text: `"${s.b.name}" agora aparece como Acabou para quem abre o cardápio. Quando chegar mais, é só ligar a chave de novo.`, next: f.stock ? 'Ver o Estoque' : 'Terminar o tutorial', snap: S({ order: 'entregue', bill: 'pago', paused: true }) },
  ]
  if (f.stock) {
    steps.push({ page: 'estoque', time: 'Sábado · 18:10', title: 'O estoque avisa antes de faltar', text: 'O insumo principal está abaixo do mínimo. Quando algo está acabando, aparece aqui e em Notificações, em vermelho ou âmbar.', why: 'Cada pedido preparado baixa os insumos sozinho. Por isso o estoque quase nunca precisa ser contado à mão.', target: 'insumo', next: 'Terminar o tutorial', snap: S({ order: 'entregue', bill: 'pago', paused: true }) })
  }
  return steps
}

/** A frase de fechamento lista só o que foi mostrado. */
export function readyText(role: TourRole, f: Flags): string {
  if (role === 'kitchen') return 'Foi isso: você viu o pedido chegar na Cozinha, ser preparado e ficar pronto para levar à mesa.'
  if (role === 'waiter') return `Foi isso: você viu a mesa ser ocupada,${f.bell ? ' o chamado do garçom,' : ''} o pedido pronto para levar, a mesa pedir a conta e o pagamento no Pix.`
  if (role === 'counter') return `Foi isso: você viu o pedido chegar${f.viaCounter ? ' no Balcão, ser enviado para a cozinha' : ' na Cozinha, ser preparado'}, a mesa pedir a conta, o pagamento no Pix e o Caixa.`
  return `Foi isso: você viu o pedido chegar${f.viaCounter ? ', passar pelo balcão' : ''}, ser preparado, a mesa pedir a conta, o pagamento no Pix, o Caixa, o Cardápio${f.stock ? ' e o Estoque' : ''}.`
}
