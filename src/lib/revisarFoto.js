/**
 * Filtro automático de fotos: detecta desnudos y contenido sexual ANTES de subirlas, en el mismo
 * teléfono (la foto no se manda a ninguna empresa). Modelo MobileNetV2 de nsfwjs (licencia MIT, 2.6 MB):
 * se descarga la primera vez que alguien elige una foto y queda guardado. No es infalible: por eso
 * también están los reportes y la revisión del coordinador.
 */
const LADO = 224
const TOPE = 0.5 // de 0 a 1: qué tan seguro debe estar para no dejarla pasar
// Orden de salida del modelo: dibujo, dibujo sexual, normal, sexual explícita, provocativa
const DIBUJO_SEXUAL = 1, SEXUAL = 3

let cargando = null
async function modelo() {
  cargando ??= (async () => {
    const [tf, { loadLayersModel }] = await Promise.all([import('@tensorflow/tfjs-core'), import('@tensorflow/tfjs-layers'), import('@tensorflow/tfjs-backend-cpu'), import('@tensorflow/tfjs-backend-webgl')])
    try { if (!(await tf.setBackend('webgl'))) await tf.setBackend('cpu') } catch { await tf.setBackend('cpu') }
    await tf.ready()
    return { tf, red: await loadLayersModel('/modelos/fotos/model.json') }
  })()
  try { return await cargando } catch (e) { cargando = null; throw e }
}

/** Puntaje de 0 a 1 de contenido sexual. canvas: la foto ya achicada. */
export async function puntajeSexual(canvas) {
  const { tf, red } = await modelo()
  const chico = document.createElement('canvas')
  chico.width = LADO; chico.height = LADO
  chico.getContext('2d').drawImage(canvas, 0, 0, LADO, LADO)
  const salida = tf.tidy(() => red.predict(tf.expandDims(tf.div(tf.cast(tf.browser.fromPixels(chico), 'float32'), 255), 0)))
  try { const p = await salida.data(); return p[DIBUJO_SEXUAL] + p[SEXUAL] } finally { salida.dispose() }
}

/**
 * true: pasó · null: no se pudo revisar (sin señal, teléfono muy viejo…). Si no pasa, lanza el aviso.
 */
export async function revisarFoto(canvas) {
  let p
  try {
    const espera = new Promise((_, no) => { setTimeout(() => no(new Error('tarda')), 45000) })
    p = await Promise.race([puntajeSexual(canvas), espera])
  } catch { return null }
  if (p >= TOPE) throw new Error('Esta foto no se puede subir: parece tener contenido sexual. Si es un error, probá con otra foto.')
  return true
}
