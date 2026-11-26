import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, errMsg } from '../../lib/api'
import { parseBrl } from '../../lib/format'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, ErrorBox, Input, Spinner, Switch, cx, useToast } from '../../panel/ui'

type ApiGroup = { id: string; name: string; minSelect: number; maxSelect: number; choices: { id: string; name: string; priceDeltaCents: number; active: boolean }[] }
type DChoice = { k: number; id?: string; name: string; price: string; active: boolean }
type DGroup = { k: number; id?: string; name: string; min: string; max: string; choices: DChoice[] }

const MAX_GROUPS = 8
const MAX_CHOICES = 30
const toPrice = (c: number) => (c === 0 ? '' : (c / 100).toFixed(2).replace('.', ','))

/** Resumo do que o cliente vai ver, no mesmo jeito de escrever do cardápio. */
function summary(min: number, max: number): string {
  if (min >= 1) return max === 1 ? 'Obrigatório · escolha 1' : `Obrigatório · escolha de ${min} a ${max}`
  return max === 1 ? 'Opcional · escolha 1' : `Opcional · até ${max}`
}

/**
 * Grupos de opções de um produto: "Tamanho" (obrigatório, escolha 1), "Adicionais" (opcional, até 3)...
 * O conjunto inteiro é salvo de uma vez. O preço de cada opção SOMA ao preço do produto.
 * Quem recalcula o total do pedido é o servidor; aqui só montamos o cadastro.
 */
