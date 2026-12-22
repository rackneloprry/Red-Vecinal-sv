/**
 * Instalar la app en el teléfono (PWA).
 *  - Android/Chrome: el navegador avisa con "beforeinstallprompt"; lo guardamos y lo usamos
 *    cuando la persona toca "Instalar".
 *  - iPhone/Safari: no hay botón automático; se explica Compartir → "Agregar a inicio".
 *  - Navegadores dentro de Facebook/Instagram/TikTok: no se puede instalar; hay que abrir en Chrome.
 */
let aviso = null
const oyentes = new Set()
const avisar = () => oyentes.forEach((f) => f())

export function prepararInstalacion() {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); aviso = e; avisar() })
  window.addEventListener('appinstalled', () => { aviso = null; try { localStorage.setItem('rv:instalada', '1') } catch { /* nada */ } avisar() })
}

export const suscribirInstalacion = (f) => { oyentes.add(f); return () => oyentes.delete(f) }

const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent : '')
export const esIphone = () => /iPhone|iPad|iPod/i.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const esNavegadorDeApp = () => /FBAN|FBAV|FB_IAB|Instagram|Line\/|TikTok|musical_ly|Snapchat/i.test(ua())
export const yaInstalada = () => window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true

/** Qué se puede hacer en este teléfono: 'instalada' | 'boton' | 'iphone' | 'app' (abrir en Chrome) | 'menu' (usar el menú del navegador) */
export function modoInstalacion() {
  if (yaInstalada()) return 'instalada'
  if (aviso) return 'boton'
  if (esNavegadorDeApp()) return 'app'
  if (esIphone()) return 'iphone'
  return 'menu'
}

/** Abre la ventana de instalación del navegador. Devuelve true si la persona aceptó. */
export async function instalarAhora() {
  if (!aviso) return false
  const e = aviso
  aviso = null
  e.prompt()
  const r = await e.userChoice.catch(() => null)
  avisar()
  return r?.outcome === 'accepted'
}
