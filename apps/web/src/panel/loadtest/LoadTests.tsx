/**
 * Painel da UPVO → Testes: liga o robô de carga numa empresa e mostra o histórico.
 * O robô nunca mexe na empresa de verdade: ele trabalha numa cópia de teste (mesmo cardápio, mesas e ajustes).
 */
import { Activity, ChevronDown, FlaskConical, Play, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, errMsg } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { useLoad } from '../../lib/hooks'
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, PageHeader, Select, Spinner, cx, useToast } from '../ui'
import { MiniCurva } from './Chart'
import type { Faixa, LoadConfig, LoadMeta, Profile, RunRow, RunStatus, TestableCompany } from './types'

export const STATUS: Record<RunStatus, { label: string; tone: 'info' | 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  RUNNING: { label: 'Rodando', tone: 'info' },
  DONE: { label: 'Concluído', tone: 'ok' },
  STOPPED: { label: 'Parado', tone: 'neutral' },
  ABORTED: { label: 'Proteção parou', tone: 'bad' },
  FAILED: { label: 'Não terminou', tone: 'warn' },
}
export const PERFIS: Record<Profile, { label: string; texto: string }> = {
  'dia-cheio': { label: 'Dia cheio', texto: 'Dois picos (almoço e noite) com vale no meio.' },
  pico: { label: 'Um pico', texto: 'Vai enchendo, lota no meio e esvazia.' },
  constante: { label: 'Sempre cheio', texto: 'Enche logo no começo e fica cheio.' },
  ondas: { label: 'Ondas aleatórias', texto: 'Rajadas imprevisíveis de gente chegando.' },
}
export const REDES = { misto: 'Misto (60% no Wi-Fi da casa)', wifi: 'Todos no Wi-Fi da casa', '4g': 'Cada um no seu 4G' } as const
export const TEMPOS: { k: keyof LoadConfig['tempos']; label: string; quem: string }[] = [
  { k: 'olharCardapio', label: 'Olhar o cardápio até o 1º pedido', quem: 'Cliente' },
  { k: 'entrePedidos', label: 'Entre um pedido e o próximo', quem: 'Cliente' },
  { k: 'ateAConta', label: 'Do último pedido até pedir a conta', quem: 'Cliente' },
  { k: 'preparo', label: 'Preparo do pedido', quem: 'Cozinha' },
  { k: 'levarAMesa', label: 'Levar o pedido pronto à mesa', quem: 'Garçom' },
  { k: 'atenderChamado', label: 'Atender quem chamou', quem: 'Garçom' },
  { k: 'caixa', label: 'Receber a conta', quem: 'Caixa' },
]
export const CHANCES: { k: keyof LoadConfig['chances']; label: string }[] = [
  { k: 'maisUmPedido', label: 'Pedir de novo (depois de cada pedido)' },
  { k: 'chamarGarcom', label: 'Chamar o garçom' },
  { k: 'fidelidade', label: 'Criar o cartão fidelidade' },
  { k: 'avaliar', label: 'Avaliar depois de pagar' },
]
export const minutosTxt = (m: number) => (m < 1 ? `${Math.round(m * 60)} s` : m % 1 === 0 ? `${m} min` : `${m.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} min`)

/** Mescla um modelo pronto por cima da configuração padrão. */
const aplicar = (base: LoadConfig, p: Partial<LoadConfig>): LoadConfig => ({ ...base, ...p, tempos: { ...base.tempos, ...p.tempos }, chances: { ...base.chances, ...p.chances }, protecao: { ...base.protecao, ...p.protecao } })

function NumberField({ label, hint, value, onChange, min, max, step = 1, suffix }: { label: string; hint?: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; suffix?: string }) {
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <div className="flex items-center gap-2">
          <Input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={Number.isFinite(value) ? value : ''} onChange={(e) => onChange(Number(e.target.value))} className="max-w-[130px] tabular-nums" />
          {suffix && <span className="text-sm text-muted">{suffix}</span>}
        </div>
      )}
    </Field>
  )
}

