import { createPortal } from 'react-dom'
import { Loader2, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

// ───────── Botões ─────────
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'dark'; loading?: boolean; small?: boolean }
export function Button({ variant = 'secondary', loading, small, className, children, disabled, ...rest }: BtnProps) {
  const styles = {
    primary: 'bg-brand text-white hover:bg-brand-dark',
    // "dark" (marrom-café) é o botão de seguir em frente: não compete com o laranja, que fica só para o que grava ou confirma
    dark: 'bg-ink text-white hover:bg-ink/85',
    secondary: 'bg-card text-ink border border-edge hover:bg-soft',
    danger: 'bg-bad text-white hover:opacity-90',
    ghost: 'text-muted hover:bg-soft hover:text-ink',
  }[variant]
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx('ui-btn inline-flex items-center justify-center gap-2 rounded-xl font-medium transition disabled:opacity-50 disabled:cursor-not-allowed', `ui-btn-${variant}`, small && 'ui-btn-small', small ? 'min-h-10 px-3.5 py-2 text-sm' : 'min-h-11 px-4 py-2.5 text-[15px]', styles, className)}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

// ───────── Estrutura ─────────
export const Card = ({ children, className }: { children: ReactNode; className?: string }) => (
  <section className={cx('ui-card rounded-2xl border border-line bg-card p-4 md:p-5', className)}>{children}</section>
)

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-3xl font-semibold leading-tight md:text-4xl">{title}</h1>
        {subtitle && <p className="mt-1.5 text-base text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  )
}

const TONES = {
  neutral: 'bg-soft text-muted',
  ok: 'bg-ok-soft text-ok',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad-soft text-bad',
  brand: 'bg-brand-soft text-brand-dark',
  /** "Em pagamento" e outros estados de andamento (azul). */
  info: 'bg-info-soft text-info',
}
export const Badge = ({ tone = 'neutral', children }: { tone?: keyof typeof TONES; children: ReactNode }) => (
  <span className={cx('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', TONES[tone])}>{children}</span>
)

export const Spinner = ({ label = 'Carregando…' }: { label?: string }) => (
  <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted" role="status">
    <Loader2 className="size-4 animate-spin" aria-hidden /> {label}
  </div>
)

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-2xl border border-bad/30 bg-bad-soft p-4 text-sm text-bad" role="alert">
      {message}
      {onRetry && <button onClick={onRetry} className="ml-2 font-medium underline">Tentar de novo</button>}
    </div>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{children}</div>
)

// ───────── Formulários ─────────
const inputCls = 'ui-field min-h-11 w-full rounded-xl border border-edge bg-card px-3.5 py-2.5 text-ink placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25 disabled:bg-soft'
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(inputCls, p.className)} />
export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(inputCls, p.className)} />
export const Textarea = (p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(inputCls, 'min-h-24', p.className)} />

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[15px] font-semibold">{label}</label>
      {children(id)}
      {hint && <p className="text-sm text-muted">{hint}</p>}
    </div>
  )
}

/** Interruptor liga/desliga acessível (é um botão com role="switch"). */
export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cx('relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50', checked ? 'bg-ok' : 'bg-edge')}
    >
      <span className={cx('absolute top-0.5 size-6 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
    </button>
  )
}

// ───────── Janela (modal) ─────────
/**
 * Janela de formulário. Protege o que a pessoa digitou:
 *  - clicar fora, apertar Esc ou no X com algo preenchido pergunta "Sair sem salvar?" (e Cancelar também, via `useRequestClose`);
 *  - fechar a aba, o navegador ou recarregar a página mostra o aviso do próprio navegador.
 * "Preenchido" é detectado sozinho (qualquer digitação ou escolha num campo da janela). Telas com coisas que não são campos
 * (fotos, arrastar, interruptores) passam `dirty` por conta própria, e `dirty={false}` desliga a proteção (depois de salvar).
 */
const ModalCtx = createContext<{ requestClose: () => void }>({ requestClose: () => {} })
/** Para o botão "Cancelar" de dentro da janela: fecha pelo mesmo caminho do X, com a pergunta quando há algo não salvo. */
export const useRequestClose = () => useContext(ModalCtx).requestClose

