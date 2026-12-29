/**
 * Entender lo que el vecino pide como se lo diría a la tendera:
 *   "hola quiero frijoles, cafe arros y cuanto cuesta un huevo?"
 * → [{ texto: 'frijoles' }, { texto: 'cafe' }, { texto: 'arros' }, { texto: 'huevo', pregunta: true }]
 * y buscar cada cosa en los productos de una tienda, perdonando errores ("arros",
 * "guevos"), plurales y formas de decir ("coca" = Coca-Cola, "fresco" = jugo).
 * Todo corre en el teléfono: no se manda nada a ningún servidor.
 */
import { normalizar } from './formato.js'

// Palabras de cortesía y de relleno que no son productos
const RELLENO = new Set(`hola buenas buenos buen dia dias tarde tardes noche noches que tal como esta estan saludos
  quiero quisiera queria deme dame deme me da regala regaleme regalame vendame vendeme porfa porfavor favor por
  necesito ocupo busco buscaba andaba tiene tienen tenes tendra tendran hay habra venden vende
  alguien quien quienes
  y e o de del la el los las un una unos unas uno al con para mi me se le lo su sus tambien mas
  gracias please ok bueno entonces ahi si no`.split(/\s+/).filter(Boolean))

const NUMEROS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20, docena: 12, media: 0.5, medio: 0.5 }
const UNIDADES = new Set('libra libras lb lbs bolsa bolsas paquete paquetes botella botellas litro litros lata latas sobre sobres caja cajas unidad unidades bolsita bolsitas'.split(' '))

const PREGUNTA_PRECIO = /\b(cuanto (cuestan|cuesta|valen|vale|salen|sale|estan|esta)|a como (estan|esta|son|es|dan|da)|que precio|precio de|a cuanto)\b/

/** Formas de decir → palabras que aparecen en el nombre del producto */
const SINONIMOS = {
  coca: ['coca', 'cola'], cocacola: ['coca', 'cola'], gaseosa: ['coca', 'pepsi', 'gaseosa', 'fanta', 'sprite', 'kolashampan', 'uva', 'salva'],
  soda: ['gaseosa', 'coca', 'pepsi'], refresco: ['gaseosa', 'coca', 'jugo'], fresco: ['fresco', 'jugo', 'horchata', 'ensalada'],
  agua: ['agua', 'cristal'], bolsita: ['bolsa'], churro: ['boquita', 'churro', 'diana', 'chips'], churritos: ['boquita', 'diana'],
  boquitas: ['boquita', 'diana', 'chips', 'churro'], tortilla: ['tortilla'], huevo: ['huevo'], blanquillo: ['huevo'],
  jabon: ['jabon', 'xtra'], detergente: ['detergente', 'rinso', 'ace', 'xedex'], cloro: ['cloro', 'magia blanca', 'lejia'],
  papel: ['papel', 'higienico'], confort: ['papel', 'higienico'], consome: ['consome', 'malher', 'cubito'], cubito: ['consome', 'cubito'],
  pan: ['pan', 'semita', 'bimbo'], panito: ['pan'], leche: ['leche'], cafe: ['cafe', 'coscafe', 'musun', 'nescafe'],
  maseca: ['maseca', 'harina'], harina: ['harina', 'maseca'], frijol: ['frijol'], frijoles: ['frijol'], arroz: ['arroz'],
  azucar: ['azucar'], aceite: ['aceite', 'orisol', 'mazola'], sal: ['sal'], galleta: ['galleta', 'pozuelo', 'chiky'],
  pupusa: ['pupusa'], tamal: ['tamal'], almuerzo: ['almuerzo'], sopa: ['sopa'], jugo: ['jugo', 'del valle', 'tampico'],
}

/** Raíz sencilla: sin acentos, sin plural (huevos→huevo, frijoles→frijol, panes→pan) */
export function raiz(palabra) {
  let w = normalizar(palabra).replace(/[^a-z0-9ñ]/g, '')
  if (w.length > 4 && w.endsWith('es') && !/[aeiou]es$/.test(w)) w = w.slice(0, -2)
  else if (w.length > 3 && w.endsWith('s')) w = w.slice(0, -1)
  return w
}

const SINONIMOS_RAIZ = {}
for (const [k, v] of Object.entries(SINONIMOS)) {
  const r = raiz(k)
  SINONIMOS_RAIZ[r] = [...new Set([...(SINONIMOS_RAIZ[r] ?? []), ...v.flatMap((x) => x.split(' ')).map(raiz)])]
}

function distancia(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
  }
  return d[a.length][b.length]
}