export default function OptionsEditor({ productId, basePriceCents }: { productId: string; basePriceCents: number }) {
  const toast = useToast()
  const { data, error, loading, reload } = useLoad(() => api<{ groups: ApiGroup[] }>(`/tenant/admin/products/${productId}/options`), [productId])
  const seq = useRef(0)
  const nextK = () => ++seq.current
  const [groups, setGroups] = useState<DGroup[]>([])
  const [initial, setInitial] = useState('[]')
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const toDraft = (list: ApiGroup[]): DGroup[] => list.map((g) => ({
    k: nextK(), id: g.id, name: g.name, min: String(g.minSelect), max: String(g.maxSelect),
    choices: g.choices.map((c) => ({ k: nextK(), id: c.id, name: c.name, price: toPrice(c.priceDeltaCents), active: c.active })),
  }))
  const fingerprint = (gs: DGroup[]) => JSON.stringify(gs.map((g) => [g.id, g.name, g.min, g.max, g.choices.map((c) => [c.id, c.name, c.price, c.active])]))

  useEffect(() => {
    if (!data) return
    const d = toDraft(data.groups)
    setGroups(d)
    setInitial(fingerprint(d))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])
  const dirty = fingerprint(groups) !== initial

  const setGroup = (k: number, patch: Partial<DGroup>) => setGroups((l) => l.map((g) => (g.k === k ? { ...g, ...patch } : g)))
  const setChoice = (gk: number, ck: number, patch: Partial<DChoice>) => setGroups((l) => l.map((g) => (g.k === gk ? { ...g, choices: g.choices.map((c) => (c.k === ck ? { ...c, ...patch } : c)) } : g)))
  const addGroup = () => setGroups((l) => [...l, { k: nextK(), name: '', min: '0', max: '1', choices: [{ k: nextK(), name: '', price: '', active: true }] }])
  const addChoice = (gk: number) => setGroups((l) => l.map((g) => (g.k === gk && g.choices.length < MAX_CHOICES ? { ...g, choices: [...g.choices, { k: nextK(), name: '', price: '', active: true }] } : g)))

  /** Confere o que dá para conferir aqui; o resto o servidor confere de novo. Devolve a mensagem do primeiro problema. */
  function problem(): string | null {
    const names = new Set<string>()
    for (const g of groups) {
      const label = g.name.trim() || 'Grupo sem nome'
      if (!g.name.trim()) return 'Dê um nome para cada grupo (ex.: Tamanho, Adicionais).'
      if (names.has(g.name.trim().toLowerCase())) return `Já existe um grupo chamado "${g.name.trim()}".`
      names.add(g.name.trim().toLowerCase())
      const min = Number(g.min)
      const max = Number(g.max)
      if (!Number.isInteger(min) || min < 0 || !Number.isInteger(max) || max < 1) return `${label}: informe o mínimo (0 ou mais) e o máximo (1 ou mais).`
      if (max < min) return `${label}: o máximo não pode ser menor que o mínimo.`
      if (g.choices.some((c) => !c.name.trim())) return `${label}: dê um nome para cada opção ou apague a linha vazia.`
      const cn = new Set<string>()
      for (const c of g.choices) {
        const key = c.name.trim().toLowerCase()
        if (cn.has(key)) return `${label}: a opção "${c.name.trim()}" aparece duas vezes.`
        cn.add(key)
        if (c.price.trim() && parseBrl(c.price) == null) return `${label} · ${c.name.trim()}: acréscimo inválido (ex.: 3,00).`
      }
      const on = g.choices.filter((c) => c.active).length
      if (min > on) return `${label}: exige ${min} escolha(s), mas só ${on} opção(ões) está(ão) ligada(s).`
    }
    return null
  }

  async function save() {
    const p = problem()
    if (p) return setSaveError(p)
    setBusy(true)
    setSaveError(null)
    try {
      const body = {
        groups: groups.map((g) => ({
          id: g.id, name: g.name.trim(), minSelect: Number(g.min), maxSelect: Number(g.max),
          choices: g.choices.map((c) => ({ id: c.id, name: c.name.trim(), priceDeltaCents: c.price.trim() ? parseBrl(c.price)! : 0, active: c.active })),
        })),
      }
      await api(`/tenant/admin/products/${productId}/options`, { method: 'PUT', body })
      toast('Opções salvas.')
      await reload()
    } catch (e) {
      setSaveError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data) return <Spinner label="Carregando opções…" />
  if (error && !data) return <ErrorBox message={error} onRetry={() => void reload()} />

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Opções do produto</p>
        {dirty && <Badge tone="warn">Alterações não salvas</Badge>}
      </div>
      <p className="mb-3 text-xs text-muted">Para o cliente escolher tamanho, adicionais, ponto da carne… Cada opção <b>soma</b> ao preço do produto. Deixe sem grupos se o produto não tem variações.</p>

      <div className="space-y-4">
        {groups.map((g) => {
          const min = Number(g.min)
          const max = Number(g.max)
          const valid = Number.isInteger(min) && Number.isInteger(max) && min >= 0 && max >= 1 && max >= min
          return (
            <fieldset key={g.k} className="rounded-2xl border border-line p-3">
              <legend className="sr-only">Grupo {g.name || 'novo'}</legend>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1"><Input aria-label="Nome do grupo" placeholder="Nome do grupo (ex.: Tamanho)" value={g.name} onChange={(e) => setGroup(g.k, { name: e.target.value })} maxLength={40} /></div>
                <button type="button" onClick={() => setGroups((l) => l.filter((x) => x.k !== g.k))} aria-label={`Apagar o grupo ${g.name || 'novo'}`} className="grid size-11 shrink-0 place-items-center rounded-xl border border-line text-muted hover:bg-bad-soft hover:text-bad"><Trash2 className="size-4" aria-hidden /></button>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <label className="text-xs text-muted">O cliente escolhe, no mínimo<Input inputMode="numeric" value={g.min} onChange={(e) => setGroup(g.k, { min: e.target.value })} className="mt-1 !w-24 text-ink" /></label>
                <label className="text-xs text-muted">no máximo<Input inputMode="numeric" value={g.max} onChange={(e) => setGroup(g.k, { max: e.target.value })} className="mt-1 !w-24 text-ink" /></label>
                <p className={cx('pb-2.5 text-xs', valid ? 'text-muted' : 'text-bad')}>{valid ? `Ele verá: ${summary(min, max)}` : 'Mínimo 0 ou mais; máximo 1 ou mais, sem passar do mínimo.'}</p>
              </div>
              <ul className="mt-3 space-y-2">
                {g.choices.map((c) => (
                  <li key={c.k} className={cx('flex flex-wrap items-center gap-2 rounded-xl bg-soft/70 p-2', !c.active && 'opacity-60')}>
                    <div className="min-w-32 flex-1"><Input aria-label="Nome da opção" placeholder="Opção (ex.: Grande)" value={c.name} onChange={(e) => setChoice(g.k, c.k, { name: e.target.value })} maxLength={60} /></div>
                    <div className="w-28"><Input aria-label="Acréscimo no preço em reais" placeholder="+ R$ 0,00" inputMode="decimal" value={c.price} onChange={(e) => setChoice(g.k, c.k, { price: e.target.value })} /></div>
                    <Switch checked={c.active} onChange={(v) => setChoice(g.k, c.k, { active: v })} label={`Opção ${c.name || 'nova'} disponível`} />
                    <button type="button" onClick={() => setGroups((l) => l.map((x) => (x.k === g.k ? { ...x, choices: x.choices.filter((y) => y.k !== c.k) } : x)))} disabled={g.choices.length === 1} aria-label={`Apagar a opção ${c.name || 'nova'}`} className="grid size-10 place-items-center rounded-lg text-muted hover:bg-bad-soft hover:text-bad disabled:opacity-30"><Trash2 className="size-4" aria-hidden /></button>
                  </li>
                ))}
              </ul>
              <div className="mt-2"><Button type="button" small onClick={() => addChoice(g.k)} disabled={g.choices.length >= MAX_CHOICES}><Plus className="size-4" aria-hidden /> Adicionar opção</Button></div>
              {g.choices.some((c) => c.price.trim() && parseBrl(c.price)) && (
                <p className="mt-2 text-xs text-muted">Exemplo: produto {(basePriceCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} + opção mais cara {(Math.max(...g.choices.map((c) => parseBrl(c.price) ?? 0)) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} = {((basePriceCents + Math.max(...g.choices.map((c) => parseBrl(c.price) ?? 0))) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.</p>
              )}
            </fieldset>
          )
        })}
      </div>

      {saveError && <div className="mt-3"><ErrorBox message={saveError} /></div>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <Button type="button" onClick={addGroup} disabled={groups.length >= MAX_GROUPS}><Plus className="size-4" aria-hidden /> Novo grupo de opções</Button>
        <Button type="button" variant="primary" loading={busy} disabled={!dirty} onClick={() => void save()}>Salvar opções</Button>
      </div>
    </div>
  )
}
