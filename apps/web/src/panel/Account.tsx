import { Badge, Card, PageHeader } from './ui'
import ChangePassword from './ChangePassword'
import { useAuth } from './auth'

export default function Account() {
  const { user, meta, logout, refresh } = useAuth()
  if (!user) return null
  const role = meta?.roles[user.role]
  return (
    <>
      <PageHeader title="Minha conta" />
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <p className="text-xs uppercase tracking-wide text-muted">Você é</p>
          <p className="mt-1 text-lg font-semibold">{user.name}</p>
          <p className="text-sm text-muted">@{user.handle} · {user.email}</p>
          <div className="mt-3"><Badge tone="brand">{role?.label ?? user.role}</Badge></div>
          <p className="mt-4 text-xs uppercase tracking-wide text-muted">O que você pode fazer</p>
          <ul className="mt-2 space-y-1 text-sm">
            {meta?.permissions.filter((p) => user.permissions.includes(p.key)).map((p) => <li key={p.key}>✓ {p.label}</li>)}
          </ul>
          <button onClick={() => void logout()} className="mt-5 text-sm font-medium text-bad hover:underline">Sair deste aparelho</button>
        </Card>
        <Card>
          <h2 className="mb-4 font-display text-lg font-semibold">Trocar senha</h2>
          <ChangePassword endpoint="/platform/auth/password" refresh={refresh} />
        </Card>
      </div>
    </>
  )
}
