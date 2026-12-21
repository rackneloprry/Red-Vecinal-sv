export const usd = (n) => `$${Number(n ?? 0).toFixed(2)}`

const TZ = 'America/El_Salvador'

export function hora(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('es-SV', { hour: 'numeric', minute: '2-digit', timeZone: TZ })
}

export function fechaHora(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('es-SV', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: TZ })
}

/** "14:30:00" → "2:30 PM" */
export function horaTexto(hhmm) {
  if (!hhmm) return ''
  const [h, m] = hhmm.split(':').map(Number)
  const s = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${s}`
}

export function fechaLarga(yyyy_mm_dd) {
  const [y, m, d] = yyyy_mm_dd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
}

/** Fecha local de El Salvador como 'YYYY-MM-DD' (nunca toISOString). */
export function hoyLocal(offsetDias = 0) {
  const d = new Date(Date.now() + offsetDias * 86400000)
  return d.toLocaleDateString('en-CA', { timeZone: TZ })
}

/** Minutos que faltan para una fecha ISO (mínimo 0). */
export function minutosHasta(iso) {
  if (!iso) return null
  return Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000))
}

export function haceCuanto(iso) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (min < 1) return 'ahora'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} h`
  const d = Math.round(h / 24)
  return d === 1 ? 'ayer' : `hace ${d} días`
}

export function normalizar(t) {
  return (t ?? '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

export const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
export const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

/** Convierte "YYYY-MM-DD" + "HH:MM" de El Salvador (UTC-6, sin horario de verano) a ISO. */
export function localAIso(fecha, horaMin) {
  return new Date(`${fecha}T${horaMin}:00-06:00`).toISOString()
}

/** Hora actual en El Salvador en minutos desde medianoche. */
export function minutosAhoraLocal() {
  const [h, m] = new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).split(':').map(Number)
  return h * 60 + m
}

export function diaSemanaLocal() {
  return new Date(`${hoyLocal()}T12:00:00Z`).getUTCDay()
}

/** Dirección para mostrar: texto libre (antes "pasaje") + casa si la hay. */
export function direccionTexto(o) {
  if (!o) return ''
  const base = (o.pasaje ?? '').trim()
  const casa = (o.casa ?? '').toString().trim()
  if (!casa) return base
  return /casa/i.test(base) ? base : `${base}, casa #${casa}`
}

/** Enlace universal que abre Google Maps (app o web) en el punto exacto, si lo hay. */
export function enlaceMapa(o) {
  if (o?.lat == null || o?.lng == null) return null
  return `https://www.google.com/maps/search/?api=1&query=${Number(o.lat)},${Number(o.lng)}`
}

/** Montos menores a un dólar, en palabras: 0.35 → "35 centavos". */
export const centavos = (n) => (Number(n) < 1 ? `${Math.round(Number(n) * 100)} centavos` : usd(n))

/** ¿La dirección ya tiene pasaje/calle? (con la bienvenida nueva al principio solo se guarda el vecindario) */
export const direccionCompleta = (u) => Boolean(u?.colonia_id && String(u?.pasaje ?? '').trim())