function FaixaInput({ label, quem, value, onChange, max }: { label: string; quem: string; value: Faixa; onChange: (v: Faixa) => void; max: number }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-3 border-t border-line py-2.5 first:border-t-0">
      <div className="min-w-0"><p className="text-[14px] font-medium">{label}</p><p className="text-[12px] text-muted">{quem}</p></div>
      <div className="flex items-center gap-1.5 text-sm text-muted">
        <input aria-label={`${label}: mínimo em minutos`} type="number" min={0} max={max} step={0.1} value={value[0]} onChange={(e) => onChange([Number(e.target.value), value[1]])} className="min-h-10 w-[72px] rounded-lg border border-edge bg-white px-2 text-right tabular-nums text-ink" />
        a
        <input aria-label={`${label}: máximo em minutos`} type="number" min={0} max={max} step={0.1} value={value[1]} onChange={(e) => onChange([value[0], Number(e.target.value)])} className="min-h-10 w-[72px] rounded-lg border border-edge bg-white px-2 text-right tabular-nums text-ink" />
        min
      </div>
    </div>
  )
}

function Dobra({ titulo, sub, children }: { titulo: string; sub: string; children: ReactNode }) {
  const [aberto, setAberto] = useState(false)
  return (
    <div className="rounded-2xl border border-line bg-white/60">
      <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
        <span><span className="block text-[15px] font-semibold">{titulo}</span><span className="block text-[13px] text-muted">{sub}</span></span>
        <ChevronDown className={cx('size-5 shrink-0 text-muted transition', aberto && 'rotate-180')} aria-hidden />
      </button>
      {aberto && <div className="border-t border-line px-4 pb-3 pt-1">{children}</div>}
    </div>
  )
}

