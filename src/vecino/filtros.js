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
    // 'cat:alquileres' = todo lo de esa categoría
    const coincide = (c, sub) => sub === 'todos' || (sub?.startsWith('cat:')
      ? subsDe(taxonomia, c).some((s) => taxonomia.subPorSlug[s]?.categoria?.slug === sub.slice(4))
      : subsDe(taxonomia, c).includes(sub))
    const deCategoria = (slug) => [{ id: `cat:${slug}`, nombre: 'Todo' }, ...opciones.filter((o) => taxonomia.subPorSlug[o.id]?.categoria?.slug === slug)]
    return { opciones: [{ id: 'todos', nombre: 'Todo' }, ...opciones], coincide, deCategoria }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comercios, taxonomia, pestanas.join()])
}
