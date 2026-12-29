/**
 * ¿Este invitado ya hizo algo que valga la pena conservar? Si no, se entra directo con Google.
 * Intentar unir una sesión vacía con un Google que ya tiene cuenta fallaba y pedía el correo dos veces.
 */
import { supabase } from './supabase.js'

const SUYO = [['pedidos', 'cliente_id'], ['citas', 'cliente_id'], ['solicitudes_dias', 'cliente_id'], ['trabajos', 'cliente_id'], ['consultas', 'cliente_id'], ['cuentas_fiado', 'cliente_id'],
  ['apartados', 'cliente_id'], ['solicitudes_parada', 'cliente_id'], ['preguntas_tienda', 'cliente_id'], ['mensajes_garaje', 'comprador_id'], ['listas_compra', 'owner_id']]

export async function tieneHistorial(uid) {
  try {
    const r = await Promise.all(SUYO.map(([tabla, col]) => supabase.from(tabla).select('id', { count: 'exact', head: true }).eq(col, uid)))
    return r.some((x) => x.error || x.count > 0) // ante la duda, se conserva
  } catch { return true }
}
