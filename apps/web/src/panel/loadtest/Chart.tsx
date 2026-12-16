/**
 * Gráfico de linha / colunas dos testes de carga (SVG próprio, sem biblioteca).
 * Regras do desenho: linhas de 2 px, colunas de até 24 px com ponta arredondada, grade fininha e discreta, uma só escala
 * (dois números de unidades diferentes nunca dividem o mesmo gráfico), legenda quando há 2+ séries, cursor que acha o
 * ponto mais perto e mostra todas as séries, e uma tabela com os mesmos números ("Ver números") para quem não usa o mouse.
 * Cores: azul e laranja (validadas para daltonismo); vermelho só para erro, sempre com o nome escrito.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'

export const SERIE = { azul: '#257de0', laranja: '#f47230', erro: '#dc3c3d' }
const TINTA = '#191919', TINTA2 = '#666666', GRADE = '#e7e7e7', EIXO = '#c2c2c2'

export type Serie = { nome: string; cor: string; valores: (number | null)[]; tipo?: 'linha' | 'colunas'; tracejada?: boolean }
type Props = {
  titulo: string
  descricao?: string
  /** segundos desde o início do teste, um por ponto */
  tempos: number[]
  series: Serie[]
  unidade?: string
  formatar?: (v: number) => string
  /** linha de referência (limite da proteção, por exemplo) */
  referencia?: { valor: number; nome: string } | null
  /** força o teto do eixo (ex.: 100 para %) */
  teto?: number
  altura?: number
}

