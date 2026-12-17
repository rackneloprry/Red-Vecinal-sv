/**
 * Compresión de imágenes en el navegador antes de subirlas a Supabase Storage.
 * Máximo 800 px en el lado mayor, WebP (o JPEG si el navegador no soporta WebP) calidad 0.7.
 */
import { supabase } from './supabase.js'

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
  return { blob, tipo, ancho, alto, bytesOriginal: archivo.size, bytesFinal: blob.size }
}

/**
 * Comprime y sube. carpeta: 'productos' | 'garaje' | 'comprobantes' | 'logos' | 'rutas'
 * Devuelve la URL pública.
 */
export async function subirImagen(archivo, carpeta) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Necesitás una sesión para subir fotos')
  const { blob, tipo } = await comprimirImagen(archivo)
  const ext = tipo === 'image/webp' ? 'webp' : 'jpg'
  const ruta = `${user.id}/${carpeta}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(ruta, blob, { contentType: tipo, cacheControl: '31536000', upsert: false })
  if (error) throw new Error(`No se pudo subir la foto: ${error.message}`)
  return supabase.storage.from(BUCKET).getPublicUrl(ruta).data.publicUrl
}

/**
 * Fotos de DUI: van al bucket PRIVADO "identidad" (solo el coordinador las ve y se
 * borran al decidir). Más resolución para que se lea el documento. Devuelve la ruta.
 */
export async function subirFotoPrivada(archivo, carpeta = 'dui') {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Necesitás una sesión para subir fotos')
  const { blob, tipo } = await comprimirImagen(archivo, 1400)
  const ruta = `${user.id}/${carpeta}/${crypto.randomUUID()}.${tipo === 'image/webp' ? 'webp' : 'jpg'}`
  const { error } = await supabase.storage.from('identidad').upload(ruta, blob, { contentType: tipo, upsert: false })
  if (error) throw new Error(`No se pudo subir la foto: ${error.message}`)
  return ruta
}
