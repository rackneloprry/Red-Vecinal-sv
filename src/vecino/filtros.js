/**
 * Filtros por subcategoría alimentados desde la taxonomía de Supabase.
 * Solo se muestran las subcategorías que tienen al menos un negocio en la lista
 * (así no hay una cascada de 71 botones vacíos).
 */
import { useMemo } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { subsDe } from '../lib/negocio.js'

export function useFiltrosTaxonomia(comercios, pestanas) {
  const { taxonomia } = useApp()
  return useMemo(() => {
    const presentes = new Set()
    for (const c of comercios ?? []) for (const s of subsDe(taxonomia, c)) presentes.add(s)
    const opciones = taxonomia.subcategorias
      .filter((s) => presentes.has(s.slug) && pestanas.includes(s.categoria?.pestana_app))
      .sort((a, b) => (a.categoria?.orden ?? 0) - (b.categoria?.orden ?? 0) || a.orden - b.orden)
      .map((s) => ({ id: s.slug, nombre: s.nombre, iconoNombre: s.icono }))
    const coincide = (c, sub) => sub === 'todos' || subsDe(taxonomia, c).includes(sub)
    return { opciones: [{ id: 'todos', nombre: 'Todo' }, ...opciones], coincide }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comercios, taxonomia, pestanas.join()])
}
