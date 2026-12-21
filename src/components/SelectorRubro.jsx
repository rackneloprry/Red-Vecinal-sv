/**
 * Elegir el rubro de un negocio, pensado para quien no conoce nuestras categorías:
 * 1) "¿Qué vendés u ofrecés?" con sus palabras ("peluches") → le sugerimos las que coinciden;
 * 2) si ninguna le queda, "Ninguna me queda": se guarda como "Vendo otros productos" u
 *    "Ofrezco otro servicio" con lo que escribió (rubro_texto), y eso es lo que se muestra;
 * 3) "Ver todas las categorías" abre la lista completa (categoría → subcategoría).
 * Después puede marcar otras cosas que también ofrece (ej. Tienda + Agua + Recargas).
 * onCambio recibe { principal, extras, texto } (texto solo para "otro").
 */
import { useMemo, useState } from 'react'
import { Check, Search, ChevronRight, ChevronDown, Package, Hand } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { CategoryIcon } from './CategoryIcon.jsx'
import { cx } from './ui.jsx'
import { sugerirRubros, capitalizar } from '../lib/rubros.js'

// Los vendedores ambulantes y la venta de garaje tienen su propio registro
const PESTANAS_NEGOCIO = ['comida_diario', 'barrio_servicios']
const OTROS = ['otros-productos', 'otros-servicios']

