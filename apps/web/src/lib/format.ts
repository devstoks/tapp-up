export const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** "R$ 79,90" digitado → 7990. Aceita "79,90", "79.90" e "1.234,56". */
export function parseBrl(text: string): number | null {
  const t = text.replace(/[^\d,.-]/g, '').trim()
  if (!t) return null
  const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
  const n = Number(normalized)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null
}

export const dateTime = (iso: string | Date) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })

/** "2026-12-10" → "10/12/2026" (sem passar por fuso, para o dia nunca "andar"). */
export const dateOnly = (ymd: string) => ymd.split('-').reverse().join('/')

export function timeAgo(iso: string | Date): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'agora há pouco'
  if (s < 3600) return `há ${Math.floor(s / 60)} min`
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`
  if (s < 86400 * 7) return `há ${Math.floor(s / 86400)} d`
  return dateTime(iso)
}

export const nextMonth = () => {
  const d = new Date()
  d.setMonth(d.getMonth() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Endereço público de uma empresa, derivado do endereço atual do painel (painel.dominio → slug.dominio). */
/**
 * Endereço de uma empresa a partir do endereço do painel da UPVO: troca o "painel." pelo apelido da empresa
 * (painel.up-vo.com → terrasse.up-vo.com). Quem abre o painel em "localhost:5173" (sem nada antes do ponto) fica com
 * "terrasse.localhost:5173": o Chrome já resolve qualquer *.localhost para o próprio computador.
 */
export const tenantHost = (slug: string) => {
  const rest = location.host.includes('.') ? location.host.split('.').slice(1).join('.') : location.host
  return `${slug}.${rest}`
}
export const tenantUrl = (slug: string) => `${location.protocol}//${tenantHost(slug)}`

export const slugify = (name: string) =>
  name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '')

/** 1536000 → "1,5 MB". Usa a unidade que cabe melhor. */
export function bytesLabel(n: number): string {
  const f = (v: number, u: string) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${u}`
  if (n < 1024 * 1024) return f(n / 1024, 'KB')
  if (n < 1024 ** 3) return f(n / 1024 ** 2, 'MB')
  return f(n / 1024 ** 3, 'GB')
}