/** ¿Se parecen dos palabras? (permite un error en palabras de 4+ letras, dos en 7+) */
function parecidas(a, b) {
  if (a === b) return 1
  if (a.length >= 3 && (b.startsWith(a) || a.startsWith(b)) && Math.min(a.length, b.length) >= 3) return 0.85
  const tope = a.length >= 7 ? 2 : a.length >= 4 ? 1 : 0
  if (!tope) return 0
  // errores comunes al escribir: s/z/c, b/v, y/ll, h muda, g/hu (guevo)
  const suave = (w) => w.replace(/^gu(?=[ei])/, 'hu').replace(/^h/, '').replace(/[zc](?=[ei])/g, 's').replace(/z/g, 's').replace(/v/g, 'b').replace(/ll/g, 'y')
  if (suave(a) === suave(b)) return 0.9
  return distancia(a, b) <= tope || distancia(suave(a), suave(b)) <= tope ? 0.75 : 0
}

/** Parte la frase del vecino en cosas que busca. */
export function entenderPedido(frase) {
  const limpio = normalizar(frase).replace(/[¿¡!]/g, ' ')
  // Separadores: comas, puntos, "y", "e", saltos de línea, signos de pregunta
  const partes = limpio.split(/[,.;:\n?]+|\s+(?:y|e|tambien|ademas)\s+/).map((p) => p.trim()).filter(Boolean)
  const res = []
  for (const parte of partes) {
    const pregunta = PREGUNTA_PRECIO.test(parte)
    const palabras = parte.replace(PREGUNTA_PRECIO, ' ').split(/\s+/).filter(Boolean)
    let cantidad = null
    const utiles = []
    for (let i = 0; i < palabras.length; i++) {
      const w = palabras[i]
      if (/^\d+([.,]\d+)?$/.test(w)) { cantidad = Number(w.replace(',', '.')); continue }
      if (w === 'media' && palabras[i + 1] === 'docena') { cantidad = 6; i++; continue }
      if (NUMEROS[w] != null && (utiles.length === 0)) { cantidad = (cantidad ?? 1) * NUMEROS[w]; continue }
      if (UNIDADES.has(w) && utiles.length === 0) continue
      if (RELLENO.has(w)) continue
      utiles.push(w)
    }
    if (!utiles.length) continue
    res.push({ texto: utiles.join(' '), cantidad: cantidad && cantidad >= 1 ? Math.round(cantidad) : null, pregunta })
  }
  return res
}

/** Parte una frase en renglones de lista (sin buscar en tiendas). */
export function renglonesDeFrase(frase) {
  return entenderPedido(frase).map(({ texto, cantidad }) => ({ texto, cantidad: cantidad ?? 1 }))
}

const cacheNombre = new Map()
function palabrasDe(nombre) {
  let p = cacheNombre.get(nombre)
  if (!p) { p = normalizar(nombre).replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter((w) => w.length >= 2).map(raiz); cacheNombre.set(nombre, p) }
  return p
}

/** Puntaje 0..1 de qué tan bien un producto responde a lo que se busca. */
export function puntaje(busqueda, nombreProducto) {
  const consulta = normalizar(busqueda).split(/\s+/).filter((w) => w && !RELLENO.has(w)).map(raiz).filter(Boolean)
  if (!consulta.length) return 0
  const nombre = palabrasDe(nombreProducto)
  let total = 0
  for (const q of consulta) {
    const objetivos = [q, ...(SINONIMOS_RAIZ[q] ?? [])]
    let mejor = 0
    for (const o of objetivos) for (const w of nombre) mejor = Math.max(mejor, parecidas(o, w) * (o === q ? 1 : 0.9))
    total += mejor
  }
  return total / consulta.length
}

/** Productos de una tienda que responden a lo que se busca, del mejor al peor. */
export function buscarEn(busqueda, productos, minimo = 0.7) {
  return productos
    .filter((p) => p.tipo !== 'servicio' && p.activo !== false)
    .map((p) => ({ p, s: puntaje(busqueda, p.nombre) - (p.stock === 0 ? 0.05 : 0) }))
    .filter((x) => x.s >= minimo)
    .sort((a, b) => b.s - a.s || a.p.precio - b.p.precio)
    .map((x) => x.p)
}

