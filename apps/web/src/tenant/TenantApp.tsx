import { useEffect } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import AdminApp from './admin/AdminApp'
import PublicMenu from './PublicMenu'
import type { TenantInfo } from './types'

export type { TenantInfo }

/**
 * Lado do restaurante. O endereço decide a tela:
 *   /            → cardápio (o que o cliente vê)
 *   /m/<código>  → cardápio já sabendo a mesa (é o que o QR e a tag NFC abrem)
 *   /admin/...   → painel do restaurante (login do dono e da equipe)
 */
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
        <Route path="/admin/*" element={<AdminApp tenant={tenant} />} />
        <Route path="/m/:code" element={<PublicMenu tenant={tenant} />} />
        <Route path="*" element={<PublicMenu tenant={tenant} />} />
      </Routes>
    </BrowserRouter>
  )
}
