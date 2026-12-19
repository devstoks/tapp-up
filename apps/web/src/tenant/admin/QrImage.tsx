import QRCode from 'qrcode'
import { useEffect, useState } from 'react'

/** O QR como imagem PNG (para baixar), grande e com margem de silêncio. */
export const qrPng = (value: string, width = 1024) => QRCode.toDataURL(value, { margin: 2, width, errorCorrectionLevel: 'M', color: { dark: '#2a1b14', light: '#ffffff' } })

/** QR code desenhado no próprio navegador (nada de enviar o endereço a um site de terceiros). */
export default function QrImage({ value, size = 160, label }: { value: string; size?: number; label: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    QRCode.toDataURL(value, { margin: 1, width: size * 3, errorCorrectionLevel: 'M', color: { dark: '#2a1b14', light: '#ffffff' } })
      .then((u) => alive && setSrc(u))
      .catch(() => alive && setSrc(null))
    return () => { alive = false }
  }, [value, size])
  return src ? <img src={src} alt={label} width={size} height={size} className="rounded-lg bg-white" /> : <div style={{ width: size, height: size }} className="animate-pulse rounded-lg bg-soft" aria-hidden />
}
