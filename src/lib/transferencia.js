/**
 * Datos bancarios de un negocio: no van en el catálogo. Se piden de uno en uno, con sesión,
 * al elegir "transferencia" (o el dueño en sus Ajustes).
 */
import { supabase, q } from './supabase.js'

export async function datosDeTransferencia(comercioId) {
  const { data, error } = await supabase.rpc('datos_transferencia_de', { p_comercio: comercioId })
  if (!error) return data ?? ''
  if (error.code !== 'PGRST202') throw new Error('No se pudieron cargar los datos de la cuenta')
  // Antes de la migración 053 todavía están en el negocio
  return (await q(supabase.from('comercios').select('datos_transferencia').eq('id', comercioId).maybeSingle()))?.datos_transferencia ?? ''
}
