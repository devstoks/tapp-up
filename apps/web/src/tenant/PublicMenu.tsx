import * as Dialog from '@radix-ui/react-dialog'
import { AnimatePresence, motion, useAnimation } from 'framer-motion'
import { Check } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useParams } from 'react-router-dom'
import { ApiError, api, errMsg } from '../lib/api'
import { brl } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { lineKey, optionsProblem, productIndex, useCart } from './customer/cart'
import { copyText } from './customer/clipboard'
import { ComandaSheet, type ComandaTab, type DraftLine, type TableOrderView } from './customer/ComandaSheet'
import { EntryFlow } from './customer/EntryFlow'
import { PaymentChoice, type PersonShare } from './customer/PaymentChoice'
import type { BillMethod, BillScope } from './customer/types'
import { billChoiceLabel } from './customer/billLabels'
import { FeedView } from './customer/FeedView'
import { Home } from './customer/Home'
import { getDiners, getName, getView, saveDiners, saveName, saveView, type MenuView } from './customer/identity'
import { ListMenu } from './customer/ListMenu'
import { ListProductSheet } from './customer/ListProductSheet'
import { describeChoices, describeSaved } from './customer/options'
import { CanceledScreen, ThankYouScreen, WaitingScreen } from './customer/PhaseScreens'
import { ProductOptionsSheet } from './customer/ProductOptionsSheet'
import { cn } from './customer/ui/cn'
import { BellPill, CloseX } from './customer/ui/TopActions'
import { CoffeeLoader } from './customer/ui/CoffeeLoader'
import { BTN_GHOST_SM, BTN_PRIMARY_SM, MODAL_CARD, MODAL_OVERLAY } from './customer/ui/styles'
import { Thumb } from './customer/ui/Thumb'
import { TUTORIAL_STORAGE_KEY, Tutorial } from './customer/ui/Tutorial'
import { useTable } from './customer/useTable'
import type { Menu, MenuProduct, TenantInfo } from './types'

/**
 * O cardápio do cliente (o que o QR/NFC da mesa abre: /m/<código>; sem o código é só vitrine).
 *
 * Telas, na ordem em que o cliente as vê:
 *   1. Início (só se a casa ligou algum recurso: sino, Wi-Fi, avaliações): banner da loja, botão do Cardápio e atalhos.
 *   2. Entrada (uma vez por visita): nome + "Feed ou Lista".
 *   3. Cardápio em Feed (tela cheia) ou em Lista, com a comanda, o envio do pedido e as telas de conta/obrigado.
 * Visual e telas são os da V1; por baixo, tudo conversa com a API da V2 (comanda da mesa, SSE do salão, preço conferido pelo servidor).
 */

/** Códigos de erro em que o que o celular achava estava desatualizado: atualizamos o estado e pedimos para conferir de novo. */
const STALE = new Set(['TAB_CHANGED', 'TAB_EXISTS', 'NOT_JOINED', 'BILL_REQUESTED', 'PAYING', 'STAFF_ONLY', 'JOIN_REQUIRED'])
const MENU_STALE = new Set(['PRICE_CHANGED', 'MENU_CHANGED', 'OUT_OF_STOCK'])

type Dup = { product: MenuProduct; choices: string[]; note: string; who: string; qty: number }
type WhoFor = { product: MenuProduct; choices: string[]; note: string }

const readStore = (k: string): string | null => { try { return sessionStorage.getItem(k) } catch { return null } }
const writeStore = (k: string, v: string | null) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v) } catch { /* sem armazenamento: segue */ } }

function Fatal({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="h-dvh bg-[#F5F1E8] text-[#1f1a14] flex flex-col items-center justify-center gap-5 px-8 text-center">
      <p className="text-[15px] leading-relaxed">{message}</p>
      <button onClick={onRetry} className="h-12 px-7 rounded-full bg-[#1f1a14] text-white text-[14px] font-semibold active:scale-[0.98] transition">Tentar novamente</button>
    </div>
  )
}