export const relogio = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/** Divisões "redondas" para o eixo (0, 25, 50, 75, 100...). */
function divisoes(max: number) {
  if (max <= 0) return { topo: 1, passos: [0, 1] }
  const bruto = max / 4
  const mag = 10 ** Math.floor(Math.log10(bruto))
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto) ?? 10 * mag
  const topo = Math.ceil(max / passo) * passo
  const passos: number[] = []
  for (let v = 0; v <= topo + passo / 2; v += passo) passos.push(Math.round(v * 1000) / 1000)
  return { topo, passos }
}
const compacto = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)} mil` : v >= 1000 ? v.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) : v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 ? 1 : 0 }))

export default function Chart({ titulo, descricao, tempos, series, unidade = '', formatar, referencia, teto, altura = 190 }: Props) {
  const fmt = formatar ?? ((v: number) => `${compacto(v)}${unidade ? ` ${unidade}` : ''}`)
  const caixa = useRef<HTMLDivElement>(null)
  const [largura, setLargura] = useState(560)
  const [foco, setFoco] = useState<number | null>(null)
  const [tabela, setTabela] = useState(false)
  const id = useId()

  useEffect(() => {
    const el = caixa.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setLargura(Math.max(260, Math.round(e!.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const n = tempos.length
  const esq = 44, dir = 12, topoPad = 10, baseH = 24
  const w = largura, h = altura
  const plotW = w - esq - dir, plotH = h - topoPad - baseH
  const maxDado = Math.max(0, ...series.flatMap((s) => s.valores.filter((v): v is number => v != null)))
  // O limite só entra na escala quando os dados chegam perto dele; longe, ele não espreme o gráfico (vira um aviso na legenda).
  const refPerto = referencia != null && maxDado >= referencia.valor * 0.4
  const { topo, passos } = divisoes(Math.max(teto ?? 0, maxDado * 1.05, refPerto ? referencia!.valor * 1.05 : 0))
  const refVisivel = referencia != null && referencia.valor <= topo
  const colunas = series.filter((s) => s.tipo === 'colunas')
  const banda = n > 0 ? plotW / n : plotW
  const x = (i: number) => (colunas.length ? esq + banda * (i + 0.5) : esq + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1)))
  const y = (v: number) => topoPad + plotH - (plotH * Math.min(v, topo)) / topo

  const caminhos = useMemo(() => series.filter((s) => s.tipo !== 'colunas').map((s) => {
    let d = ''
    let caneta = false
    s.valores.forEach((v, i) => {
      if (v == null) { caneta = false; return }
      d += `${caneta ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
      caneta = true
    })
    return { s, d }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [series, largura, topo, n])

  // Marcas do tempo: ~5 rótulos.
  const marcasX = n ? Array.from(new Set(Array.from({ length: Math.min(6, n) }, (_, k) => Math.round(((n - 1) * k) / Math.max(1, Math.min(6, n) - 1))))) : []
  const larguraColuna = Math.min(24, Math.max(2, banda / Math.max(1, colunas.length) - 2))

  const indicePorX = (px: number) => {
    if (!n) return null
    if (colunas.length) return Math.max(0, Math.min(n - 1, Math.floor((px - esq) / banda)))
    return Math.max(0, Math.min(n - 1, Math.round(((px - esq) / plotW) * (n - 1))))
  }
  const mover = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
    setFoco(indicePorX(((e.clientX - r.left) / r.width) * w))
  }
  const teclado = (e: KeyboardEvent) => {
    if (!n) return
    if (e.key === 'ArrowRight') { setFoco((f) => Math.min(n - 1, (f ?? -1) + 1)); e.preventDefault() }
    if (e.key === 'ArrowLeft') { setFoco((f) => Math.max(0, (f ?? n) - 1)); e.preventDefault() }
    if (e.key === 'Escape') setFoco(null)
  }

  const dica = foco != null && n ? (
    <div
      className="pointer-events-none absolute top-1 z-10 min-w-[150px] rounded-xl border border-line bg-white px-3 py-2 text-[13px] shadow-[0_6px_20px_rgba(23,21,31,.12)]"
      style={{ left: `${Math.min(Math.max(0, (x(foco) / w) * 100), 100)}%`, transform: x(foco) > w * 0.6 ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)' }}
    >
      <p className="mb-1 text-xs" style={{ color: TINTA2 }}>{relogio(tempos[foco]!)} de teste</p>
      {series.map((s) => {
        const v = s.valores[foco]
        return (
          <p key={s.nome} className="flex items-center gap-2 tabular-nums">
            <span aria-hidden className="inline-block h-[2px] w-3 rounded" style={{ background: s.cor }} />
            <b style={{ color: TINTA }}>{v == null ? '—' : fmt(v)}</b>
            <span style={{ color: TINTA2 }}>{s.nome}</span>
          </p>
        )
      })}
      {referencia && <p className="mt-0.5 text-xs" style={{ color: TINTA2 }}>{referencia.nome}: {fmt(referencia.valor)}</p>}
    </div>
  ) : null

  return (
    <figure className="ui-card rounded-2xl border border-line bg-card p-4 md:p-5" aria-labelledby={`${id}-t`}>
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={`${id}-t`} className="text-[15px] font-semibold leading-tight">{titulo}</h3>
          {descricao && <p className="mt-0.5 text-[13px] text-muted">{descricao}</p>}
        </div>
        <button type="button" onClick={() => setTabela((v) => !v)} className="rounded-lg px-2 py-1 text-[13px] font-medium text-muted hover:bg-soft hover:text-ink" aria-expanded={tabela}>
          {tabela ? 'Ver gráfico' : 'Ver números'}
        </button>
      </div>
      {series.length > 1 && (
        <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px]" style={{ color: TINTA2 }}>
          {series.map((s) => (
            <li key={s.nome} className="flex items-center gap-1.5">
              {s.tipo === 'colunas'
                ? <span aria-hidden className="inline-block size-2.5 rounded-[3px]" style={{ background: s.cor }} />
                : <svg aria-hidden width="16" height="6"><line x1="1" y1="3" x2="15" y2="3" stroke={s.cor} strokeWidth="2" strokeLinecap="round" strokeDasharray={s.tracejada ? '4 3' : undefined} /></svg>}
              {s.nome}
            </li>
          ))}
          {referencia && (refVisivel
            ? <li className="flex items-center gap-1.5"><svg aria-hidden width="16" height="6"><line x1="1" y1="3" x2="15" y2="3" stroke={TINTA2} strokeWidth="1.5" strokeDasharray="6 4" /></svg>{referencia.nome}: {fmt(referencia.valor)}</li>
            : <li>{referencia.nome}: {fmt(referencia.valor)} (bem acima do gráfico)</li>)}
        </ul>
      )}

      {tabela ? (
        <div className="max-h-[260px] overflow-auto rounded-xl border border-line">
          <table className="w-full text-[13px] tabular-nums">
            <thead className="sticky top-0 bg-white"><tr><th className="px-3 py-1.5 text-left font-medium text-muted">Tempo</th>{series.map((s) => <th key={s.nome} className="px-3 py-1.5 text-right font-medium text-muted">{s.nome}</th>)}</tr></thead>
            <tbody>
              {tempos.map((t, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="px-3 py-1">{relogio(t)}</td>
                  {series.map((s) => <td key={s.nome} className="px-3 py-1 text-right">{s.valores[i] == null ? '—' : fmt(s.valores[i]!)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={caixa} className="relative">
          {n === 0 ? (
            <div className="grid place-items-center text-[13px] text-muted" style={{ height: h }}>Os números aparecem a cada 5 segundos.</div>
          ) : (
            <svg
              viewBox={`0 0 ${w} ${h}`} width="100%" height={h} role="img" tabIndex={0}
              aria-label={`${titulo}. Use as setas para ver cada momento.`}
              onPointerMove={mover} onPointerLeave={() => setFoco(null)} onKeyDown={teclado} onBlur={() => setFoco(null)}
              className="block touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-brand/40 rounded-lg"
            >
              {passos.map((v) => (
                <g key={v}>
                  <line x1={esq} x2={w - dir} y1={y(v)} y2={y(v)} stroke={v === 0 ? EIXO : GRADE} strokeWidth="1" />
                  <text x={esq - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill={TINTA2} style={{ fontVariantNumeric: 'tabular-nums' }}>{compacto(v)}</text>
                </g>
              ))}
              {marcasX.map((i) => (
                <text key={i} x={x(i)} y={h - 6} textAnchor={i === 0 && !colunas.length ? 'start' : i === n - 1 && !colunas.length ? 'end' : 'middle'} fontSize="11" fill={TINTA2} style={{ fontVariantNumeric: 'tabular-nums' }}>{relogio(tempos[i]!)}</text>
              ))}
              {colunas.map((s, k) => s.valores.map((v, i) => {
                if (v == null || v <= 0) return null
                const cx0 = x(i) - (larguraColuna * colunas.length + 2 * (colunas.length - 1)) / 2 + k * (larguraColuna + 2)
                const top = y(v), base = y(0)
                const r = Math.min(4, larguraColuna / 2, base - top)
                return <path key={`${s.nome}-${i}`} fill={s.cor} opacity={foco != null && foco !== i ? 0.55 : 1}
                  d={`M${cx0},${base}V${top + r}Q${cx0},${top} ${cx0 + r},${top}H${cx0 + larguraColuna - r}Q${cx0 + larguraColuna},${top} ${cx0 + larguraColuna},${top + r}V${base}Z`} />
              }))}
              {referencia && refVisivel && <line x1={esq} x2={w - dir} y1={y(referencia.valor)} y2={y(referencia.valor)} stroke={TINTA2} strokeWidth="1.5" strokeDasharray="6 4" />}
              {foco != null && !colunas.length && <line x1={x(foco)} x2={x(foco)} y1={topoPad} y2={topoPad + plotH} stroke={EIXO} strokeWidth="1" />}
              {caminhos.map(({ s, d }) => <path key={s.nome} d={d} fill="none" stroke={s.cor} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.tracejada ? '5 4' : undefined} />)}
              {foco != null && caminhos.map(({ s }) => s.valores[foco] == null ? null : (
                <circle key={s.nome} cx={x(foco)} cy={y(s.valores[foco]!)} r="4.5" fill={s.cor} stroke="#fff" strokeWidth="2" />
              ))}
            </svg>
          )}
          {dica}
        </div>
      )}
    </figure>
  )
}

/** Curva pequena (prévia do movimento no formulário). */
export function MiniCurva({ pontos, ativo }: { pontos: number[]; ativo: boolean }) {
  const w = 120, h = 36
  const d = pontos.map((v, i) => `${i ? 'L' : 'M'}${((w - 4) * i) / (pontos.length - 1) + 2},${h - 3 - v * (h - 8)}`).join('')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} aria-hidden>
      <line x1="2" x2={w - 2} y1={h - 3} y2={h - 3} stroke={EIXO} strokeWidth="1" />
      <path d={d} fill="none" stroke={ativo ? SERIE.azul : '#9c9c9c'} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
