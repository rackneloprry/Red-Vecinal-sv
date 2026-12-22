/**
 * Lee el horario escrito por el negocio ("7am-8pm", "6am-11am y 3pm-6pm",
 * "5:30 AM - 7:00 PM", "de 5 a 9 pm") y dice hasta cuándo dura el turno de hoy.
 */

const RANGO = /(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|am|pm)?\s*(?:-|–|—|a|al|hasta)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|am|pm)?/gi

const esPm = (s) => s && /p/i.test(s)
const esAm = (s) => s && /a/i.test(s)

function aMinutos(h, m, sufijo) {
  let hora = Number(h) % 12
  if (esPm(sufijo)) hora += 12
  else if (!esAm(sufijo) && Number(h) === 12) hora = 12
  else if (!sufijo) hora = Number(h)
  return hora * 60 + Number(m || 0)
}

/** [[inicio, fin], …] en minutos desde la medianoche. */
export function rangosHorario(texto) {
  const res = []
  for (const m of String(texto ?? '').matchAll(RANGO)) {
    const [, h1, m1, s1, h2, m2, s2] = m
    if (Number(h1) > 24 || Number(h2) > 24) continue
    // Si solo el final dice am/pm ("5 a 9 pm"), el inicio usa el mismo si tiene sentido
    let fin = aMinutos(h2, m2, s2)
    let ini = aMinutos(h1, m1, s1 ?? (s2 && Number(h1) <= Number(h2) ? s2 : null))
    if (!s1 && !s2 && Number(h2) <= 12 && Number(h1) > Number(h2)) fin += 12 * 60   // "7-8" → 7 a 20
    if (fin <= ini) fin += 24 * 60   // cruza medianoche
    if (fin - ini > 0 && fin - ini <= 24 * 60) res.push([ini, fin])
  }
  return res
}

/**
 * Fin del turno: el fin del rango de hoy que está en curso, o del próximo de hoy.
 * null si el horario no se pudo leer o si ya pasó todo el horario de hoy.
 */
export function finDeTurno(texto, ahora = new Date()) {
  const rangos = rangosHorario(texto)
  if (!rangos.length) return null
  const min = ahora.getHours() * 60 + ahora.getMinutes()
  const actual = rangos.find(([a, b]) => min >= a && min < b) ?? rangos.filter(([a]) => a > min).sort((x, y) => x[0] - y[0])[0]
  if (!actual) return null
  const fin = new Date(ahora)
  fin.setHours(0, 0, 0, 0)
  fin.setMinutes(actual[1])
  return fin
}

/** ¿Se pudo leer el horario? */
export const horarioLegible = (texto) => rangosHorario(texto).length > 0

// ---------- Horario por día (como Google): [ {abre:'06:00', cierra:'19:00'} | null ] × 7, domingo primero ----------
const aMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0) }
const hora12 = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number)
  const s = h < 12 ? 'a. m.' : 'p. m.'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${s}`
}
export const rangoTexto = (d) => (d ? `${hora12(d.abre)} – ${hora12(d.cierra)}` : 'Cerrado')
const NOMBRES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

/** ¿Está abierto ahora según su horario? { abierto, texto } o null si no tiene horario por día. */
export function estadoHorario(semana, ahora = new Date()) {
  if (!Array.isArray(semana) || semana.length !== 7 || !semana.some(Boolean)) return null
  const partes = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/El_Salvador', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(ahora).map((p) => [p.type, p.value]))
  const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(partes.weekday)
  const min = Number(partes.hour) * 60 + Number(partes.minute)
  const hoy = semana[dia]
  if (hoy && min >= aMin(hoy.abre) && min < aMin(hoy.cierra)) {
    const faltan = aMin(hoy.cierra) - min
    return { abierto: true, texto: faltan <= 60 ? `Abierto · cierra pronto (${hora12(hoy.cierra)})` : `Abierto · cierra a las ${hora12(hoy.cierra)}` }
  }
  if (hoy && min < aMin(hoy.abre)) return { abierto: false, texto: `Cerrado · abre hoy a las ${hora12(hoy.abre)}` }
  for (let i = 1; i <= 7; i++) {
    const d = semana[(dia + i) % 7]
    if (d) return { abierto: false, texto: `Cerrado · abre ${i === 1 ? 'mañana' : `el ${NOMBRES[(dia + i) % 7]}`} a las ${hora12(d.abre)}` }
  }
  return { abierto: false, texto: 'Cerrado' }
}
