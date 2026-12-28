/** "Disponible ahora": textos y opciones de cada anuncio (migración 036). */
import { flujoDe } from './negocio.js'

export const TIPOS_ANUNCIO = {
  recien_hecho: { nombre: 'Recién hecho', boton: 'Pedir', frase: (a) => `Recién hecho: ${a.producto}` },
  ya_hay: { nombre: 'Ya hay', boton: 'Pedir', frase: (a) => `Ya hay ${a.producto}` },
  encargo: { nombre: 'Por encargo', boton: 'Encargar', frase: (a) => `${a.producto} por encargo` },
  espacio_libre: { nombre: 'Espacio libre', boton: 'Hacer cita', frase: (a) => `Espacio libre: ${a.producto}` },
  voy_pasando: { nombre: 'Voy pasando', boton: 'Apartar', frase: (a) => a.producto },
}

/** Cada negocio ve solo lo que le sirve. */
export function opcionesAnuncio(taxonomia, comercio) {
  const flujo = flujoDe(taxonomia, comercio)
  if (flujo === 'agenda_citas' || flujo === 'cotizacion_servicio') return ['espacio_libre']
  const cocina = taxonomia?.subPorSlug?.[comercio?.subcategoria]?.categoria?.slug === 'alimentos'
  return [...(cocina ? ['recien_hecho'] : []), 'ya_hay', 'encargo']
}

/** Zonas que le faltan al ambulante, empezando por donde anda. */
export const zonasQueFaltan = (a) => a.zonas.slice(Math.max(0, a.zonas.indexOf(a.zona)))
export const diaLargo = (f) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