// ---------- Lo más pedido a esta hora ----------
/** Lo que se suele pedir en cada franja del día, mientras no haya pedidos reales para aprender. */
const POR_HORA = [
  { desde: 4, hasta: 10, palabras: ['pan', 'huevo', 'leche', 'cafe', 'tortilla', 'frijol', 'crema', 'queso', 'azucar', 'tamal'] },
  { desde: 10, hasta: 14, palabras: ['tortilla', 'almuerzo', 'gaseosa', 'coca', 'consome', 'arroz', 'fresco', 'agua', 'sopa', 'aceite'] },
  { desde: 14, hasta: 18, palabras: ['pan', 'semita', 'quesadilla', 'boquita', 'galleta', 'jugo', 'gaseosa', 'tortilla', 'cafe', 'pupusa'] },
  { desde: 18, hasta: 28, palabras: ['pupusa', 'pan', 'leche', 'cafe', 'huevo', 'gaseosa', 'horchata', 'agua', 'galleta', 'frijol'] },
]

export function horaSV(fecha = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/El_Salvador' }).format(fecha))
}

/**
 * Ordena los productos de una tienda para mostrar primero lo que más sirve:
 * 1) lo que este vecino pide siempre, 2) lo más pedido en la Red a esta hora,
 * 3) lo típico de esta hora, 4) el orden que puso la tienda.
 * Devuelve [{ p, motivo: 'tuyo' | 'ahora' | null }].
 */
export function ordenarParaAhora(productos, { mios = {}, red = {}, hora = horaSV() } = {}) {
  const h = hora < 4 ? hora + 24 : hora
  const franja = POR_HORA.find((f) => h >= f.desde && h < f.hasta) ?? POR_HORA[0]
  return productos
    .map((p, i) => {
      const nombre = palabrasDe(p.nombre)
      const tipica = franja.palabras.findIndex((w) => nombre.some((n) => n === w || n.startsWith(w)))
      const puntos = (mios[p.id] ?? 0) * 1000 + (red[p.id] ?? 0) * 20 + (tipica >= 0 ? 10 - tipica : 0) - (p.stock === 0 ? 5000 : 0)
      const motivo = mios[p.id] ? 'tuyo' : (red[p.id] ?? 0) >= 2 ? 'ahora' : null
      return { p, puntos, i, motivo }
    })
    .sort((a, b) => b.puntos - a.puntos || a.i - b.i)
}

/**
 * Interpreta la frase completa contra los productos de una tienda.
 * Si alguien dice "café arroz" sin coma, se separa en dos cosas cuando cada
 * palabra encuentra su producto por separado.
 * Devuelve [{ texto, cantidad, pregunta, opciones: [productos] }].
 */
export function interpretar(frase, productos) {
  const res = []
  for (const it of entenderPedido(frase)) {
    const palabras = it.texto.split(' ')
    const entero = buscarEn(it.texto, productos)
    if (palabras.length > 1) {
      const sueltas = palabras.map((w) => ({ w, op: buscarEn(w, productos, 0.8) }))
      const conProducto = sueltas.filter((x) => x.op.length)
      const distintos = new Set(conProducto.map((x) => x.op[0].id))
      // Varias palabras que apuntan a productos distintos: eran varias cosas
      if (distintos.size >= 2) {
        for (const x of sueltas) {
          if (x.op.length) res.push({ ...it, texto: x.w, opciones: x.op })
          else if (!entero.length && x.w.length >= 3) res.push({ ...it, texto: x.w, opciones: [] })
        }
        continue
      }
      if (!entero.length && conProducto.length === 1) {
        res.push({ ...it, opciones: conProducto[0].op })
        continue
      }
    }
    res.push({ ...it, opciones: entero })
  }
  return res
}

/**
 * Cuántas unidades trae un producto que se vende en paquete:
 * "Huevos (cartón de 30)" → 30, "Pan francés (4)" → 4, "Docena de huevos" → 12. Si no, 1.
 */
export function unidadesPorPaquete(nombre) {
  const n = normalizar(nombre)
  if (/\bmedia docena\b/.test(n)) return 6
  if (/\bdocena\b/.test(n)) return 12
  const m = n.match(/\b(carton|caja|fardo|paquete|bolsa|six|pack|bandeja)\b[^\d]{0,6}(\d{1,3})\b/) || n.match(/\((\d{1,3})\)/)
  const k = m ? Number(m[m.length - 1]) : 1
  return k > 1 && k <= 500 ? k : 1
}

/** Cuántos paquetes hay que comprar para tener `cantidad` unidades. */
export function paquetesPara(producto, cantidad = 1) {
  const n = unidadesPorPaquete(producto.nombre)
  return n > 1 ? Math.max(1, Math.ceil(cantidad / n)) : Math.max(1, cantidad)
}
