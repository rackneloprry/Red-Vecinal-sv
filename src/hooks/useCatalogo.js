import { supabase, q } from '../lib/supabase.js'
import { conFotosDemo } from '../lib/fotosDemo.js'
import { useConsulta } from './useConsulta.js'

/** Catálogo de comercios activos y sus productos, en vivo. */
export function useCatalogo() {
  return useConsulta(async () => {
    const [comercios, productos] = await Promise.all([
      q(supabase.from('comercios').select('*, comercio_subcategorias(subcategoria_id)').eq('estado_aprobacion', 'activo').order('nombre')),
      q(supabase.from('productos_servicios').select('*').eq('activo', true).order('orden').order('nombre')),
    ])
    const porComercio = {}
    for (const p of productos) (porComercio[p.comercio_id] ??= []).push(p)
    return conFotosDemo({ comercios, porComercio })
  }, [], { tablas: [{ tabla: 'comercios' }, { tabla: 'productos_servicios' }], guardarComo: 'catalogo' })
}