export function Modal({ title, onClose, children, wide, xl, bare, screen, dirty, side, badge, footer }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean; /** Janela larga de tela cheia no computador. */ xl?: boolean
  /** Só o fundo escuro e a proteção de saída: quem usa desenha as próprias peças (cadastro do produto: celular + janela). */ bare?: boolean; dirty?: boolean
  /** Tela cheia (cadastro do produto): ocupa a janela inteira com o fundo da página; quem usa desenha o topo, o corpo e o rodapé. */ screen?: boolean
  /** Editor que abre de lado (gaveta), ocupando a altura da tela no computador. */ side?: boolean
  /** Etiqueta ao lado do título (ex.: "Não salvo"). */ badge?: ReactNode
  /** Rodapé fixo da gaveta (botões Salvar/Cancelar). */ footer?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [touched, setTouched] = useState(false)
  const [asking, setAsking] = useState(false)
  const unsaved = dirty ?? touched
  // O pai costuma passar `onClose={() => setX(null)}`, uma função NOVA a cada renderização. Se o efeito dependesse dela, a cada
  // letra digitada ele "desmontaria e remontaria": devolvia o foco ao botão que abriu o modal e depois o jogava no X.
  // Guardamos o que muda numa ref e deixamos o efeito rodar UMA vez, quando o modal abre.
  const live = useRef({ onClose, unsaved, asking })
  useEffect(() => { live.current = { onClose, unsaved, asking } })
  const requestClose = useCallback(() => {
    if (live.current.unsaved) setAsking(true)
    else live.current.onClose()
  }, [])
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    // Foco inicial: o primeiro campo de digitar. Sem campo (só confirmação), o próprio modal, para o teclado já estar dentro dele.
    const dialog = ref.current
    // `data-autofocus` marca o campo que deve receber o foco (ex.: o valor do pagamento, que não deve abrir o teclado do tablet por outro campo).
    ;(dialog?.querySelector<HTMLElement>('[data-autofocus]') ?? dialog?.querySelector<HTMLElement>('input:not([type="hidden"]),select,textarea') ?? dialog)?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (live.current.asking) setAsking(false) // Esc na pergunta = "continuar editando"
      else requestClose()
    }
    const onEdit = () => setTouched(true)
    window.addEventListener('keydown', onKey)
    dialog?.addEventListener('input', onEdit)
    dialog?.addEventListener('change', onEdit)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      dialog?.removeEventListener('input', onEdit)
      dialog?.removeEventListener('change', onEdit)
      document.body.style.overflow = ''
      prev?.focus()
    }
  }, [requestClose])
  // Fechar a aba/navegador ou recarregar com algo não salvo: o navegador mostra o aviso dele (o texto não é configurável).
  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])
  // As janelas saem para o <body>: assim nenhum painel "grudado" (sticky) ou com rolagem própria prende a janela atrás de outros elementos da página.
  return createPortal(
    <ModalCtx.Provider value={{ requestClose }}>
      {screen ? (
        <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} data-testid="fullscreen" className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-page text-ink outline-none">{children}</div>
      ) : bare ? (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-ink/60">
          <div className="flex min-h-full items-center justify-center p-3 md:p-5" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
            <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="w-full max-w-[1240px] outline-none">{children}</div>
          </div>
        </div>
      ) : side ? (
        <div className="fixed inset-0 z-50 flex items-end justify-end bg-ink/40 md:items-stretch" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
          <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} data-testid="drawer" className="flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-card shadow-2xl outline-none md:max-h-none md:max-w-xl md:rounded-none md:rounded-l-3xl">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <h2 className="flex min-w-0 items-center gap-2 font-display text-xl font-semibold"><span className="truncate">{title}</span>{badge}</h2>
              <button onClick={requestClose} aria-label="Fechar" className="rounded-lg p-1.5 text-muted hover:bg-soft"><X className="size-5" /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
            {footer && <div className="border-t border-line bg-card px-5 py-3.5">{footer}</div>}
          </div>
        </div>
      ) : (
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-0 md:items-center md:p-4" onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
        <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={cx('max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-card p-5 shadow-xl outline-none md:rounded-3xl',xl ? 'md:max-h-[calc(var(--tp-vh)-1.5rem)] md:max-w-6xl' : wide ? 'md:max-w-2xl' : 'md:max-w-md')}>
          <div className="mb-4 flex items-start justify-between gap-3">
            <h2 className="font-display text-xl font-semibold">{title}</h2>
            <button onClick={requestClose} aria-label="Fechar" className="rounded-lg p-1.5 text-muted hover:bg-soft"><X className="size-5" /></button>
          </div>
          {children}
        </div>
      </div>
      )}
      {asking && <LeaveAsk onStay={() => setAsking(false)} onLeave={() => { setAsking(false); live.current.onClose() }} onSave={ref.current?.querySelector('form') ? () => { setAsking(false); ref.current?.querySelector('form')?.requestSubmit() } : undefined} />}
    </ModalCtx.Provider>,
    document.body,
  )
}

