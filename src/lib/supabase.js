/**
 * Cliente único de Supabase. La app no funciona sin VITE_SUPABASE_URL y
 * VITE_SUPABASE_ANON_KEY: en ese caso App muestra la pantalla de configuración.
 */
import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabaseConfigurado = Boolean(url && anonKey)

export const supabase = supabaseConfigurado
  ? createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      realtime: { params: { eventsPerSecond: 10 } },
    })
  : null

/** Ejecuta una consulta de Supabase y lanza un Error legible si falla. */
export async function q(promesa) {
  const { data, error } = await promesa
  if (error) throw new Error(mensajeError(error))
  return data
}

/** Llama una función RPC. */
export function rpc(nombre, args) {
  return q(supabase.rpc(nombre, args))
}

export function mensajeError(error) {
  const m = error?.message ?? String(error)
  if (/row-level security/i.test(m)) return 'No tenés permiso para hacer esto.'
  if (/JWT|session/i.test(m)) return 'Tu sesión venció. Volvé a intentar.'
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sin conexión. Revisá tu señal e intentá de nuevo.'
  return m
}
