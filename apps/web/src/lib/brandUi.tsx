/**
 * Peças visuais da MARCA da empresa (logo, banner, cor, prévia do cardápio), usadas no painel da UPVO (tela Identidade)
 * e no assistente de primeiros passos da empresa. Só desenho: nada aqui fala com a API.
 *
 * As cores vêm de um preset (catálogo único da API, em shared/identity.ts): `main` é a cor viva, `deep` é a escura
 * (a única usada em TEXTO sobre fundo claro: tem contraste ≥ 4,5) e `soft` é o fundo suave.
 */
import { brl, tenantUrl } from './format'
import type { BrandPreset, NicheInfo } from './types'

const FALLBACK: BrandPreset = { id: 'laranja', label: 'Laranja', main: '#F08A24', deep: '#B05409', soft: '#FDF1E5' }

/** O preset pelo id; id desconhecido (ou lista ainda não carregada) cai no primeiro/padrão, nunca quebra a tela. */
export const presetOf = (presets: BrandPreset[] | undefined, id: string | null | undefined): BrandPreset =>
  presets?.find((p) => p.id === id) ?? presets?.[0] ?? FALLBACK

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/** Logo da empresa: a imagem enviada ou, sem ela, a inicial do nome sobre a cor escura da marca. */
/** Endereço do logo de uma empresa da lista (o arquivo é servido pelo endereço da própria empresa). */
export const logoSrc = (c: { slug: string; logoPath: string | null }) => (c.logoPath ? `${tenantUrl(c.slug)}${c.logoPath}` : null)

export function LogoMark({ name, preset, src, size = 44, className }: { name: string; preset: BrandPreset; src?: string | null; size?: number; className?: string }) {
  const radius = Math.round(size * 0.3)
  if (src) {
    return <img src={src} alt={`Logo de ${name}`} width={size} height={size} className={cx('shrink-0 bg-white object-cover', className)} style={{ width: size, height: size, borderRadius: radius }} />
  }
  return (
    <div
      aria-hidden className={cx('grid shrink-0 place-items-center font-bold text-white', className)}
      style={{ width: size, height: size, borderRadius: radius, background: preset.deep, fontSize: Math.round(size * 0.42), letterSpacing: '-0.02em' }}
    >
      {(name.trim().charAt(0) || '?').toUpperCase()}
    </div>
  )
}

/** Faixa do topo do cardápio: a imagem enviada ou um degradê da cor da marca. */
export function BannerBlock({ preset, src, height = 110, radius = 0, className }: { preset: BrandPreset; src?: string | null; height?: number; radius?: number; className?: string }) {
  return src ? (
    <img src={src} alt="" className={cx('w-full object-cover', className)} style={{ height, borderRadius: radius }} />
  ) : (
    <div aria-hidden className={cx('w-full', className)} style={{ height, borderRadius: radius, background: `linear-gradient(135deg, ${preset.main}, ${preset.deep})` }} />
  )
}

/** Bolinha de cor (metade viva, metade escura): mostra o preset sem precisar de texto. */
export const Swatch = ({ preset, size = 28 }: { preset: BrandPreset; size?: number }) => (
  <span
    aria-hidden className="shrink-0 rounded-full"
    style={{ width: size, height: size, background: `linear-gradient(135deg, ${preset.main} 50%, ${preset.deep} 50%)`, boxShadow: '0 0 0 2px #fff, 0 0 0 3px rgba(23,21,31,.14)' }}
  />
)

