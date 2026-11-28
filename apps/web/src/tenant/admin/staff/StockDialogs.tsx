import { useState, type FormEvent } from 'react'
import { ApiError, api, errMsg } from '../../../lib/api'
import { Button, ErrorBox, Field, Input, Modal, Select, Textarea, cx, useToast, CancelButton } from '../../../panel/ui'
import { QtyField } from './StockParts'
import { UNIT_LONG, fmtDelta, fmtQty } from './stockFormat'
import type { CountResult, StockItem, StockUnit } from './types'

const BASE = '/tenant/admin/stock'

/** Cadastrar ou editar um insumo (só o dono). A unidade não muda depois de criado: o histórico e as fichas técnicas dependem dela. */
export function ItemModal({ item, onClose, onSaved }: { item?: StockItem; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [name, setName] = useState(item?.name ?? '')
  const [unit, setUnit] = useState<StockUnit>(item?.unit ?? 'G')
  const [minQty, setMinQty] = useState<number | null | undefined>(item && item.minQty > 0 ? item.minQty : undefined)
  const [initialQty, setInitialQty] = useState<number | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!name.trim()) return setError('Informe o nome do insumo.')
    if (minQty === null || initialQty === null) return setError('Confira as quantidades: use números inteiros (ex.: 1,5 kg ou 1500 g).')
    setBusy(true)
    try {
      if (item) {
        await api(`${BASE}/items/${item.id}`, { method: 'PATCH', body: { name: name.trim(), minQty: minQty ?? 0 } })
        toast('Insumo atualizado.')
      } else {
        await api(`${BASE}/items`, { method: 'POST', body: { name: name.trim(), unit, minQty: minQty ?? 0, ...(initialQty ? { initialQty } : {}) } })
        toast('Insumo cadastrado.')
      }
      onSaved(); onClose()
    } catch (err) { setError(errMsg(err)) } finally { setBusy(false) }
  }

  async function setActive(active: boolean) {
    if (!item) return
    setBusy(true); setError(null)
    try {
      await api(`${BASE}/items/${item.id}`, { method: 'PATCH', body: { active } })
      toast(active ? 'Insumo reativado.' : 'Insumo desativado. Ele sai da lista, mas o histórico fica guardado.')
      onSaved(); onClose()
    } catch (err) { setError(errMsg(err)) } finally { setBusy(false) }
  }

  async function remove() {
    if (!item) return
    setBusy(true); setError(null)
    try {
      await api(`${BASE}/items/${item.id}`, { method: 'DELETE' })
      toast('Insumo apagado.')
      onSaved(); onClose()
    } catch (err) { setError(errMsg(err)) } finally { setBusy(false) }
  }

  return (
    <Modal title={item ? 'Editar insumo' : 'Novo insumo'} onClose={() => !busy && onClose()}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
        <Field label="Nome" hint="Como a equipe chama: Café em grãos, Leite integral, Copo 180 ml.">
          {(id) => <Input id={id} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoComplete="off" />}
        </Field>
        <Field label="Medido em" hint={item ? 'A unidade não muda depois de criada.' : 'Escolha como você compra e usa: gramas, mililitros ou unidades.'}>
          {(id) => (
            <Select id={id} value={unit} disabled={!!item} onChange={(e) => setUnit(e.target.value as StockUnit)}>
              {(Object.keys(UNIT_LONG) as StockUnit[]).map((u) => <option key={u} value={u}>{UNIT_LONG[u]}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Avisar quando restar até" hint="Quando o saldo chegar nesse valor, o insumo aparece como “Baixo”. Deixe vazio para não avisar.">
          {(id) => <QtyField id={id} unit={unit} initial={item && item.minQty > 0 ? item.minQty : undefined} label="aviso de mínimo" onChange={setMinQty} />}
        </Field>
        {!item && (
          <Field label="Quanto você tem agora" hint="Opcional. Vira a primeira entrada no histórico. Depois, o saldo só muda com entradas, perdas, contagens e vendas.">
            {(id) => <QtyField id={id} unit={unit} label="saldo inicial" onChange={setInitialQty} />}
          </Field>
        )}
        {error && <ErrorBox message={error} />}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex gap-2">
            {item && (item.active
              ? <Button type="button" onClick={() => void setActive(false)} disabled={busy}>Desativar</Button>
              : <Button type="button" onClick={() => void setActive(true)} disabled={busy}>Reativar</Button>)}
            {item && <Button type="button" variant="ghost" className="text-bad" onClick={() => void remove()} disabled={busy}>Apagar</Button>}
          </div>
          <div className="flex gap-2">
            <CancelButton disabled={busy} />
            <Button type="submit" variant="primary" loading={busy}>{item ? 'Salvar' : 'Cadastrar'}</Button>
          </div>
        </div>
        {item && <p className="text-xs text-muted">Só dá para apagar um insumo que nunca foi usado. Os demais podem ser desativados.</p>}
      </form>
    </Modal>
  )
}

const LOSS_REASONS = ['Venceu', 'Quebrou', 'Caiu no chão', 'Queimou', 'Estragou']

/** Entrada (chegou mercadoria) ou perda (venceu, quebrou…). Atendente também lança; perda exige motivo. */
export function MoveModal({ item, kind, onClose, onSaved }: { item: StockItem; kind: 'entry' | 'loss'; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const isLoss = kind === 'loss'
  const [qty, setQty] = useState<number | null | undefined>(undefined)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const delta = typeof qty === 'number' ? (isLoss ? -qty : qty) : 0

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (qty === undefined || qty === null || qty <= 0) return setError(isLoss ? 'Informe quanto foi perdido.' : 'Informe quanto chegou.')
    if (isLoss && !note.trim()) return setError('Escreva o motivo da perda.')
    setBusy(true)
    try {
      await api(`${BASE}/items/${item.id}/${kind}`, { method: 'POST', body: { qty, note: note.trim() || undefined } })
      toast(isLoss ? 'Perda registrada.' : 'Entrada registrada.')
      onSaved(); onClose()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INSUFFICIENT') onSaved() // o saldo mudou desde que a tela abriu: atualiza
      setError(errMsg(err))
    } finally { setBusy(false) }
  }

  return (
    <Modal title={`${isLoss ? 'Perda' : 'Entrada'} de ${item.name}`} onClose={() => !busy && onClose()}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
        <Field label={isLoss ? 'Quanto foi perdido' : 'Quanto chegou'}>
          {(id) => <QtyField id={id} unit={item.unit} label={isLoss ? 'quantidade perdida' : 'quantidade que chegou'} onChange={setQty} autoFocus />}
        </Field>
        <p className="rounded-xl bg-soft px-3 py-2 text-sm" aria-live="polite">
          Saldo atual <span className="font-medium tabular-nums">{fmtQty(item.balance, item.unit)}</span>
          {typeof qty === 'number' && <> → depois <span className={cx('font-medium tabular-nums', item.balance + delta < 0 && 'text-bad')}>{fmtQty(item.balance + delta, item.unit)}</span></>}
        </p>
        <Field label={isLoss ? 'Motivo (obrigatório)' : 'Observação (opcional)'} hint={isLoss ? undefined : 'Ex.: compra do mercado, nota 1234.'}>
          {(id) => <Textarea id={id} rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className="min-h-16" />}
        </Field>
        {isLoss && (
          <div className="flex flex-wrap gap-2" aria-label="Motivos comuns">
            {LOSS_REASONS.map((r) => <button key={r} type="button" onClick={() => setNote(r)} className="rounded-full border border-line px-3 py-1 text-xs font-medium hover:bg-soft">{r}</button>)}
          </div>
        )}
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2">
          <CancelButton disabled={busy} />
          <Button type="submit" variant="primary" loading={busy}>{isLoss ? 'Registrar perda' : 'Registrar entrada'}</Button>
        </div>
      </form>
    </Modal>
  )
}

/**
 * Contagem de inventário (só o dono): ele digita o que CONTOU e o sistema acerta o saldo, guardando a diferença no histórico.
 * Insumo deixado em branco não é tocado. A contagem vale para o momento em que é salva.
 */
export function CountModal({ items, onClose, onSaved }: { items: StockItem[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [counted, setCounted] = useState<Record<string, number | null | undefined>>({})
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const entries = Object.entries(counted)
  const lines = entries.filter((e): e is [string, number] => typeof e[1] === 'number')
  const invalid = entries.some(([, v]) => v === null)
  const byId = new Map(items.map((i) => [i.id, i]))
  const changes = lines.filter(([id, v]) => v !== byId.get(id)!.balance).length

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (invalid) return setError('Há quantidade inválida. Use números inteiros (ex.: 1,5 kg ou 1500 g).')
    if (lines.length === 0) return setError('Digite a quantidade contada de pelo menos um insumo.')
    setBusy(true)
    try {
      const res = await api<{ results: CountResult[]; changed: number }>(`${BASE}/count`, { method: 'POST', body: { lines: lines.map(([itemId, c]) => ({ itemId, counted: c })), note: note.trim() || undefined } })
      toast(res.changed === 0 ? 'Contagem salva: tudo bateu com o sistema.' : `Contagem salva: ${res.changed} ${res.changed === 1 ? 'insumo ajustado' : 'insumos ajustados'}.`)
      onSaved(); onClose()
    } catch (err) { setError(errMsg(err)) } finally { setBusy(false) }
  }

  return (
    <Modal title="Contar o estoque" onClose={() => !busy && onClose()} wide>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
        <p className="text-sm text-muted">Conte o que tem na prateleira e digite aqui. O sistema acerta o saldo e guarda a diferença no histórico. O que você deixar em branco não muda.</p>
        {items.length === 0 ? <p className="rounded-xl bg-soft px-3 py-4 text-sm text-muted">Cadastre ao menos um insumo para poder contar.</p> : (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {items.map((i) => {
              const v = counted[i.id]
              return (
                <li key={i.id} className="grid gap-x-3 gap-y-1.5 px-3 py-3 sm:grid-cols-[1fr_15rem] sm:items-start">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{i.name}</p>
                    <p className="text-xs text-muted">No sistema: <span className="tabular-nums">{fmtQty(i.balance, i.unit)}</span></p>
                  </div>
                  <div>
                    <QtyField unit={i.unit} label={`contado de ${i.name}`} placeholder="Contado" onChange={(n) => setCounted((c) => ({ ...c, [i.id]: n }))} />
                    {typeof v === 'number' && <p className={cx('mt-1 text-xs tabular-nums', v === i.balance ? 'text-ok' : 'text-warn')}>{v === i.balance ? 'Bateu com o sistema' : `Ajuste: ${fmtDelta(v - i.balance, i.unit)}`}</p>}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        <Field label="Observação (opcional)" hint="Ex.: inventário de domingo à noite.">
          {(id) => <Textarea id={id} rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className="min-h-16" />}
        </Field>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2">
          <CancelButton disabled={busy} />
          <Button type="submit" variant="primary" loading={busy} disabled={lines.length === 0}>
            {lines.length === 0 ? 'Salvar contagem' : `Salvar contagem (${lines.length} ${lines.length === 1 ? 'insumo' : 'insumos'}${changes ? `, ${changes} a ajustar` : ''})`}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
