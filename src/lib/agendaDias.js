/**
 * Agenda por días de los oficios (albañiles, fontaneros, fletes…):
 * un día está libre si es laboral y no está marcado "ocupado", o si el oficio lo
 * abrió como "disponible extra". Todo en hora de El Salvador.
 */
export const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
export const DIAS_LARGOS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

/** Fecha de hoy en El Salvador como 'YYYY-MM-DD' */
export function hoySV() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/El_Salvador' }).format(new Date())
}

export function sumarDias(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export const diaSemana = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay()

/** Próximos `n` días con su estado: 'libre' | 'ocupado' | 'no_trabaja' */
export function diasDeAgenda(comercio, marcas = [], n = 30, desde = hoySV()) {
  const porFecha = Object.fromEntries(marcas.filter((m) => m.comercio_id === comercio.id).map((m) => [m.fecha, m]))
  const laborales = comercio.dias_laborales ?? [1, 2, 3, 4, 5, 6]
  return Array.from({ length: n }, (_, i) => {
    const fecha = sumarDias(desde, i)
    const m = porFecha[fecha]
    const estado = m?.estado === 'disponible_extra' ? 'libre' : m?.estado === 'ocupado' ? 'ocupado' : laborales.includes(diaSemana(fecha)) ? 'libre' : 'no_trabaja'
    return { fecha, estado, nota: m?.nota_privada ?? null, marca: m ?? null }
  })
}

/** { hoy: bool, proximo: 'YYYY-MM-DD' | null, enDias: n | null } */
export function disponibilidad(comercio, marcas, n = 30) {
  const dias = diasDeAgenda(comercio, marcas, n)
  const i = dias.findIndex((d) => d.estado === 'libre')
  return { hoy: i === 0, proximo: i >= 0 ? dias[i].fecha : null, enDias: i >= 0 ? i : null, dias }
}

export function fechaCorta(iso) {
  const d = new Date(`${iso}T12:00:00Z`)
  return `${DIAS_CORTOS[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`
}

export function textoDisponibilidad({ hoy, proximo, enDias }) {
  if (hoy) return 'Disponible hoy'
  if (!proximo) return 'Sin días libres este mes'
  if (enDias === 1) return 'Próximo día libre: mañana'
  return `Próximo día libre: ${fechaCorta(proximo)}`
}

/** Solo números, para tel: y WhatsApp */
export const soloDigitos = (t) => String(t ?? '').replace(/\D/g, '')
export const enlaceWhatsApp = (tel, texto) => {
  const d = soloDigitos(tel)
  return `https://wa.me/${d.length === 8 ? `503${d}` : d}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`
}

const partes = (iso) => { const d = new Date(`${iso}T12:00:00Z`); return { s: DIAS_LARGOS[d.getUTCDay()], n: d.getUTCDate(), m: MESES[d.getUTCMonth()] } }
export const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
/** "lunes 5 de enero" o "lunes 5 al miércoles 7 de enero" */
export function textoRango(desde, hasta) {
  if (!desde) return ''
  const a = partes(desde), b = partes(hasta ?? desde)
  if (desde === (hasta ?? desde)) return `${a.s} ${a.n} de ${a.m}`
  return `${a.s} ${a.n}${a.m === b.m ? '' : ` de ${a.m}`} al ${b.s} ${b.n} de ${b.m}`
}
