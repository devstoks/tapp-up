import { useEffect } from 'react'

export type TenantInfo = { slug: string; name: string; status: 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELED'; features: string[] }

/**
 * Lado do restaurante (o que o cliente vê ao ler a plaquinha). Por enquanto é só a "casca":
 * mostra que a empresa foi reconhecida pelo endereço e quais recursos estão ligados.
 * O cardápio, os pedidos e a comanda da V1 entram aqui na próxima etapa.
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
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center px-6 text-center">
      <p className="font-display text-3xl font-semibold">{tenant.name}</p>
      <p className="mt-3 text-muted">O cardápio digital desta casa entra aqui na próxima etapa.</p>
      {tenant.status === 'ONBOARDING' && <p className="mt-4 rounded-full bg-warn-soft px-3 py-1 text-xs font-medium text-warn">Em implantação</p>}
      {tenant.features.length > 0 && <p className="mt-6 text-xs text-muted">Recursos ligados: {tenant.features.join(', ')}</p>}
    </main>
  )
}
