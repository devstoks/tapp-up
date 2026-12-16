/*
 * Service worker do app do cliente: só serve para MOSTRAR o aviso no celular (pedido saiu da cozinha, garçom a caminho...).
 * Não guarda nada em cache: o app continua sempre vindo da rede, como antes. No Android, o Chrome só mostra aviso por aqui.
 */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

// Tocar no aviso: volta para a aba do cardápio (ou abre de novo, se foi fechada).
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = (e.notification.data && e.notification.data.url) || '/'
  e.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const same = tabs.find((c) => new URL(c.url).pathname === new URL(url, self.location.origin).pathname)
    if (same) return same.focus()
    return self.clients.openWindow(url)
  })())
})
