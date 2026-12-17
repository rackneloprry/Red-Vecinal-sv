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
