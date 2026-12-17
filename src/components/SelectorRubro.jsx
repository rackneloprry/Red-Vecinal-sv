/**
 * Elegir el rubro de un negocio con la taxonomía oficial:
 * 1) categoría (con ícono), 2) subcategoría principal y, si se quiere, otras que
 * también ofrece (ej. Tienda + Agua purificada + Recargas).
 */
import { useState } from 'react'
import { Check } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { CategoryIcon } from './CategoryIcon.jsx'
import { cx } from './ui.jsx'

// Los vendedores ambulantes y la venta de garaje tienen su propio registro
const PESTANAS_NEGOCIO = ['comida_diario', 'barrio_servicios']

export default function SelectorRubro({ principal, extras = [], onCambio, conExtras = true }) {
  const { taxonomia } = useApp()
  const cats = taxonomia.categorias.filter((c) => PESTANAS_NEGOCIO.includes(c.pestana_app))
  const actual = taxonomia.subPorSlug[principal]
  const [catId, setCatId] = useState(actual?.categoria_id ?? null)
  const subs = taxonomia.subcategorias.filter((s) => s.categoria_id === catId)

  const tocar = (slug) => {
    if (!principal || !taxonomia.subPorSlug[principal] || taxonomia.subPorSlug[principal].categoria_id !== catId) { onCambio({ principal: slug, extras: [] }); return }
    if (slug === principal) return
    if (!conExtras) { onCambio({ principal: slug, extras: [] }); return }
    onCambio({ principal, extras: extras.includes(slug) ? extras.filter((x) => x !== slug) : [...extras, slug] })
  }

  return (
    <div className="space-y-3">
      <div>
        <span className="mb-1.5 block text-sm font-semibold text-stone-700">¿Qué tipo de negocio es?</span>
        <div className="grid grid-cols-3 gap-2">
          {cats.map((c) => (
            <button key={c.id} type="button" onClick={() => { setCatId(c.id); if (actual?.categoria_id !== c.id) onCambio({ principal: null, extras: [] }) }}
              className={cx('flex flex-col items-center gap-1 rounded-xl border-2 px-1 py-2 text-center text-[11px] font-semibold leading-tight',
                catId === c.id ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 text-stone-700')}>
              <CategoryIcon name={c.icono} className="h-5 w-5" />{c.nombre}
            </button>
          ))}
        </div>
      </div>
      {catId && (
        <div>
          <span className="mb-1.5 block text-sm font-semibold text-stone-700">
            {principal && conExtras ? '¿Qué más ofrecés? (opcional)' : 'Elegí el que mejor lo describe'}
          </span>
          <div className="flex flex-wrap gap-2">
            {subs.map((s) => {
              const esPrincipal = s.slug === principal
              const esExtra = extras.includes(s.slug)
              return (
                <button key={s.id} type="button" onClick={() => tocar(s.slug)}
                  className={cx('inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold ring-1',
                    esPrincipal ? 'bg-vecinal-700 text-white ring-vecinal-700' : esExtra ? 'bg-vecinal-50 text-vecinal-900 ring-vecinal-400' : 'bg-white text-stone-700 ring-stone-300')}>
                  {esExtra ? <Check className="h-4 w-4" /> : <CategoryIcon name={s.icono} className="h-4 w-4" />}{s.nombre}
                  {esPrincipal && <span className="rounded bg-white/20 px-1 text-[10px]">principal</span>}
                </button>
              )
            })}
          </div>
          {principal && conExtras && <p className="mt-1.5 text-xs text-stone-500">El primero que elegiste es el principal. Tocá otros si también los ofrecés.</p>}
        </div>
      )}
    </div>
  )
}

/** Guarda las subcategorías extra de un negocio (la principal la pone el servidor). */
export async function guardarExtras(supabase, taxonomia, comercioId, extras) {
  const ids = extras.map((s) => taxonomia.subPorSlug[s]?.id).filter(Boolean)
  if (!ids.length) return
  await supabase.from('comercio_subcategorias').upsert(ids.map((subcategoria_id) => ({ comercio_id: comercioId, subcategoria_id })), { onConflict: 'comercio_id,subcategoria_id', ignoreDuplicates: true })
}
