/**
 * Autorización para tratar datos personales (migración 033). Se pide la primera vez que alguien
 * va a dar un dato: `if (!(await pedirAutorizacion())) return`. Si el texto cambia en algo
 * importante, se cambia VERSION y se vuelve a pedir.
 */
import { supabase, q, rpc } from './supabase.js'

export const VERSION = '2026-12'
export const TEXTO_IDENTIDAD_ANTES = 'Otorgo mi consentimiento expreso para el tratamiento de mi documento de identidad e imagen, con fines de verificación de identidad y gestión de reclamaciones, conforme a los plazos de conservación establecidos en la '

const clave = (uid, tipo) => `rv:aut:${tipo}:${uid}`
const PENDIENTE = 'rv:aut-pendiente'
const leer = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const escribir = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch { /* sin almacenamiento */ } }
const uidActual = async () => (await supabase.auth.getSession()).data.session?.user?.id ?? null

export async function estaAutorizado(tipo = 'datos') {
  const uid = await uidActual()
  if (!uid) return false
  if (leer(clave(uid, tipo)) === VERSION) return true
  const filas = await q(supabase.from('autorizaciones').select('id').eq('perfil_id', uid).eq('tipo', tipo).eq('version', VERSION).is('retirada_at', null).limit(1))
  if (filas.length) escribir(clave(uid, tipo), VERSION)
  return filas.length > 0
}

export async function guardarAutorizacion(tipo = 'datos') {
  const uid = await uidActual()
  if (tipo === 'datos') escribir(PENDIENTE, String(Date.now())) // por si al entrar cambia de cuenta (Google)
  if (!uid) return
  await rpc('autorizar', { p_tipo: tipo, p_version: VERSION })
  escribir(clave(uid, tipo), VERSION)
}

/** Aceptó antes de entrar y ahora tiene otra cuenta: se registra en la cuenta nueva (30 minutos). */
export async function completarPendiente(uid) {
  const t = Number(leer(PENDIENTE))
  if (!t || leer(clave(uid, 'datos')) === VERSION) return
  if (Date.now() - t < 30 * 60000) { await rpc('autorizar', { p_tipo: 'datos', p_version: VERSION }); escribir(clave(uid, 'datos'), VERSION) }
  escribir(PENDIENTE, null)
}

/**
 * Entrar con Google: si en este teléfono ya se aceptó, no se pregunta antes de saber quién entra.
 * Al volver de Google, comprobarCuenta() mira si ESA cuenta aceptó; solo se le pregunta si no.
 */
const COMPROBAR = 'rv:aut-comprobar'
const clavesDatos = () => { try { return Object.keys(localStorage).filter((k) => k.startsWith('rv:aut:datos:')) } catch { return [] } }
export async function autorizarEntrada() {
  if (clavesDatos().some((k) => leer(k) === VERSION)) { escribir(COMPROBAR, '1'); return true }
  return pedirAutorizacion()
}
/** false = la cuenta que acaba de entrar no quiso aceptar. */
export async function comprobarCuenta(uid) {
  if (!leer(COMPROBAR)) return true
  await completarPendiente(uid)
  const ok = await estaAutorizado() || await pedirAutorizacion()
  escribir(COMPROBAR, null)
  return ok
}

export async function retirarAutorizacion() {
  const uid = await uidActual()
  await rpc('retirar_autorizacion')
  for (const k of [...clavesDatos(), clave(uid, 'identidad')]) escribir(k, null)
  escribir(PENDIENTE, null)
}

let mostrar = null
export const alPedir = (fn) => { mostrar = fn; return () => { mostrar = null } }

/** true si ya autorizó o si acepta ahora. */
export async function pedirAutorizacion() {
  try { if (await estaAutorizado()) return true } catch { /* sin conexión: se pregunta y al guardar se verá el error */ }
  return mostrar ? new Promise((resolver) => mostrar(resolver)) : false
}