function NovoTeste({ meta, companies, running, onStarted, reloadCompanies }: { meta: LoadMeta; companies: TestableCompany[]; running: boolean; onStarted: (id: string) => void; reloadCompanies: () => void }) {
  const toast = useToast()
  const [companyId, setCompanyId] = useState('')
  const [preset, setPreset] = useState('dia-cheio')
  const [cfg, setCfg] = useState<LoadConfig>(() => aplicar(meta.defaults, meta.presets.find((p) => p.id === 'dia-cheio')?.config ?? {}))
  const [recreate, setRecreate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const company = companies.find((c) => c.id === companyId) ?? null
  const set = <K extends keyof LoadConfig>(k: K, v: LoadConfig[K]) => { setCfg((c) => ({ ...c, [k]: v })); setPreset('') }

  const restaurante = cfg.duracaoMin * cfg.velocidade
  const media = ([a, b]: Faixa) => (a + b) / 2
  const pedidos = Math.min(cfg.maxPedidosPorPessoa, 1 / Math.max(0.05, 1 - cfg.chances.maisUmPedido))
  const visita = media(cfg.tempos.olharCardapio) + (pedidos - 1) * media(cfg.tempos.entrePedidos) + media(cfg.tempos.ateAConta) + media(cfg.tempos.caixa) + 1.5
  const mesas = company?.tables ?? 0
  const pessoasPorMesa = media(cfg.grupo)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!company) { setError('Escolha a empresa.'); return }
    setBusy(true); setError(null)
    try {
      const r = await api<{ id: string }>('/platform/load-tests', { method: 'POST', body: { companyId, config: cfg, recreate } })
      toast('Robô ligado.')
      onStarted(r.id)
    } catch (err) {
      setError(errMsg(err)); setBusy(false)
    }
  }
  async function descartar() {
    if (!company?.sandbox) return
    try {
      await api(`/platform/load-tests/sandboxes/${company.sandbox.id}/discard`, { method: 'POST' })
      toast('Cópia de teste descartada.')
      reloadCompanies()
    } catch (err) { toast(errMsg(err)) }
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-6">
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-2xl bg-brand-soft text-brand"><FlaskConical className="size-5" aria-hidden /></div>
          <div>
            <h2 className="text-lg font-semibold">Novo teste</h2>
            <p className="text-[14px] text-muted">O robô simula clientes e equipe usando o sistema ao mesmo tempo, como num dia de casa cheia.</p>
          </div>
        </div>

        <section className="space-y-3">
          <Field label="Empresa">
            {(id) => (
              <Select id={id} value={companyId} onChange={(e) => setCompanyId(e.target.value)} required>
                <option value="">Escolha a empresa…</option>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.tables} mesas · {c.products} produtos</option>)}
              </Select>
            )}
          </Field>
          <div className="flex gap-3 rounded-2xl bg-ok-soft/70 p-3 text-[14px] text-ok">
            <ShieldCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
            <p>
              A empresa de verdade não é tocada. O robô trabalha numa <b>cópia de teste</b> dela, com o mesmo cardápio, as mesmas mesas e os mesmos ajustes.
              Os pedidos do teste não aparecem nos tablets, no caixa nem nos relatórios da casa. As outras empresas continuam funcionando normalmente: se o servidor
              começar a sofrer, a proteção para o teste sozinha.
            </p>
          </div>
          {company && (
            <div className="rounded-2xl border border-line bg-white/70 p-3 text-[14px]">
              {company.products === 0 ? (
                <p className="text-bad">Esta empresa ainda não tem produtos no cardápio: o robô não teria o que pedir.</p>
              ) : company.sandbox ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-muted">Cópia de teste existente: <b className="text-ink">{company.sandbox.slug}</b>, criada {dateTime(company.sandbox.createdAt)}. Será reaproveitada (as sobras do teste anterior são encerradas).</p>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-2"><input type="checkbox" checked={recreate} onChange={(e) => setRecreate(e.target.checked)} className="size-4 accent-[var(--color-brand)]" /> Recriar com o cardápio atual</label>
                    <Button type="button" variant="ghost" small onClick={() => void descartar()} disabled={running}><Trash2 className="size-4" aria-hidden /> Descartar</Button>
                  </div>
                </div>
              ) : (
                <p className="text-muted">Na primeira vez, o robô cria a cópia de teste com {company.tables || 'as'} mesas e {company.products} produtos. O estoque não é copiado, para não marcar produtos como esgotados no meio do teste.</p>
              )}
            </div>
          )}
        </section>

        <section>
          <p className="mb-2 text-[14px] font-medium">Modelo pronto</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {meta.presets.map((p) => (
              <button
                key={p.id} type="button" aria-pressed={preset === p.id}
                onClick={() => { setCfg(aplicar(meta.defaults, p.config)); setPreset(p.id) }}
                className={cx('rounded-2xl border p-3 text-left transition', preset === p.id ? 'border-brand bg-brand-soft/70' : 'border-line bg-white/70 hover:border-edge')}
              >
                <span className="block text-[14px] font-semibold">{p.label}</span>
                <span className="mt-1 block text-[12px] leading-snug text-muted">{p.description}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          <NumberField label="Duração do teste" value={cfg.duracaoMin} onChange={(v) => set('duracaoMin', v)} min={0.25} max={120} step={0.5} suffix="minutos" />
          <NumberField label="Clientes no pico" hint="Pessoas ao mesmo tempo dentro da casa" value={cfg.clientesPico} onChange={(v) => set('clientesPico', Math.round(v))} min={1} max={400} suffix="pessoas" />
          <NumberField label="Acelerar o relógio" hint={`${minutosTxt(cfg.duracaoMin)} de teste = ${minutosTxt(restaurante)} de restaurante`} value={cfg.velocidade} onChange={(v) => set('velocidade', v)} min={1} max={60} step={1} suffix="x" />
        </section>

        <section>
          <p className="mb-2 text-[14px] font-medium">Como o movimento varia</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="radiogroup" aria-label="Como o movimento varia">
            {meta.profiles.map((p) => (
              <button
                key={p.id} type="button" role="radio" aria-checked={cfg.perfil === p.id}
                onClick={() => set('perfil', p.id)}
                className={cx('rounded-2xl border p-3 text-left transition', cfg.perfil === p.id ? 'border-brand bg-brand-soft/60' : 'border-line bg-white/70 hover:border-edge')}
              >
                <MiniCurva pontos={p.curve} ativo={cfg.perfil === p.id} />
                <span className="mt-1 block text-[14px] font-semibold">{PERFIS[p.id].label}</span>
                <span className="block text-[12px] text-muted">{PERFIS[p.id].texto}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-muted">As chegadas são sorteadas: num minuto chegam 2 grupos, no seguinte 9, depois 4. A curva só diz quanta gente a casa deveria ter em cada momento.</p>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          <Field label="Tamanho dos grupos">
            {(id) => (
              <div className="flex items-center gap-2 text-sm text-muted">
                <Input id={id} type="number" min={1} max={10} value={cfg.grupo[0]} onChange={(e) => set('grupo', [Number(e.target.value), cfg.grupo[1]])} className="max-w-[80px]" aria-label="Mínimo de pessoas no grupo" />
                a
                <Input type="number" min={1} max={10} value={cfg.grupo[1]} onChange={(e) => set('grupo', [cfg.grupo[0], Number(e.target.value)])} className="max-w-[80px]" aria-label="Máximo de pessoas no grupo" />
                pessoas
              </div>
            )}
          </Field>
          <Field label="Internet dos clientes" hint="Wi-Fi da casa = todos com o mesmo endereço de internet">
            {(id) => (
              <Select id={id} value={cfg.rede} onChange={(e) => set('rede', e.target.value as LoadConfig['rede'])}>
                {Object.entries(REDES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            )}
          </Field>
          <NumberField label="Pedidos por pessoa (no máximo)" value={cfg.maxPedidosPorPessoa} onChange={(v) => set('maxPedidosPorPessoa', Math.round(v))} min={1} max={10} />
        </section>

        <div className="space-y-2">
          <Dobra titulo="Tempo de cada ação" sub="Minutos do restaurante, sorteados entre o mínimo e o máximo a cada vez">
            {TEMPOS.map((t) => <FaixaInput key={t.k} label={t.label} quem={t.quem} value={cfg.tempos[t.k]} max={120} onChange={(v) => set('tempos', { ...cfg.tempos, [t.k]: v })} />)}
          </Dobra>
          <Dobra titulo="Chance de cada coisa acontecer" sub="Em cada visita">
            {CHANCES.map((c) => (
              <label key={c.k} className="grid grid-cols-[1fr_auto] items-center gap-3 border-t border-line py-2.5 first:border-t-0">
                <span className="text-[14px] font-medium">{c.label}</span>
                <span className="flex items-center gap-2">
                  <input type="range" min={0} max={100} step={5} value={Math.round(cfg.chances[c.k] * 100)} onChange={(e) => set('chances', { ...cfg.chances, [c.k]: Number(e.target.value) / 100 })} className="w-[140px] accent-[var(--color-brand)]" />
                  <span className="w-11 text-right text-sm tabular-nums">{Math.round(cfg.chances[c.k] * 100)}%</span>
                </span>
              </label>
            ))}
          </Dobra>
          <Dobra titulo="Proteção do servidor" sub={`Para sozinho com mais de ${cfg.protecao.erroMaxPct}% de erros, respostas acima de ${cfg.protecao.respostaMaxMs} ms ou a API engasgando`}>
            <div className="grid gap-4 py-2 md:grid-cols-3">
              <NumberField label="Erros (últimos 30 s)" value={cfg.protecao.erroMaxPct} onChange={(v) => set('protecao', { ...cfg.protecao, erroMaxPct: v })} min={1} max={100} suffix="%" />
              <NumberField label="Resposta (p95) por 15 s" value={cfg.protecao.respostaMaxMs} onChange={(v) => set('protecao', { ...cfg.protecao, respostaMaxMs: v })} min={200} max={60000} step={100} suffix="ms" />
              <NumberField label="Atraso da API por 15 s" value={cfg.protecao.atrasoMaxMs} onChange={(v) => set('protecao', { ...cfg.protecao, atrasoMaxMs: v })} min={50} max={10000} step={50} suffix="ms" />
            </div>
          </Dobra>
        </div>

        <div className="rounded-2xl bg-soft/80 p-4 text-[14px] leading-relaxed">
          <p className="font-semibold">O que vai acontecer</p>
          <p className="mt-1 text-muted">
            Durante {minutosTxt(cfg.duracaoMin)} ({minutosTxt(restaurante)} de restaurante), até <b className="text-ink">{cfg.clientesPico} pessoas</b> ao mesmo tempo, em grupos de {cfg.grupo[0]} a {cfg.grupo[1]}.
            Cada visita dura uns {minutosTxt(Math.round(visita))} de restaurante (cerca de {minutosTxt(Math.max(0.1, Math.round((visita / cfg.velocidade) * 10) / 10))} de teste), com ~{pedidos.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} pedidos por pessoa.
            {company && mesas > 0 && cfg.clientesPico > mesas * pessoasPorMesa && <> Com {mesas} mesas cabem umas {Math.round(mesas * pessoasPorMesa)} pessoas: quem chegar com a casa lotada vai embora (o relatório conta).</>}
            {' '}Cozinha, garçom e caixa trabalham sozinhos, com as telas ao vivo abertas.
          </p>
        </div>

        {error && <ErrorBox message={error} />}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {running && <p className="text-[14px] text-muted">Já tem um teste rodando. Um por vez.</p>}
          <Button type="submit" variant="primary" loading={busy} disabled={running || !company || company.products === 0}><Play className="size-4" aria-hidden /> Ligar o robô</Button>
        </div>
      </form>
    </Card>
  )
}

export default function LoadTests() {
  const navigate = useNavigate()
  const meta = useLoad(() => api<LoadMeta>('/platform/load-tests/meta'))
  const companies = useLoad(() => api<{ companies: TestableCompany[] }>('/platform/load-tests/companies'))
  const runs = useLoad(() => api<{ running: { id: string } | null; runs: RunRow[] }>('/platform/load-tests'))
  // Enquanto um teste roda, a lista se atualiza sozinha.
  const rodando = runs.data?.running ?? null
  useEffect(() => {
    if (!rodando) return
    const t = setInterval(() => void runs.reload(), 5000)
    return () => clearInterval(t)
  }, [rodando, runs])

  const lista = useMemo(() => runs.data?.runs ?? [], [runs.data])
  if (meta.error || companies.error) return <ErrorBox message={(meta.error ?? companies.error)!} onRetry={() => { void meta.reload(); void companies.reload() }} />
  if (!meta.data || !companies.data) return <Spinner />

  return (
    <div className="space-y-6">
      <PageHeader title="Testes" subtitle="Robô que simula um dia cheio numa empresa, para ver se o servidor e o sistema aguentam." />
      {rodando && (
        <Link to={`/testes/${rodando.id}`} className="flex items-center gap-3 rounded-2xl border border-info/30 bg-info-soft p-4 text-info">
          <Activity className="size-5 animate-pulse" aria-hidden />
          <span className="font-semibold">Tem um teste rodando agora.</span>
          <span className="ml-auto text-sm font-medium underline">Acompanhar ao vivo</span>
        </Link>
      )}
      <NovoTeste meta={meta.data} companies={companies.data.companies} running={!!rodando} onStarted={(id) => navigate(`/testes/${id}`)} reloadCompanies={() => void companies.reload()} />

      <section>
        <h2 className="mb-3 text-lg font-semibold">Histórico</h2>
        {runs.error && <ErrorBox message={runs.error} onRetry={() => void runs.reload()} />}
        {!lista.length ? (
          <Empty>Nenhum teste ainda. Escolha uma empresa e ligue o robô.</Empty>
        ) : (
          <Card className="!p-0">
            <ul>
              {lista.map((r) => (
                <li key={r.id} className="border-t border-line first:border-t-0">
                  <Link to={`/testes/${r.id}`} className="grid gap-2 px-4 py-3 hover:bg-white/60 md:grid-cols-[1.4fr_1fr_1fr_auto] md:items-center">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{r.company?.name ?? 'Empresa removida'}</p>
                      <p className="text-[13px] text-muted">{dateTime(r.startedAt)}{r.by ? ` · @${r.by}` : ''}</p>
                    </div>
                    <p className="text-[13px] text-muted">{minutosTxt(r.config.duracaoMin)} · até {r.config.clientesPico} clientes · {PERFIS[r.config.perfil]?.label ?? r.config.perfil} · {r.config.velocidade}x</p>
                    <p className="text-[13px] tabular-nums text-muted">
                      {r.headline ? <>{r.headline.req.toLocaleString('pt-BR')} req · {r.headline.pctErro.toLocaleString('pt-BR')}% erros · p95 {r.headline.p95Tipico ?? '—'} ms</> : '—'}
                    </p>
                    <span className="justify-self-start md:justify-self-end"><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge></span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  )
}
