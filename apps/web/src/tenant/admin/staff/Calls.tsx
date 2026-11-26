import { BellRing } from 'lucide-react'
import { useState } from 'react'
import { api, errMsg } from '../../../lib/api'
import { Button, useToast } from '../../../panel/ui'
import { minutesSince, useServerClock, waitLabel } from './parts'

type Call = { id: string; tableNumber: string; since: string }

/** Mesas chamando o garçom, a que espera há mais tempo primeiro. "Já atendi" avisa as outras telas. */
export default function Calls({ calls, serverNow, onResolved }: { calls: Call[]; serverNow?: number; onResolved: () => void }) {
  const toast = useToast()
  const clock = useServerClock(serverNow, 15_000)
  const [busy, setBusy] = useState<string | null>(null)
  if (calls.length === 0) return null
  const now = clock()

  async function resolve(c: Call) {
    setBusy(c.id)
    try {
      await api(`/tenant/admin/calls/${c.id}/resolve`, { method: 'POST' })
      onResolved()
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(null)
    }
  }
  return (
    <section aria-label="Mesas chamando" className="mb-5 rounded-2xl border border-warn/50 bg-warn-soft p-3">
      <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-semibold text-warn"><BellRing className="size-5" aria-hidden /> Chamando o garçom ({calls.length})</h2>
      <ul className="space-y-2">
        {calls.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 rounded-xl bg-card px-3 py-2">
            <p className="text-sm"><b className="text-base">Mesa {c.tableNumber}</b> <span className="text-muted">· há {waitLabel(minutesSince(c.since, now))}</span></p>
            <Button small variant="primary" className="min-h-10" loading={busy === c.id} onClick={() => void resolve(c)}>Já atendi</Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
