/** Varios productos a la vez: sugerir mientras se escribe, juntarlos y comparar qué tienda los tiene (Mis listas y el buscador). */
import { buscarEn, paquetesPara, puntaje, raiz } from './entender.js'
import { normalizar } from './formato.js'

/** Mejor producto de una tienda para un renglón de la lista (con existencia). */
function mejorEn(renglon, productos) {
  const op = buscarEn(renglon.texto, productos, 0.75).filter((p) => p.stock == null || p.stock > 0)
  return op[0] ?? null
}

/** Compara una lista contra varias tiendas. */
export function comparar(items, tiendas, porComercio) {
  const porTienda = tiendas.map((c) => {
    const lineas = items.map((it) => {
      const p = mejorEn(it, porComercio[c.id] ?? [])
      // "6 huevos" en una tienda que solo vende cartón de 30 → 1 cartón
      const cant = p ? paquetesPara(p, it.cantidad || 1) : 0
      return { it, p, cant, costo: p ? Number(p.precio) * cant : 0 }
    })
    const tiene = lineas.filter((l) => l.p)
    return { comercio: c, lineas, tiene: tiene.length, total: tiene.reduce((s, l) => s + l.costo, 0) }
  }).sort((a, b) => b.tiene - a.tiene || a.total - b.total)

  // Lo más barato de cada renglón, en cualquier tienda
  const porRenglon = items.map((it, i) => {
    const opciones = porTienda.map((t) => ({ comercio: t.comercio, ...t.lineas[i] })).filter((x) => x.p).sort((a, b) => a.costo - b.costo)
    return { it, opciones }
  })
  const nadie = porRenglon.filter((r) => !r.opciones.length).map((r) => r.it)
  const plan = {}
  for (const r of porRenglon) {
    const mejor = r.opciones[0]
    if (!mejor) continue
    const k = mejor.comercio.id;
    (plan[k] ??= { comercio: mejor.comercio, lineas: [], total: 0 }).lineas.push(mejor)
    plan[k].total += mejor.costo
  }
  const grupos = Object.values(plan).sort((a, b) => b.lineas.length - a.lineas.length)
  return { porTienda, porRenglon, nadie, plan: { grupos, total: grupos.reduce((s, g) => s + g.total, 0) } }
}

/** Suma renglones a una lista: lo repetido aumenta la cantidad. Máximo 60. */
export function juntar(items, nuevos) {
  const clave = (t) => t.split(/\s+/).map(raiz).join(' ')
  const res = [...items]
  for (const n of nuevos) {
    const i = res.findIndex((x) => clave(x.texto) === clave(n.texto))
    if (i >= 0) res[i] = { ...res[i], cantidad: (res[i].cantidad || 1) + (n.cantidad || 1) }
    else res.push({ texto: n.texto, cantidad: n.cantidad || 1 })
  }
  return res.slice(0, 60)
}

// "Huevos (cartón de 30)" y "Huevos (unidad)" son el mismo producto al buscar
const base = (nombre) => nombre.replace(/\s*\([^)]*\)/g, '').trim() || nombre

/** Los productos que hay cerca, sin repetir: [{ texto, desde, tiendas }] */
export function productosCerca(tiendas, porComercio) {
  const m = new Map()
  for (const c of tiendas) {
    for (const p of porComercio[c.id] ?? []) {
      if (p.tipo === 'servicio' || p.activo === false || p.stock === 0) continue
      const texto = base(p.nombre), k = normalizar(texto)
      const x = m.get(k) ?? { texto, clave: k, desde: Infinity, tiendas: new Set(), ids: [] }
      x.desde = Math.min(x.desde, Number(p.precio)); x.tiendas.add(c.id); x.ids.push(p.id)
      m.set(k, x)
    }
  }
  return [...m.values()].map((x) => ({ ...x, tiendas: x.tiendas.size }))
}

/** Coincidencias mientras se escribe: primero lo que empieza así, después lo que se parece ("guevos"). */
export function sugerir(texto, productos, n = 6) {
  const t = normalizar(texto).trim()
  if (!t) return []
  return productos.map((p) => {
    const s = p.clave.startsWith(t) ? 3 : p.clave.split(/\s+/).some((w) => w.startsWith(t)) ? 2 : t.length >= 3 ? puntaje(t, p.texto) : 0
    return { p, s }
  }).filter((x) => x.s >= 0.75).sort((a, b) => b.s - a.s || b.p.tiendas - a.p.tiendas || a.p.texto.localeCompare(b.p.texto)).slice(0, n).map((x) => x.p)
}

/** "Alguien tiene pollo?" es una pregunta; "pollo" es un producto. */
export const esPregunta = (t) => /[¿?]/.test(t) || /^(alguien|quien|quienes|tienen|tenes|tiene|tendran|tendra|venden|vende|hay|habra|donde|cuanto|cuanta|cuantos|a que|a como|hasta que|que)\s/.test(normalizar(t.trim()))

/** Lo escrito, listo para preguntarlo a las tiendas. */
export function comoPregunta(t) {
  const x = t.replace(/[¿?]/g, '').trim()
  if (!x) return ''
  return esPregunta(t) ? `¿${x.charAt(0).toUpperCase()}${x.slice(1)}?` : `¿Tenés ${x}?`
}
