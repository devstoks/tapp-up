/**
 * Empresas → Gerar empresas de teste / Clonar.
 * Cria várias empresas iguais a uma base (cardápio, fotos, vitrine, ajustes), cada uma com o número de mesas escolhido.
 * Servem para testes mais pesados no robô de carga e para demonstrações. Não têm mensalidade e não contam na visão geral.
 */
import { useMemo, useState, type FormEvent } from 'react'
import { api, errMsg } from '../lib/api'
import { tenantHost } from '../lib/format'
import { Button, CancelButton, ErrorBox, Field, Input, Modal, Select, cx, useToast } from './ui'

export type BaseOption = { id: string; name: string; slug: string; tablesCount: number }
type Modo = 'igual' | 'crescendo' | 'sorteio' | 'lista'

const MODOS: { id: Modo; label: string; texto: string }[] = [
  { id: 'igual', label: 'Todas iguais', texto: 'O mesmo número de mesas em cada uma' },
  { id: 'crescendo', label: 'Crescendo', texto: 'Da menor para a maior, em passos iguais' },
  { id: 'sorteio', label: 'Sorteado', texto: 'Cada uma com um número sorteado na faixa' },
  { id: 'lista', label: 'Lista', texto: 'Você digita: 5, 10, 20, 40…' },
]
const MAX = 30
const lim = (v: number) => Math.max(1, Math.min(300, Math.round(v) || 1))

/** Um número sorteado que não muda a cada tecla (a semente só muda quando a pessoa pede outro sorteio). */
function sorteio(semente: number, i: number, min: number, max: number) {
  let x = (semente + i * 0x9e3779b1) >>> 0
  x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0
  return min + (x % (max - min + 1))
}

