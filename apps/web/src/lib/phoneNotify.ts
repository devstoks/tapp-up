/**
 * Avisos do sistema no celular (a notificação que desce do topo da tela, com som/vibração do aparelho).
 * Funcionam com o cardápio aberto, inclusive com o celular bloqueado ou em outra aba, enquanto o navegador mantém a página viva.
 * iPhone: só quando o cardápio foi adicionado à Tela de Início (limite da Apple). Sem permissão, fica só o aviso dentro do app.
 */
const SW = '/sw.js'

export const phoneNotifySupported = () => typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator
export const phoneNotifyState = (): NotificationPermission | 'unsupported' => (phoneNotifySupported() ? Notification.permission : 'unsupported')

let reg: Promise<ServiceWorkerRegistration | null> | null = null
function registration() {
  if (!phoneNotifySupported()) return Promise.resolve(null)
  reg ??= navigator.serviceWorker.register(SW, { scope: '/' }).then(() => navigator.serviceWorker.ready).catch(() => null)
  return reg
}

/** Pede a permissão (só depois de um toque da pessoa). Devolve se ficou liberado. */
export async function askPhoneNotify(): Promise<boolean> {
  if (!phoneNotifySupported()) return false
  void registration()
  const r = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
  return r === 'granted'
}

/** Já liberado antes: registra o service worker logo ao abrir, para o primeiro aviso sair sem atraso. */
export function warmPhoneNotify() {
  if (phoneNotifyState() === 'granted') void registration()
}

export async function showPhoneNotify(n: { title: string; body: string; tag: string; icon?: string | null; url?: string }) {
  if (phoneNotifyState() !== 'granted') return
  const r = await registration()
  if (!r) return
  try {
    await r.showNotification(n.title, {
      body: n.body, tag: n.tag, icon: n.icon ?? undefined, badge: n.icon ?? undefined,
      data: { url: n.url ?? location.pathname + location.search },
    })
  } catch { /* aparelho recusou: fica o aviso dentro do app */ }
}
