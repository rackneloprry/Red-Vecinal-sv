/**
 * Piezas comunes para mostrar un negocio con la taxonomía oficial:
 * logo (o el ícono de su subcategoría), nombre de la subcategoría e insignia DEMO.
 */
import { Heart, Repeat, ChevronRight } from 'lucide-react'
import { Valoracion } from './Valoracion.jsx'
import { useApp } from '../context/AppContext.jsx'
import { subDe, subsDe, nombreRubro } from '../lib/negocio.js'
import { CategoryIcon } from './CategoryIcon.jsx'
import { cx } from './ui.jsx'
import { FotoAmpliable } from './VisorFoto.jsx'

const TONOS = {
  maiz: 'bg-maiz-50 text-maiz-700 ring-maiz-100',
  violeta: 'bg-violet-50 text-violet-700 ring-violet-100',
  ambar: 'bg-amber-50 text-amber-700 ring-amber-100',
  piedra: 'bg-stone-100 text-stone-600 ring-stone-200',
}

/** ampliable: al tocar el logo se ve la foto en tamaño real (no usar dentro de otro botón). */
export function LogoNegocio({ comercio, tamano = 'h-12 w-12', tono = 'maiz', className, ampliable = false }) {
  const { taxonomia } = useApp()
  if (comercio?.logo_url && ampliable) return <FotoAmpliable src={comercio.logo_url} titulo={comercio.nombre} lupa className={cx(tamano, 'rounded-2xl ring-1 ring-stone-200', className)} />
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
  if (!todas) return nombreRubro(taxonomia, comercio)
  return subsDe(taxonomia, comercio).map((s, i) => (i === 0 ? nombreRubro(taxonomia, comercio) : taxonomia.subPorSlug[s]?.nombre)).filter(Boolean).join(' · ')
}

export function NombreRubro({ comercio, todas = false }) {
  return useNombreRubro(comercio, { todas })
}

/** Corazón para marcar un negocio como favorito (va primero en las listas). */
export function BotonFavorito({ comercio, className }) {
  const { esFavorito, alternarFavorito, avisar } = useApp()
  const fav = esFavorito(comercio.id)
  return (
    <button type="button" aria-pressed={fav} aria-label={fav ? 'Quitar de favoritos' : 'Marcar como favorito'}
      onClick={(e) => { e.stopPropagation(); alternarFavorito(comercio.id); avisar(fav ? 'Quitado de favoritos' : `${comercio.nombre} va primero en tus listas`) }}
      className={cx('-m-1 shrink-0 rounded-full p-2', fav ? 'text-rose-600' : 'text-stone-300 hover:text-stone-500', className)}>
      <Heart className={cx('h-5 w-5', fav && 'fill-rose-600')} />
    </button>
  )
}

/** Etiqueta "Tu favorito" / "Le compraste 4 veces" (nada si no aplica). */
export function EtiquetaMio({ comercio }) {
  const { infoNegocio } = useApp()
  const i = infoNegocio(comercio)
  if (!i.favorito && !i.veces) return null
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-inset ring-rose-200">
      {i.favorito ? <><Heart className="h-3 w-3 fill-rose-600" /> Tu favorito</> : <><Repeat className="h-3 w-3" /> Le compraste {i.veces === 1 ? '1 vez' : `${i.veces} veces`}</>}
    </span>
  )
}

/** El negocio todavía no publicó productos ni servicios: se dice claro y se puede preguntar directo. */
export function SinPublicar({ comercio }) {
  const tel = comercio?.telefono_contacto || comercio?.telefono || ''
  const digitos = String(tel).replace(/\D/g, '')
  const wa = digitos ? `https://wa.me/${digitos.length === 8 ? `503${digitos}` : digitos}?text=${encodeURIComponent(`Hola, lo vi en Red Vecinal. ¿Qué tiene disponible y a qué precio?`)}` : null
  return (
    <div className="mt-3 rounded-xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-200">
      <p className="text-base font-bold">Todavía no publicó lo que ofrece</p>
      <p className="mt-0.5 text-sm">Es un negocio nuevo en la Red. {wa ? 'Mientras tanto, podés preguntarle directo.' : 'Pronto vas a ver aquí sus productos y precios.'}</p>
      {wa && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <a href={wa} target="_blank" rel="noreferrer" className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#25D366] text-base font-bold text-white">WhatsApp</a>
          <a href={`tel:${digitos}`} className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-white text-base font-bold text-vecinal-800 ring-1 ring-vecinal-300">Llamar</a>
        </div>
      )}
    </div>
  )
}

/** "★ 4.5 (12) · Horario, reseñas y contacto ›": abre el perfil del negocio. */
export function BotonPerfil({ comercio, className }) {
  const { abrirPerfil, resenasActivas } = useApp()
  const conResenas = resenasActivas && comercio.num_resenas > 0
  return (
    <button type="button" onClick={() => abrirPerfil(comercio.id)} className={cx('mt-1 inline-flex min-h-[36px] items-center gap-1.5 text-sm font-bold text-vecinal-700', className)}>
      <Valoracion comercio={comercio} /> <span className="underline underline-offset-2">{conResenas ? 'Reseñas, horario y contacto' : 'Ver perfil, horario y contacto'}</span><ChevronRight className="h-4 w-4" />
    </button>
  )
}
