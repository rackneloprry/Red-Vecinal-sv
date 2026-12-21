/**
 * Regla "Consumo Local Primero":
 * 1) por defecto solo su vecindario (y las que están a menos de 1.5 km, mismo envío de $0.35);
 * 2) si no hay resultados (o activa "Ver vecindarios cercanos"), se agregan los vecindarios
 *    aledañas o a menos de 4 km, ordenadas misma zona (1ª y 2ª Etapa juntas) → otro vecindario, y etiquetadas.
 */
import { useMemo } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { normalizar } from '../lib/formato.js'
import { metrosColonias, MAX_METROS_CERCA } from '../lib/negocio.js'

const ORDEN = { local: 0, inter: 1 }

export function useProximidad(items, { busqueda = '', textoDe, coloniasDe, coincide }) {
  const { zona: ubicacion, verVecinas, anillo, coloniaPorId } = useApp()
  return useMemo(() => {
    const mia = coloniaPorId[ubicacion?.colonia_id]
    const q = normalizar(busqueda.trim())
    const conAnillo = []
    for (const it of items ?? []) {
      if (q && !normalizar(textoDe(it)).includes(q) && !(coincide && coincide(it, busqueda))) continue
      const ids = coloniasDe ? coloniasDe(it) : [it.colonia_id]
      let mejor = null
      let colMejor = null
      for (const id of ids) {
        const a = anillo(id)
        if (!a) continue
        // Solo colonias realmente colindantes participan en el respaldo
        if (a === 'inter' && mia && !(mia.vecinas ?? []).includes(id) && !((metrosColonias(mia, coloniaPorId[id]) ?? Infinity) <= MAX_METROS_CERCA)) continue
        if (mejor === null || ORDEN[a] < ORDEN[mejor]) { mejor = a; colMejor = id }
      }
      if (mejor) conAnillo.push({ ...it, anillo: mejor, colonia_anillo: colMejor })
    }
    const ordenar = (arr) => [...arr].sort((a, b) => ORDEN[a.anillo] - ORDEN[b.anillo])
    const locales = conAnillo.filter((i) => i.anillo === 'local')
    if (verVecinas) return { items: ordenar(conAnillo), respaldo: false }
    if (locales.length) return { items: locales, respaldo: false }
    const otras = ordenar(conAnillo)
    return { items: otras, respaldo: otras.length > 0 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, busqueda, ubicacion?.colonia_id, verVecinas, coloniaPorId])
}
