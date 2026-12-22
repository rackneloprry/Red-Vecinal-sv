/**
 * Avisos con la app cerrada (Web Push).
 * - activarAvisos(): pide permiso, crea el "buzón" del teléfono y lo guarda en Supabase.
 * - avisarPush(tipo, id): después de un mensaje o un cambio en un pedido, le pide al
 *   servidor que avise a los demás. Nunca frena a la app si falla.
 */
import { supabase } from './supabase.js'
import { abiertaComoApp } from './instalar.js'

const esIphone = () => /iPhone|iPad|iPod/i.test(navigator.userAgent)

export function soportaAvisos() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/** 'activo' | 'inactivo' | 'denegado' | 'instalar' (iPhone sin instalar) | 'no' */
export async function estadoAvisos() {
  if (!soportaAvisos()) return esIphone() && !abiertaComoApp() ? 'instalar' : 'no'
  if (Notification.permission === 'denied') return 'denegado'
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    if (!sub || Notification.permission !== 'granted') return 'inactivo'
    const { data } = await supabase.rpc('tengo_avisos_push', { p_endpoint: sub.endpoint })
    return data ? 'activo' : 'inactivo'
  } catch {
    return 'inactivo'
  }
}

function aBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

async function clavePublica() {
  const { data } = await supabase.rpc('clave_push_publica')
  if (data) return data
  const r = await supabase.functions.invoke('avisar', { body: { tipo: 'clave' } })
  if (r.error || !r.data?.publica) throw new Error('El servicio de avisos no está listo todavía. Probá más tarde.')
  return r.data.publica
}

export async function activarAvisos() {
  if (!soportaAvisos()) throw new Error(esIphone() ? 'En iPhone, primero instalá la app en tu pantalla de inicio y abrila desde ahí.' : 'Este navegador no permite avisos.')
  const permiso = await Notification.requestPermission()
  if (permiso !== 'granted') throw new Error('Para recibir avisos, permití las notificaciones.')
  const reg = (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.register('/sw.js'))
  await navigator.serviceWorker.ready
  const clave = await clavePublica()
  let sub = await reg.pushManager.getSubscription()
  // Si el buzón se hizo con otra llave, se rehace
  const actual = sub?.options?.applicationServerKey
  if (sub && actual && btoa(String.fromCharCode(...new Uint8Array(actual))).replace(/=+$/, '') !== btoa(String.fromCharCode(...aBytes(clave))).replace(/=+$/, '')) {
    await sub.unsubscribe(); sub = null
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aBytes(clave) })
  const j = sub.toJSON()
  const { error } = await supabase.rpc('guardar_suscripcion_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth })
  if (error) throw new Error(error.message)
  avisarCambio()
}

export async function desactivarAvisos() {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await supabase.rpc('borrar_suscripcion_push', { p_endpoint: sub.endpoint })
    await sub.unsubscribe().catch(() => {})
  }
  avisarCambio()
}

const oyentes = new Set()
export const alCambiarAvisos = (fn) => { oyentes.add(fn); return () => oyentes.delete(fn) }
function avisarCambio() { oyentes.forEach((f) => f()) }

export function avisarPush(tipo, id) {
  if (!supabase || !id) return
  supabase.functions.invoke('avisar', { body: { tipo, id } }).catch(() => {})
}
