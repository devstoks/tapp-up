import { useEffect, useState } from 'react'

export type KeyboardViewport = { top: number; height: number } | null

/**
 * Detecta o teclado virtual do celular (pela área realmente visível, `visualViewport`). Enquanto o teclado está aberto devolve
 * o topo e a altura da área visível, para a tela se encaixar ali e o botão ficar logo acima do teclado. Sem teclado: null.
 */
export function useKeyboardViewport(): KeyboardViewport {
  const [vp, setVp] = useState<KeyboardViewport>(null)

  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => {
      // teclado aberto = a área visível ficou bem menor que a janela (a barra do navegador sozinha não passa de ~100px)
      const covered = window.innerHeight - vv.height - vv.offsetTop
      const open = covered > 120 || window.innerHeight - vv.height > 150
      setVp((prev) => {
        if (!open) return prev === null ? prev : null
        const next = { top: Math.round(vv.offsetTop), height: Math.round(vv.height) }
        return prev && prev.top === next.top && prev.height === next.height ? prev : next
      })
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update) }
  }, [])

  return vp
}
