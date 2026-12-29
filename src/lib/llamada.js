/** Llamada de voz dentro de la app (migración 048): va de un teléfono al otro por WebRTC. No se graba. */
import { supabase } from './supabase.js'

let pedir = null
/** Llamada.jsx (montada una vez en App) escucha aquí los pedidos de llamar. */
export const alLlamar = (fn) => { pedir = fn; return () => { pedir = null } }
/** tipo: 'consulta' | 'dias' | 'trabajo'. ref puede faltar en 'consulta': se crea la conversación. */
export const llamarPorApp = ({ tipo, ref = null, comercioId, nombre }) => pedir?.({ tipo, ref, comercioId, nombre })

export const puedeLlamar = () => Boolean(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia)

const DIRECTA = { iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }], puente: false }
async function red() {
  try {
    const espera = new Promise((_, no) => { setTimeout(() => no(new Error('tarda')), 5000) })
    const { data, error } = await Promise.race([supabase.functions.invoke('llamada-red', { body: {} }), espera])
    return error || !data?.iceServers ? DIRECTA : data
  } catch { return DIRECTA }
}

const VOZ = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
export async function abrirMicrofono() {
  try { return await navigator.mediaDevices.getUserMedia({ audio: VOZ }) } catch (e) {
    throw new Error(e?.name === 'NotAllowedError' ? 'Permití el micrófono en tu teléfono para poder llamar' : 'No se pudo usar el micrófono')
  }
}

/**
 * Altavoz o auricular. En Android, Chrome los presenta como "micrófonos" (Speakerphone, Headset earpiece)
 * y el que se abre decide también por dónde se oye. Devuelve null si el teléfono no deja elegir (iPhone,
 * computadora) o si hay audífonos conectados: ahí el sonido ya va a los audífonos.
 */
export async function salidas() {
  const lista = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'audioinput')
  const id = (re) => lista.find((d) => re.test(d.label))?.deviceId
  if (id(/bluetooth|wired|usb/i)) return null
  const altavoz = id(/speakerphone/i), auricular = id(/earpiece/i)
  return altavoz && auricular ? { altavoz, auricular } : null
}

/** Cambia por dónde se oye sin cortar la llamada. Devuelve el micrófono nuevo; si falla, sigue el de antes. */
export async function cambiarSalida(pc, microfono, deviceId, mudo) {
  const nuevo = await navigator.mediaDevices.getUserMedia({ audio: { ...VOZ, deviceId: { exact: deviceId } } })
  const [pista] = nuevo.getAudioTracks()
  pista.enabled = !mudo
  try {
    if (pc.signalingState === 'closed') throw new Error('terminó')
    await pc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track)?.replaceTrack(pista)
  } catch (e) { pista.stop(); throw e }
  microfono?.getTracks().forEach((t) => t.stop())
  return nuevo
}

/** Conexión lista para ofrecer o responder. alCambiar recibe el estado: connected, disconnected, failed… */
export async function conectar(microfono, { alCambiar, alOir }) {
  const r = await red()
  // Con puente toda la voz pasa por ahí: conecta con datos móviles y no se ve la dirección de internet del otro
  const pc = new RTCPeerConnection({ iceServers: r.iceServers, iceTransportPolicy: r.puente ? 'relay' : 'all' })
  microfono.getTracks().forEach((t) => pc.addTrack(t, microfono))
  pc.ontrack = (e) => alOir(e.streams[0] ?? new MediaStream([e.track]))
  pc.onconnectionstatechange = () => alCambiar(pc.connectionState)
  return pc
}

/** Espera las rutas de conexión para mandarlas todas juntas (máximo 3 s). */
async function completa(pc) {
  if (pc.iceGatheringState !== 'complete') {
    await new Promise((listo) => {
      const t = setTimeout(listo, 3000)
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); listo() } })
    })
  }
  return pc.localDescription.sdp
}
export async function ofrecer(pc) { await pc.setLocalDescription(await pc.createOffer()); return completa(pc) }
export async function responder(pc, oferta) {
  await pc.setRemoteDescription({ type: 'offer', sdp: oferta })
  await pc.setLocalDescription(await pc.createAnswer())
  return completa(pc)
}