export default function PublicMenu({ tenant }: { tenant: TenantInfo }) {
  const { code } = useParams()
  const slug = tenant.slug
  const menu = useLoad(() => api<Menu>('/tenant/menu'), [])
  const [name, setName] = useState(() => getName(slug))
  const [view, setView] = useState<MenuView | null>(() => getView(slug, code))
  const [diners, setDiners] = useState(() => getDiners(slug, code))
  // Duas ou mais pessoas no mesmo celular: o app pergunta "para quem é?" a cada item. O atendente enxerga "Maria e Matheus" no lugar de "Celular 2".
  const dinerNames = diners && diners.names.length >= 2 ? diners.names : []
  const who = diners ? diners.names.join(' e ').slice(0, 40) : name
  const table = useTable(code, who)
  const cart = useCart(`mc-cart:${slug}:${code ?? '-'}`, menu.data)
  const bagControls = useAnimation()

  const [homeOpen, setHomeOpen] = useState(true)
  const [tutorialOpen, setTutorialOpen] = useState(false)
  const [current, setCurrent] = useState<MenuProduct | null>(null)
  const [optionsProduct, setOptionsProduct] = useState<MenuProduct | null>(null)
  const [listProduct, setListProduct] = useState<MenuProduct | null>(null)
  const [dup, setDup] = useState<Dup | null>(null)
  const [whoFor, setWhoFor] = useState<WhoFor | null>(null)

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
  const tab = state?.tab ?? null
  const phase = state?.phase ?? null
  const hasCode = !!code
  const company = menu.data?.company ?? null
  // "Esgotado": o estado da mesa (renovado a cada poucos segundos) manda; sem ele vale o que veio com o cardápio.
  const liveSoldOut = state?.soldOut
  const isSoldOut = (pr: MenuProduct | null | undefined) => !!pr && (liveSoldOut ? liveSoldOut.includes(pr.id) : !!pr.soldOut)
  const categories = useMemo(() => {
    const live = liveSoldOut ? new Set(liveSoldOut) : null
    return (menu.data?.categories ?? [])
      .filter((c) => c.products.length > 0)
      .map((c) => (live ? { ...c, products: c.products.map((pr) => ({ ...pr, soldOut: live.has(pr.id) })) } : c))
  }, [menu.data, liveSoldOut])
  const products = useMemo(() => productIndex(menu.data), [menu.data])
  const viewMode: MenuView = view ?? 'feed'

  // Tela de início: ler o QR/NFC da mesa sempre leva a ela (o cliente está no restaurante: sino e Wi-Fi ficam livres).
  // Sem o QR (cardápio de vitrine), só aparece se houver algo para mostrar, como o link de avaliação.
  const hasHome = !!company && (hasCode || (company.features.length > 0 && !!company.googleReviewUrl))
  const showHome = hasHome && homeOpen

  // Telas que cobrem tudo, decididas pela fase da mesa (que vem do servidor).
  const overlay: 'bill' | 'paying' | 'paid' | 'canceled' | null =
    phase === 'BILL_REQUESTED' ? 'bill'
    : phase === 'PAYING' ? 'paying'
    : phase === 'PAID' && tab && thanksDone !== tab.id ? 'paid'
    : phase === 'CANCELED' && tab && thanksDone !== tab.id ? 'canceled'
    : null

  // Se a comanda ainda vai ser aberta e o celular só tinha respondido "quantos pedem por aqui", pergunta o total da mesa (vira o nº de pessoas da comanda).
  const stale = !!diners && !!state?.askPartySize && diners.opening === false
  const gated = hasCode && !showHome && !overlay && !!state && (!view || !diners || stale)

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

  const anyModalOpen = !!dup || !!whoFor || confirmOpen || !!success || comandaOpen || closeAsk || !!optionsProduct || !!listProduct || tutorialOpen

  // ───────── efeitos ─────────

  // O nome digitado depois de entrar na comanda também vai para o servidor (o atendente passa a ver "Ana" em vez de "Celular 2").
  const renamed = useRef('')
  useEffect(() => {
    const me = state?.me
    if (!who || !me || me.name === who || renamed.current === who) return
    renamed.current = who
    table.rename(who).catch(() => { renamed.current = '' })
  }, [who, state?.me]) // eslint-disable-line react-hooks/exhaustive-deps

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
    if (tenant.status !== 'ONBOARDING' || warnedOnboarding.current || !menu.data || showHome || gated) return
    warnedOnboarding.current = true
    showToast('Casa em implantação: o cardápio pode mudar.', 4500)
  }, [menu.data, showHome, gated]) // eslint-disable-line react-hooks/exhaustive-deps

  // O tutorial explica os gestos do Feed: só depois da entrada e só uma vez por aparelho.
  useEffect(() => {
    if (viewMode !== 'feed' || showHome || gated || overlay || !menu.data || (hasCode && !state)) return
    try { if (localStorage.getItem(TUTORIAL_STORAGE_KEY) === 'true') return } catch { /* segue */ }
    const t = setTimeout(() => setTutorialOpen(true), 600)
    return () => clearTimeout(t)
  }, [viewMode, showHome, gated, overlay, menu.data, hasCode, state])

  // Rede de segurança de toque: o Radix bloqueia a página (body { pointer-events: none }) enquanto um modal está aberto.
  // Se dois modais abrem/fecham no mesmo instante esse bloqueio pode ficar preso e "nada clica". Sem modal aberto, solta.
  useEffect(() => {
    if (anyModalOpen) return
    const t = setTimeout(() => { if (document.body.style.pointerEvents === 'none') document.body.style.pointerEvents = '' }, 500)
    return () => clearTimeout(t)
  }, [anyModalOpen])

  // A conta foi pedida (ou a mesa mudou de fase): folhas e modais do pedido saem da frente da tela de espera.
  useEffect(() => {
    if (overlay) { setComandaOpen(false); setOptionsProduct(null); setListProduct(null); setConfirmOpen(false); setDup(null); setWhoFor(null); setCloseAsk(false); setTutorialOpen(false) }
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

  function commitAdd(p: MenuProduct, choices: string[], note: string, forWho: string) {
    cart.add(p.id, 1, choices, note, forWho)
    if (viewMode === 'feed') void bagControls.start({ scale: [1, 1.25, 1, 1.15, 1], rotate: [0, -10, 10, -10, 0], transition: { duration: 0.5, ease: 'easeInOut' } })
    setAdded(`${p.name}${forWho ? ` para ${forWho}` : ''} adicionado`)
    clearTimeout(addedTimer.current)
    addedTimer.current = setTimeout(() => setAdded(null), 3000)
  }

  // Item idêntico (mesmo produto, mesmas escolhas, observação e pessoa) já na lista: pede confirmação antes de somar de novo.
  function addForDiner(p: MenuProduct, choices: string[], note: string, forWho: string) {
    const hit = cart.lines.find((l) => l.key === lineKey(p.id, choices, note, forWho))
    if (hit) setDup({ product: p, choices, note, who: forWho, qty: hit.quantity })
    else commitAdd(p, choices, note, forWho)
  }

  // Duas ou mais pessoas no celular: antes de entrar no pedido, pergunta para quem é (o nome vai para a cozinha).
  function addWithChoices(p: MenuProduct, choices: string[], note: string) {
    if (dinerNames.length >= 2) setWhoFor({ product: p, choices, note })
    else addForDiner(p, choices, note, '')
  }

  // Produto com opções (tamanho, adicionais) abre a escolha; sem opções entra direto.
  function requestAdd(p: MenuProduct, where: 'feed' | 'list') {
    if (!canAdd) return
    if (p.soldOut) { showToast(`${p.name} está esgotado no momento.`, 3200); return }
    if (p.options.length > 0) { if (where === 'feed') setOptionsProduct(p); else setListProduct(p) }
    else addWithChoices(p, [], '')
  }

  function openComanda(tabName?: ComandaTab) {
    setAdded(null)
    setComandaTab(tabName ?? (cart.count > 0 ? 'novo' : (tab?.orders.length ?? 0) > 0 ? 'mesa' : 'novo'))
    setComandaOpen(true)
  }

  function chooseView(next: MenuView) { saveView(slug, code, next); setView(next) }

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
    try {
      const res = await api<{ order: { number: number } }>(`${table.base}/orders`, {
        method: 'POST',
        body: {
          idempotencyKey: cart.attemptKey(),
          tabId: state.tab?.id ?? null,
          ...(state.askPartySize ? { partySize: diners?.party ?? 1 } : {}),
          ...(who ? { name: who } : {}),
          expectedTotalCents: totalCents,
          items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, choices: l.choices, ...(l.note ? { note: l.note } : {}), ...(l.dinerName ? { dinerName: l.dinerName } : {}) })),
        },
      })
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
      setSendError(errMsg(e))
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

  async function callBell() {
    if (!table.base) return
    setBellBusy(true)
    try {
      await api(`${table.base}/bell`, { method: 'POST' })
      await table.refresh()
      showToast('Pronto! O garçom foi avisado.')
    } catch (e) {
      showToast(errMsg(e), 4000)
    } finally {
      setBellBusy(false)
    }
  }

  async function sendReview(rating: number, comment: string) {
    if (!table.base) return
    await api(`${table.base}/review`, { method: 'POST', body: { rating, ...(comment.trim() ? { comment: comment.trim() } : {}) } })
    await table.refresh()
  }

  function dismissThanks() {
    if (!tab) return
    writeStore(thanksKey, tab.id)
    setThanksDone(tab.id)
  }
  function reopenThanks() { writeStore(thanksKey, null); setThanksDone(null) }

  function copy(text: string, what: string) {
    void copyText(text).then((ok) => showToast(ok ? `${what} copiada.` : 'Não foi possível copiar. Anote à mão.', 2600))
  }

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
  // Quanto cada pessoa deste celular deve (itens com o nome dela + taxa de serviço): só faz sentido com 2+ nomes.
  const shares: PersonShare[] = (() => {
    if (dinerNames.length < 2 || !tab) return []
    const sub = new Map<string, number>()
    for (const o of tab.orders) if (o.status !== 'CANCELED') for (const it of o.items) if (it.dinerName) sub.set(it.dinerName, (sub.get(it.dinerName) ?? 0) + it.unitPriceCents * it.quantity)
    return dinerNames.map((n) => ({ name: n, cents: Math.round(((sub.get(n) ?? 0) * (10000 + tab.serviceFeeBps)) / 10000) }))
  })()
  const canClose = phase === 'OPEN' && orderViews.some((o) => o.status !== 'CANCELED')
  const fallbackImage = categories.flatMap((c) => c.products).find((p) => p.images[0])?.images[0] ?? null
  const googleUrl = state?.googleReviewUrl ?? company?.googleReviewUrl ?? null
  const bellAvailable = hasCode && !!company?.features.includes('waiter_bell') && !!state?.bell

  // Aviso de duas linhas ocupa mais espaço que o de uma.
  const toastLift = toast && toast.length > 44 ? 66 : 24
  const noticeLift = added && toast ? toastLift + 52 : added ? 28 : toast ? toastLift : 0
  // Na Lista, a barra "Ver comanda" ocupa o rodapé: os avisos sobem acima dela.
  const toastBase = viewMode === 'list' && cart.count > 0 ? 82 : 14

  /** Topo do cardápio: "Chamar o garçom" (se a casa tem o sino) e o "X" que volta à tela inicial do app. A sacola fica entre os dois. */
  const topBell = (tone: 'dark' | 'light'): ReactNode =>
    bellAvailable ? <BellPill tone={tone} open={!!state?.bell?.open} busy={bellBusy} onClick={() => void callBell()} /> : null
  const topClose = (tone: 'dark' | 'light'): ReactNode =>
    hasHome ? <CloseX tone={tone} onClick={() => setHomeOpen(true)} /> : null

  const toasts = (
    <>
      <AnimatePresence>
        {added && !showHome && (
          <motion.div
            initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.3, ease: [0.32, 0.72, 0, 1] }}
            onClick={() => openComanda('novo')}
            style={{ bottom: `calc(env(safe-area-inset-bottom) + ${toastBase}px)` }}
            className="fixed left-1/2 -translate-x-1/2 z-[80] w-[calc(100%-32px)] max-w-[440px] rounded-full bg-[#2a1a0e]/80 backdrop-blur-xl border border-white/15 text-white pl-2.5 pr-2 py-2 flex items-center gap-3 cursor-pointer"
          >
            <span className="w-8 h-8 rounded-full bg-[#7b6a46]/80 grid place-items-center flex-shrink-0"><Check className="w-4 h-4" strokeWidth={2} /></span>
            <span className="flex-1 min-w-0 text-[13px] font-medium truncate">{added}</span>
            <span className="h-8 px-3.5 rounded-full bg-[#F5F1E8] text-[#1f1a14] text-[12px] font-semibold grid place-items-center flex-shrink-0">Ver comanda</span>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {toast && (
          <motion.div
            role="status"
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
            style={{ bottom: `calc(env(safe-area-inset-bottom) + ${toastBase + (added && !showHome ? 62 : 0)}px)` }}
            className="fixed left-1/2 -translate-x-1/2 z-[80] max-w-[calc(100%-32px)] rounded-[22px] bg-[#2a1a0e]/90 backdrop-blur-xl border border-white/15 text-white text-[13px] px-5 py-3 pointer-events-none text-center"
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
      {overlay === 'paid' && tab && company && (
        <ThankYouScreen
          businessName={company.name} tableNumber={state?.table.number ?? null} paidCents={tab.paidCents > 0 ? tab.paidCents : tab.totalCents}
          review={state?.review ?? null} googleUrl={googleUrl} onReview={sendReview} onClose={dismissThanks}
          loyalty={state?.loyalty ?? null} memberName={state?.me?.name ?? ''} onLoyaltyJoin={async (b) => { await table.loyaltyJoin(b) }} onLoyaltyUse={async () => { await table.loyaltyUse() }}
        />
      )}
      {overlay === 'canceled' && company && <CanceledScreen businessName={company.name} onClose={dismissThanks} />}
    </>
  )

  // ───────── telas de carregando / erro ─────────

  if (menu.error && !menu.data) return <Fatal message={`Não foi possível carregar o cardápio. ${menu.error}`} onRetry={() => void menu.reload()} />
  if (!menu.data || !company) return <div className="h-dvh bg-[#F5F1E8]"><CoffeeLoader fill tone="light" label="Carregando cardápio" /></div>
  if (hasCode && !state) {
    if (table.error) return <Fatal message={`Não foi possível abrir a sua mesa. ${table.error.message}`} onRetry={() => void table.enter()} />
    return <div className="h-dvh bg-[#F5F1E8]"><CoffeeLoader fill tone="light" label="Abrindo a sua mesa" /></div>
  }

  if (showHome) {
    return (
      <>
        <Home
          company={company} tableNumber={state?.table.number ?? null} state={state} hasTable={hasCode}
          onOpenMenu={() => setHomeOpen(false)} onBell={() => void callBell()} bellBusy={bellBusy} onCopy={copy} onOpenReview={reopenThanks}
          onLoyaltyJoin={async (b) => { await table.loyaltyJoin(b) }} onLoyaltyUse={async () => { await table.loyaltyUse() }} onLoyaltyForget={table.loyaltyForget}
        />
        {overlays}
        {toasts}
      </>
    )
  }

  if (categories.length === 0) {
    return <Fatal message="O cardápio ainda está sendo preparado. Peça ajuda a um atendente." onRetry={() => void menu.reload()} />
  }

  const lockedFeed = anyModalOpen || !!overlay || gated

  return (
    <div className="h-dvh bg-[#0f0e0c] overflow-hidden">
      <div className="relative h-full mx-auto max-w-[480px] overflow-hidden bg-black select-none">
        {viewMode === 'feed' ? (
          <FeedView
            businessName={company.name} tableNumber={state?.table.number ?? null} customerName={who}
            categories={categories} canAdd={canAdd} canComanda={canComanda} notice={blockedNotice} draftCount={cart.count}
            bagControls={bagControls} noticeLift={noticeLift} locked={lockedFeed}
            onAdd={(p) => requestAdd(p, 'feed')} onOpenComanda={() => openComanda()} onOpenList={() => chooseView('list')} onCurrent={setCurrent}
            bell={topBell('dark')} close={topClose('dark')}
          />
        ) : (
          <ListMenu
            businessName={company.name} tableNumber={state?.table.number ?? null} customerName={who}
            categories={categories} draftCount={cart.count} draftTotalCents={cart.totalCents}
            canAdd={canAdd} canComanda={canComanda}
            onOpenProduct={setListProduct} onQuickAdd={(p) => requestAdd(p, 'list')} onOpenComanda={() => openComanda()}
            actions={topBell('light')} closeAction={topClose('light')} onOpenFeed={() => chooseView('feed')}
          />
        )}

        {/* Item idêntico já adicionado */}
        <Dialog.Root open={!!dup} onOpenChange={(o) => !o && setDup(null)}>
          <Dialog.Portal>
            <Dialog.Overlay className={cn(MODAL_OVERLAY, 'z-[59]')} />
            <Dialog.Content className={cn(MODAL_CARD, 'z-[60]')} aria-describedby={undefined}>
              <Dialog.Title className="text-[19px] font-bold tracking-tight">Você já adicionou este item</Dialog.Title>
              <p className="mt-1.5 mb-4 text-[13px] leading-relaxed text-white/70">
                {dup ? `${dup.product.name}${describeChoices(dup.product, dup.choices).length ? ` (${describeChoices(dup.product, dup.choices).join(' · ')})` : ''}${dup.who ? ` para ${dup.who}` : ''} já está nos seus novos pedidos (${dup.qty}×). Quer adicionar mais uma unidade?` : ''}
              </p>
              <div className="flex gap-2.5">
                <button onClick={() => setDup(null)} className={cn(BTN_GHOST_SM, 'flex-1')}>Cancelar</button>
                <button onClick={() => { if (dup) commitAdd(dup.product, dup.choices, dup.note, dup.who); setDup(null) }} className={cn(BTN_PRIMARY_SM, 'flex-1')}>Adicionar mais</button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {/* Duas ou mais pessoas no mesmo celular: para quem é este item? (o nome vai para a cozinha) */}
        <Dialog.Root open={!!whoFor} onOpenChange={(o) => !o && setWhoFor(null)}>
          <Dialog.Portal>
            <Dialog.Overlay className={cn(MODAL_OVERLAY, 'z-[59]')} />
            <Dialog.Content className={cn(MODAL_CARD, 'z-[60]')} aria-describedby={undefined}>
              <Dialog.Title className="text-[19px] font-bold tracking-tight">Para quem é?</Dialog.Title>
              <p className="mt-1.5 mb-4 text-[13px] leading-relaxed text-white/70">
                {whoFor ? `${whoFor.product.name}${describeChoices(whoFor.product, whoFor.choices).length ? ` (${describeChoices(whoFor.product, whoFor.choices).join(' · ')})` : ''}: a cozinha vai saber de quem é.` : ''}
              </p>
              <div className="flex flex-col gap-2">
                {dinerNames.map((n) => (
                  <button key={n} onClick={() => { if (whoFor) addForDiner(whoFor.product, whoFor.choices, whoFor.note, n); setWhoFor(null) }} className={BTN_PRIMARY_SM}>{n}</button>
                ))}
                <button onClick={() => setWhoFor(null)} className={BTN_GHOST_SM}>Cancelar</button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {/* Personalização: Feed (escuro) e Lista (claro) usam o mesmo motor de regras */}
        <ProductOptionsSheet product={optionsProduct} onClose={() => setOptionsProduct(null)} onConfirm={(p, choices, note) => { setOptionsProduct(null); addWithChoices(p, choices, note) }} />
        <ListProductSheet product={listProduct} canAdd={canAdd} onClose={() => setListProduct(null)} onConfirm={(p, choices, note) => { setListProduct(null); addWithChoices(p, choices, note) }} />

        {/* Comanda: novos pedidos + comanda da mesa */}
        <ComandaSheet
          open={comandaOpen} onOpenChange={setComandaOpen} tab={comandaTab} onTabChange={setComandaTab}
          backdropImage={current?.images[0] ?? fallbackImage} businessName={company.name} tableNumber={state?.table.number ?? null} customerName={who}
          draftLines={draftLines} draftSubtotalCents={cart.totalCents} serviceFeeBps={state?.serviceFeeBps ?? 0}
          canOrder={canAdd} blockedNotice={blockedNotice} submitting={sending}
          onSetQty={cart.setQty} onRemove={(key) => cart.setQty(key, 0)} onNote={cart.setNote} dinerNames={dinerNames} onDiner={cart.setDiner} onSend={startOrder}
          orders={orderViews} totals={tab}
          canClose={canClose} onCloseTab={() => { setComandaOpen(false); setCloseAsk(true) }}
        />

        {/* Enviar pedido */}
        <Dialog.Root open={confirmOpen} onOpenChange={(o) => { if (!o && !sending) { setConfirmOpen(false); openComanda('novo') } }}>
          <Dialog.Portal>
            <Dialog.Overlay className={cn(MODAL_OVERLAY, 'z-[55]')} />
            <Dialog.Content className={cn(MODAL_CARD, 'z-[56]')} aria-describedby={undefined}>
              <Dialog.Title className="text-[20px] font-bold tracking-tight">Enviar pedido</Dialog.Title>
              <p className="mt-1 mb-4 text-[12.5px] text-white/65">
                {state?.table.number ? `Mesa ${state.table.number} · ` : ''}{who ? `${who} · ` : ''}{draftLines.length} {draftLines.length === 1 ? 'item' : 'itens'}
              </p>
              <ul className="rounded-[18px] border border-white/12 bg-white/[0.05] px-3 py-2.5 mb-3 max-h-48 overflow-y-auto flex flex-col gap-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {draftLines.map((l) => (
                  <li key={l.key} className="flex items-start gap-2.5">
                    <Thumb src={l.image} name={l.name} className="w-9 h-9 rounded-lg flex-shrink-0 text-[14px]" />
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] break-words">{l.qty}× {l.name}</div>
                      {l.options.map((o) => <div key={o} className="text-[11px] leading-snug text-white/60 break-words">{o}</div>)}
                      {l.note && <div className="text-[11px] leading-snug italic text-white/60 break-words">obs: {l.note}</div>}
                    </div>
                    <span className="whitespace-nowrap text-[13px] font-semibold tabular-nums">{brl(l.unitCents * l.qty)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex items-baseline justify-between px-1">
                <span className="text-[14px] text-white/75">Itens deste pedido</span>
                <strong className="text-[22px] font-bold tracking-tight tabular-nums">{brl(cart.totalCents)}</strong>
              </div>
              {!!state?.serviceFeeBps && <p className="mt-1 mb-3 px-1 text-[11.5px] leading-snug text-white/55">A taxa de serviço ({(state.serviceFeeBps / 100).toLocaleString('pt-BR')}%) é somada só na conta final da comanda.</p>}
              {sendError && <p role="alert" className="mb-3 rounded-[14px] bg-[#b3261e]/25 border border-[#ff8a80]/40 px-3 py-2 text-[12.5px] leading-snug">{sendError}</p>}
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
              <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 16, delay: 0.05 }} className="w-14 h-14 rounded-full bg-[#7b6a46]/80 text-white grid place-items-center mx-auto mb-4"><Check className="w-7 h-7" strokeWidth={1.8} /></motion.div>
              <Dialog.Title className="text-[22px] font-bold tracking-tight">Pedido enviado!</Dialog.Title>
              <p className="mt-1.5 text-[13px] text-white/75">{state?.table.number ? `Mesa ${state.table.number} · ` : ''}Pedido #{success?.number} · {brl(success?.totalCents ?? 0)}</p>
              <p className="mt-1 mb-5 text-[12px] leading-relaxed text-white/55">A cozinha já foi avisada. Acompanhe o andamento na comanda da mesa.</p>
              <div className="flex flex-col gap-2">
                <button onClick={() => { setSuccess(null); openComanda('mesa') }} className={BTN_PRIMARY_SM}>Acompanhar pedido</button>
                <button onClick={() => setSuccess(null)} className={BTN_GHOST_SM}>Continuar pedindo</button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        {/* Encerrar a comanda: "Como você quer pagar?" (forma de pagamento da V1) e só depois pede a conta */}
        <PaymentChoice
          open={closeAsk} tableNumber={state?.table.number ?? null} totalCents={tab?.totalCents ?? 0} shares={shares}
          busy={closing} error={billError}
          onConfirm={(choice) => void requestBill(choice)}
          onClose={() => { if (!closing) { setCloseAsk(false); setBillError(null); openComanda('mesa') } }}
        />

        {toasts}
        {tutorialOpen && viewMode === 'feed' && <Tutorial onClose={() => setTutorialOpen(false)} />}
        {overlays}

        {/* Entrada: nome (se faltar) → "Como deseja visualizar nosso cardápio?" — uma vez por visita */}
        <AnimatePresence>
          {gated && (
            <EntryFlow
              key="entry"
              businessName={company.name}
              tableNumber={state?.table.number ?? null}
              openingTab={!!state?.askPartySize}
              savedName={name}
              currentDiners={stale ? null : diners}
              currentView={view}
              onComplete={({ diners: d, view: v }) => {
                const next = { ...d, opening: !!state?.askPartySize }
                saveName(slug, d.names[0]!)
                setName(d.names[0]!)
                saveDiners(slug, code, next)
                setDiners(next)
                chooseView(v)
              }}
            />
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}
