import { Suspense, lazy, useEffect } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Spinner } from '../panel/ui'
import type { TenantInfo } from './types'
import { inkOn } from './customer/ui/ink'

export type { TenantInfo }

// O painel do restaurante (cozinha, comandas, ajustes...) só é baixado por quem abre /admin. Quem lê o QR da mesa baixa só o cardápio.
const AdminApp = lazy(() => import('./admin/AdminApp'))
// O cardápio do cliente (Feed, animações, tutorial) é outro pedaço separado: o painel do restaurante não baixa nada disso.
const PublicMenu = lazy(() => import('./PublicMenu'))

/**
 * Lado do restaurante. O endereço decide a tela:
 *   /            → cardápio (o que o cliente vê)
 *   /m/<código>  → cardápio já sabendo a mesa (é o que o QR e a tag NFC abrem)
 *   /admin/...   → painel do restaurante (login do dono e da equipe)
 */

/**
 * Pinta o cardápio do cliente na cor da empresa. Entrega as duas versões da cor, e o tema (escuro ou claro) escolhe qual vale
 * (ver index.css): night/night2 para fundo escuro; main/deep/soft para fundo claro. Sem cor vinda da API, ficam as laranjas padrão do CSS.
 */
function MenuTheme({ tenant }: { tenant: TenantInfo }) {
  const id = tenant.identity
  useEffect(() => {
    if (!id) return
    const root = document.documentElement
    const vars: Record<string, string | undefined> = {
      '--menu-accent-dark': id.night, '--menu-accent-dark-2': id.night2,
      '--menu-main': id.main, '--menu-deep': id.deep, '--menu-soft': id.soft, '--menu-on-main': id.main ? inkOn(id.main) : undefined,
    }
    for (const [k, v] of Object.entries(vars)) if (v) root.style.setProperty(k, v)
    return () => { for (const k of Object.keys(vars)) root.style.removeProperty(k) }
  }, [id])
  return null
}

export default function TenantApp({ tenant }: { tenant: TenantInfo }) {
  useEffect(() => { document.title = tenant.name }, [tenant.name])

  if (tenant.status === 'SUSPENDED' || tenant.status === 'CANCELED') {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center px-6 text-center">
        <p className="font-display text-2xl font-semibold">{tenant.name}</p>
        <p className="mt-3 text-muted">O cardápio digital está temporariamente indisponível. Peça ajuda a um atendente.</p>
      </main>
    )
  }
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/admin/*" element={<Suspense fallback={<Spinner />}><AdminApp tenant={tenant} /></Suspense>} />
        <Route path="/m/:code" element={<Suspense fallback={<Spinner />}><MenuTheme tenant={tenant} /><PublicMenu tenant={tenant} /></Suspense>} />
        <Route path="*" element={<Suspense fallback={<Spinner />}><MenuTheme tenant={tenant} /><PublicMenu tenant={tenant} /></Suspense>} />
      </Routes>
    </BrowserRouter>
  )
}