export function GerarEmpresas({ base: fixa, bases, onClose, onDone }: { base?: BaseOption; bases?: BaseOption[]; onClose: () => void; onDone: (n: number) => void }) {
  const toast = useToast()
  const [baseId, setBaseId] = useState(fixa?.id ?? '')
  const base = fixa ?? bases?.find((b) => b.id === baseId) ?? null
  const [modo, setModo] = useState<Modo>(fixa ? 'igual' : 'crescendo')
  const [qtd, setQtd] = useState(fixa ? 1 : 5)
  const [igual, setIgual] = useState(fixa?.tablesCount || 10)
  const [de, setDe] = useState(5)
  const [ate, setAte] = useState(40)
  const [lista, setLista] = useState('5, 10, 20, 40')
  const [semente, setSemente] = useState(() => Math.floor(Math.random() * 2 ** 31))
  const [nome, setNome] = useState('')
  const [prefixo, setPrefixo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const n = Math.max(1, Math.min(MAX, Math.round(qtd) || 1))
  const lo = lim(Math.min(de, ate)), hi = lim(Math.max(de, ate))
  const mesas = useMemo(() => {
    if (modo === 'lista') return lista.split(/[^0-9]+/).filter(Boolean).map((v) => lim(Number(v))).slice(0, MAX)
    if (modo === 'igual') return Array.from({ length: n }, () => lim(igual))
    if (modo === 'crescendo') return Array.from({ length: n }, (_, i) => (n === 1 ? lo : Math.round(lo + ((hi - lo) * i) / (n - 1))))
    return Array.from({ length: n }, (_, i) => sorteio(semente, i, lo, hi))
  }, [modo, lista, n, igual, lo, hi, semente])
  const total = mesas.reduce((a, b) => a + b, 0)
  const pref = (prefixo.trim().toLowerCase() || (base ? `${base.slug}-t` : 'teste')).replace(/[^a-z0-9-]/g, '')
  const nomeBase = nome.trim() || base?.name || 'Empresa'

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!base) { setError('Escolha a empresa base.'); return }
    if (!mesas.length) { setError('Digite pelo menos um número de mesas.'); return }
    setBusy(true); setError(null)
    try {
      const r = await api<{ companies: unknown[] }>(`/platform/companies/${base.id}/clone`, { method: 'POST', body: { mesas, ...(nome.trim() && { nome: nome.trim() }), ...(prefixo.trim() && { prefixo: prefixo.trim() }) } })
      toast(r.companies.length === 1 ? 'Empresa de teste criada.' : `${r.companies.length} empresas de teste criadas.`)
      onDone(r.companies.length)
    } catch (err) {
      setError(errMsg(err)); setBusy(false)
    }
  }

  return (
    <Modal title={fixa ? `Clonar ${fixa.name}` : 'Gerar empresas de teste'} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-5">
        <p className="text-[15px] text-muted">
          Cada empresa nova sai com o cardápio, as fotos, a vitrine e os ajustes da base, e começa vazia (sem pedidos, clientes nem caixa).
          Ficam com a etiqueta <b className="text-ink">Teste</b>, não têm mensalidade e não contam na visão geral. A base não muda.
        </p>

        {!fixa && (
          <Field label="Empresa base" hint="De onde vêm o cardápio, as fotos e os ajustes">
            {(id) => (
              <Select id={id} value={baseId} onChange={(e) => setBaseId(e.target.value)} required>
                <option value="">Escolha a empresa…</option>
                {bases?.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.tablesCount} mesas</option>)}
              </Select>
            )}
          </Field>
        )}

        <fieldset>
          <legend className="mb-2 text-[15px] font-semibold">Mesas de cada empresa</legend>
          <div className="grid gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Como escolher as mesas">
            {MODOS.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={modo === m.id} onClick={() => setModo(m.id)}
                className={cx('rounded-2xl border p-3 text-left transition', modo === m.id ? 'border-brand bg-brand-soft/60' : 'border-line bg-white/70 hover:border-edge')}>
                <span className="block text-[14px] font-semibold">{m.label}</span>
                <span className="block text-[12px] leading-snug text-muted">{m.texto}</span>
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            {modo !== 'lista' && (
              <Field label="Quantas empresas">{(id) => <Input id={id} type="number" min={1} max={MAX} value={qtd} onChange={(e) => setQtd(Number(e.target.value))} className="w-[110px] tabular-nums" />}</Field>
            )}
            {modo === 'igual' && <Field label="Mesas em cada">{(id) => <Input id={id} type="number" min={1} max={300} value={igual} onChange={(e) => setIgual(Number(e.target.value))} className="w-[110px] tabular-nums" />}</Field>}
            {(modo === 'crescendo' || modo === 'sorteio') && (
              <>
                <Field label={modo === 'crescendo' ? 'Começa com' : 'Mínimo'}>{(id) => <Input id={id} type="number" min={1} max={300} value={de} onChange={(e) => setDe(Number(e.target.value))} className="w-[110px] tabular-nums" />}</Field>
                <Field label={modo === 'crescendo' ? 'Termina com' : 'Máximo'}>{(id) => <Input id={id} type="number" min={1} max={300} value={ate} onChange={(e) => setAte(Number(e.target.value))} className="w-[110px] tabular-nums" />}</Field>
                {modo === 'sorteio' && <Button type="button" variant="ghost" onClick={() => setSemente(Math.floor(Math.random() * 2 ** 31))}>Sortear de novo</Button>}
              </>
            )}
            {modo === 'lista' && (
              <Field label="Mesas de cada empresa" hint={`Separe com vírgula. Uma empresa por número, até ${MAX}.`}>
                {(id) => <Input id={id} value={lista} onChange={(e) => setLista(e.target.value)} className="min-w-[280px]" inputMode="numeric" />}
              </Field>
            )}
          </div>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome" hint={`Fica "${nomeBase} · teste 1", "· teste 2"…`}>{(id) => <Input id={id} value={nome} onChange={(e) => setNome(e.target.value)} placeholder={base?.name ?? 'Nome da base'} />}</Field>
          <Field label="Começo do endereço" hint={`Fica ${tenantHost(`${pref}-1`)}, ${pref}-2…`}>{(id) => <Input id={id} value={prefixo} onChange={(e) => setPrefixo(e.target.value.toLowerCase())} placeholder={pref} autoCapitalize="none" />}</Field>
        </div>

        <div className="rounded-2xl bg-soft/80 p-4">
          <p className="text-[14px] font-semibold">Vai criar {mesas.length} {mesas.length === 1 ? 'empresa' : 'empresas'}, com {total.toLocaleString('pt-BR')} mesas no total</p>
          <ul className="mt-2 flex flex-wrap gap-1.5 text-[13px]">
            {mesas.map((m, i) => <li key={i} className="rounded-full bg-white px-2.5 py-1 tabular-nums shadow-[0_1px_2px_rgba(23,21,31,.08)]">{m} {m === 1 ? 'mesa' : 'mesas'}</li>)}
          </ul>
          <p className="mt-2 text-[12px] text-muted">Os números finais dos endereços continuam de onde pararam, se você já gerou com esse começo antes.</p>
        </div>

        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2">
          <CancelButton />
          <Button type="submit" variant="primary" loading={busy} disabled={!base || !mesas.length}>{mesas.length > 1 ? `Gerar ${mesas.length} empresas` : 'Gerar empresa'}</Button>
        </div>
      </form>
    </Modal>
  )
}