export default function SelectorRubro({ principal, extras = [], texto: textoInicial = '', onCambio, conExtras = true }) {
  const { taxonomia } = useApp()
  const [texto, setTexto] = useState(textoInicial)
  const [verTodas, setVerTodas] = useState(false)
  const [ninguna, setNinguna] = useState(false)
  const actual = taxonomia.subPorSlug[principal]
  const sugerencias = useMemo(() => sugerirRubros(texto, taxonomia.subcategorias, PESTANAS_NEGOCIO), [texto, taxonomia.subcategorias])
  const elegir = (slug, t = '') => { onCambio({ principal: slug, extras: [], texto: t }); setNinguna(false); setVerTodas(false) }

  // Ya eligió: se muestra lo elegido y, si quiere, qué más ofrece
  if (actual) {
    const esOtro = OTROS.includes(principal)
    const mismas = taxonomia.subcategorias.filter((s) => s.categoria_id === actual.categoria_id && s.slug !== principal)
    return (
      <div className="space-y-3">
        <span className="block text-sm font-semibold text-stone-700">¿Qué vendés u ofrecés?</span>
        <div className="flex items-center gap-3 rounded-2xl bg-vecinal-50 px-3.5 py-3 ring-1 ring-vecinal-200">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-vecinal-700"><CategoryIcon name={actual.icono} className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-extrabold leading-tight text-stone-900">{esOtro ? capitalizar(textoInicial) : actual.nombre}</span>
            <span className="block text-sm text-stone-600">{esOtro ? (principal === 'otros-productos' ? 'Productos' : 'Servicio') : actual.categoria?.nombre}</span>
          </span>
          <button type="button" onClick={() => onCambio({ principal: null, extras: [], texto: '' })} className="text-sm font-bold text-vecinal-700 underline">Cambiar</button>
        </div>
        {conExtras && !esOtro && mismas.length > 0 && (
          <div>
            <span className="mb-1.5 block text-sm font-semibold text-stone-700">¿También ofrecés algo de esto? (opcional)</span>
            <div className="flex flex-wrap gap-2">
              {mismas.map((s) => {
                const marcado = extras.includes(s.slug)
                return (
                  <button key={s.id} type="button" onClick={() => onCambio({ principal, texto: textoInicial, extras: marcado ? extras.filter((x) => x !== s.slug) : [...extras, s.slug] })}
                    className={cx('inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-semibold ring-1', marcado ? 'bg-vecinal-50 text-vecinal-900 ring-vecinal-400' : 'bg-white text-stone-700 ring-stone-300')}>
                    {marcado ? <Check className="h-4 w-4" /> : <CategoryIcon name={s.icono} className="h-4 w-4" />}{s.nombre}
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
    )
  }

  const t = texto.trim()
  return (
    <div className="space-y-2.5">
      <label className="block">
        <span className="mb-1 block text-sm font-semibold text-stone-700">¿Qué vendés u ofrecés?</span>
        <span className="mb-1.5 block text-sm text-stone-500">Escribilo con tus palabras y te mostramos dónde va.</span>
        <span className="flex items-center gap-2 rounded-xl border border-stone-300 bg-white px-3 focus-within:border-vecinal-600 focus-within:ring-2 focus-within:ring-vecinal-100">
          <Search className="h-5 w-5 shrink-0 text-stone-400" />
          <input value={texto} onChange={(e) => { setTexto(e.target.value); setNinguna(false) }} maxLength={60} aria-label="Qué vendés u ofrecés"
            className="h-12 min-w-0 flex-1 border-0 bg-transparent text-base outline-none" />
        </span>
      </label>

      {t.length >= 3 && !ninguna && (
        <div className="space-y-2">
          {sugerencias.length > 0 && <p className="text-sm font-bold text-stone-600">¿Es alguno de estos?</p>}
          {sugerencias.map((s) => (
            <button key={s.id} type="button" onClick={() => elegir(s.slug)} className="flex w-full items-center gap-3 rounded-2xl bg-white px-3.5 py-2.5 text-left ring-1 ring-stone-200 active:bg-vecinal-50">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-vecinal-50 text-vecinal-700"><CategoryIcon name={s.icono} className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1"><span className="block text-base font-extrabold leading-tight">{s.nombre}</span><span className="block text-sm text-stone-500">{s.categoria?.nombre}</span></span>
              <ChevronRight className="h-5 w-5 text-stone-400" />
            </button>
          ))}
          <button type="button" onClick={() => setNinguna(true)} className="flex min-h-[52px] w-full items-center justify-center rounded-2xl border-2 border-dashed border-stone-300 px-3 text-center text-base font-bold text-stone-700">
            {sugerencias.length ? 'Ninguno me queda' : 'Seguir'}: dejarlo como «{capitalizar(t)}»
          </button>
        </div>
      )}

      {t.length >= 3 && ninguna && (
        <div className="space-y-2 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
          <p className="text-base font-bold">«{capitalizar(t)}» es…</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => elegir('otros-productos', capitalizar(t))} className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl bg-white text-base font-extrabold ring-1 ring-stone-300 active:bg-vecinal-50"><Package className="h-5 w-5 text-vecinal-700" /> Algo que vendo</button>
            <button type="button" onClick={() => elegir('otros-servicios', capitalizar(t))} className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl bg-white text-base font-extrabold ring-1 ring-stone-300 active:bg-vecinal-50"><Hand className="h-5 w-5 text-vecinal-700" /> Un servicio que hago</button>
          </div>
          <p className="text-xs text-stone-500">Así aparece tu negocio. Si después encontramos una categoría mejor, te la acomodamos.</p>
        </div>
      )}

      <button type="button" onClick={() => setVerTodas((v) => !v)} className="flex items-center gap-1 text-sm font-bold text-vecinal-700">
        {verTodas ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />} Ver todas las categorías
      </button>
      {verTodas && <ListaCompleta taxonomia={taxonomia} onElegir={(slug) => elegir(slug)} />}
    </div>
  )
}

function ListaCompleta({ taxonomia, onElegir }) {
  const cats = taxonomia.categorias.filter((c) => PESTANAS_NEGOCIO.includes(c.pestana_app) && c.slug !== 'otros')
  const [catId, setCatId] = useState(null)
  const subs = taxonomia.subcategorias.filter((s) => s.categoria_id === catId)
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {cats.map((c) => (
          <button key={c.id} type="button" onClick={() => setCatId(c.id)}
            className={cx('flex flex-col items-center gap-1 rounded-xl border-2 px-1 py-2 text-center text-[11px] font-semibold leading-tight',
              catId === c.id ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 text-stone-700')}>
            <CategoryIcon name={c.icono} className="h-5 w-5" />{c.nombre}
          </button>
        ))}
      </div>
      {catId && (
        <div className="flex flex-wrap gap-2">
          {subs.map((s) => (
            <button key={s.id} type="button" onClick={() => onElegir(s.slug)} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-2 text-sm font-semibold text-stone-700 ring-1 ring-stone-300">
              <CategoryIcon name={s.icono} className="h-4 w-4" />{s.nombre}
            </button>
          ))}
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
