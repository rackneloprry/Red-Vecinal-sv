/**
 * Modo oscuro: "auto" sigue al teléfono (si el teléfono está en modo oscuro, la app también),
 * "claro" u "oscuro" lo fija la persona en Mi cuenta. Se guarda en este teléfono.
 * El cambio de colores está en index.css (clase .oscuro en <html>).
 */
import { leerPref, guardarPref } from './prefs.js'

const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null

export const leerTema = () => leerPref('tema', 'auto')

export function aplicarTema(tema = leerTema()) {
  const oscuro = tema === 'oscuro' || (tema === 'auto' && Boolean(media?.matches))
  document.documentElement.classList.toggle('oscuro', oscuro)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', oscuro ? '#0c0a09' : '#047857')
  return oscuro
}

export function guardarTema(tema) {
  guardarPref('tema', tema)
  aplicarTema(tema)
}

/** Si está en "auto", cambia sola cuando el teléfono pasa a modo oscuro o claro. */
export function escucharTemaDelTelefono() {
  media?.addEventListener?.('change', () => { if (leerTema() === 'auto') aplicarTema('auto') })
}
