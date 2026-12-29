/**
 * Compresión de imágenes en el navegador antes de subirlas a Supabase Storage.
 * Máximo 800 px en el lado mayor, WebP (o JPEG si el navegador no soporta WebP) calidad 0.7.
 */
import { supabase, rpc } from './supabase.js'
import { revisarFoto } from './revisarFoto.js'

const BUCKET = 'imagenes-red'
const MAX_LADO = 800
const CALIDAD = 0.7

function cargarImagen(archivo) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(archivo)
    const img = new Image()
    img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen')) }
    img.src = url
  })
}

function aBlob(canvas, tipo) {
  return new Promise((resolve) => canvas.toBlob(resolve, tipo, CALIDAD))
}

export async function comprimirImagen(archivo, maxLado = MAX_LADO) {
  if (!archivo?.type?.startsWith('image/')) throw new Error('El archivo no es una imagen')
  let fuente
  try {
    fuente = await createImageBitmap(archivo, { imageOrientation: 'from-image' })
  } catch {
    fuente = await cargarImagen(archivo)
  }
  const escala = Math.min(1, maxLado / Math.max(fuente.width, fuente.height))
  const ancho = Math.round(fuente.width * escala)
  const alto = Math.round(fuente.height * escala)
  const canvas = document.createElement('canvas')
  canvas.width = ancho
  canvas.height = alto
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, ancho, alto)
  ctx.drawImage(fuente, 0, 0, ancho, alto)
  fuente.close?.()

  let blob = await aBlob(canvas, 'image/webp')
  let tipo = 'image/webp'
  if (!blob || blob.type !== 'image/webp') {
    blob = await aBlob(canvas, 'image/jpeg')
    tipo = 'image/jpeg'
  }
  if (!blob) throw new Error('No se pudo comprimir la imagen')
  return { blob, tipo, ancho, alto, canvas, bytesOriginal: archivo.size, bytesFinal: blob.size }
}

/**
 * Comprime y sube. carpeta: 'productos' | 'garaje' | 'logos' | 'rutas'. Lo privado va por subirFotoPrivada.
 * Devuelve la URL pública.
 */
export async function subirImagen(archivo, carpeta) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Necesitás una sesión para subir fotos')
  const { blob, tipo, canvas } = await comprimirImagen(archivo)
  const pasa = await revisarFoto(canvas) // desnudos: no sube y avisa
  const ext = tipo === 'image/webp' ? 'webp' : 'jpg'
  const ruta = `${user.id}/${carpeta}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(ruta, blob, { contentType: tipo, cacheControl: '31536000', upsert: false })
  if (error) throw new Error(`No se pudo subir la foto: ${error.message}`)
  const url = supabase.storage.from(BUCKET).getPublicUrl(ruta).data.publicUrl
  if (pasa === null) rpc('foto_sin_revisar', { p_url: url }).catch(() => {}) // el filtro no cargó: la mira el coordinador
  return url
}

/**
 * Fotos de DUI: van al bucket PRIVADO "identidad" (solo el coordinador las ve y se
 * borran al decidir). Más resolución para que se lea el documento. Devuelve la ruta.
 * Con bucket 'comprobantes': los ve quien los subió y el negocio del pedido.
 * Lo que va a otra persona pasa por el filtro; lo que solo ve el coordinador (DUI, capturas de reportes), no.
 */
export async function subirFotoPrivada(archivo, carpeta = 'dui', bucket = 'identidad') {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Necesitás una sesión para subir fotos')
  const { blob, tipo, canvas } = await comprimirImagen(archivo, 1400)
  if (bucket !== 'identidad') await revisarFoto(canvas)
  const ruta = `${user.id}/${carpeta}/${crypto.randomUUID()}.${tipo === 'image/webp' ? 'webp' : 'jpg'}`
  const { error } = await supabase.storage.from(bucket).upload(ruta, blob, { contentType: tipo, upsert: false })
  if (error) throw new Error(`No se pudo subir la foto: ${error.message}`)
  return ruta
}

/** Dirección temporal (10 min) de un comprobante. Los pedidos viejos traen la dirección completa. */
export async function verComprobante(ruta) {
  if (!ruta || /^https?:/.test(ruta)) return ruta || null
  const { data, error } = await supabase.storage.from('comprobantes').createSignedUrl(ruta, 600)
  if (error) throw new Error('No se pudo abrir el comprobante')
  return data.signedUrl
}

/** Direcciones temporales (1 hora) de las fotos privadas de una solicitud. */
export async function verFotosSolicitud(rutas) {
  if (!rutas?.length) return []
  const { data, error } = await supabase.storage.from('solicitudes').createSignedUrls(rutas, 3600)
  if (error) throw new Error('No se pudieron abrir las fotos')
  return data.map((x) => x.signedUrl).filter(Boolean)
}
