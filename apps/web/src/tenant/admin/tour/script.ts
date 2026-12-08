/**
 * O roteiro do passeio simulado: cada passo diz em que tela estamos, o que está acontecendo "de mentira" e POR QUÊ.
 * Tudo aqui é só dado: nada vai para a API, nada toca nos pedidos, mesas ou valores de verdade da empresa.
 * Os nomes dos itens vêm do tipo de negócio da empresa (2 itens de exemplo), então o passeio serve para café, pizzaria, bar...
 */
import { brl } from '../../../lib/format'

export type Page = 'hoje' | 'salao' | 'cozinha' | 'caixa' | 'cardapio' | 'estoque'
/** O que a pessoa precisa tocar no passo (o item fica destacado). Sem alvo: o botão grande do passo é o caminho. */
export type Target = 'mesa5' | 'start' | 'ready' | 'receber' | 'switch' | 'insumo'

/** Foto do que a loja de mentira mostra em cada passo. */
export type Snap = {
  order: 'none' | 'novo' | 'preparo' | 'pronto' | 'entregue'
  bill: 'none' | 'pediu' | 'pago'
  /** Janela da comanda da Mesa 5 aberta no Salão. */
  panel: boolean
  /** O 2º item do cardápio foi desligado. */
  paused: boolean
  toast: null | 'novo' | 'conta'
  /** Número vermelho/laranja no menu Cozinha. */
  badge: number
}
const NONE: Snap = { order: 'none', bill: 'none', panel: false, paused: false, toast: null, badge: 0 }
const S = (o: Partial<Snap>): Snap => ({ ...NONE, ...o })

export type Item = { name: string; priceCents: number }
/** Os dois itens do pedido de mentira e a conta. */
export type Sample = { a: Item; b: Item; totalCents: number; total: string; order: string }
export const DEFAULT_ITEMS: Item[] = [{ name: 'Cappuccino', priceCents: 1200 }, { name: 'Pão de queijo', priceCents: 900 }]

