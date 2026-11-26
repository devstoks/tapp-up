import { Loader2, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

// ───────── Botões ─────────
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; loading?: boolean; small?: boolean }
export function Button({ variant = 'secondary', loading, small, className, children, disabled, ...rest }: BtnProps) {
  const styles = {
    primary: 'bg-brand text-white hover:bg-brand-dark',
    secondary: 'bg-card text-ink border border-line hover:bg-soft',
    danger: 'bg-bad text-white hover:opacity-90',
    ghost: 'text-muted hover:bg-soft',
  }[variant]
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx('inline-flex items-center justify-center gap-2 rounded-xl font-medium transition disabled:opacity-50 disabled:cursor-not-allowed', small ? 'px-3 py-1.5 text-sm' : 'px-4 py-2.5 text-sm', styles, className)}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

// ───────── Estrutura ─────────
export const Card = ({ children, className }: { children: ReactNode; className?: string }) => (
  <section className={cx('rounded-2xl border border-line bg-card p-4 md:p-5', className)}>{children}</section>
)

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-semibold leading-tight md:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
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
const inputCls = 'w-full rounded-xl border border-line bg-card px-3 py-2.5 text-ink placeholder:text-muted/60 focus:border-brand focus:outline-none disabled:bg-soft'
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(inputCls, p.className)} />
export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(inputCls, p.className)} />
export const Textarea = (p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(inputCls, 'min-h-24', p.className)} />

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {children(id)}
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  )
}

/** Interruptor liga/desliga acessível (é um botão com role="switch"). */
export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cx('relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50', checked ? 'bg-ok' : 'bg-line')}
    >
      <span className={cx('absolute top-0.5 size-6 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
    </button>
  )
}

// ───────── Janela (modal) ─────────
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  // O pai costuma passar `onClose={() => setX(null)}`, uma função NOVA a cada renderização. Se o efeito dependesse dela, a cada
  // letra digitada ele "desmontaria e remontaria": devolvia o foco ao botão que abriu o modal e depois o jogava no X.
  // Guardamos a função mais recente numa ref e deixamos o efeito rodar UMA vez, quando o modal abre.
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    // Foco inicial: o primeiro campo de digitar. Sem campo (só confirmação), o próprio modal, para o teclado já estar dentro dele.
    const dialog = ref.current
    ;(dialog?.querySelector<HTMLElement>('input:not([type="hidden"]),select,textarea') ?? dialog)?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current()
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      prev?.focus()
    }
  }, [])
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-0 md:items-center md:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={cx('max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-card p-5 shadow-xl outline-none md:rounded-3xl',wide ? 'md:max-w-2xl' : 'md:max-w-md')}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-muted hover:bg-soft"><X className="size-5" /></button>
        </div>
        {children}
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
