import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Em desenvolvimento a API roda na porta 3333 e o Vite repassa /api para ela.
// O cabeçalho Host original é mantido de propósito: é por ele que a API sabe se é o painel ou uma empresa
// (painel.localhost:5173 → painel; cafe-demo.localhost:5173 → empresa "cafe-demo").
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    allowedHosts: ['.localhost'],
    proxy: { '/api': { target: 'http://localhost:3333', changeOrigin: false } },
  },
  build: { sourcemap: false },
})
