/**
 * Avisa que alguien abrió la app: país y ciudad aproximados y de dónde llegó. El servidor suma
 * a totales del día (una vez por cuenta y día) y no guarda la IP ni quién fue (migración 032).
 */
import { supabase } from './supabase.js'

function procedencia() {
  const u = new URL(window.location.href)
  if (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone) return 'app_instalada'
  if (u.searchParams.get('inv') || u.searchParams.get('v')) return 'invitacion'
  let sitio = ''
  try { const r = new URL(document.referrer); if (r.host !== u.host) sitio = r.host } catch { /* sin referencia */ }
  const pista = `${u.searchParams.get('utm_source') ?? ''} ${sitio}`.toLowerCase()
  const nav = navigator.userAgent
  if (/whatsapp|wa\.me/.test(pista)) return 'whatsapp'
  if (/instagram/.test(pista) || /Instagram/.test(nav)) return 'instagram'
  if (/facebook|fb\.com|messenger/.test(pista) || /FBAN|FBAV/.test(nav)) return 'facebook'
  if (/tiktok/.test(pista) || /TikTok|musical_ly/i.test(nav)) return 'tiktok'
  if (/google/.test(pista) && !/accounts\.google/.test(pista)) return 'google'
  return sitio && !/accounts\.google|supabase/.test(sitio) ? 'otro_sitio' : 'directo'
}

let origen = 'directo'
/** Se llama al arrancar, antes de que la app limpie la dirección. */
export function capturarProcedencia() { try { origen = procedencia() } catch { /* queda directo */ } }

let zona = null
/** Zona aproximada por la conexión (la calcula Vercel). Se pide una sola vez por visita. */
export function pedirZona() {
  zona ??= fetch('/api/zona', { cache: 'no-store' })
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null)).catch(() => null)
  return zona
}

let enviada = false
export async function registrarVisita() {
  if (enviada || !import.meta.env.PROD) return
  enviada = true
  try {
    const z = await pedirZona()
    await supabase.rpc('registrar_visita', { p_pais: z?.pais ?? null, p_ciudad: z?.ciudad ?? null, p_origen: origen, p_automatico: Boolean(navigator.webdriver) })
  } catch { /* contar visitas nunca debe estorbar */ }
}
