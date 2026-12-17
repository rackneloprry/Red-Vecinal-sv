/**
 * Interruptores globales de la red (tabla config_red), en vivo.
 *   const { anunciantesActivos } = useConfigRed()
 */
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from './useConsulta.js'

export function useConfigRed() {
  const r = useConsulta(() => q(supabase.from('config_red').select('clave, valor')), [], { tablas: [{ tabla: 'config_red' }] })
  const valor = (clave) => r.data?.find((x) => x.clave === clave)?.valor
  return { anunciantesActivos: valor('anunciantes_activos') === true, cargando: r.cargando, recargar: r.recargar }
}