/** O X de fechar para janelas desenhadas por conta própria (`bare`): fecha pelo mesmo caminho, com a pergunta se houver algo não salvo. */
export function ModalClose({ className }: { className?: string }) {
  const requestClose = useRequestClose()
  return <button type="button" onClick={requestClose} aria-label="Fechar" className={cx('grid size-11 place-items-center rounded-xl text-muted transition hover:bg-soft hover:text-ink', className)}><X className="size-6" aria-hidden /></button>
}

/** O botão "Cancelar" de um formulário em janela: fecha pelo mesmo caminho do X (com a pergunta, se houver algo digitado). */
export function CancelButton({ children = 'Cancelar', ...rest }: Omit<BtnProps, 'onClick'>) {
  const requestClose = useRequestClose()
  return <Button type="button" {...rest} onClick={requestClose}>{children}</Button>
}

/** "Sair sem salvar?": fica por cima da janela. Sair é a ação destacada em vermelho; o foco começa em "Continuar editando" (o caminho seguro). */
export function LeaveAsk({ onStay, onLeave, onSave }: { onStay: () => void; onLeave: () => void; /** "Salvar e sair": envia o formulário da janela. */ onSave?: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onStay()}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="leave-ask-title" aria-describedby="leave-ask-text" className="w-full max-w-sm rounded-3xl bg-card p-5 shadow-xl">
        <h2 id="leave-ask-title" className="font-display text-lg font-semibold">Sair sem salvar?</h2>
        <p id="leave-ask-text" className="mt-1.5 text-sm text-muted">Você mudou coisas aqui. Se sair agora, essas mudanças se perdem.</p>
        <div className="mt-5 flex flex-col gap-2">
          {onSave && <Button variant="primary" onClick={onSave}>Salvar e sair</Button>}
          <Button variant="secondary" onClick={onLeave}>Sair sem salvar</Button>
          <Button variant={onSave ? 'ghost' : 'primary'} autoFocus onClick={onStay}>Continuar editando</Button>
        </div>
      </div>
    </div>
  )
}

// ───────── Avisos (toast) ─────────
type ToastKind = 'ok' | 'bad'
const ToastCtx = createContext<(msg: string, kind?: ToastKind) => void>(() => {})
export const useToast = () => useContext(ToastCtx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string; kind: ToastKind }[]>([])
  const push = useCallback((msg: string, kind: ToastKind = 'ok') => {
    const id = Date.now() + Math.random()
    // No máximo 2 avisos na tela: os mais antigos saem para não cobrir o conteúdo.
    setItems((l) => [...l, { id, msg, kind }].slice(-2))
    // Erro fica mais tempo: a pessoa precisa conseguir ler e agir.
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), kind === 'ok' ? 2800 : 5500)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={cx('pointer-events-auto max-w-md rounded-xl px-4 py-2.5 text-sm font-medium text-white shadow-lg', t.kind === 'ok' ? 'bg-ink' : 'bg-bad')}>{t.msg}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

export { cx }
