import { Badge, Button, Card, PageHeader } from '../../panel/ui'
import ChangePassword from '../../panel/ChangePassword'
import { useCompanyAuth } from './auth'

export default function Account() {
  const { user, logout, refresh, viaPin } = useCompanyAuth()
  if (!user) return null
  return (
    <>
      <PageHeader title="Minha conta" />
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <p className="text-lg font-semibold">{user.name}</p>
          <p className="text-sm text-muted">{user.email}</p>
          <div className="mt-3"><Badge tone="brand">{user.role === 'OWNER' ? 'Dono' : 'Equipe'}</Badge></div>
          <p className="mt-4 text-sm text-muted">{user.role === 'OWNER' ? 'Você mexe no cardápio, nas mesas e na equipe.' : 'Você mexe no cardápio e nas mesas.'}</p>
          <button onClick={() => void logout()} className="mt-5 text-sm font-medium text-bad hover:underline">Sair deste aparelho</button>
        </Card>
        <Card>
          <h2 className="mb-4 font-display text-lg font-semibold">Trocar senha</h2>
          {viaPin ? (
            <>
              <p className="text-[15px] leading-relaxed text-muted">Você entrou com o PIN do balcão. Para trocar a senha, entre com e-mail e senha.</p>
              <Button variant="primary" className="mt-4" onClick={() => void logout({ toPassword: true })}>Entrar com e-mail e senha</Button>
            </>
          ) : <ChangePassword endpoint="/tenant/auth/password" refresh={refresh} />}
        </Card>
      </div>
    </>
  )
}
