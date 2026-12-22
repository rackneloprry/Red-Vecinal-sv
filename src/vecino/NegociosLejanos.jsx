/**
 * Al buscar un negocio por nombre que está lejos (fuera de tu vecindario y de los cercanos),
 * igual aparece aquí, con su vecindario y a cuántos km queda. Al tocarlo pasás a "Otro
 * lugar" en ese vecindario para verlo completo (con "Mi casa" volvés).
 */
import { useEffect, useMemo } from 'react'
import { MapPin, ChevronRight } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { normalizar } from '../lib/formato.js'
import { puntaje } from '../lib/entender.js'
import { nombreRubro, metrosColonias } from '../lib/negocio.js'
import { LogoNegocio } from '../components/Negocio.jsx'

/**
 * ¿El negocio responde a lo que se busca por nombre? Tolera cómo lo dice la gente:
 * "tienda lidia" → "Tiendita Lidia", "pupuseria" → "Pupusería", "tie da lidia" (mal escrito).
 */
export function coincideNegocio(busqueda, texto, nombre = texto) {
  const q = normalizar(busqueda.trim())
  if (q.length < 2) return false
  const t = normalizar(texto)
  if (t.includes(q)) return true
  if (puntaje(busqueda, nombre) >= 0.75) return true
  const palabras = t.split(/[^a-z0-9ñ]+/).filter(Boolean)
  const buscadas = q.split(/\s+/).filter((w) => w.length >= 3)
  return buscadas.length > 0 && buscadas.every((w) => palabras.some((p) => p.startsWith(w.slice(0, Math.min(w.length, 4)))))
}

export function useNegociosLejanos(busqueda, catalogo, cercanos, categoria = null) {
  const { taxonomia } = useApp()
  return useMemo(() => {
    const q = normalizar(busqueda.trim())
    if (q.length < 3) return []
    const ya = new Set((cercanos ?? []).map((c) => c.id))
    return (catalogo?.comercios ?? [])
      .filter((c) => !ya.has(c.id) && (!categoria || c.categoria === categoria))
      .filter((c) => coincideNegocio(busqueda, [c.nombre, c.descripcion, c.rubro_texto, nombreRubro(taxonomia, c)].join(' '), c.nombre))
      .slice(0, 6)
  }, [busqueda, catalogo, cercanos, categoria, taxonomia])
}

export default function NegociosLejanos({ lejanos, onAbierto }) {
  const { coloniaPorId, cargarColonias, setVisita, zona, taxonomia, avisar } = useApp()
  const ids = lejanos.map((c) => c.colonia_id).filter((id) => id && !coloniaPorId[id])
  useEffect(() => { if (ids.length) cargarColonias(ids).catch(() => {}) }, [ids.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!lejanos.length) return null
  const mia = coloniaPorId[zona?.colonia_id]
  const ir = (c) => {
    const col = coloniaPorId[c.colonia_id]
    const lat = col?.lat ?? c.lat; const lng = col?.lng ?? c.lng
    setVisita({ colonia_id: c.colonia_id, lat: lat != null ? Number(lat) : null, lng: lng != null ? Number(lng) : null, modo: 'explorar' })
    avisar(`Estás viendo ${col?.corto ?? 'otro vecindario'}. Con “Mi casa” volvés al tuyo.`)
    onAbierto?.(c)
  }
  return (
    <div>
      <h2 className="mb-1 px-1 text-xl font-black">En otros vecindarios</h2>
      <p className="mb-2.5 px-1 text-sm text-stone-600">Quedan lejos de tu casa. Podés verlos y preguntarles; para pedir, fijate si llevan hasta allá.</p>
      <div className="space-y-2.5">
        {lejanos.map((c) => {
          const col = coloniaPorId[c.colonia_id]
          const m = metrosColonias(mia, col)
          return (
            <button key={c.id} type="button" onClick={() => ir(c)} className="flex w-full items-center gap-3 rounded-[20px] bg-white p-3.5 text-left ring-1 ring-stone-200 active:scale-[.99]">
              <LogoNegocio comercio={c} tamano="h-14 w-14" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-lg font-black leading-tight text-stone-900">{c.nombre}</span>
                <span className="text-[15px] text-stone-600">{nombreRubro(taxonomia, c)}</span>
                <span className="flex items-center gap-1 text-[15px] font-semibold text-sky-800"><MapPin className="h-4 w-4 shrink-0" />{col?.corto ?? col?.nombre ?? 'Otro vecindario'}{m != null ? ` · a ${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km` : ''}</span>
              </span>
              <ChevronRight className="h-6 w-6 shrink-0 text-stone-400" />
            </button>
          )
        })}
      </div>
    </div>
  )
}
