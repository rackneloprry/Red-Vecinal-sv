/** Pantalla de la llamada dentro de la app: llamar, sonar, contestar, hablar y colgar (migración 048). */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Mic, MicOff, Phone, PhoneOff } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { desbloquearAudio, sonarTimbre } from '../lib/alertas.js'
import { abrirMicrofono, alLlamar, conectar, llamarPorApp, ofrecer, puedeLlamar, responder } from '../lib/llamada.js'
import { cx } from './ui.jsx'

const SUENA_MS = 45000
const reloj = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

export function BotonLlamar({ tipo, refId, comercioId, nombre, className, contorno, texto = 'Llamar por la app' }) {
  if (!puedeLlamar()) return null
  return (
    <button type="button" onClick={() => llamarPorApp({ tipo, ref: refId, comercioId, nombre })}
      className={cx('flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-3 text-base font-bold active:scale-[.98]', contorno ? 'bg-white text-vecinal-800 ring-1 ring-vecinal-300' : 'bg-vecinal-700 text-white', className)}><Phone className="h-5 w-5" /> {texto}</button>
  )
}

export default function Llamadas() {
  const { sesion, avisar } = useApp()
  const uid = sesion?.user?.id
  const [ll, setLl] = useState(null) // { id, nombre, fase: saliendo | entrante | conectando | hablando, oferta }
  const [mudo, setMudo] = useState(false)
  const [seg, setSeg] = useState(0)
  const actual = useRef(null)
  actual.current = ll
  const pc = useRef(null)
  const mic = useRef(null)
  const audio = useRef(null)
  const corte = useRef(null)
  const vez = useRef(0) // si se cuelga mientras algo se está preparando, eso ya no sigue
  const vistas = useRef(new Set()) // entrantes que ya se rechazaron o terminaron

  const poner = (x) => { actual.current = x; setLl(x) }
  const cerrar = useCallback((texto, tipo) => {
    vez.current++
    clearTimeout(corte.current); corte.current = null
    pc.current?.close(); pc.current = null
    mic.current?.getTracks().forEach((t) => t.stop()); mic.current = null
    if (audio.current) audio.current.srcObject = null
    if (actual.current?.id) vistas.current.add(actual.current.id)
    navigator.vibrate?.(0)
    actual.current = null; setLl(null); setMudo(false); setSeg(0)
    if (texto) avisar(texto, tipo)
  }, [avisar])
  const colgar = useCallback((texto) => {
    const id = actual.current?.id
    cerrar(texto)
    if (id) rpc('terminar_llamada', { p_id: id }).catch(() => {})
  }, [cerrar])

  const enlazar = async (v) => {
    const m = await abrirMicrofono()
    if (v !== vez.current) { m.getTracks().forEach((t) => t.stop()); return null }
    mic.current = m
    const c = await conectar(m, {
      alOir: (s) => { if (audio.current) { audio.current.srcObject = s; audio.current.play().catch(() => {}) } },
      alCambiar: (e) => {
        if (v !== vez.current) return
        clearTimeout(corte.current)
        if (e === 'connected') poner({ ...actual.current, fase: 'hablando' })
        else if (e === 'failed') colgar(actual.current?.fase === 'hablando' ? 'Se cortó la llamada' : 'No se pudo conectar. Probá con otra señal o escribile')
        else if (e === 'disconnected') corte.current = setTimeout(() => { if (v === vez.current) colgar('Se cortó la llamada') }, 10000)
      },
    })
    if (v !== vez.current) { c.close(); return null }
    pc.current = c
    return c
  }

  const llamar = async ({ tipo, ref, comercioId, nombre }) => {
    if (actual.current) return
    if (!puedeLlamar()) { avisar('Este navegador no permite llamadas. Escribile', 'error'); return }
    if (!(await pedirAutorizacion()) || actual.current) return
    const v = ++vez.current
    poner({ nombre, fase: 'saliendo' })
    try {
      const c = await enlazar(v)
      if (!c) return
      const oferta = await ofrecer(c)
      if (v !== vez.current) return
      const r = await rpc('iniciar_llamada', { p_tipo: tipo, p_ref: ref, p_comercio: comercioId, p_oferta: oferta })
      if (v !== vez.current) { rpc('terminar_llamada', { p_id: r.id }).catch(() => {}); return }
      poner({ ...actual.current, id: r.id })
      corte.current = setTimeout(() => { if (v === vez.current && actual.current?.fase === 'saliendo') colgar('No contestó. Podés escribirle') }, SUENA_MS)
    } catch (e) { if (v === vez.current) cerrar(e.message, 'error') }
  }
  const llamarRef = useRef(llamar)
  llamarRef.current = llamar
  useEffect(() => alLlamar((x) => llamarRef.current(x)), [])

  const contestar = async () => {
    const { id, oferta } = actual.current
    const v = ++vez.current
    poner({ ...actual.current, fase: 'conectando' })
    navigator.vibrate?.(0)
    try {
      const c = await enlazar(v)
      if (!c) return
      const respuesta = await responder(c, oferta)
      if (v !== vez.current) return
      await rpc('contestar_llamada', { p_id: id, p_respuesta: respuesta })
      corte.current ??= setTimeout(() => { if (v === vez.current && actual.current?.fase !== 'hablando') colgar('No se pudo conectar. Probá con otra señal o escribile') }, 20000)
    } catch (e) { if (v === vez.current) { const terminada = /terminó/.test(e.message); if (terminada) cerrar(e.message, 'error'); else { cerrar(e.message, 'error'); rpc('terminar_llamada', { p_id: id }).catch(() => {}) } } }
  }

  // Mira si algo cambió: me llaman, me contestaron o el otro colgó
  const revisar = useCallback(async () => {
    if (!uid) return
    const a = actual.current
    if (!a) {
      const r = (await q(supabase.rpc('llamada_entrante')).catch(() => null))?.[0]
      if (r && !actual.current && !vistas.current.has(r.id)) { vez.current++; poner({ id: r.id, nombre: r.de_nombre.split(' —')[0], fase: 'entrante', oferta: r.oferta }) }
      return
    }
    if (!a.id) return
    const r = await q(supabase.from('llamadas').select('estado, respuesta, contestada_por').eq('id', a.id).maybeSingle()).catch(() => undefined)
    if (r === undefined || actual.current?.id !== a.id) return // sin señal un momento
    const fase = actual.current.fase
    if (!r || ['terminada', 'rechazada', 'perdida'].includes(r.estado)) { cerrar(fase === 'entrante' ? null : r?.estado === 'rechazada' ? 'No puede contestar ahora. Escribile' : 'Llamada terminada'); return }
    if (r.estado !== 'en_curso') return
    if (fase === 'entrante') { cerrar(null); return } // contestó otra persona del equipo
    if (fase === 'saliendo' && r.respuesta && pc.current?.signalingState === 'have-local-offer') {
      const v = vez.current
      clearTimeout(corte.current)
      poner({ ...actual.current, fase: 'conectando' })
      corte.current = setTimeout(() => { if (v === vez.current && actual.current?.fase !== 'hablando') colgar('No se pudo conectar. Probá con otra señal o escribile') }, 20000)
      try { await pc.current.setRemoteDescription({ type: 'answer', sdp: r.respuesta }) } catch { if (v === vez.current) colgar('No se pudo conectar') }
    }
  }, [uid, cerrar, colgar])
  useEffect(() => {
    if (!uid) return undefined
    revisar()
    const canal = supabase.channel('llamadas-app').on('postgres_changes', { event: '*', schema: 'public', table: 'llamadas' }, () => revisar()).subscribe()
    const volver = () => { if (document.visibilityState === 'visible') revisar() }
    document.addEventListener('visibilitychange', volver)
    return () => { supabase.removeChannel(canal); document.removeEventListener('visibilitychange', volver) }
  }, [uid, revisar])
  // Durante la llamada también se pregunta cada 3 s, por si el aviso en vivo no llegó
  const activa = Boolean(ll)
  useEffect(() => { if (!activa) return undefined; const t = setInterval(revisar, 3000); return () => clearInterval(t) }, [activa, revisar])
  // El sonido necesita que la persona haya tocado la pantalla alguna vez
  useEffect(() => { const h = () => { desbloquearAudio() }; document.addEventListener('pointerdown', h, { once: true }); return () => document.removeEventListener('pointerdown', h) }, [])
  const fase = ll?.fase
  useEffect(() => {
    if (fase === 'entrante') { const s = () => { sonarTimbre(3); navigator.vibrate?.([600, 300, 600]) }; s(); const t = setInterval(s, 2500); return () => clearInterval(t) }
    if (fase === 'hablando') { const i = Date.now(); const t = setInterval(() => setSeg(Math.floor((Date.now() - i) / 1000)), 1000); return () => clearInterval(t) }
    return undefined
  }, [fase])

  const callar = () => { const n = !mudo; mic.current?.getAudioTracks().forEach((t) => { t.enabled = !n }); setMudo(n) }
  return (
    <>
      <audio ref={audio} autoPlay className="hidden" />
      {ll && (
        <div className="fixed inset-0 z-[95] flex flex-col items-center justify-between bg-vecinal-900 px-6 pb-[max(3rem,env(safe-area-inset-bottom))] pt-24 text-white" role="dialog" aria-modal="true" aria-label={`Llamada con ${ll.nombre}`}>
          <div className="text-center">
            <span className={cx('mx-auto flex h-28 w-28 items-center justify-center rounded-full bg-white/15', fase !== 'hablando' && 'animate-pulse')}><Phone className="h-12 w-12" /></span>
            <p className="mt-6 text-3xl font-black leading-tight">{ll.nombre}</p>
            <p className="mt-2 text-xl tabular-nums text-white/80" aria-live="polite">{fase === 'entrante' ? 'Te está llamando' : fase === 'saliendo' ? (ll.id ? 'Llamando…' : 'Preparando…') : fase === 'conectando' ? 'Conectando…' : reloj(seg)}</p>
          </div>
          <div className="flex w-full max-w-xs items-start justify-around">
            {fase === 'entrante' ? <>
              <Redondo rojo texto="No puedo" onClick={() => colgar()}><PhoneOff className="h-9 w-9" /></Redondo>
              <Redondo texto="Contestar" onClick={contestar}><Phone className="h-9 w-9" /></Redondo>
            </> : <>
              {fase === 'hablando' && <Redondo gris activo={mudo} texto={mudo ? 'Activar micrófono' : 'Silenciar'} onClick={callar}>{mudo ? <MicOff className="h-8 w-8" /> : <Mic className="h-8 w-8" />}</Redondo>}
              <Redondo rojo texto="Colgar" onClick={() => colgar()}><PhoneOff className="h-9 w-9" /></Redondo>
            </>}
          </div>
        </div>
      )}
    </>
  )
}

function Redondo({ rojo, gris, activo, texto, onClick, children }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={gris ? Boolean(activo) : undefined} className="flex w-28 flex-col items-center gap-2 text-center text-base font-bold active:scale-95">
      <span className={cx('flex h-20 w-20 items-center justify-center rounded-full text-white', rojo ? 'bg-red-600' : gris ? (activo ? 'bg-white/50' : 'bg-white/20') : 'bg-[#16a34a]')}>{children}</span>{texto}
    </button>
  )
}
