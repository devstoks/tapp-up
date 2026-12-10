/**
 * Modo demonstração (só o DONO da plataforma). Gera meses de comandas fictícias e mesas abertas "agora" para mostrar o sistema
 * funcionando a um possível cliente, e apaga tudo com um clique. Peça isolada: para remover o recurso, apague este arquivo e a linha
 * <DemoCard/> em CompanyDetail.tsx (passo a passo completo em docs/20-modo-demonstracao.md).
 */
import { Download, FlaskConical } from 'lucide-react'
import { useState } from 'react'
import { api, downloadFile, errMsg } from '../lib/api'
import { dateTime } from '../lib/format'
import { useLoad } from '../lib/hooks'
import type { CompanyDetail as Detail } from '../lib/types'
import { useAuth } from './auth'
import { Badge, Button, Card, ErrorBox, Field, Modal, Select, Spinner, useToast } from './ui'

type Counts = { tabs: number; closedTabs: number; openTabs: number; orders: number; customers: number; reviews: number; since: string | null }
type DemoState = { available: boolean; enabled: boolean; onThisServer: boolean; maxMonths: number; counts: Counts | null }

const num = (n: number) => n.toLocaleString('pt-BR')

export default function DemoCard({ d }: { d: Detail }) {
  const { user } = useAuth()
  const toast = useToast()
  const id = d.company.id
  const st = useLoad(() => (user?.role === 'OWNER' ? api<DemoState>(`/platform/companies/${id}/demo`) : Promise.resolve(null)), [id, user?.role])
  const [months, setMonths] = useState(3)
  const [confirm, setConfirm] = useState<'on' | 'off' | null>(null)
  const [busy, setBusy] = useState(false)
  const [sheetBusy, setSheetBusy] = useState(false)
  if (user?.role !== 'OWNER') return null

  async function apply(enabled: boolean) {
    setBusy(true)
    try {
      await api(`/platform/companies/${id}/demo`, { method: 'POST', body: enabled ? { enabled, months } : { enabled } })
      setConfirm(null)
      await st.reload()
      toast(enabled ? 'Dados de demonstração gerados. A empresa já mostra a faixa "Modo demonstração".' : 'Dados de demonstração apagados. Os dados reais não foram tocados.')
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  async function sheet() {
    setSheetBusy(true)
    try {
      const name = await downloadFile(`/platform/companies/${id}/demo/export`, `demonstracao-${d.company.slug}.csv`, 'GET')
      toast(`Planilha ${name} baixada.`)
    } catch (e) {
      toast(errMsg(e), 'bad')
    } finally {
      setSheetBusy(false)
    }
  }

  const s = st.data
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <FlaskConical className="size-5 text-brand" aria-hidden />
        <h2 className="font-display text-lg font-semibold">Modo demonstração</h2>
        {s?.enabled && <Badge tone="warn">Ligado</Badge>}
      </div>
      <p className="mt-1 text-sm text-muted">
        Só para mostrar o sistema a um possível cliente. Cria meses de comandas, pedidos, clientes de fidelidade e avaliações de mentira, e deixa algumas mesas abertas agora, como num dia de movimento.
        Tudo fica marcado como fictício, a empresa vê uma faixa avisando, e o botão de desligar apaga só o que foi criado por aqui.
      </p>

      {st.loading && !s && <div className="mt-4"><Spinner /></div>}
      {st.error && <div className="mt-4"><ErrorBox message={st.error} onRetry={() => void st.reload()} /></div>}

      {s && !s.available && (
        <div className="mt-4 rounded-xl border border-line bg-soft p-3 text-sm">
          <p className="font-medium">Desligado neste servidor.</p>
          <p className="mt-1 text-muted">
            Por segurança, produção não gera dados de mentira por acidente. Para liberar, no <b>arquivo .env da VPS</b> acrescente <code className="rounded bg-card px-1">ENABLE_DEMO_DATA=1</code> e rode
            {' '}<code className="rounded bg-card px-1">docker compose up -d api</code>. Depois volte aqui e atualize a página.
          </p>
        </div>
      )}

      {s && s.available && !s.onThisServer && (
        <p className="mt-4 rounded-xl border border-line bg-soft p-3 text-sm text-muted">Os dados desta empresa moram em outro servidor. Rode o modo demonstração direto por lá.</p>
      )}

      {s && s.available && s.onThisServer && !s.enabled && (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="w-44">
            <Field label="Quanto tempo de histórico">
              {(fid) => (
                <Select id={fid} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                  {Array.from({ length: s.maxMonths }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m} {m === 1 ? 'mês' : 'meses'}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <Button variant="primary" onClick={() => setConfirm('on')}>Gerar dados de demonstração</Button>
        </div>
      )}

      {s?.enabled && s.counts && (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {([['Comandas fechadas', s.counts.closedTabs], ['Mesas em uso agora', s.counts.openTabs], ['Pedidos', s.counts.orders], ['Clientes de fidelidade', s.counts.customers], ['Avaliações', s.counts.reviews]] as const).map(([k, v]) => (
              <div key={k} className="rounded-xl border border-line p-3"><dd className="font-display text-xl font-semibold">{num(v)}</dd><dt className="text-xs text-muted">{k}</dt></div>
            ))}
            {s.counts.since && <div className="rounded-xl border border-line p-3"><dd className="text-sm font-semibold">{dateTime(s.counts.since)}</dd><dt className="text-xs text-muted">Histórico desde</dt></div>}
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button loading={sheetBusy} onClick={() => void sheet()}><Download className="size-4" aria-hidden /> Baixar planilha</Button>
            <Button variant="danger" onClick={() => setConfirm('off')}>Desligar e apagar dados fictícios</Button>
          </div>
          <p className="mt-3 text-xs text-muted">Com a demonstração ligada, exportar os dados desta empresa fica bloqueado: o arquivo misturaria dados de mentira com os reais.</p>
        </>
      )}

      {confirm === 'on' && (
        <Modal title="Gerar dados de demonstração?" onClose={() => setConfirm(null)}>
          <p className="text-sm text-muted">
            Vai criar {months} {months === 1 ? 'mês' : 'meses'} de comandas fictícias em <b>{d.company.name}</b>, usando o cardápio e as mesas que já existem. Alguns clientes de fidelidade e avaliações entram junto,
            e algumas mesas ficam abertas agora. Os dados reais continuam como estão. Pode levar alguns segundos.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Voltar</Button>
            <Button variant="primary" loading={busy} onClick={() => void apply(true)}>Gerar</Button>
          </div>
        </Modal>
      )}
      {confirm === 'off' && (
        <Modal title="Apagar os dados fictícios?" onClose={() => setConfirm(null)}>
          <p className="text-sm text-muted">
            Apaga todas as comandas, pedidos, pagamentos, clientes e avaliações <b>criados pelo modo demonstração</b> em <b>{d.company.name}</b>. O que foi criado de verdade não é tocado. Não dá para desfazer, mas dá para gerar de novo.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setConfirm(null)}>Voltar</Button>
            <Button variant="danger" loading={busy} onClick={() => void apply(false)}>Apagar</Button>
          </div>
        </Modal>
      )}
    </Card>
  )
}
