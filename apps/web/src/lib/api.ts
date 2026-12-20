export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message)
  }
}

/** Sessão caiu (401): a tela volta para o login sem precisar recarregar. */
export const SESSION_EXPIRED = 'session-expired'
/** Entrou com PIN e tentou algo que exige e-mail e senha (equipe, aparelhos, Mercado Pago, exportação): o painel abre o aviso com o atalho. */
export const PASSWORD_REQUIRED = 'password-required'

/** O que a tela precisa saber de uma resposta com erro, além de a chamada falhar (sessão caiu / pede a senha). */
function announce(status: number, data: { code?: string; error?: string } | null) {
  if (status === 401 && data?.code === 'UNAUTHENTICATED') window.dispatchEvent(new Event(SESSION_EXPIRED))
  if (status === 403 && data?.code === 'PASSWORD_LOGIN_REQUIRED') window.dispatchEvent(new CustomEvent(PASSWORD_REQUIRED, { detail: data.error ?? '' }))
}

/**
 * Leituras iguais ao mesmo tempo viram UMA ida ao servidor. No painel da casa, quando chega um aviso ao vivo, várias partes da
 * tela recarregam a mesma lista juntas (os números do menu, a Visão do dia, a Cozinha): todas recebem a mesma resposta.
 * Só leituras (GET) do painel da casa e só enquanto a primeira ainda está a caminho (nada fica guardado depois).
 */
const emCurso = new Map<string, Promise<unknown>>()

/**
 * Listas dos tablets (v31): o servidor manda um ETag e o relógio (`X-Server-Now`). Na vez seguinte perguntamos "mudou?" com esse ETag;
 * se não mudou, o servidor responde 304 sem corpo e reaproveitamos a lista que já temos (só o `now` é trocado pelo novo).
 * Só para respostas que trazem X-Server-Now. O ETag descreve o CONTEÚDO, então nunca entrega lista de outra versão.
 */
const listas = new Map<string, { etag: string; data: Record<string, unknown> }>()
if (typeof window !== 'undefined') window.addEventListener(SESSION_EXPIRED, () => listas.clear())

export function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  if ((opts.method ?? 'GET') !== 'GET' || opts.body !== undefined || !path.startsWith('/tenant/admin/')) return apiNow<T>(path, opts)
  const ja = emCurso.get(path)
  if (ja) return ja as Promise<T>
  const p = apiNow<T>(path, opts).finally(() => emCurso.delete(path))
  emCurso.set(path, p)
  return p
}

async function apiNow<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response
  try {
    const mine = (opts.method ?? 'GET') === 'GET' ? listas.get(path) : undefined
    res = await fetch(`/api${path}`, {
      method: opts.method ?? 'GET',
      credentials: 'same-origin',
      headers: opts.body === undefined ? (mine ? { 'If-None-Match': mine.etag } : undefined) : { 'Content-Type': 'application/json' },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    })
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor. Confira a internet e tente de novo.', 'NETWORK')
  }
  if (res.status === 304) {
    const have = listas.get(path)
    const now = Number(res.headers.get('X-Server-Now'))
    if (have && Number.isFinite(now) && now > 0) return { ...have.data, now } as T
    // Não era para ter vindo 304 sem termos a lista (ex.: limpamos no meio): esquece e busca inteira.
    listas.delete(path)
    return apiNow<T>(path, opts)
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) {
    announce(res.status, data)
    throw new ApiError(res.status, data?.error ?? 'Algo deu errado. Tente de novo.', data?.code)
  }
  const etag = res.headers.get('ETag')
  if ((opts.method ?? 'GET') === 'GET' && etag && res.headers.get('X-Server-Now') && data && typeof data === 'object') listas.set(path, { etag, data: data as Record<string, unknown> })
  return data as T
}

/** Envia um arquivo (a imagem crua, sem multipart) e devolve a resposta JSON. Mesmo tratamento de erro do `api`. */
export async function apiUpload<T = unknown>(path: string, file: Blob, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, { method, credentials: 'same-origin', headers: { 'Content-Type': file.type }, body: file })
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor. Confira a internet e tente de novo.', 'NETWORK')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    announce(res.status, data)
    throw new ApiError(res.status, data?.error ?? 'Não foi possível enviar a foto. Tente de novo.', data?.code)
  }
  return data as T
}

/** Falha em que não dá para saber se o pedido chegou: sem resposta, ou erro da porta de entrada (Nginx/Cloudflare) sem o código da API. */
export function envioIncerto(e: unknown) {
  return e instanceof ApiError && (e.status === 0 || (e.status >= 500 && !e.code) || e.status === 502 || e.status === 503 || e.status === 504)
}

/** Tenta de novo sozinho (até 3 vezes, esperando um pouco mais a cada uma) quando a falha é de conexão. Seguro: a chave do pedido é a mesma. */
export async function enviarComRetentativa<T>(fn: () => Promise<T>, esperas = [1000, 2500, 5000]): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn() } catch (e) {
      if (!envioIncerto(e) || i >= esperas.length) throw e
      await new Promise((r) => setTimeout(r, esperas[i]))
    }
  }
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Algo deu errado.')

/**
 * Baixa um arquivo gerado pela API (ex.: exportação de empresa) e entrega ao navegador como download.
 * Por padrão usa POST (a exportação de empresa fica registrada no log); planilhas de relatório usam GET.
 * Em caso de erro devolve a mesma mensagem amigável da API.
 */
export async function downloadFile(path: string, fallbackName: string, method: 'GET' | 'POST' = 'POST'): Promise<string> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, { method, credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor. Confira a internet e tente de novo.', 'NETWORK')
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    announce(res.status, data)
    throw new ApiError(res.status, data?.error ?? 'Não foi possível gerar o arquivo. Tente de novo.', data?.code)
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return name
}
