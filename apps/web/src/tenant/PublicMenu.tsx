import * as Dialog from '@radix-ui/react-dialog'
import { AnimatePresence, motion } from 'framer-motion'
import { BellRing, Check, ChevronRight, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { markLiteDevice } from '../lib/device'
import { useParams } from 'react-router-dom'
import { ApiError, api, enviarComRetentativa, envioIncerto, errMsg } from '../lib/api'
import { brl } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { lineKey, optionsProblem, productIndex, useCart } from './customer/cart'
import { ComandaSheet, type ComandaTab, type DraftLine, type MinePart, type TableOrderView } from './customer/ComandaSheet'
import { EntryFlow } from './customer/EntryFlow'
import { PaymentChoice, type PayLine, type PayPart } from './customer/PaymentChoice'
import type { BillMethod, BillScope } from './customer/types'
import { billChoiceLabel } from './customer/billLabels'
import { BottomNav, type Screen } from './customer/BottomNav'
import { Cardapio } from './customer/Cardapio'
import { NotifPopup, Notificacoes } from './customer/Notificacoes'
import { showPhoneNotify, warmPhoneNotify } from '../lib/phoneNotify'
import { useNotifications } from './customer/notifications'
import { Home } from './customer/Home'
import { Perfil } from './customer/Perfil'
import { clearDiners, getDiners, getName, saveDiners, saveName } from './customer/identity'
import { describeChoices, describeSaved } from './customer/options'
import { CanceledScreen, EndedScreen, ThankYouScreen, WaitingScreen } from './customer/PhaseScreens'
import { ProductFlow } from './customer/ProductFlow'
import { ProductStory } from './customer/ProductStory'
import { cn } from './customer/ui/cn'
import { CoffeeLoader } from './customer/ui/CoffeeLoader'
import { BTN_GHOST_SM, BTN_PRIMARY_SM, MODAL_CARD, MODAL_OVERLAY } from './customer/ui/styles'
import { Thumb } from './customer/ui/Thumb'
import { CustomerThemeProvider, useCustomerTheme } from './customer/ui/theme'
import { useTable } from './customer/useTable'
import type { Menu, MenuBanner, MenuProduct, MenuThemePref, TenantInfo } from './types'

/**
 * O cardápio do cliente (o que o QR/NFC da mesa abre: /m/<código>; sem o código é só vitrine).
 *
 * Telas, na ordem em que o cliente as vê:
 *   1. Início (só se a casa ligou algum recurso: sino, Wi-Fi, avaliações): banner da loja, botão do Cardápio e atalhos.
 *   2. Entrada (uma vez por visita): quantas pessoas e o nome de cada uma.
 *   3. Cardápio em lista (fotos e preços) → toque no produto abre o Feed dele (fotos que passam sozinhas) → "Adicionar à comanda"
 *      (com opções: Escolhas → Revisão) → comanda, envio do pedido e as telas de conta/obrigado.
 * Visual noturno (laranja sobre carvão); por baixo, tudo conversa com a API da V2 (comanda da mesa, SSE do salão, preço conferido pelo servidor).
 */

/** Códigos de erro em que o que o celular achava estava desatualizado: atualizamos o estado e pedimos para conferir de novo. */
const STALE = new Set(['TAB_CHANGED', 'TAB_EXISTS', 'NOT_JOINED', 'BILL_REQUESTED', 'PAYING', 'STAFF_ONLY', 'JOIN_REQUIRED'])
const MENU_STALE = new Set(['PRICE_CHANGED', 'MENU_CHANGED', 'OUT_OF_STOCK'])

type Dup = { product: MenuProduct; choices: string[]; note: string; who: string; qty: number; add: number }
const readStore = (k: string): string | null => { try { return sessionStorage.getItem(k) } catch { return null } }
const writeStore = (k: string, v: string | null) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v) } catch { /* sem armazenamento: segue */ } }

/** Mesma ideia do servidor (memberKeys.ts): "Maria", "maria " e "MÁRIA" são a mesma pessoa. */
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * A página foi aberta do zero (ler o QR code, aproximar o celular, abrir o link) ou só recarregada/voltada?
 * Só recarregar mantém a visita (o "obrigado" continua ali); abrir de novo começa uma visita nova.
 */
function isFreshNavigation(): boolean {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    return !nav || (nav.type !== 'reload' && nav.type !== 'back_forward')
  } catch { return true }
}

function Fatal({ message, onRetry, hideRetry }: { message: string; onRetry: () => void; hideRetry?: boolean }) {
  return (
    <div role="alert" className="h-dvh bg-c-bg text-c-text flex flex-col items-center justify-center gap-5 px-8 text-center">
      <p className="text-[15px] leading-relaxed">{message}</p>
      {!hideRetry && <button onClick={onRetry} className="h-12 px-7 rounded-2xl bg-[var(--menu-accent)] text-c-on-accent text-[14px] font-bold active:scale-[0.98] transition">Tentar novamente</button>}
    </div>
  )
}

/** O tema (escuro/claro) vale para o cardápio inteiro, inclusive as telas de carregando; por isso o provedor fica por fora. */
export default function PublicMenu({ tenant }: { tenant: TenantInfo }) {
  useEffect(() => { markLiteDevice() }, [])
  return <CustomerThemeProvider slug={tenant.slug}><PublicMenuScreens tenant={tenant} /></CustomerThemeProvider>
}

