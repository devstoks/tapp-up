import { bytesLabel } from '../lib/format'
import { cx } from './ui'

/** Barra de espaço usado (fotos). Muda de cor perto do limite: verde até 70%, amarelo até 90%, vermelho acima. */
export function StorageBar({ used, quota, compact }: { used: number; quota: number; compact?: boolean }) {
  const pct = quota > 0 ? Math.min(100, (used / quota) * 100) : 0
  const tone = pct >= 90 ? 'bg-bad' : pct >= 70 ? 'bg-warn' : 'bg-ok'
  return (
    <div>
      <div
        className={cx('overflow-hidden rounded-full bg-soft', compact ? 'h-1.5' : 'h-2.5')}
        role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Espaço usado"
      >
        <div className={cx('h-full rounded-full transition-all', tone)} style={{ width: `${Math.max(pct, used > 0 ? 1.5 : 0)}%` }} />
      </div>
      {!compact && (
        <p className="mt-1.5 text-sm text-muted">
          <span className="font-medium text-ink">{bytesLabel(used)}</span> de {bytesLabel(quota)} ({pct < 1 && used > 0 ? '<1' : Math.round(pct)}%)
        </p>
      )}
    </div>
  )
}
