import { Suspense, lazy, useEffect, useState } from 'react'
import { api, errMsg } from './lib/api'
import { setFavicon } from './lib/favicon'
import { Button, ErrorBox, Spinner } from './panel/ui'
import TenantApp, { type TenantInfo } from './tenant/TenantApp'

// O painel da UPVO só é baixado por quem abre o painel: o cliente na mesa (celular, às vezes com sinal ruim) não paga por ele.
const PanelApp = lazy(() => import('./panel/PanelApp'))

type Surface = { surface: 'panel' | 'tenant' | 'unknown'; brand: string; tenant?: TenantInfo }

/** O próprio endereço decide a "cara": painel.dominio = painel da UPVO; empresa.dominio = cardápio da empresa. */
export default function App() {
  const [s, setS] = useState<Surface | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    setError(null)
    api<Surface>('/public/surface')
      .then((r) => {
        if (!alive) return
        // Ícone da aba: o da loja, senão o logo dela, senão o padrão do site.
        setFavicon(r.tenant?.identity?.faviconUrl, r.tenant?.identity?.logoUrl)
        setS(r)
      })
      .catch((e) => alive && setError(errMsg(e)))
    return () => { alive = false }
  }, [tick])

  if (error) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 px-6">
        <ErrorBox message={error} />
        <Button onClick={() => setTick((t) => t + 1)}>Tentar de novo</Button>
      </main>
    )
  }
  if (!s) return <Spinner />
  if (s.surface === 'panel') return <Suspense fallback={<Spinner />}><PanelApp brand={s.brand} /></Suspense>
  if (s.surface === 'tenant' && s.tenant) return <TenantApp tenant={s.tenant} />
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center px-6 text-center">
      <p className="font-display text-2xl font-semibold">Endereço não encontrado</p>
      <p className="mt-2 text-muted">Confira o endereço ou leia a plaquinha da mesa de novo.</p>
    </main>
  )
}
