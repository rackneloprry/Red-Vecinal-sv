/**
 * Instalar la app en el teléfono (PWA).
 *  - Android/Chrome: el navegador avisa con "beforeinstallprompt"; lo guardamos y lo usamos
 *    cuando la persona toca "Instalar".
 *  - iPhone/Safari: no hay botón automático; se explica Compartir → "Agregar a inicio".
 *  - Navegadores dentro de Facebook/Instagram/TikTok: no se puede instalar; hay que abrir en Chrome.
 *
 * ¿Ya está instalada? Abierta desde el navegador, la página no lo sabe directamente. Por eso:
 *  1) cuando se abre desde el ícono (modo app) se anota en este teléfono ("rv:instalada");
 *  2) si Chrome ofrece instalar, es que NO está instalada (se borra la nota, p. ej. si la quitaron);
 *  3) donde Chrome lo permite, se le pregunta con getInstalledRelatedApps().
 */
const NOTA = 'rv:instalada'
let aviso = null
let instaladaSegunChrome = false
const oyentes = new Set()
const avisar = () => oyentes.forEach((f) => f())
const anotar = (si) => { try { if (si) localStorage.setItem(NOTA, '1'); else localStorage.removeItem(NOTA) } catch { /* sin almacenamiento */ } }
const anotada = () => { try { return localStorage.getItem(NOTA) === '1' } catch { return false } }

export const abiertaComoApp = () => window.matchMedia?.('(display-mode: standalone)')?.matches || window.matchMedia?.('(display-mode: minimal-ui)')?.matches || navigator.standalone === true

export function prepararInstalacion() {
  if (abiertaComoApp()) anotar(true)
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); aviso = e; instaladaSegunChrome = false; anotar(false); avisar() })
  window.addEventListener('appinstalled', () => { aviso = null; anotar(true); avisar() })
  navigator.getInstalledRelatedApps?.().then((apps) => { if (apps?.length) { instaladaSegunChrome = true; anotar(true); avisar() } }).catch(() => {})
}

export const suscribirInstalacion = (f) => { oyentes.add(f); return () => oyentes.delete(f) }

const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent : '')
export const esIphone = () => /iPhone|iPad|iPod/i.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const esNavegadorDeApp = () => /FBAN|FBAV|FB_IAB|Instagram|Line\/|TikTok|musical_ly|Snapchat/i.test(ua())
export const yaInstalada = () => abiertaComoApp() || instaladaSegunChrome || (anotada() && !aviso)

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
  if (r?.outcome === 'accepted') anotar(true)
  avisar()
  return r?.outcome === 'accepted'
}
