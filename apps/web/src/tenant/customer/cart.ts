import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Menu, MenuProduct } from '../types'

/** Uma linha do pedido em montagem. Linhas iguais (mesmo produto, mesmas opções, mesma observação) são somadas. */
export type CartLine = { key: string; productId: string; quantity: number; choices: string[]; note: string; /** Para quem é (só quando há 2+ pessoas no celular). */ dinerName?: string }

/** Identificador aleatório. `crypto.randomUUID` só existe em páginas seguras (https/localhost); em http (teste na rede local) usamos o plano B. */
export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  b[6] = (b[6]! & 0x0f) | 0x40
  b[8] = (b[8]! & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export const lineKey = (productId: string, choices: string[], note: string, dinerName = '') => `${productId}|${[...choices].sort().join(',')}|${note.trim()}|${dinerName.trim()}`

/** Preço de UMA unidade: base + opções escolhidas. É só para mostrar; quem manda no preço é o servidor (que confere o total enviado). */
export function unitPrice(p: MenuProduct, choices: string[]): number {
  let total = p.priceCents
  for (const g of p.options) for (const c of g.choices) if (choices.includes(c.id)) total += c.priceDeltaCents
  return total
}

/** Mensagem do que falta escolher (null = tudo certo). */
export function optionsProblem(p: MenuProduct, choices: string[]): string | null {
  for (const g of p.options) {
    const n = g.choices.filter((c) => choices.includes(c.id)).length
    if (n < g.minSelect) return g.minSelect === 1 ? `Escolha uma opção em "${g.name}".` : `Escolha pelo menos ${g.minSelect} em "${g.name}".`
    if (n > g.maxSelect) return `"${g.name}" aceita no máximo ${g.maxSelect}.`
  }
  return null
}

export function productIndex(menu: Menu | null): Map<string, MenuProduct> {
  const m = new Map<string, MenuProduct>()
  for (const c of menu?.categories ?? []) for (const p of c.products) m.set(p.id, p)
  return m
}

/** O pedido em montagem, guardado no aparelho (um recarregar da página não perde o que a pessoa já escolheu). */
export function useCart(storageKey: string, menu: Menu | null) {
  const [lines, setLines] = useState<CartLine[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
      return Array.isArray(raw)
        ? (raw as CartLine[])
            .filter((l) => l && typeof l.productId === 'string' && Number.isInteger(l.quantity) && l.quantity > 0)
            // a chave inclui a pessoa; pedidos guardados por versões antigas ganham a chave nova
            .map((l) => ({ ...l, key: lineKey(l.productId, l.choices ?? [], l.note ?? '', l.dinerName) }))
        : []
    } catch {
      return []
    }
  })
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(lines)) } catch { /* navegação privada: segue sem guardar */ }
  }, [lines, storageKey])

  const products = useMemo(() => productIndex(menu), [menu])

  const add = useCallback((productId: string, quantity: number, choices: string[], note: string, dinerName = '') => {
    const key = lineKey(productId, choices, note, dinerName)
    setLines((l) => {
      const hit = l.find((x) => x.key === key)
      const who = dinerName.trim()
      return hit ? l.map((x) => (x === hit ? { ...x, quantity: Math.min(99, x.quantity + quantity) } : x)) : [...l, { key, productId, quantity, choices, note: note.trim(), ...(who ? { dinerName: who } : {}) }]
    })
  }, [])
  const setQty = useCallback((key: string, quantity: number) => setLines((l) => (quantity <= 0 ? l.filter((x) => x.key !== key) : l.map((x) => (x.key === key ? { ...x, quantity: Math.min(99, quantity) } : x)))), [])
  const clear = useCallback(() => setLines([]), [])
  /** Muda a observação de uma linha. Se ficar igual a outra linha (mesmo produto e opções), as duas viram uma só. */
  const setNote = useCallback((key: string, note: string) => {
    setLines((l) => {
      const me = l.find((x) => x.key === key)
      if (!me) return l
      const clean = note.trim().slice(0, 200)
      const nextKey = lineKey(me.productId, me.choices, clean, me.dinerName)
      const twin = nextKey === key ? undefined : l.find((x) => x.key === nextKey)
      if (twin) return l.filter((x) => x !== me).map((x) => (x === twin ? { ...x, quantity: Math.min(99, x.quantity + me.quantity) } : x))
      return l.map((x) => (x === me ? { ...x, key: nextKey, note: clean } : x))
    })
  }, [])

  const priced = useMemo(
    () => lines.map((l) => { const p = products.get(l.productId); return { line: l, product: p ?? null, unitCents: p ? unitPrice(p, l.choices) : 0 } }),
    [lines, products],
  )
  const totalCents = priced.reduce((s, x) => s + x.unitCents * x.line.quantity, 0)
  const count = lines.reduce((s, l) => s + l.quantity, 0)

  /** Depois de o cardápio mudar: tira do pedido o que não existe mais ou ficou inválido. Devolve os nomes removidos. */
  const reconcile = useCallback((fresh: Menu): string[] => {
    const idx = productIndex(fresh)
    const removed: string[] = []
    setLines((l) => l.filter((x) => {
      const p = idx.get(x.productId)
      const valid = !!p && x.choices.every((id) => p.options.some((g) => g.choices.some((c) => c.id === id))) && optionsProblem(p, x.choices) === null
      if (!valid) removed.push(p?.name ?? 'Item que saiu do cardápio')
      return valid
    }))
    return removed
  }, [])

  // A chave da tentativa de envio (idempotência) vale enquanto o pedido for o mesmo: se a internet cair e a pessoa tocar de novo, o servidor reconhece.
  // Fica guardada no aparelho junto com o carrinho (v30b): se a internet cair no meio do envio e a pessoa recarregar a página, o
  // reenvio ainda usa a mesma chave e o servidor devolve o pedido que já chegou, em vez de mandar outro igual para a cozinha.
  const attemptStore = `${storageKey}:envio`
  const attempt = useRef<{ sig: string; key: string } | null | undefined>(undefined)
  if (attempt.current === undefined) {
    try {
      const raw = JSON.parse(localStorage.getItem(attemptStore) ?? 'null')
      attempt.current = raw && typeof raw.sig === 'string' && typeof raw.key === 'string' ? raw : null
    } catch { attempt.current = null }
  }
  const attemptKey = () => {
    const sig = JSON.stringify(lines.map((l) => [l.key, l.quantity]))
    if (!attempt.current || attempt.current.sig !== sig) {
      attempt.current = { sig, key: uuid() }
      try { localStorage.setItem(attemptStore, JSON.stringify(attempt.current)) } catch { /* navegação privada */ }
    }
    return attempt.current.key
  }
  const resetAttempt = () => {
    attempt.current = null
    try { localStorage.removeItem(attemptStore) } catch { /* navegação privada */ }
  }

  /** Troca para quem é uma linha. Se ficar igual a outra (mesmo produto, opções, observação e pessoa), as duas viram uma só. */
  const setDiner = useCallback((key: string, dinerName: string) => {
    setLines((l) => {
      const me = l.find((x) => x.key === key)
      if (!me) return l
      const who = dinerName.trim()
      const nextKey = lineKey(me.productId, me.choices, me.note, who)
      const twin = nextKey === key ? undefined : l.find((x) => x.key === nextKey)
      if (twin) return l.filter((x) => x !== me).map((x) => (x === twin ? { ...x, quantity: Math.min(99, x.quantity + me.quantity) } : x))
      return l.map((x) => (x === me ? { ...x, key: nextKey, dinerName: who || undefined } : x))
    })
  }, [])

  return { lines, priced, totalCents, count, add, setQty, setNote, setDiner, clear, reconcile, attemptKey, resetAttempt }
}
export type Cart = ReturnType<typeof useCart>
