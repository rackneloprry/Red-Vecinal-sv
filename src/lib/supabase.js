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

/** Supabase entrega como máximo 1,000 filas por consulta: pide las que falten, página por página. */
export async function todas(consulta, tamano = 1000) {
  const filas = []
  for (let desde = 0; ; desde += tamano) {
    const parte = await q(consulta().range(desde, desde + tamano - 1))
    filas.push(...parte)
    if (parte.length < tamano) return filas
  }
}

/** Ejecuta una consulta de Supabase y lanza un Error legible si falla. */
export async function q(promesa) {
  const { data, error } = await promesa
  if (error) throw new Error(mensajeError(error))
  return data
}

// Después de estas acciones se avisa a los demás del pedido (aunque tengan la app cerrada)
const AVISAN = {
  crear_pedido_con_stock: (a, r) => ['pedido', r?.id],
  elegir_traspaso: (a, r) => ['pedido', r?.id],
  actualizar_estado_pedido: (a) => ['pedido', a?.p_pedido],
  enviar_mensaje_pedido: (a, r) => ['mensaje', r?.id],
  comercio_editar_pedido: (a) => ['cambio', a?.p_pedido],
  responder_propuesta_pedido: (a) => ['cambio', a?.p_pedido],
  solicitar_cambio_pedido: (a) => ['cambio', a?.p_pedido],
  responder_solicitud_pedido: (a) => ['cambio', a?.p_pedido],
  modificar_pedido: (a) => ['cambio', a?.p_pedido],
  cancelar_pedido_tarde: (a) => ['pedido', a?.p_pedido],
  solicitar_anticipo: (a, r) => ['anticipo', r?.id],
  responder_anticipo: (a) => ['anticipo', a?.p_anticipo],
  confirmar_anticipo: (a) => ['anticipo', a?.p_anticipo],
  marcar_anticipo_devuelto: (a) => ['anticipo', a?.p_anticipo],
  reclamar_anticipo: (a) => ['anticipo', a?.p_anticipo],
  admin_resolver_anticipo: (a) => ['anticipo', a?.p_anticipo],
  publicar_trabajo: (a, r) => ['trabajo', r?.id],
  enviar_mensaje_trabajo: (a, r) => ['mensaje_trabajo', r?.id],
  proponer_trabajo: (a, r) => ['propuesta', r?.id],
  responder_propuesta_trabajo: (a) => ['propuesta', a?.p_id],
  enviar_mensaje_dias: (a, r) => ['mensaje_dias', r?.id],
  preguntar: (a, r) => ['mensaje_consulta', r?.id],
  enviar_mensaje_consulta: (a, r) => ['mensaje_consulta', r?.id],
  iniciar_llamada: (a, r) => ['llamada', r?.id],
  terminar_llamada: (a) => ['llamada', a?.p_id],
  pedir_telefono: (a, r) => ['telefono', r?.id],
  autorizar_telefono: (a, r) => ['telefono', r?.id],
  solicitar_dias: (a, r) => ['dias', r?.id],
  aprobar_dias: (a) => ['dias', a?.p_ver ? null : a?.p_id],
  proponer_dias: (a) => ['dias', a?.p_id],
  aceptar_dias: (a) => ['dias', a?.p_id],
  cambiar_dias: (a) => ['dias', a?.p_id],
  cancelar_dias: (a) => ['dias', a?.p_id],
  agendar_cita: (a, r) => ['cita', r?.id],
  actualizar_estado_cita: (a) => ['cita', a?.p_cita],
  cancelar_cita_cliente: (a) => ['cita', a?.p_cita],
  pedir_cambio_cita: (a) => ['cambio_cita', a?.p_fecha ? a?.p_cita : null],
  reportar_contenido: (a, r) => ['reporte', r],
  admin_resolver_contenido: (a) => ['contenido', a?.p_queda ? null : a?.p_id],
  enviar_foto_chat: (a, r) => [{ chat_pedido: 'mensaje', chat_dias: 'mensaje_dias', chat_trabajo: 'mensaje_trabajo' }[a?.p_tabla], r],
  apelar_resena: (a, r) => ['apelacion', r],
  admin_resolver_apelacion: (a) => ['apelacion', a?.p_id],
  responder_cambio_cita: (a) => ['cambio_cita', a?.p_cita],
}

/** Llama una función RPC. */
export async function rpc(nombre, args) {
  const r = await q(supabase.rpc(nombre, args))
  if (AVISAN[nombre]) {
    const [tipo, id] = AVISAN[nombre](args, r)
    if (id) supabase.functions.invoke('avisar', { body: { tipo, id } }).catch(() => {})
  }
  return r
}

export function mensajeError(error) {
  const m = error?.message ?? String(error)
  if (/row-level security/i.test(m)) return 'No tenés permiso para hacer esto.'
  if (/JWT|session/i.test(m)) return 'Tu sesión venció. Volvé a intentar.'
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sin conexión. Revisá tu señal e intentá de nuevo.'
  if (/email rate limit|over_email_send_rate_limit/i.test(m)) return 'Se enviaron demasiados correos en poco tiempo. Esperá unos minutos (hasta 1 hora) e intentá una sola vez. Si recordás tu contraseña, usá “Entrar”.'
  if (/for security purposes, you can only request this after (\d+) seconds/i.test(m)) return `Por seguridad, esperá ${m.match(/after (\d+) seconds/i)[1]} segundos antes de pedir otro correo.`
  if (/already registered|already been registered/i.test(m)) return 'Ese correo ya tiene cuenta. Usá “Entrar” u “Olvidé mi clave”.'
  if (/Email not confirmed/i.test(m)) return 'Todavía no confirmaste tu correo. Revisá tu bandeja (y spam).'
  if (/Password should be at least/i.test(m)) return 'La contraseña debe tener al menos 8 caracteres.'
  if (/Unsupported provider|provider is not enabled/i.test(m)) return 'El acceso con Google todavía no está activado. Usá tu correo.'
  return m
}