/** Prévia compacta (para celular, onde o aparelho inteiro não cabe ao lado): faixa, logo, nome, categorias e o botão na cor escolhida. */
export function MiniPreview({ name, preset, niche, logoSrc, bannerSrc, className }: { name: string; preset: BrandPreset; niche: NicheInfo | null; logoSrc?: string | null; bannerSrc?: string | null; className?: string }) {
  const cats = (niche?.categories ?? ['Categoria 1', 'Categoria 2']).slice(0, 2)
  return (
    <div role="img" aria-label={`Prévia do cardápio de ${name || 'sua empresa'} na cor ${preset.label}`} className={cx('overflow-hidden rounded-2xl bg-white shadow-[0_8px_24px_rgba(23,21,31,.14)]', className)}>
      <BannerBlock preset={preset} src={bannerSrc} height={40} />
      <div className="flex items-center gap-3 px-3 pb-3">
        <LogoMark name={name || '?'} preset={preset} src={logoSrc} size={46} className="-mt-5 border-[3px] border-white" />
        <div className="min-w-0 flex-1 pt-1.5 leading-tight">
          <p className="truncate text-[15px] font-bold text-ink">{name || 'Nome da sua empresa'}</p>
          <div className="mt-1 flex gap-1 overflow-hidden">
            {cats.map((c, i) => <span key={c} className="whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold" style={i === 0 ? { background: preset.deep, color: '#fff' } : { background: preset.soft, color: preset.deep }}>{c}</span>)}
          </div>
        </div>
        <span aria-hidden className="shrink-0 rounded-xl px-3 py-2 text-[13px] font-semibold text-white" style={{ background: preset.deep }}>Ver comanda</span>
      </div>
    </div>
  )
}

/**
 * Celular de prévia do cardápio do cliente, com a cor, o logo, o banner e os exemplos do nicho.
 * É uma imagem fiel do ESTILO, não o cardápio de verdade (esse usa os produtos da empresa).
 */
export function MenuPreview({ name, preset, niche, logoSrc, bannerSrc, mesa = 'Mesa 4', className }: {
  name: string; preset: BrandPreset; niche: NicheInfo | null; logoSrc?: string | null; bannerSrc?: string | null; mesa?: string; className?: string
}) {
  const cats = niche?.categories ?? ['Categoria 1', 'Categoria 2', 'Categoria 3']
  const items = niche?.items ?? [{ name: 'Produto de exemplo', priceCents: 1200 }, { name: 'Outro produto', priceCents: 900 }]
  return (
    <div
      role="img" aria-label={`Prévia do cardápio de ${name || 'sua empresa'} na cor ${preset.label}`}
      className={cx('relative mx-auto w-full max-w-[300px] overflow-hidden rounded-[34px] border-[6px] border-ink bg-white shadow-xl', className)}
      style={{ aspectRatio: '9 / 17' }}
    >
      <BannerBlock preset={preset} src={bannerSrc} height={110} />
      <div className="relative px-4">
        <LogoMark name={name || '?'} preset={preset} src={logoSrc} size={60} className="-mt-8 border-4 border-white" />
        <p className="mt-2 truncate text-lg font-bold leading-tight text-ink">{name || 'Nome da sua empresa'}</p>
        <p className="text-sm text-muted">{niche ? `${niche.label} · ` : ''}{mesa}</p>
        <div className="mt-3 flex gap-1.5 overflow-hidden">
          {cats.map((c, i) => (
            <span key={c} className="whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-semibold" style={i === 0 ? { background: preset.deep, color: '#fff' } : { background: preset.soft, color: preset.deep }}>{c}</span>
          ))}
        </div>
        <ul className="mt-3 space-y-2.5">
          {items.map((it) => (
            <li key={it.name} className="flex items-center gap-3">
              <span aria-hidden className="size-12 shrink-0 rounded-xl" style={{ background: preset.soft }} />
              <span className="min-w-0 flex-1 leading-tight"><span className="block truncate text-[15px] font-semibold text-ink">{it.name}</span><span className="text-sm text-muted">{brl(it.priceCents)}</span></span>
              <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full text-xl font-semibold leading-none text-white" style={{ background: preset.deep }}>+</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="absolute inset-x-3 bottom-3 rounded-2xl py-3 text-center text-[15px] font-semibold text-white" style={{ background: preset.deep }}>Ver minha comanda</div>
    </div>
  )
}