function PublicMenuScreens({ tenant }: { tenant: TenantInfo }) {
  const { code } = useParams()
  const slug = tenant.slug
  const menu = useLoad(() => api<Menu>('/tenant/menu'), [])
  const [name, setName] = useState(() => getName(slug))
  const [diners, setDiners] = useState(() => getDiners(slug, code))
  // Com mais de uma pessoa na mesa (neste celular ou em outros), o app pergunta "para quem é?" a cada item. O atendente enxerga "Maria e Matheus" no lugar de "Celular 2".
  const who = diners ? diners.names.join(' e ').slice(0, 40) : name
  // Visita nova (ler o QR de novo) x só recarregar: decide o que ainda vale do que o celular guardou e se a comanda paga reaparece.
  const [fresh] = useState(() => !!code && isFreshNavigation())
  const endedKey = `mc-ended:${slug}:${code ?? '-'}`
  const [ended, setEnded] = useState(() => !!code && !fresh && readStore(endedKey) === '1')
  const [identityReady, setIdentityReady] = useState(!fresh)
  const table = useTable(code, who, diners?.names ?? [], { fresh, viewOnly: ended })
  const cart = useCart(`mc-cart:${slug}:${code ?? '-'}`, menu.data)

  /** Início · Cardápio · Perfil (a "Minha Comanda" da barra abre a comanda por cima, não é uma tela). A visita sempre começa no Início. */
  const [screen, setScreen] = useState<Screen>('home')
  /** Banner de categoria: manda o Cardápio abrir esta categoria (n muda a cada toque). */
  const [catFocus, setCatFocus] = useState<{ categoryId: string; n: number } | null>(null)
  const customerTheme = useCustomerTheme()
  useEffect(() => { if (menu.data?.theme) customerTheme.setCompanyDefault(menu.data.theme) }, [menu.data?.theme]) // eslint-disable-line react-hooks/exhaustive-deps
  // A casa trocou o tema no painel: na mesa, o tema vem junto do estado da mesa (que já se atualiza pelo aviso ao vivo).
  // Antes cada celular baixava o cardápio INTEIRO a cada 30 s só para conferir a cor: com a casa cheia era o maior peso do servidor.
  useEffect(() => { if (table.state?.theme) customerTheme.setCompanyDefault(table.state.theme) }, [table.state?.theme]) // eslint-disable-line react-hooks/exhaustive-deps
  // Fora da mesa (cardápio de vitrine, sem QR): confere a cor ao voltar para a aba e, no máximo, a cada 5 min.
  useEffect(() => {
    if (code) return
    const check = () => { if (document.visibilityState === 'visible') api<{ theme?: MenuThemePref }>('/tenant/menu').then(m => { if (m.theme) customerTheme.setCompanyDefault(m.theme) }).catch(() => {}) }
    document.addEventListener('visibilitychange', check)
    const t = window.setInterval(check, 5 * 60_000)
    return () => { document.removeEventListener('visibilitychange', check); window.clearInterval(t) }
  }, [code]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Feed do produto (fotos em tela cheia) e a personalização (Escolhas → Revisão). */
  const [story, setStory] = useState<MenuProduct | null>(null)
  const [flow, setFlow] = useState<MenuProduct | null>(null)
  const [dup, setDup] = useState<Dup | null>(null)
  /** Para quem os itens entram agora. Guardado por mesa: não pergunta a cada item, só quando a pessoa troca. */
  const targetKey = `mc-target:${slug}:${code ?? '-'}`
  const [target, setTarget] = useState<string | null>(() => readStore(targetKey))
  const [whoOpen, setWhoOpen] = useState(false)
  /** Item esperando a resposta de "Para quem é?" (a mesa tem 2+ pessoas: pergunta a cada item, num modal). */
  const [whoPending, setWhoPending] = useState<{ p: MenuProduct; choices: string[]; note: string; qty: number } | null>(null)

  const [comandaOpen, setComandaOpen] = useState(false)
  const [comandaTab, setComandaTab] = useState<ComandaTab>('novo')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [success, setSuccess] = useState<{ number: number; totalCents: number } | null>(null)
  const [closeAsk, setCloseAsk] = useState(false)
  const [closing, setClosing] = useState(false)
  const [billError, setBillError] = useState<string | null>(null)
  const [reopening, setReopening] = useState(false)
  const [reopenError, setReopenError] = useState<string | null>(null)
  const [bellBusy, setBellBusy] = useState(false)
  /** Confirmação do chamado: 'ask' pergunta, 'done' mostra que o garçom foi avisado, 'open' avisa que já havia um chamado aberto. */
  const [bellDialog, setBellDialog] = useState<'ask' | 'done' | 'open' | null>(null)
  const [bellError, setBellError] = useState<string | null>(null)
  const [addPerson, setAddPerson] = useState(false)
  const [whoAdding, setWhoAdding] = useState(false)
  const [whoNew, setWhoNew] = useState('')
  const [whoErr, setWhoErr] = useState<string | null>(null)
  const [personName, setPersonName] = useState('')
  const [personError, setPersonError] = useState<string | null>(null)

  const thanksKey = `mc-thanks:${slug}:${code ?? '-'}`
  const [thanksDone, setThanksDone] = useState<string | null>(() => readStore(thanksKey))

  const [toast, setToast] = useState<string | null>(null)
  const [added, setAdded] = useState<string | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const addedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  function showToast(msg: string, ms = 2800) {
    setToast(msg)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), ms)
  }

  const state = table.state
  // Sino do Cardápio: pedidos, garçom e promoções desta visita (sai do que o celular já recebe).
  const allBanners = useMemo(() => menu.data?.banners ?? [], [menu.data?.banners])
  const notif = useNotifications(slug, code, state, allBanners)
  const [notifOpen, setNotifOpen] = useState(false)
  // Novidade nova (pedido, garçom) com o app aberto: desce o aviso no topo e, se a pessoa liberou, o aviso do sistema do celular.
  // Promoções ficam só no sino. O que já existia ao abrir o app não vira aviso.
  const [popup, setPopup] = useState<(typeof notif.list)[number] | null>(null)
  const seenNotif = useRef<Set<string> | null>(null)
  useEffect(() => { warmPhoneNotify() }, [])
  useEffect(() => {
    if (seenNotif.current === null) { seenNotif.current = new Set(notif.list.map((n) => n.id)); return }
    const fresh = notif.list.filter((n) => !seenNotif.current!.has(n.id))
    fresh.forEach((n) => seenNotif.current!.add(n.id))
    const show = fresh.filter((n) => !n.read && n.kind !== 'promo')
    if (show.length === 0) return
    const top = show[0]!
    // App na tela: o aviso desce dentro do app. Celular bloqueado ou em outro app/aba: o aviso do sistema.
    if (document.visibilityState === 'visible') { if (!notifOpen) setPopup(top) }
    else for (const n of show) void showPhoneNotify({ title: n.title, body: n.text, tag: n.id, icon: menu.data?.company.logoUrl ?? null })
  }, [notif.list]) // eslint-disable-line react-hooks/exhaustive-deps
  const closePopup = useCallback(() => setPopup(null), [])
  const tab = state?.tab ?? null
  const phase = state?.phase ?? null
  const hasCode = !!code
  const company = menu.data?.company ?? null
  // "Esgotado": o estado da mesa (renovado a cada poucos segundos) manda; sem ele vale o que veio com o cardápio.
  const liveSoldOut = state?.soldOut
  const isSoldOut = (pr: MenuProduct | null | undefined) => !!pr && (liveSoldOut ? liveSoldOut.includes(pr.id) : !!pr.soldOut)
  const liveChoices = state?.soldOutChoices
  const categories = useMemo(() => {
    const live = liveSoldOut ? new Set(liveSoldOut) : null
    const liveOpts = liveChoices ? new Set(liveChoices) : null
    return (menu.data?.categories ?? [])
      .filter((c) => c.products.length > 0)
      .map((c) => ({
        ...c,
        products: c.products.map((pr) => {
          // Opção que não dá para produzir (insumo acabou) nem aparece para o cliente: some do grupo.
          // O estado da mesa (renovado a cada poucos segundos) manda; sem ele vale o que veio com o cardápio.
          // Grupo OBRIGATÓRIO que ficou sem opções suficientes deixa o produto sem como ser pedido: vale como esgotado.
          // Grupo opcional que ficou vazio simplesmente não aparece.
          let blocked = false
          const options = pr.options.flatMap((g) => {
            const choices = g.choices.filter((ch) => !(liveOpts ? liveOpts.has(ch.id) : ch.soldOut))
            if (choices.length === g.choices.length) return [g]
            // Sobraram menos opções do que o mínimo exigido: o servidor recusaria qualquer escolha, então o produto não dá para pedir.
            if (choices.length < g.minSelect) { blocked = true; return [{ ...g, choices }] }
            if (choices.length === 0) return []
            return [{ ...g, choices, maxSelect: Math.min(g.maxSelect, choices.length) }]
          })
          const out = (live ? live.has(pr.id) : !!pr.soldOut) || blocked
          return options === pr.options && !blocked && out === !!pr.soldOut ? pr : { ...pr, options, soldOut: out }
        })
          // Produto que não dá para fazer (acabou o insumo, ou uma escolha obrigatória ficou sem opções) nem aparece para o cliente.
          // O carrinho continua achando o produto pelo índice completo (`products`), então quem já tinha o item é avisado.
          .filter((pr) => !pr.soldOut),
      }))
      .filter((c) => c.products.length > 0)
  }, [menu.data, liveSoldOut, liveChoices])
  // Cardápio sem nenhum produto cadastrado (diferente de "tudo esgotado por agora").
  const menuIsEmpty = !(menu.data?.categories ?? []).some((c) => c.products.length > 0)
  const products = useMemo(() => productIndex(menu.data), [menu.data])


  // Telas que cobrem tudo, decididas pela fase da mesa (que vem do servidor).
  const myBill = phase === 'OPEN' ? (state?.me?.bill ?? null) : null
  const overlay: 'bill' | 'paying' | 'paid' | 'canceled' | 'mine' | null =
    phase === 'BILL_REQUESTED' ? 'bill'
    : phase === 'PAYING' ? 'paying'
    : phase === 'PAID' && tab && thanksDone !== tab.id ? 'paid'
    : phase === 'CANCELED' && tab && thanksDone !== tab.id ? 'canceled'
    : myBill ? 'mine'
    : null

  // Se a comanda ainda vai ser aberta e o celular só tinha respondido "quantos pedem por aqui", pergunta o total da mesa (vira o nº de pessoas da comanda).
  const stale = !!diners && !!state?.askPartySize && diners.opening === false
  // A entrada é a 1ª tela da visita: vem ANTES do Início (a pessoa responde quem está na mesa e só depois vê o "Boa tarde, Fulano").
  const gated = hasCode && !ended && !overlay && !!state && identityReady && (!diners || stale)

  const canAdd = hasCode && !!state?.canOrder
  const canComanda = hasCode && !!state
  const blockedNotice: string | null =
    !hasCode ? 'Para fazer o pedido, leia o QR code da sua mesa.'
    : !state ? null
    : state.canOrder ? null
    : phase === 'AWAITING_STAFF' ? 'Chame um atendente para abrir a sua mesa. Enquanto isso, veja o cardápio.'
    : phase === 'PAID' ? 'Comanda paga. Obrigado pela visita!'
    : phase === 'CANCELED' ? 'Esta comanda foi cancelada. Fale com um atendente.'
    : 'Não dá para enviar pedidos agora.'

  const anyModalOpen = !!dup || whoOpen || confirmOpen || !!success || comandaOpen || closeAsk || !!story || !!flow || !!bellDialog || addPerson

  // ───────── efeitos ─────────

  // O nome (e os nomes, um a um) digitado depois de entrar na comanda também vai para o servidor: o atendente passa a ver "Ana" em vez de
  // "Celular 2", e quem chegar depois vê estas pessoas na pergunta "você é uma destas pessoas da mesa?".
  const renamed = useRef('')
  const dinerList = diners?.names ?? []
  useEffect(() => {
    const me = state?.me
    if (!who || !me || !identityReady || ended) return
    const sameList = dinerList.length === 0 || (me.diners ?? []).join('\u0001') === dinerList.join('\u0001')
    if (me.name === who && sameList) return
    const sig = `${who}\u0002${dinerList.join('\u0001')}`
    if (renamed.current === sig) return
    renamed.current = sig
    table.rename(who, dinerList).catch(() => { renamed.current = '' })
  }, [who, dinerList.join('\u0001'), state?.me, identityReady, ended]) // eslint-disable-line react-hooks/exhaustive-deps

  // Primeira conferência de uma visita NOVA (a página abriu do zero): o que o servidor sabe sobre este celular manda no que o aparelho guardou.
  //  - celular já está numa comanda aberta com nomes → usa esses nomes (mesmo que o aparelho tenha esquecido);
  //  - não está em nenhuma comanda aberta → os nomes guardados são de outra visita: esquece e pergunta de novo ("quem é você?").
  const reconciledId = useRef(false)
  useEffect(() => {
    if (!hasCode || !state || reconciledId.current) return
    reconciledId.current = true
    table.settle()
    if (fresh) {
      writeStore(endedKey, null)
      writeStore(thanksKey, null)
      writeStore(targetKey, null); setTarget(null)
      setThanksDone(null)
      const mine = state.tab && state.me ? state.me.diners ?? [] : []
      if (mine.length > 0) {
        const same = !!diners && diners.names.join('\u0001') === mine.join('\u0001')
        if (!same) {
          const d = { party: mine.length, names: mine, opening: false }
          saveName(slug, mine[0]!); setName(mine[0]!)
          saveDiners(slug, code, d); setDiners(d)
        }
      } else if (diners) {
        clearDiners(slug, code); setDiners(null)
      }
    }
    setIdentityReady(true)
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { table.hold(ended) }, [ended]) // eslint-disable-line react-hooks/exhaustive-deps

  // Pedido guardado de uma visita anterior: tira o que saiu do cardápio (uma vez, assim que o cardápio chega).
  const reconciled = useRef(false)
  useEffect(() => {
    if (!menu.data || reconciled.current) return
    reconciled.current = true
    const removed = cart.reconcile(menu.data)
    if (removed.length) showToast(`Saíram do pedido porque o cardápio mudou: ${[...new Set(removed)].join(', ')}.`, 5000)
  }, [menu.data]) // eslint-disable-line react-hooks/exhaustive-deps

  // Casa ainda em implantação: um aviso curto na primeira vez que o cardápio aparece (não na tela de início).
  const warnedOnboarding = useRef(false)
  useEffect(() => {
    if (tenant.status !== 'ONBOARDING' || warnedOnboarding.current || !menu.data || screen === 'home' || gated) return
    warnedOnboarding.current = true
    showToast('Casa em implantação: o cardápio pode mudar.', 4500)
  }, [menu.data, screen, gated]) // eslint-disable-line react-hooks/exhaustive-deps

  // Rede de segurança de toque: o Radix bloqueia a página (body { pointer-events: none }) enquanto um modal está aberto.
  // Se dois modais abrem/fecham no mesmo instante esse bloqueio pode ficar preso e "nada clica". Sem modal aberto, solta.
  useEffect(() => {
    if (anyModalOpen) return
    const t = setTimeout(() => { if (document.body.style.pointerEvents === 'none') document.body.style.pointerEvents = '' }, 500)
    return () => clearTimeout(t)
  }, [anyModalOpen])

  // A conta foi pedida (ou a mesa mudou de fase): folhas e modais do pedido saem da frente da tela de espera.
  useEffect(() => {
    if (overlay) { setComandaOpen(false); setStory(null); setFlow(null); setConfirmOpen(false); setDup(null); setWhoOpen(false); setCloseAsk(false) }
  }, [overlay])

  // Algo que já está no pedido acabou enquanto a pessoa escolhia: avisa uma vez por produto.
  const warnedSoldOut = useRef(new Set<string>())
  useEffect(() => {
    const gone = cart.priced.filter((x) => isSoldOut(x.product) && !warnedSoldOut.current.has(x.product!.id))
    if (gone.length === 0) return
    gone.forEach((x) => warnedSoldOut.current.add(x.product!.id))
    showToast(`${[...new Set(gone.map((x) => x.product!.name))].join(', ')}: esgotado no momento. Remova do pedido para enviar.`, 5000)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSoldOut, cart.priced])

  // ───────── ações ─────────

  /** O cardápio mudou enquanto a pessoa montava o pedido: recarrega e tira do pedido o que não vale mais. */
  async function onMenuChanged() {
    const fresh = await menu.reload()
    if (!fresh) return
    const removed = cart.reconcile(fresh)
    if (removed.length) showToast(`Saíram do pedido porque o cardápio mudou: ${[...new Set(removed)].join(', ')}.`, 5000)
  }

  function commitAdd(p: MenuProduct, choices: string[], note: string, forWho: string, qty = 1) {
    cart.add(p.id, qty, choices, note, forWho)
    setAdded(`${qty > 1 ? `${qty}× ` : ''}${p.name}${forWho ? ` para ${forWho}` : ''} adicionado`)
    clearTimeout(addedTimer.current)
    addedTimer.current = setTimeout(() => setAdded(null), 3000)
  }

  // Item idêntico (mesmo produto, mesmas escolhas, observação e pessoa) já na lista: pede confirmação antes de somar de novo.
  function addForDiner(p: MenuProduct, choices: string[], note: string, forWho: string, qty = 1) {
    const hit = cart.lines.find((l) => l.key === lineKey(p.id, choices, note, forWho))
    if (hit) setDup({ product: p, choices, note, who: forWho, qty: hit.quantity, add: qty })
    else commitAdd(p, choices, note, forWho, qty)
  }

  // Mais de uma pessoa na mesa: cada item pergunta "Para quem é?" num modal antes de entrar (a última escolha fica marcada).
  function addWithChoices(p: MenuProduct, choices: string[], note: string, qty = 1) {
    if (!askWho) { addForDiner(p, choices, note, '', qty); return }
    setWhoPending({ p, choices, note, qty })
    setWhoOpen(true)
  }

  function chooseTarget(n: string) {
    setTarget(n); writeStore(targetKey, n)
    setWhoOpen(false); setWhoAdding(false); setWhoNew(''); setWhoErr(null)
    const pending = whoPending
    setWhoPending(null)
    if (pending) addForDiner(pending.p, pending.choices, pending.note, n, pending.qty)
  }

  // "Adicionar à comanda" no Feed do produto: com opções (tamanho, adicionais) segue para as Escolhas; sem opções entra direto.
  function requestAdd(p: MenuProduct) {
    if (!canAdd) return
    if (p.soldOut) { showToast(`${p.name} está esgotado no momento.`, 3200); return }
    if (p.options.length > 0) { setStory(null); setFlow(p) }
    else { setStory(null); addWithChoices(p, [], '') }
  }

  function openComanda(tabName?: ComandaTab) {
    setAdded(null)
    setComandaTab(tabName ?? (cart.count > 0 ? 'novo' : (tab?.orders.length ?? 0) > 0 ? 'mesa' : 'novo'))
    setComandaOpen(true)
  }

  function startOrder() {
    if (cart.lines.length === 0) return
    setSendError(null)
    setConfirmOpen(true)
  }

  async function sendOrder() {
    if (!table.base || !state || sending) return
    // Confere as escolhas obrigatórias antes de enviar (o servidor valida de novo).
    for (const x of cart.priced) {
      const miss = x.product ? optionsProblem(x.product, x.line.choices) : 'Este item saiu do cardápio.'
      if (miss) { showToast(`${x.product?.name ?? 'Item'}: ${miss}`, 3800); setConfirmOpen(false); openComanda('novo'); return }
    }
    const gone = cart.priced.filter((x) => isSoldOut(x.product)).map((x) => x.product!.name)
    if (gone.length > 0) {
      showToast(`${[...new Set(gone)].join(', ')}: esgotado no momento. Remova do pedido para enviar.`, 4200)
      setConfirmOpen(false)
      openComanda('novo')
      return
    }
    setSending(true)
    setSendError(null)
    const totalCents = cart.totalCents
    // Mesma chave em todas as tentativas: se a resposta se perdeu mas o pedido chegou, o servidor devolve o que já existe.
    const idempotencyKey = cart.attemptKey()
    try {
      const res = await enviarComRetentativa(() => api<{ order: { number: number } }>(`${table.base}/orders`, {
        method: 'POST',
        body: {
          idempotencyKey,
          tabId: state.tab?.id ?? null,
          ...(state.askPartySize ? { partySize: diners?.party ?? 1 } : {}),
          ...(who ? { name: who } : {}),
          expectedTotalCents: totalCents,
          items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, choices: l.choices, ...(l.note ? { note: l.note } : {}), ...(l.dinerName ? { dinerName: l.dinerName } : {}) })),
        },
      }))
      cart.clear()
      cart.resetAttempt()
      await table.refresh()
      setConfirmOpen(false)
      setComandaOpen(false)
      setSuccess({ number: res.order.number, totalCents })
    } catch (e) {
      const c = e instanceof ApiError ? e.code : undefined
      if (c && MENU_STALE.has(c)) { cart.resetAttempt(); await onMenuChanged() }
      else if (c && STALE.has(c)) { cart.resetAttempt(); await table.enter() }
      else if (c === 'IDEMPOTENCY_CONFLICT') cart.resetAttempt() // chave guardada de outra mesa/aparelho: a próxima tentativa ganha uma nova
      if (envioIncerto(e)) {
        // Não dá para saber se chegou: a comanda é atualizada (se chegou, aparece lá) e o carrinho fica como está, com a mesma chave.
        void table.refresh().catch(() => {})
        setSendError('A internet falhou no meio do envio e o pedido pode ter chegado. Confira na comanda antes de mudar alguma coisa. Tocar em Enviar de novo não duplica o pedido.')
      } else setSendError(errMsg(e))
    } finally {
      setSending(false)
    }
  }

  async function requestBill(choice: { method?: BillMethod; scope?: BillScope } = {}) {
    setClosing(true)
    setBillError(null)
    try {
      await table.act('/bill', choice)
      setCloseAsk(false)
    } catch (e) {
      const c = e instanceof ApiError ? e.code : undefined
      if (c && STALE.has(c)) { setCloseAsk(false); showToast(errMsg(e), 4000); await table.refresh() }
      else setBillError(errMsg(e))
    } finally {
      setClosing(false)
    }
  }

  async function reopen() {
    setReopening(true)
    setReopenError(null)
    try {
      await table.act('/reopen')
    } catch (e) {
      setReopenError(errMsg(e))
      await table.refresh()
    } finally {
      setReopening(false)
    }
  }

  /** Toque em "Chamar garçom" (início ou cardápio): primeiro pergunta; se já há um chamado aberto só avisa que a equipe já sabe. */
  function askBell() {
    setBellError(null)
    setBellDialog(state?.bell?.open ? 'open' : 'ask')
  }

  async function callBell() {
    if (!table.base) return
    setBellBusy(true)
    setBellError(null)
    try {
      const r = await api<{ alreadyOpen: boolean }>(`${table.base}/bell`, { method: 'POST' })
      await table.refresh()
      setBellDialog(r.alreadyOpen ? 'open' : 'done')
    } catch (e) {
      setBellError(errMsg(e))
    } finally {
      setBellBusy(false)
    }
  }

  async function sendReview(rating: number, comment: string) {
    if (!table.base) return
    await api(`${table.base}/review`, { method: 'POST', body: { rating, ...(comment.trim() ? { comment: comment.trim() } : {}) } })
    await table.refresh()
  }

  /** "Concluir" (no obrigado ou na comanda cancelada): a visita acabou. A comanda paga some deste celular e a mesa fica livre para quem chegar. */
  async function finishVisit() {
    if (tab) { writeStore(thanksKey, tab.id); setThanksDone(tab.id) }
    writeStore(endedKey, '1')
    setEnded(true)
    table.hold(true)
    clearDiners(slug, code)
    setDiners(null)
    cart.clear()
    cart.resetAttempt()
    setScreen('home')
    await table.leave()
  }
  /** "Pedir de novo nesta mesa": recomeça sem precisar ler o QR (volta para "quem é você?"). */
  async function restartVisit() {
    writeStore(endedKey, null)
    writeStore(thanksKey, null)
    writeStore(targetKey, null); setTarget(null)
    setThanksDone(null)
    setEnded(false)
    table.hold(false)
    await table.enter()
  }
  function reopenThanks() { writeStore(thanksKey, null); setThanksDone(null) }

  // ───────── o que aparece ─────────

  const draftLines: DraftLine[] = cart.priced.flatMap(({ line, product, unitCents }) =>
    product ? [{ key: line.key, name: product.name, description: product.description, unitCents, image: product.images[0] ?? null, qty: line.quantity, options: describeChoices(product, line.choices), note: line.note, who: line.dinerName ?? null, unavailable: isSoldOut(product) ? 'Esgotado no momento. Remova este item para enviar o pedido.' : null }] : [],
  )
  const orderViews: TableOrderView[] = (tab?.orders ?? []).map((o) => ({
    id: o.id, number: o.number, status: o.status, mine: o.mine, who: o.deviceLabel,
    items: o.items.map((it) => ({
      key: it.id, name: it.name, image: (it.productId ? products.get(it.productId)?.images[0] : null) ?? null,
      quantity: it.quantity, unitCents: it.unitPriceCents, options: describeSaved(it.choices), note: it.note, who: it.dinerName ?? null,
    })),
  }))
  // A parte deste celular: itens das pessoas dele (pedidos feitos por ele, ou itens com o nome de uma delas) + a taxa de serviço.
  // Com 2+ nomes no celular também mostra quanto cada um deve.
  const myNames = (() => {
    const base = state?.me?.diners?.length ? state.me.diners : (diners?.names ?? (who ? [who] : []))
    const seen = new Set(base.map(norm))
    return [...base, ...(diners?.names ?? []).filter((n) => !seen.has(norm(n)))]
  })()
  const myKeys = new Set(myNames.map(norm))
  // "Para quem é?": primeiro as pessoas deste celular ("eu"), depois quem está nos outros celulares da mesa.
  const otherPeople = (() => {
    const seen = new Set<string>()
    return (state?.people ?? []).filter((n) => { const k = norm(n); if (!n.trim() || myKeys.has(k) || seen.has(k)) return false; seen.add(k); return true })
  })()
  const askWho = otherPeople.length > 0 || myNames.length >= 2
  const dinerNames = askWho ? [...myNames, ...otherPeople] : []
  /** Quem recebe o próximo item: a escolha guardada (se a pessoa ainda está na mesa) ou quem entrou neste celular. */
  const orderingFor = (target && dinerNames.some((n) => norm(n) === norm(target)) ? dinerNames.find((n) => norm(n) === norm(target)) : null) ?? myNames[0] ?? ''
  const minePart: MinePart = (() => {
    const fee = tab?.serviceFeeBps ?? 0
    const items: MinePart['items'] = []
    const per = new Map<string, number>()
    let sub = 0
    for (const o of tab?.orders ?? []) {
      if (o.status === 'CANCELED') continue
      for (const it of o.items) {
        // O item é meu se tem o nome de alguém deste celular; sem nome, vale quem fez o pedido. Item "para o Beto" (de outro celular) não entra na minha parte.
        const forMe = it.dinerName ? myKeys.has(norm(it.dinerName)) : o.mine
        if (!forMe) continue
        const cents = it.unitPriceCents * it.quantity
        sub += cents
        if (it.dinerName) per.set(it.dinerName, (per.get(it.dinerName) ?? 0) + cents)
        items.push({
          key: it.id, orderNumber: o.number, name: it.name, image: (it.productId ? products.get(it.productId)?.images[0] : null) ?? null,
          quantity: it.quantity, unitCents: it.unitPriceCents, options: describeSaved(it.choices), note: it.note, who: it.dinerName ?? null,
        })
      }
    }
    const withFee = (c: number) => Math.round((c * (10000 + fee)) / 10000)
    const total = withFee(sub)
    return {
      label: myNames.length > 0 ? myNames.join(' e ') : 'Você', items, subtotalCents: sub, serviceFeeCents: total - sub, totalCents: total,
      persons: myNames.length >= 2 ? myNames.map((n) => ({ name: n, cents: withFee(per.get(n) ?? 0) })) : [],
    }
  })()
  // A comanda da mesa toda, como o atendente a vê (os totais são os da própria comanda, com a taxa de serviço).
  const wholePart: PayPart = (() => {
    const items: PayLine[] = []
    for (const o of tab?.orders ?? []) {
      if (o.status === 'CANCELED') continue
      for (const it of o.items) items.push({ key: it.id, name: it.name, quantity: it.quantity, unitCents: it.unitPriceCents, options: describeSaved(it.choices), who: it.dinerName ?? (o.mine ? (myNames[0] ?? null) : o.deviceLabel) })
    }
    return { label: 'Mesa toda', items, subtotalCents: tab?.subtotalCents ?? 0, serviceFeeCents: tab?.serviceFeeCents ?? 0, totalCents: tab?.totalCents ?? 0 }
  })()
  const myPayPart: PayPart = { label: minePart.label, items: minePart.items.map((i) => ({ key: i.key, name: i.name, quantity: i.quantity, unitCents: i.unitCents, options: i.options, who: i.who ?? null })), subtotalCents: minePart.subtotalCents, serviceFeeCents: minePart.serviceFeeCents, totalCents: minePart.totalCents }
  // Tem mais gente na mesa além deste celular? Só então "Minha parte" e "só a minha parte" fazem sentido.
  const hasOthers = !!tab && ((state?.people ?? []).filter((n) => !myKeys.has(norm(n))).length > 0 || tab.orders.some((o) => !o.mine && o.status !== 'CANCELED') || (tab.partySize ?? 1) > Math.max(1, myNames.length))
  const canClose = phase === 'OPEN' && orderViews.some((o) => o.status !== 'CANCELED')
  const googleUrl = state?.googleReviewUrl ?? company?.googleReviewUrl ?? null
  const bellAvailable = hasCode && !!company?.features.includes('waiter_bell') && !!state?.bell

  // Os avisos sobem acima da barra de baixo do cardápio (Início · Cardápio · Minha Comanda · Perfil).
  // Com o Feed do produto ou as Escolhas abertos não há barra embaixo: os avisos sobem acima do botão principal.
  const toastBase = story || flow ? 128 : 92

  const toasts = (
    <>
      <AnimatePresence>
        {added && (
          <motion.div
            initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.3, ease: [0.32, 0.72, 0, 1] }}
            onClick={() => openComanda('novo')}
            style={{ bottom: `calc(env(safe-area-inset-bottom) + ${toastBase}px)` }}
            className="fixed left-1/2 -translate-x-1/2 z-[80] w-[calc(100%-32px)] max-w-[440px] rounded-2xl bg-c-card border border-c-line shadow-[0_18px_40px_-12px_rgba(0,0,0,0.7)] text-c-text pl-2.5 pr-2 py-2 flex items-center gap-3 cursor-pointer"
          >
            <span className="w-8 h-8 rounded-full bg-[var(--menu-accent)]/15 text-[color:var(--menu-accent)] grid place-items-center flex-shrink-0"><Check className="w-4 h-4" strokeWidth={2.2} /></span>
            <span className="flex-1 min-w-0 text-[13px] leading-snug font-medium line-clamp-2 break-words">{added}</span>
            <span className="h-8 px-3.5 rounded-xl bg-[var(--menu-accent)] text-c-on-accent text-[12px] font-bold grid place-items-center flex-shrink-0">Ver comanda</span>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {toast && (
          <motion.div
            role="status"
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
            style={{ bottom: `calc(env(safe-area-inset-bottom) + ${toastBase + (added ? 62 : 0)}px)` }}
            className="fixed left-1/2 -translate-x-1/2 z-[80] max-w-[calc(100%-32px)] rounded-2xl bg-c-card border border-c-line shadow-[0_18px_40px_-12px_rgba(0,0,0,0.7)] text-c-text text-[13px] px-5 py-3 pointer-events-none text-center"
          >{toast}</motion.div>
        )}
      </AnimatePresence>
    </>
  )

  const overlays = (
    <>
      {overlay === 'bill' || overlay === 'paying' ? (
        <WaitingScreen kind={overlay} tableNumber={state?.table.number ?? null} totals={tab} payChoice={billChoiceLabel(tab?.billMethod, tab?.billScope)} onReopen={() => void reopen()} reopening={reopening} error={reopenError} />
      ) : null}
      {overlay === 'mine' && (
        <WaitingScreen kind="mine" tableNumber={state?.table.number ?? null} totals={tab} mine={{ label: minePart.label, cents: minePart.totalCents }} payChoice={billChoiceLabel(myBill?.method, 'INDIVIDUAL')} onReopen={() => void reopen()} reopening={reopening} error={reopenError} />
      )}
      {overlay === 'paid' && tab && company && (
        <ThankYouScreen
          businessName={company.name} tableNumber={state?.table.number ?? null} paidCents={tab.paidCents > 0 ? tab.paidCents : tab.totalCents}
          review={state?.review ?? null} googleUrl={googleUrl} onReview={sendReview} onClose={() => void finishVisit()}
          loyalty={state?.loyalty ?? null} memberName={state?.me?.name ?? ''} onLoyaltyJoin={async (b) => { await table.loyaltyJoin(b) }} onLoyaltyUse={async () => { await table.loyaltyUse() }}
        />
      )}
      {overlay === 'canceled' && company && <CanceledScreen businessName={company.name} onClose={() => void finishVisit()} />}
    </>
  )

  const endedScreen = ended && company ? <EndedScreen businessName={company.name} tableNumber={state?.table.number ?? null} onRestart={() => void restartVisit()} /> : null

  /** Acrescenta uma pessoa que pede por ESTE celular. Devolve o erro (para mostrar) ou o nome já ajustado. */
  function addMyPerson(raw: string): { name: string } | { error: string } {
    const n = raw.trim().replace(/\s+/g, ' ')
    if (!n) return { error: 'Digite o nome da pessoa.' }
    if (/[\u0000-\u001f\u007f]/.test(n)) return { error: 'Nome inválido.' }
    if (myNames.length >= 6) return { error: 'No máximo 6 pessoas por celular. As outras podem pedir pelo próprio celular.' }
    const key = norm(n)
    if (myKeys.has(key) || (state?.people ?? []).some((x) => norm(x) === key)) return { error: 'Já tem alguém com esse nome na mesa. Acrescente uma letra (ex.: Ana S.).' }
    const nm = n.slice(0, 40)
    const names = [...myNames, nm]
    const next = { party: names.length, names, opening: false }
    saveDiners(slug, code, next)
    setDiners(next)
    if (!name) { saveName(slug, names[0]!); setName(names[0]!) }
    // O que já estava na sacola era de quem pedia sozinho neste celular (a primeira pessoa): passa a mostrar "para quem é", que dá para trocar.
    if (myNames[0]) for (const l of cart.lines) if (!l.dinerName) cart.setDiner(l.key, myNames[0])
    return { name: nm }
  }

  const submitPerson = () => {
    const r = addMyPerson(personName)
    if ('error' in r) { setPersonError(r.error); return }
    setAddPerson(false); setPersonName(''); setPersonError(null)
    showToast(`${r.name} entrou no seu pedido. A cada item, o app pergunta para quem é.`, 4200)
  }

  /** Confirmação do chamado do garçom (a mesma no Início e no cardápio) e "Outra pessoa" neste celular. */
  const dialogs = (
    <>
      <Dialog.Root open={!!bellDialog} onOpenChange={(o) => { if (!o && !bellBusy) setBellDialog(null) }}>
        <Dialog.Portal>
          <Dialog.Overlay className={cn(MODAL_OVERLAY, 'z-[130]')} />
          <Dialog.Content className={cn(MODAL_CARD, 'z-[131] text-center px-6 py-7')} aria-describedby={undefined}>
            <motion.div initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 16 }} className="w-14 h-14 rounded-full bg-[var(--menu-accent)]/15 text-[color:var(--menu-accent)] grid place-items-center mx-auto mb-4">
              {bellDialog === 'done' ? <Check className="w-7 h-7" strokeWidth={1.8} /> : <BellRing className="w-7 h-7" strokeWidth={1.6} />}
            </motion.div>
            <Dialog.Title className="text-[21px] font-bold tracking-tight">
              {bellDialog === 'done' ? 'Garçom chamado!' : bellDialog === 'open' ? 'O garçom já foi avisado' : 'Chamar o garçom?'}
            </Dialog.Title>
            <p className="mt-1.5 mb-5 text-[13px] leading-relaxed text-c-text/70">
              {bellDialog === 'done' ? `A equipe já sabe que a ${state?.table.number ? `mesa ${state.table.number}` : 'sua mesa'} precisa de ajuda. É só aguardar um instante.`
                : bellDialog === 'open' ? 'Seu chamado continua aberto: a equipe já sabe e vai até a sua mesa. Não precisa chamar de novo.'
                : `Vamos avisar a equipe de que a ${state?.table.number ? `mesa ${state.table.number}` : 'sua mesa'} precisa de ajuda.`}
            </p>
            {bellError && <p role="alert" className="mb-3 rounded-[14px] bg-c-bad/15 border border-c-bad/40 text-c-text px-3 py-2 text-[12.5px] leading-snug">{bellError}</p>}
            {bellDialog === 'ask' ? (
              <div className="flex gap-2.5">
                <button onClick={() => setBellDialog(null)} disabled={bellBusy} className={cn(BTN_GHOST_SM, 'flex-1')}>Agora não</button>
                <button onClick={() => void callBell()} disabled={bellBusy} className={cn(BTN_PRIMARY_SM, 'flex-1')}>{bellBusy ? 'Chamando…' : 'Chamar'}</button>
              </div>
            ) : (
              <button onClick={() => setBellDialog(null)} className={BTN_PRIMARY_SM}>Ok</button>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={addPerson} onOpenChange={(o) => { if (!o) { setAddPerson(false); setPersonError(null) } }}>
        <Dialog.Portal>
          <Dialog.Overlay className={cn(MODAL_OVERLAY, 'z-[130]')} />
          <Dialog.Content className={cn(MODAL_CARD, 'z-[131]')} aria-describedby={undefined}>
            <Dialog.Title className="text-[20px] font-bold tracking-tight">Pedir para outra pessoa</Dialog.Title>
            <p className="mt-1.5 mb-4 text-[13px] leading-relaxed text-c-text/70">Quem mais pede por este celular? Cada item vai perguntar “para quem é?” e a conta de cada um fica separada.</p>
            <form onSubmit={(e) => { e.preventDefault(); submitPerson() }} className="flex flex-col gap-2.5">
              <input
                autoFocus value={personName} onChange={(e) => { setPersonName(e.target.value); setPersonError(null) }} maxLength={40} placeholder="Nome da pessoa" aria-label="Nome da pessoa"
                className="w-full h-12 px-4 rounded-2xl border border-c-line bg-c-inset text-[16px] text-c-text placeholder:text-c-ph outline-none focus:border-[color:var(--menu-accent)] transition"
              />
              {personError && <p role="alert" className="px-1 text-[12.5px] leading-snug text-c-bad">{personError}</p>}
              <button type="submit" disabled={!personName.trim()} className={BTN_PRIMARY_SM}>Adicionar</button>
              <button type="button" onClick={() => { setAddPerson(false); setPersonError(null) }} className={BTN_GHOST_SM}>Cancelar</button>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )

  // ───────── telas de carregando / erro ─────────

  if (menu.error && !menu.data) return <Fatal message={`Não foi possível carregar o cardápio. ${menu.error}`} onRetry={() => void menu.reload()} />
  if (!menu.data || !company) return <div className="h-dvh bg-c-bg"><CoffeeLoader fill tone="dark" label="Carregando cardápio" /></div>
  if (hasCode && (!state || !identityReady)) {
    if (table.error?.code === 'TABLE_INACTIVE') return <Fatal hideRetry message="Esta mesa não está em uso. Procure outra mesa ou chame um atendente." onRetry={() => {}} />
    if (table.error?.code === 'TABLE_NOT_FOUND') return <Fatal hideRetry message="Não encontramos esta mesa. Leia o QR code da placa de novo ou chame um atendente." onRetry={() => {}} />
    if (table.error && !state) return <Fatal message={`Não foi possível abrir a sua mesa. ${table.error.message}`} onRetry={() => void table.enter()} />
    return <div className="h-dvh bg-c-bg"><CoffeeLoader fill tone="dark" label="Abrindo a sua mesa" /></div>
  }

  // Entrada na mesa (1ª tela da visita): quantas pessoas e quem são; para quem chega depois, "você é uma destas pessoas, ou é uma nova?".
  // Fica por cima do Início e do cardápio, então é a mesma peça nos dois.
  const entry = (
    <AnimatePresence>
      {gated && (
        <EntryFlow
          key="entry"
          businessName={company.name}
          tableNumber={state?.table.number ?? null}
          openingTab={!!state?.askPartySize}
          savedName={name}
          people={state?.people ?? []}
          meDiners={state?.me?.diners ?? []}
          onComplete={({ diners: d }) => {
            const opening = !!state?.askPartySize
            const next = { ...d, opening }
            saveName(slug, d.names[0]!)
            setName(d.names[0]!)
            saveDiners(slug, code, next)
            setDiners(next)
            // Mesa livre: dar o nome JÁ abre a comanda (o atendente vê "Aberta" no painel sem esperar o 1º pedido).
            // Se falhar, nada se perde: o 1º pedido continua abrindo a comanda como antes.
            if (opening) void table.act('/enter', { name: d.names.join(' e ').slice(0, 40), diners: d.names, partySize: d.party }).catch(() => {})
          }}
        />
      )}
    </AnimatePresence>
  )

  if (menu.data && menuIsEmpty) {
    return <Fatal message="O cardápio ainda está sendo preparado. Peça ajuda a um atendente." onRetry={() => void menu.reload()} />
  }

  // Banners do painel por lugar (Início, topo do Cardápio, entre as seções).
  const homeBanners = (menu.data.banners ?? []).filter((b) => b.placement === 'HOME')
  const menuBanners = (menu.data.banners ?? []).filter((b) => b.placement === 'MENU')
  const midBanners = (menu.data.banners ?? []).filter((b) => b.placement === 'MENU_MID')
  /** O que o toque no banner faz: abrir o cardápio, um produto, uma categoria ou um link. Destino que sumiu já vem como "sem ação" do servidor. */
  function onBannerAction(b: MenuBanner) {
    if (b.action === 'MENU') setScreen('menu')
    else if (b.action === 'PRODUCT' && b.productId) {
      const pr = products.get(b.productId)
      if (pr) { setScreen('menu'); setAdded(null); setStory(pr) }
    } else if (b.action === 'CATEGORY' && b.categoryId) { setScreen('menu'); setCatFocus({ categoryId: b.categoryId, n: Date.now() }) }
    else if (b.action === 'LINK' && b.url && /^https?:\/\//i.test(b.url)) window.open(b.url, '_blank', 'noopener,noreferrer')
  }

  const categoryOf = (pr: MenuProduct) => categories.find((c) => c.products.some((x) => x.id === pr.id))?.name ?? null
  const tableLabel = state?.table.number ? `Mesa ${state.table.number}` : null
  // O Feed e as Escolhas são telas cheias sobre o cardápio: guardam o produto aberto, com o "esgotado" sempre atual.
  const storyProduct = story ? { ...story, soldOut: isSoldOut(story) } : null
  const flowProduct = flow ? { ...flow, soldOut: isSoldOut(flow) } : null

  return (
    <div className="h-dvh bg-c-bg overflow-hidden">
      <div className="relative h-full mx-auto max-w-[480px] overflow-hidden bg-c-bg select-none">
        {screen === 'home' && (
          <Home
            company={company} tableNumber={state?.table.number ?? null} customerName={who || name} state={state} hasTable={hasCode}
            banners={homeBanners} onBannerAction={onBannerAction}
            onOpenMenu={() => setScreen('menu')} onBell={askBell} bellBusy={bellBusy} onOpenReview={reopenThanks}
          />
        )}
        {/* O cardápio fica montado (só escondido) ao trocar de tela: a busca, a categoria e a rolagem continuam onde estavam. */}
        <div className={cn('absolute inset-0', screen !== 'menu' && 'hidden')}>
          <Cardapio
            company={company} tableNumber={state?.table.number ?? null} customerName={who || name}
            categories={categories} showcases={menu.data.showcases ?? []} layout={menu.data.layout} topBanners={menuBanners} midBanners={midBanners}
            canAdd={canAdd} canComanda={canComanda} notice={blockedNotice} draftCount={cart.count}
            unread={notif.unread} onOpenNotifications={() => setNotifOpen(true)}
            paused={screen !== 'menu' || notifOpen} focus={catFocus} onBannerAction={onBannerAction}
            onOpenProduct={(pr) => { setAdded(null); setStory(pr) }} onAdd={requestAdd} onOpenComanda={() => openComanda()}
          />
        </div>
        {screen === 'profile' && (
          <Perfil
            company={company} tableNumber={state?.table.number ?? null} customerName={who || name} state={state} hasTable={hasCode}
            onLoyaltyJoin={async (b) => { await table.loyaltyJoin(b) }} onLoyaltyUse={async () => { await table.loyaltyUse() }} onLoyaltyForget={table.loyaltyForget}
          />
        )}
        <BottomNav screen={screen} onGo={setScreen} canComanda={canComanda} draftCount={cart.count} onOpenComanda={() => openComanda()} />

        <AnimatePresence>
          <NotifPopup n={popup} onClose={closePopup} onOpen={() => { setPopup(null); setNotifOpen(true) }} />
          {notifOpen && (
            <Notificacoes
              list={notif.list} onClose={() => { setNotifOpen(false); notif.markAllRead() }} onMarkAll={notif.markAllRead}
              onOpenPromo={(id) => { const b = allBanners.find((x) => x.id === id); setNotifOpen(false); notif.markAllRead(); if (b) onBannerAction(b); else setScreen('menu') }}
            />
          )}
        </AnimatePresence>

        {/* Feed do produto → (se tiver opções) Escolhas e Revisão */}
        <AnimatePresence>
          {storyProduct && !overlay && (
            <ProductStory
              key={`story-${storyProduct.id}`}
              product={storyProduct} businessName={company.name} logoUrl={company.logoUrl}
              categoryName={categoryOf(storyProduct)} canAdd={canAdd} notice={blockedNotice}
              onAdd={() => requestAdd(storyProduct)} onClose={() => setStory(null)}
            />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {flowProduct && !overlay && (
            <ProductFlow
              key={`flow-${flowProduct.id}`}
              product={flowProduct} tableLabel={tableLabel}
              onClose={() => setFlow(null)}
              onConfirm={(choices, note, qty) => { setFlow(null); addWithChoices(flowProduct, choices, note, qty) }}
            />
          )}
        </AnimatePresence>

        {/* Item idêntico já adicionado */}
        <Dialog.Root open={!!dup} onOpenChange={(o) => !o && setDup(null)}>
          <Dialog.Portal>
            <Dialog.Overlay className={cn(MODAL_OVERLAY, 'z-[59]')} />
            <Dialog.Content className={cn(MODAL_CARD, 'z-[60]')} aria-describedby={undefined}>
              <Dialog.Title className="text-[19px] font-bold tracking-tight">Você já adicionou este item</Dialog.Title>
              <p className="mt-1.5 mb-4 text-[13px] leading-relaxed text-c-text/70">
                {dup ? `${dup.product.name}${describeChoices(dup.product, dup.choices).length ? ` (${describeChoices(dup.product, dup.choices).join(' · ')})` : ''}${dup.who ? ` para ${dup.who}` : ''} já está nos seus novos pedidos (${dup.qty}×). Quer adicionar mais uma unidade?` : ''}
              </p>
              <div className="flex gap-2.5">
                <button onClick={() => setDup(null)} className={cn(BTN_GHOST_SM, 'flex-1')}>Cancelar</button>
                <button onClick={() => { if (dup) commitAdd(dup.product, dup.choices, dup.note, dup.who, dup.add); setDup(null) }} className={cn(BTN_PRIMARY_SM, 'flex-1')}>Adicionar mais</button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {/* Mais de uma pessoa na mesa: escolhe uma vez "Pedindo para quem?". Uma linha por pessoa (eu primeiro, depois as outras) e "Outra pessoa" no fim */}
        <Dialog.Root open={whoOpen} onOpenChange={(o) => { if (!o) { setWhoOpen(false); setWhoPending(null); setWhoAdding(false); setWhoNew(''); setWhoErr(null) } }}>
          <Dialog.Portal>
            <Dialog.Overlay className={cn(MODAL_OVERLAY, 'z-[59]')} />
            <Dialog.Content className={cn(MODAL_CARD, 'z-[60] max-h-[86dvh] overflow-y-auto')} aria-describedby={undefined}>
              <Dialog.Title className="text-[20px] font-bold tracking-tight">Para quem é?</Dialog.Title>
              <p className="mt-1.5 mb-4 text-[13.5px] leading-snug text-c-text/60">{whoPending ? `${whoPending.qty > 1 ? `${whoPending.qty}× ` : ''}${whoPending.p.name}: toque em quem vai receber. Na conta, cada um vê a sua parte.` : 'Toque em quem vai receber.'}</p>
              {(() => {
                const addNew = () => {
                  const r = addMyPerson(whoNew)
                  if ('error' in r) { setWhoErr(r.error); return }
                  chooseTarget(r.name)
                }
                const Row = ({ name, mine }: { name: string; mine: boolean }) => {
                  const on = norm(name) === norm(orderingFor)
                  return (
                    <button
                      onClick={() => chooseTarget(name)} aria-pressed={on}
                      className={cn('flex w-full items-center gap-3 rounded-2xl border bg-c-inset px-3 py-2.5 text-left transition active:scale-[0.985] hover:border-[color:var(--menu-accent)]', on ? 'border-[color:var(--menu-accent)]' : 'border-c-line')}
                    >
                      <span aria-hidden className={cn('grid size-10 shrink-0 place-items-center rounded-full text-[16px] font-bold', mine ? 'bg-[var(--menu-accent)] text-c-on-accent' : 'bg-c-line text-c-text')}>{name.trim().charAt(0).toUpperCase()}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[16px] font-semibold leading-tight text-c-text">{name}</span>
                        {mine && <span className="block text-[12.5px] leading-tight text-c-text/55">{myNames.length === 1 ? 'Para mim' : 'Neste celular'}</span>}
                      </span>
                      {on ? <Check aria-hidden className="size-5 shrink-0 text-[color:var(--menu-accent)]" strokeWidth={2.4} /> : <ChevronRight aria-hidden className="size-4 shrink-0 text-c-text/35" strokeWidth={2} />}
                    </button>
                  )
                }
                return (
                  <div className="flex flex-col gap-2">
                    {myNames.map((n) => <Row key={`me-${n}`} name={n} mine />)}
                    {otherPeople.map((n) => <Row key={`o-${n}`} name={n} mine={false} />)}
                    {whoAdding ? (
                      <form onSubmit={(e) => { e.preventDefault(); addNew() }} className="mt-1 flex flex-col gap-2 rounded-2xl border border-c-line bg-c-inset p-3">
                        <input
                          autoFocus value={whoNew} onChange={(e) => { setWhoNew(e.target.value); setWhoErr(null) }} maxLength={40} placeholder="Nome da pessoa" aria-label="Nome da pessoa nova"
                          className="w-full h-12 px-4 rounded-xl border border-c-line bg-c-bg text-[15px] text-c-text placeholder:text-c-ph outline-none focus:border-[color:var(--menu-accent)] transition"
                        />
                        {whoErr && <p role="alert" className="px-1 text-[12.5px] leading-snug text-c-bad">{whoErr}</p>}
                        <button type="submit" disabled={!whoNew.trim()} className={BTN_PRIMARY_SM}>{whoPending ? 'Adicionar e pedir para ela' : 'Adicionar pessoa'}</button>
                      </form>
                    ) : (
                      <button onClick={() => setWhoAdding(true)} className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-c-line2 px-3 py-2.5 text-left transition active:scale-[0.985] hover:border-[color:var(--menu-accent)]">
                        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full border border-dashed border-c-line2 text-[color:var(--menu-accent)]"><Plus className="size-5" strokeWidth={2} /></span>
                        <span className="text-[15px] font-semibold text-[color:var(--menu-accent)]">Outra pessoa</span>
                      </button>
                    )}
                    <button onClick={() => { setWhoOpen(false); setWhoPending(null) }} className="mt-1 h-11 w-full rounded-2xl text-[13.5px] font-medium text-c-text/60 active:scale-[0.98] transition">{whoPending ? 'Cancelar' : 'Fechar'}</button>
                  </div>
                )
              })()}
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {/* Comanda: novos pedidos + comanda da mesa */}
        <ComandaSheet
          open={comandaOpen} onOpenChange={setComandaOpen} tab={comandaTab} onTabChange={setComandaTab}
          backdropImage={null} businessName={company.name} tableNumber={state?.table.number ?? null} customerName={who}
          draftLines={draftLines} draftSubtotalCents={cart.totalCents} serviceFeeBps={state?.serviceFeeBps ?? 0}
          canOrder={canAdd} blockedNotice={blockedNotice} submitting={sending}
          onSetQty={cart.setQty} onRemove={(key) => cart.setQty(key, 0)} onNote={cart.setNote} dinerNames={dinerNames} onDiner={cart.setDiner} onSend={startOrder}
          orders={orderViews} totals={tab} mine={hasOthers ? minePart : null} onAddPerson={canAdd && myNames.length < 6 ? () => { setPersonError(null); setAddPerson(true) } : undefined}
          canClose={canClose} onCloseTab={() => { setComandaOpen(false); setCloseAsk(true) }}
        />

        {/* Enviar pedido */}
        <Dialog.Root open={confirmOpen} onOpenChange={(o) => { if (!o && !sending) { setConfirmOpen(false); openComanda('novo') } }}>
          <Dialog.Portal>
            <Dialog.Overlay className={cn(MODAL_OVERLAY, 'z-[55]')} />
            <Dialog.Content className={cn(MODAL_CARD, 'z-[56]')} aria-describedby={undefined}>
              <Dialog.Title className="text-[20px] font-bold tracking-tight">Enviar pedido</Dialog.Title>
              <p className="mt-1 mb-4 text-[12.5px] text-c-text/65">
                {state?.table.number ? `Mesa ${state.table.number} · ` : ''}{who ? `${who} · ` : ''}{draftLines.length} {draftLines.length === 1 ? 'item' : 'itens'}
              </p>
              <ul className="rounded-[18px] border border-c-line bg-c-inset px-3 py-2.5 mb-3 max-h-48 overflow-y-auto flex flex-col gap-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {draftLines.map((l) => (
                  <li key={l.key} className="flex items-start gap-2.5">
                    <Thumb src={l.image} name={l.name} className="w-9 h-9 rounded-lg flex-shrink-0 text-[14px]" />
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] break-words">{l.qty}× {l.name}</div>
                      {l.options.map((o) => <div key={o} className="text-[11px] leading-snug text-c-text/60 break-words">{o}</div>)}
                      {l.note && <div className="text-[11px] leading-snug italic text-c-text/60 break-words">obs: {l.note}</div>}
                    </div>
                    <span className="whitespace-nowrap text-[13px] font-semibold tabular-nums">{brl(l.unitCents * l.qty)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex items-baseline justify-between px-1">
                <span className="text-[14px] text-c-text/75">Itens deste pedido</span>
                <strong className="text-[22px] font-bold tracking-tight tabular-nums">{brl(cart.totalCents)}</strong>
              </div>
              {!!state?.serviceFeeBps && <p className="mt-1 mb-3 px-1 text-[11.5px] leading-snug text-c-text/55">A taxa de serviço ({(state.serviceFeeBps / 100).toLocaleString('pt-BR')}%) é somada só na conta final da comanda.</p>}
              {sendError && <p role="alert" className="mb-3 rounded-[14px] bg-c-bad/15 border border-c-bad/40 text-c-text px-3 py-2 text-[12.5px] leading-snug">{sendError}</p>}
              <div className={cn('flex flex-col gap-2', !state?.serviceFeeBps && 'mt-4')}>
                <button onClick={() => void sendOrder()} disabled={sending || draftLines.length === 0} className={BTN_PRIMARY_SM}>
                  {sending ? 'Enviando…' : (<><Check className="w-4 h-4" strokeWidth={2} /> Confirmar pedido</>)}
                </button>
                <button onClick={() => { setConfirmOpen(false); openComanda('novo') }} disabled={sending} className={BTN_GHOST_SM}>Cancelar</button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {/* Pedido enviado */}
        <Dialog.Root open={!!success} onOpenChange={(o) => !o && setSuccess(null)}>
          <Dialog.Portal>
            <Dialog.Overlay className={cn(MODAL_OVERLAY, 'z-[65]')} />
            <Dialog.Content className={cn(MODAL_CARD, 'z-[66] text-center px-6 py-7')} aria-describedby={undefined}>
              <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 16, delay: 0.05 }} className="w-14 h-14 rounded-full bg-[var(--menu-accent)]/15 text-[color:var(--menu-accent)] grid place-items-center mx-auto mb-4"><Check className="w-7 h-7" strokeWidth={1.8} /></motion.div>
              <Dialog.Title className="text-[22px] font-bold tracking-tight">Pedido enviado!</Dialog.Title>
              <p className="mt-1.5 text-[13px] text-c-text/75">{state?.table.number ? `Mesa ${state.table.number} · ` : ''}Pedido #{success?.number} · {brl(success?.totalCents ?? 0)}</p>
              <p className="mt-1 mb-5 text-[12px] leading-relaxed text-c-text/55">A cozinha já foi avisada. Acompanhe o andamento na comanda da mesa.</p>
              <div className="flex flex-col gap-2">
                <button onClick={() => { setSuccess(null); openComanda('mesa') }} className={BTN_PRIMARY_SM}>Acompanhar pedido</button>
                <button onClick={() => setSuccess(null)} className={BTN_GHOST_SM}>Continuar pedindo</button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {/* Encerrar a comanda: "Como você quer pagar?" (forma de pagamento da V1) e só depois pede a conta */}
        <PaymentChoice
          open={closeAsk} tableNumber={state?.table.number ?? null} serviceFeeBps={tab?.serviceFeeBps ?? state?.serviceFeeBps ?? 0}
          canSplit={hasOthers} allowWhole={!!state?.payWholeTable} mine={myPayPart} whole={wholePart}
          busy={closing} error={billError}
          onConfirm={(choice) => void requestBill(choice)}
          onClose={() => { if (!closing) { setCloseAsk(false); setBillError(null); openComanda('mesa') } }}
        />

        {toasts}
        {overlays}

        {entry}
        {dialogs}
        {endedScreen}
      </div>
    </div>
  )
}
