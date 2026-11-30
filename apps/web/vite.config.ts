import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Em desenvolvimento a API roda na porta 3333 e o Vite repassa /api para ela.
// O cabeçalho Host original é mantido de propósito: é por ele que a API sabe se é o painel ou uma empresa
// (painel.localhost:5173 → painel; cafe-demo.localhost:5173 → empresa "cafe-demo").
//
// Testar no CELULAR (mesma Wi-Fi ou túnel): o celular não resolve "*.localhost", então abra o IP do computador
// (http://192.168.x.x:5173/m/<código>) e diga qual empresa é com a variável DEV_TENANT:
//     DEV_TENANT=cafe-demo npm run dev
// O Vite manda o cabeçalho x-tenant-slug, que a API só aceita fora de produção.
const devTenant = process.env.DEV_TENANT?.trim().toLowerCase()

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    // *.localhost = cada empresa no computador; *.ts.net / *.trycloudflare.com = túnel (Tailscale Funnel, Cloudflare) para o celular.
    allowedHosts: ['.localhost', '.ts.net', '.trycloudflare.com'],
    proxy: {
      '/api': {
        target: 'http://localhost:3333',
        changeOrigin: false,
        configure: (proxy) => {
          if (devTenant) proxy.on('proxyReq', (req) => req.setHeader('x-tenant-slug', devTenant))
        },
      },
    },
  },
  build: { sourcemap: false },
})
