import { useId, useState } from 'react'
import { Input, Select, cx } from '../../../panel/ui'
import { UNIT_SHORT, parseQty } from './stockFormat'
import type { StockUnit } from './types'

/** Formata um inteiro da unidade-base para o campo: 1500 g → "1,5" em kg; 250 g → "250" em g. */
function initialText(n: number | undefined, unit: StockUnit): { text: string; big: boolean } {
  if (n === undefined) return { text: '', big: false }
  if (unit !== 'UN' && n >= 1000) return { text: (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: false }), big: true }
  return { text: String(n), big: false }
}

/**
 * Campo de quantidade: digita-se "1,5" e escolhe-se "kg" (ou "g"); para ml, "L"/"ml"; unidade não tem escolha.
 * Avisa o pai com o número INTEIRO na unidade-base: `undefined` = vazio, `null` = digitou algo inválido, número = ok.
 */
export function QtyField({ unit, initial, onChange, id, label, placeholder = '0', autoFocus }: {
  unit: StockUnit; initial?: number; onChange: (v: number | null | undefined) => void; id?: string; label: string; placeholder?: string; autoFocus?: boolean
}) {
  const start = initialText(initial, unit)
  const [text, setText] = useState(start.text)
  const [big, setBig] = useState(start.big)
  const errId = useId()
  const mult = unit === 'UN' ? 1 : big ? 1000 : 1
  const report = (t: string, m: number) => onChange(t.trim() === '' ? undefined : parseQty(t, m))
  const invalid = text.trim() !== '' && parseQty(text, mult) === null
  return (
    <div>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Input
            id={id} inputMode="decimal" autoComplete="off" autoFocus={autoFocus} placeholder={placeholder} value={text} aria-label={id ? undefined : label}
            aria-invalid={invalid || undefined} aria-describedby={invalid ? errId : undefined}
            onChange={(e) => { setText(e.target.value); report(e.target.value, mult) }}
            className={cx('tabular-nums', invalid && 'border-bad')}
          />
        </div>
        {/* Largura fixa por um invólucro: o Input/Select já trazem w-full, que ganharia de um w-20 colocado neles. */}
        <div className="w-20 shrink-0">
          {unit === 'UN' ? (
            <span className="grid h-full place-items-center rounded-xl bg-soft text-sm text-muted">un</span>
          ) : (
            <Select
              aria-label={`Unidade de ${label}`} value={big ? 'big' : 'base'}
              onChange={(e) => { const b = e.target.value === 'big'; setBig(b); report(text, b ? 1000 : 1) }}
            >
              <option value="base">{UNIT_SHORT[unit]}</option>
              <option value="big">{unit === 'G' ? 'kg' : 'L'}</option>
            </Select>
          )}
        </div>
      </div>
      {invalid && <p id={errId} className="mt-1 text-xs text-bad" role="alert">Use um número inteiro de {UNIT_SHORT[unit]} (ex.: {unit === 'UN' ? '12' : '1,5 kg ou 1500 g'}).</p>}
    </div>
  )
}
