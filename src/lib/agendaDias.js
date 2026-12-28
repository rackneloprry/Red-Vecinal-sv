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
/** Días marcados en palabras: "lunes 4 de enero", "lunes 4 al miércoles 6 y viernes 8 de enero" */
export function textoDias(lista) {
  const f = [...(lista ?? [])].sort()
  if (!f.length) return ''
  const tramos = []
  for (const d of f) {
    const t = tramos[tramos.length - 1]
    if (t && sumarDias(t[1], 1) === d) t[1] = d
    else tramos.push([d, d])
  }
  // Dos días seguidos se leen "lunes 4 y martes 5"; de tres en adelante, "al"
  const piezas = tramos.flatMap(([a, b]) => (a === b ? [[a]] : sumarDias(a, 1) === b ? [[a], [b]] : [[a, b]]))
  const mes = (iso) => partes(iso).m
  const textos = piezas.map((x, i) => {
    const a = partes(x[0]), fin = x[x.length - 1], b = partes(fin)
    const sig = piezas[i + 1]?.[0]
    const conMes = !sig || mes(sig) !== mes(fin) ? ` de ${b.m}` : ''
    return x.length === 1 ? `${a.s} ${a.n}${conMes}` : `${a.s} ${a.n}${a.m === b.m ? '' : ` de ${a.m}`} al ${b.s} ${b.n}${conMes}`
  })
  return textos.length === 1 ? textos[0] : `${textos.slice(0, -1).join(', ')} y ${textos[textos.length - 1]}`
}
