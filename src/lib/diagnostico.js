/**
 * Datos técnicos para "Reportar un problema": guarda los últimos errores de la app y
 * describe el teléfono (navegador, pantalla, memoria, conexión) y la página donde estaba.
 * No guarda contraseñas, fotos ni el número de DUI.
 */
const errores = []
const MAX = 15
const recortar = (t, n = 300) => String(t ?? '').slice(0, n)

export function registrarError(origen, detalle) {
  errores.push({ t: new Date().toISOString(), origen, detalle: recortar(detalle) })
  if (errores.length > MAX) errores.shift()
}

let iniciado = false
export function iniciarDiagnostico() {
  if (iniciado || typeof window === 'undefined') return
  iniciado = true
  window.addEventListener('error', (e) => registrarError('error', `${e.message} @ ${e.filename?.split('/').pop()}:${e.lineno}`))
  window.addEventListener('unhandledrejection', (e) => registrarError('promesa', e.reason?.message ?? e.reason))
  // Si la página se recargó sola (p. ej. el teléfono se quedó sin memoria), queda anotado
  try {
    const nav = performance.getEntriesByType?.('navigation')?.[0]
    if (nav?.type === 'reload') registrarError('recarga', 'La página se volvió a cargar')
  } catch { /* sin datos de navegación */ }
}

export function contextoTecnico() {
  const n = typeof navigator !== 'undefined' ? navigator : {}
  return {
    version: typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev', // eslint-disable-line no-undef
    pagina: recortar(location.pathname + location.search, 200),
    navegador: recortar(n.userAgent, 300),
    pantalla: `${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio ?? 1}`,
    memoria_gb: n.deviceMemory ?? null,
    conexion: n.connection?.effectiveType ?? null,
    en_linea: n.onLine ?? null,
    instalada: window.matchMedia?.('(display-mode: standalone)')?.matches ?? false,
    hora: new Date().toISOString(),
    errores: [...errores],
  }
}
