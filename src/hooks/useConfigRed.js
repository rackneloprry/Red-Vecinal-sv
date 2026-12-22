/**
 * Interruptores globales de la red (tabla config_red), en vivo.
 *   const { anunciantesActivos } = useConfigRed()
 */
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from './useConsulta.js'

export function useConfigRed() {
  const r = useConsulta(() => q(supabase.from('config_red').select('clave, valor')), [], { tablas: [{ tabla: 'config_red' }] })
  const valor = (clave) => r.data?.find((x) => x.clave === clave)?.valor
  const wa = valor('soporte_whatsapp')
  return {
    anunciantesActivos: valor('anunciantes_activos') === true, soporteWhatsapp: typeof wa === 'string' && wa ? wa : null,
    resenasActivas: valor('resenas_activas') === true, resenasPublicas: valor('resenas_publicas') === true, resenasParaComercios: valor('resenas_para_comercios') === true,
    anticipoMaxPct: typeof valor('anticipo_max_pct') === 'number' ? valor('anticipo_max_pct') : 30,
    anticipoMaxMonto: typeof valor('anticipo_max_monto') === 'number' ? valor('anticipo_max_monto') : 50,
    minutosCambio: typeof valor('minutos_cambio_cliente') === 'number' ? valor('minutos_cambio_cliente') : 10,
    cargando: r.cargando, recargar: r.recargar,
  }
}
