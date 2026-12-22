/**
 * Ubicación: búsqueda de direcciones con OpenStreetMap (Nominatim) limitada a la
 * zona donde opera la Red (San Marcos), GPS del teléfono y detección de colonia
 * a partir del texto que escribe el vecino.
 *
 * Nominatim pide máximo 1 búsqueda por segundo: solo se busca al tocar "Buscar".
 */
import { metrosEntre } from './distancia.js'
import { normalizar } from './formato.js'

// Centro de San Marcos (San Salvador) y recuadro de búsqueda.
// Deja fuera Soyapango, que también tiene una "Col. 10 de Octubre".
export const CENTRO_ZONA = { lat: 13.6535, lng: -89.1682 } // 10 de Octubre, San Marcos
const CAJA = { oeste: -89.225, norte: 13.695, este: -89.150, sur: 13.620 }

export const dentroDeZona = (lat, lng) => lat <= CAJA.norte && lat >= CAJA.sur && lng >= CAJA.oeste && lng <= CAJA.este
/** ¿El punto está en El Salvador? (recuadro del país; la Red ya cubre todos sus vecindarios) */
const PAIS = { oeste: -90.15, norte: 14.46, este: -87.65, sur: 13.10 }
export const dentroDeElSalvador = (lat, lng) => lat <= PAIS.norte && lat >= PAIS.sur && lng >= PAIS.oeste && lng <= PAIS.este
/** Recuadro de búsqueda alrededor del vecindario (o todo el país si no tiene punto). */
const cajaDe = (colonia) => (colonia?.lat != null
  ? { oeste: Number(colonia.lng) - 0.03, norte: Number(colonia.lat) + 0.03, este: Number(colonia.lng) + 0.03, sur: Number(colonia.lat) - 0.03 }
  : PAIS)

/** Quita lo que los mapas no conocen (polígono, block, senda, casa) para buscar el vecindario. */
function soloLugar(texto) {
  return texto
    .replace(/\b(pol[ií]gono|pol\.?|block|bloque|blk|senda|pasaje|psje|casa|lote|#)\s*[\w-]*/gi, ' ')
    .replace(/[,#]+/g, ' ').replace(/\s+/g, ' ').trim()
}

async function nominatim(q, caja = CAJA) {
  const params = new URLSearchParams({
    q, format: 'jsonv2', limit: '3', countrycodes: 'sv', 'accept-language': 'es', bounded: '1',
    viewbox: `${caja.oeste},${caja.norte},${caja.este},${caja.sur}`,
  })
  const r = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, { headers: { Accept: 'application/json' } })
  if (!r.ok) throw new Error('El buscador de mapas no respondió. Probá de nuevo o marcá tu casa en el mapa.')
  const lista = await r.json()
  return lista.map((x) => ({ lat: Number(x.lat), lng: Number(x.lon), nombre: x.display_name })).filter((x) => dentroDeElSalvador(x.lat, x.lng))
}

/**
 * Busca la dirección escrita. Devuelve { lat, lng, exacta } o null.
 * exacta=false significa que solo se encontró el vecindario: el vecino debe acercar el pin.
 */
export async function buscarDireccion(texto, colonia) {
  const limpio = texto.trim()
  if (limpio.length < 3) return null
  const caja = cajaDe(colonia)
  const zona = [colonia?.distrito?.nombre, colonia?.distrito?.departamento].filter(Boolean).join(', ') || 'El Salvador'
  let r = await nominatim(`${limpio}, ${zona}`, caja)
  if (r.length) return { ...r[0], exacta: true }
  const lugar = soloLugar(limpio) || colonia?.nombre
  if (lugar && lugar !== limpio) {
    r = await nominatim(`${lugar}, ${zona}`, caja)
    if (r.length) return { ...r[0], exacta: false }
  }
  // Sin resultado: el punto del vecindario (el vecino acerca el pin a su casa)
  if (colonia?.lat != null) return { lat: Number(colonia.lat), lng: Number(colonia.lng), exacta: false }
  return null
}

/** GPS del teléfono. Lanza un Error con un mensaje claro si no se puede. */
export function miUbicacion() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Este teléfono no permite usar la ubicación.'))
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, precision: Math.round(p.coords.accuracy) }),
      (e) => reject(new Error(e.code === 1
        ? 'No diste permiso para usar tu ubicación. Podés escribir tu dirección o tocar tu casa en el mapa.'
        : 'No pudimos encontrar tu ubicación. Salí a un lugar con mejor señal o marcá tu casa en el mapa.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    )
  })
}

/**
 * Adivina el vecindario por lo que escribió el vecino ("10 de octubre segunda etapa" → c10-2).
 * Devuelve el id o null si no está claro (el vecino la elige con un toque).
 */
export function detectarColonia(texto, colonias) {
  const t = ` ${normalizar(texto).replace(/[^a-z0-9ª]+/g, ' ')} `
  if (/ cenizal /.test(t)) return colonias.find((c) => c.id === 'cenizal')?.id ?? null
  if (/ (urb|urbanizacion|urbanizaci) /.test(t)) return colonias.find((c) => c.id === 'urb10')?.id ?? null
  if (/ (10|diez) (de )?octubre /.test(t)) {
    if (/ (segunda|2da|2ª|2a) /.test(t) || / (2|ii|dos) etapa /.test(t) || / etapa (2|ii|dos) /.test(t)) return 'c10-2'
    if (/ (primera|1ra|1ª|1a) /.test(t) || / (1|i|uno) etapa /.test(t) || / etapa (1|i|uno) /.test(t)) return 'c10-1'
    return null
  }
  // Vecindarios que se agreguen después: por su nombre corto
  const porNombre = colonias.filter((c) => t.includes(` ${normalizar(c.corto).replace(/[^a-z0-9ª]+/g, ' ').trim()} `))
  return porNombre.length === 1 ? porNombre[0].id : null
}

/**
 * Del punto del GPS al vecindario: pregunta a OpenStreetMap qué lugar es y lo pasa por
 * detectarColonia. Devuelve el id o null (el vecino la elige con un toque).
 */
export async function coloniaDelPunto(lat, lng, colonias) {
  try {
    const params = new URLSearchParams({ lat: String(lat), lon: String(lng), format: 'jsonv2', zoom: '17', 'accept-language': 'es' })
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, { headers: { Accept: 'application/json' } })
    if (!r.ok) return null
    const x = await r.json()
    const a = x.address ?? {}
    return detectarColonia([a.neighbourhood, a.suburb, a.quarter, a.residential, x.display_name].filter(Boolean).join(' , '), colonias)
  } catch { return null }
}

/** Vecindario del negocio más cercano al punto (respaldo si OpenStreetMap no reconoce el vecindario). */
export function coloniaPorNegocios(punto, comercios = [], maxMetros = 1500) {
  let mejor = null
  for (const c of comercios) {
    if (c.lat == null || c.lng == null || !c.colonia_id) continue
    const m = metrosEntre(punto, c)
    if (m != null && m <= maxMetros && (!mejor || m < mejor.m)) mejor = { m, id: c.colonia_id }
  }
  return mejor?.id ?? null
}
