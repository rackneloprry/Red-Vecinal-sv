/**
 * Audio, voz y pantalla encendida para el Modo Mostrador y Repartidor.
 * Los navegadores exigen un toque del usuario para habilitar audio: por eso
 * existe el botón "Abrir negocio y activar sonido".
 */
let ctx = null
let wakeLock = null

export async function desbloquearAudio() {
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return false
  ctx = ctx ?? new AC()
  if (ctx.state === 'suspended') await ctx.resume()
  // Pulso inaudible para dejar el contexto activo en iOS
  const o = ctx.createOscillator()
  const g = ctx.createGain()
  g.gain.value = 0.0001
  o.connect(g).connect(ctx.destination)
  o.start()
  o.stop(ctx.currentTime + 0.05)
  if ('speechSynthesis' in window) window.speechSynthesis.getVoices()
  return true
}

/**
 * Timbre de una llamada: suena aunque la persona no haya tocado la pantalla todavía. La app instalada
 * lo permite; en el navegador puede que no, y ahí suena el aviso del teléfono (sw.js).
 */
export async function sonarLlamada() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return
    ctx = ctx ?? new AC()
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => { setTimeout(r, 1000) })])
    if (ctx.state === 'running') sonarTimbre(3)
  } catch { /* sin sonido: queda el aviso del teléfono */ }
}

/** Timbre de dos tonos, fuerte y fácil de reconocer en un local ruidoso. */
export function sonarTimbre(veces = 2) {
  if (!ctx) return
  const t0 = ctx.currentTime
  for (let i = 0; i < veces; i++) {
    for (const [f, d] of [[880, 0], [1320, 0.18]]) {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = 'square'
      o.frequency.value = f
      const t = t0 + i * 0.55 + d
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)
      o.connect(g).connect(ctx.destination)
      o.start(t)
      o.stop(t + 0.18)
    }
  }
  navigator.vibrate?.([200, 100, 200])
}

function vozEspanol() {
  const voces = window.speechSynthesis?.getVoices() ?? []
  return voces.find((v) => v.lang === 'es-US') ?? voces.find((v) => v.lang === 'es-MX') ?? voces.find((v) => v.lang?.startsWith('es'))
}

export function hablar(texto) {
  if (!('speechSynthesis' in window) || !texto) return
  const u = new SpeechSynthesisUtterance(texto)
  u.lang = 'es-US'
  const v = vozEspanol()
  if (v) u.voice = v
  u.rate = 0.95
  window.speechSynthesis.speak(u)
}

export function callar() {
  window.speechSynthesis?.cancel()
}

export async function mantenerPantalla(activo) {
  try {
    if (activo && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen')
      return true
    }
    await wakeLock?.release()
    wakeLock = null
  } catch { /* el navegador puede negarlo (batería baja, pestaña oculta) */ }
  return false
}

/** El wake lock se pierde al cambiar de pestaña: se reactiva al volver. */
export function reactivarPantallaAlVolver(activo) {
  const h = () => { if (activo() && document.visibilityState === 'visible') mantenerPantalla(true) }
  document.addEventListener('visibilitychange', h)
  return () => document.removeEventListener('visibilitychange', h)
}

export async function copiarTexto(texto) {
  try {
    await navigator.clipboard.writeText(texto)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = texto
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}