export function makeSample(items?: Item[] | null): Sample {
  const a = items?.[0] ?? DEFAULT_ITEMS[0]!
  const b = items?.[1] ?? DEFAULT_ITEMS[1]!
  const totalCents = a.priceCents * 2 + b.priceCents
  return { a, b, totalCents, total: brl(totalCents), order: `2\u00A0×\u00A0${a.name} e 1\u00A0×\u00A0${b.name}` }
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

export type TourRole = 'owner' | 'staff'

export function buildSteps(role: TourRole, s: Sample): Step[] {
  if (role === 'staff') {
    return [
      { page: 'cozinha', time: 'Sábado · 12:40', title: 'Você começa pela Cozinha', text: 'Toda vez que você entra, esta é a sua tela. Os pedidos novos aparecem na coluna Novos. Agora está calmo: só a Mesa 7 está sendo preparada.', next: 'Esperar um pedido', snap: S({}) },
      { page: 'cozinha', time: 'Sábado · 12:42', title: 'Chegou um pedido da Mesa 5', text: 'O cliente pediu pelo celular, escaneando o QR Code da mesa. Repare nos avisos que apareceram juntos.', why: 'O som chama quem está longe do tablet. A notificação no canto diz de qual mesa veio. O pedido novo ganha um cartão na coluna Novos. Assim ninguém precisa ficar olhando a tela o tempo todo.', ding: 'normal', sound: true, next: 'Entendi, e agora?', snap: S({ order: 'novo', toast: 'novo' }) },
      { page: 'cozinha', time: 'Sábado · 12:43', title: 'Comece a preparar', text: 'Toque em Começar a preparar. Isso avisa a todos que o pedido já foi visto.', why: 'O cliente passa a ver "Em preparo" no celular e os insumos saem do estoque sozinhos.', target: 'start', next: 'Começar a preparar', snap: S({ order: 'novo' }) },
      { page: 'cozinha', time: 'Sábado · 12:47', title: 'Quando terminar, toque em Pronto', text: `O pedido foi para a coluna Preparando. Terminou ${s.order}? Toque em Marcar como pronto.`, target: 'ready', next: 'Marcar como pronto', snap: S({ order: 'preparo' }) },
      { page: 'cozinha', time: 'Sábado · 12:50', title: 'Pronto para levar à mesa', text: 'Na coluna Pronto todo mundo vê o que já pode ir para a mesa. Depois que o garçom entrega, o pedido sai daqui.', next: 'Passar 20 minutos', snap: S({ order: 'pronto' }) },
      { page: 'salao', time: 'Sábado · 13:10', title: 'A Mesa 5 pediu a conta', text: 'O cliente tocou em Pedir a conta no celular. A mesa ficou âmbar e um aviso apareceu. Toque na Mesa 5.', why: 'Assim ninguém precisa ficar acenando para chamar o garçom. A cor âmbar diz: esta mesa quer pagar.', ding: 'urgent', sound: true, target: 'mesa5', next: 'Abrir a Mesa 5', snap: S({ order: 'entregue', bill: 'pediu', toast: 'conta' }) },
      { page: 'salao', time: 'Sábado · 13:11', title: 'A comanda e o pagamento', text: `Aqui estão os itens e o total: ${s.total}. Escolha como o cliente vai pagar. Vamos usar o Pix.`, why: 'Pix e cartão online caem direto na conta do Mercado Pago do dono. A UPVO nunca segura o dinheiro da loja.', target: 'receber', next: 'Receber no Pix', snap: S({ order: 'entregue', bill: 'pediu', panel: true }) },
      { page: 'salao', time: 'Sábado · 13:12', title: 'Pagou. Mesa livre', text: 'A comanda foi fechada e a Mesa 5 voltou a Livre, pronta para o próximo cliente. Esse foi o caminho completo de um pedido.', next: 'Terminar o tutorial', snap: S({ order: 'entregue', bill: 'pago' }) },
    ]
  }
  return [
    { page: 'hoje', time: 'Sábado · 12:40', title: 'Esta é a tela Hoje', text: 'É o resumo da loja em tempo real: quanto vendeu, quantas mesas estão ocupadas e o que está na cozinha. Mais abaixo, Precisa de você junta os avisos importantes.', why: 'Só o dono vê esta tela, com os valores. A equipe começa direto pela Cozinha.', next: 'Ir para o Salão', snap: S({}) },
    { page: 'salao', time: 'Sábado · 12:41', title: 'O Salão é o mapa da casa', text: 'Cada quadrado é uma mesa. A cor diz a situação, sempre com uma bolinha e uma palavra: Livre, Aberta, Pediu a conta ou Em pagamento.', why: 'Mesa Aberta é quando o cliente já sentou e abriu a comanda pelo QR Code. Tudo que ele pedir entra nessa mesa.', next: 'Esperar um pedido', snap: S({}) },
    { page: 'salao', time: 'Sábado · 12:42', title: 'Chegou um pedido da Mesa 5', text: `O cliente pediu ${s.order} pelo celular. Veja os três avisos que apareceram juntos.`, why: 'O som chama quem está longe da tela. A notificação no canto diz qual mesa pediu. A bolinha no menu Cozinha mostra quantos pedidos esperam lá. Se o som estiver desligado, o pedido chega do mesmo jeito, só sem o aviso.', ding: 'normal', sound: true, next: 'Abrir a Cozinha', snap: S({ order: 'novo', toast: 'novo', badge: 1 }) },
    { page: 'cozinha', time: 'Sábado · 12:43', title: 'A Cozinha recebe o pedido', text: 'Todo pedido novo cai na coluna Novos. Toque em Começar a preparar para avisar que alguém já viu.', why: 'O cliente passa a ver "Em preparo" no celular e os insumos saem do estoque sozinhos, conforme a ficha técnica.', target: 'start', next: 'Começar a preparar', snap: S({ order: 'novo', badge: 1 }) },
    { page: 'cozinha', time: 'Sábado · 12:47', title: 'Quando terminar, toque em Pronto', text: `O pedido foi para a coluna Preparando. Terminou ${s.order}? Toque em Marcar como pronto.`, target: 'ready', next: 'Marcar como pronto', snap: S({ order: 'preparo' }) },
    { page: 'cozinha', time: 'Sábado · 12:50', title: 'Pronto para levar à mesa', text: 'Na coluna Pronto todo mundo vê o que já pode ir para a mesa. Depois que o garçom entrega, o pedido sai daqui.', next: 'Passar 20 minutos', snap: S({ order: 'pronto' }) },
    { page: 'salao', time: 'Sábado · 13:10', title: 'A Mesa 5 pediu a conta', text: 'O cliente tocou em Pedir a conta no celular. A mesa ficou âmbar e você recebeu um aviso. Toque na Mesa 5.', why: 'Assim ninguém precisa ficar acenando para chamar o garçom. A cor âmbar diz: esta mesa quer pagar.', ding: 'urgent', sound: true, target: 'mesa5', next: 'Abrir a Mesa 5', snap: S({ order: 'entregue', bill: 'pediu', toast: 'conta' }) },
    { page: 'salao', time: 'Sábado · 13:11', title: 'A comanda e o pagamento', text: `Aqui estão os itens e o total: ${s.total}. Escolha como o cliente vai pagar. Vamos usar o Pix.`, why: 'Pix e cartão online caem direto na sua conta do Mercado Pago. A UPVO nunca segura o dinheiro da sua loja.', target: 'receber', next: 'Receber no Pix', snap: S({ order: 'entregue', bill: 'pediu', panel: true }) },
    { page: 'salao', time: 'Sábado · 13:12', title: 'Pagou. Mesa livre', text: 'A comanda foi fechada e a Mesa 5 voltou a Livre. O valor já entrou em Hoje e no Caixa.', next: 'Ver o Caixa', snap: S({ order: 'entregue', bill: 'pago' }) },
    { page: 'caixa', time: 'Sábado · 18:00', title: 'O Caixa soma o dia', text: 'Aqui você vê quanto entrou em Pix, cartão e dinheiro. No fim do expediente, toque em Fechar caixa para conferir o que tem na gaveta.', why: 'Fechar todo dia evita diferença que ninguém sabe de onde veio.', next: 'Ver o Cardápio', snap: S({ order: 'entregue', bill: 'pago' }) },
    { page: 'cardapio', time: 'Sábado · 18:05', title: 'Acabou? Desligue o item', text: `Imagine que "${s.b.name}" acabou. Toque na chave desse item para tirar do cardápio do cliente na hora.`, target: 'switch', next: 'Desligar o item', snap: S({ order: 'entregue', bill: 'pago' }) },
    { page: 'cardapio', time: 'Sábado · 18:06', title: 'Sumiu para o cliente', text: `"${s.b.name}" agora aparece como Acabou para quem abre o cardápio. Quando chegar mais, é só ligar a chave de novo.`, next: 'Ver o Estoque', snap: S({ order: 'entregue', bill: 'pago', paused: true }) },
    { page: 'estoque', time: 'Sábado · 18:10', title: 'O estoque avisa antes de faltar', text: 'O insumo principal está abaixo do mínimo. Quando algo está acabando, aparece aqui e em Hoje, na parte Precisa de você.', why: 'Cada pedido preparado baixa os insumos sozinho. Por isso o estoque quase nunca precisa ser contado à mão.', target: 'insumo', next: 'Terminar o tutorial', snap: S({ order: 'entregue', bill: 'pago', paused: true }) },
  ]
}

export const READY_TEXT: Record<TourRole, string> = {
  owner: 'Foi isso: você viu o pedido chegar, ser preparado, a mesa pedir a conta, o pagamento no Pix, o Caixa, o Cardápio e o Estoque.',
  staff: 'Foi isso: você viu o pedido chegar na Cozinha, ser preparado, a mesa pedir a conta e o pagamento no Pix.',
}
