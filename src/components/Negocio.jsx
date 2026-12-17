/**
 * Piezas comunes para mostrar un negocio con la taxonomía oficial:
 * logo (o el ícono de su subcategoría), nombre de la subcategoría e insignia DEMO.
 */
import { useApp } from '../context/AppContext.jsx'
import { subDe, subsDe } from '../lib/negocio.js'
import { CategoryIcon } from './CategoryIcon.jsx'
import { cx } from './ui.jsx'

const TONOS = {
  maiz: 'bg-maiz-50 text-maiz-700 ring-maiz-100',
  violeta: 'bg-violet-50 text-violet-700 ring-violet-100',
  ambar: 'bg-amber-50 text-amber-700 ring-amber-100',
  piedra: 'bg-stone-100 text-stone-600 ring-stone-200',
}

export function LogoNegocio({ comercio, tamano = 'h-12 w-12', tono = 'maiz', className }) {
  const { taxonomia } = useApp()
  if (comercio?.logo_url) return <img src={comercio.logo_url} alt="" className={cx(tamano, 'shrink-0 rounded-2xl object-cover ring-1 ring-stone-200', className)} />
  return (
    <div className={cx(tamano, 'flex shrink-0 items-center justify-center rounded-2xl ring-1', TONOS[tono] ?? TONOS.maiz, className)}>
      <CategoryIcon name={subDe(taxonomia, comercio)?.icono ?? 'store'} className="h-6 w-6" />
    </div>
  )
}

/** "Tienda · Agua purificada · Recargas" (la principal primero) */
export function useNombreRubro(comercio, { todas = false } = {}) {
  const { taxonomia } = useApp()
  if (!todas) return subDe(taxonomia, comercio)?.nombre ?? ''
  return subsDe(taxonomia, comercio).map((s) => taxonomia.subPorSlug[s]?.nombre).filter(Boolean).join(' · ')
}

export function NombreRubro({ comercio, todas = false }) {
  return useNombreRubro(comercio, { todas })
}
