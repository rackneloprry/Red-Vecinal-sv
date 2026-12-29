/**
 * Chat dentro del pedido (estilo Uber): vecino, negocio y repartidor se escriben sin
 * compartir sus números. Respuestas rápidas, notas de voz y "Llamar" solo mientras el
 * pedido está activo. Se cierra 2 horas después de entregado o cancelado (queda para leer).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { MessageCircle, Mic, Phone, Send, Trash2, Lock, Play, Pause } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hora } from '../lib/formato.js'
import { sonarTimbre } from '../lib/alertas.js'
import { BotonFoto, FotoMensaje } from './FotoChat.jsx'
import { AccionesChat, ConOpciones, MensajeBorrado, esBorrado, marcaEditado } from './OpcionesChat.jsx'
import { Hoja, Cargando, ErrorCaja, inputClase, cx } from './ui.jsx'

const RAPIDAS = {
  cliente: ['¿Cuánto falta?', 'Ya estoy en la casa', 'Toquen fuerte, por favor', 'Déjelo con el vigilante', 'Gracias 🙏'],
  comercio: ['Ya estamos preparando su pedido', 'Se nos acabó un producto, ¿lo cambiamos?', 'Su pedido ya salió', '¿Me confirma la dirección?', 'Gracias por su compra 🙏'],
  repartidor: ['Voy en camino', 'Llego en 5 minutos', 'Ya estoy afuera', 'No encuentro la casa, ¿me da una referencia?', 'Entregado, gracias 🙏'],
  coordinador: ['Hola, le escribe la coordinación de Red Vecinal'],
}
const QUIEN = { cliente: 'Vecino', comercio: 'Negocio', repartidor: 'Repartidor', coordinador: 'Red Vecinal' }
const MAX_SEG = 60

export function chatAbierto(p) {
  if (!p) return false
  if (!['entregado', 'cancelado'].includes(p.estado)) return true
  const fin = p.entregado_at || p.cancelado_at || p.created_at
  return Date.now() - new Date(fin).getTime() < 2 * 3600e3
}
const pedidoActivo = (p) => p && !['entregado', 'cancelado'].includes(p.estado)

/** Mensajes sin leer de mis pedidos. Suena cuando llega uno nuevo (si no está abierto). */
export function useChatsSinLeer({ abierto } = {}) {
  const { sesion } = useApp()
  const uid = sesion?.user?.id
  const abiertoRef = useRef(abierto)
  abiertoRef.current = abierto
  const r = useConsulta(
    async () => {
      const { data, error } = await supabase.rpc('chats_sin_leer')
      if (error) return {}
      return Object.fromEntries((data ?? []).map((x) => [x.pedido_id, x.sin_leer]))
    },
    [uid],
    {
      activo: !!uid,
      tablas: [{ tabla: 'mensajes_pedido' }],
      onCambio: (pl) => {
        const m = pl?.new
        if (pl?.eventType === 'INSERT' && m && m.autor_id !== uid && m.pedido_id !== abiertoRef.current) sonarTimbre(1)
      },
    },
  )
  return r.data ?? {}
}

/** Botón "Chat" con globito de no leídos */
export function BotonChat({ pedido, sinLeer = 0, onAbrir, className, compacto }) {
  if (!pedido) return null
  const abierto = chatAbierto(pedido)
  return (
    <button type="button" onClick={onAbrir}
      className={cx('relative inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold ring-1 transition active:scale-95',
        sinLeer ? 'bg-sky-600 text-white ring-sky-600' : 'bg-white text-sky-800 ring-sky-200', className)}
      aria-label={sinLeer ? `Chat, ${sinLeer} mensajes nuevos` : 'Chat del pedido'}>
      <MessageCircle className="h-4 w-4" />{!compacto && (abierto ? 'Chat' : 'Ver chat')}
      {sinLeer > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-comal-500 px-1 text-[11px] font-black text-white ring-2 ring-white">{sinLeer > 9 ? '9+' : sinLeer}</span>}
    </button>
  )
}

export function NotaDeVoz({ m, mio }) {
  const [url, setUrl] = useState(null)
  const [sonando, setSonando] = useState(false)
  const [fallo, setFallo] = useState(false)
  const audio = useRef(null)
  const tocar = async () => {
    try {
      let u = url
      if (!u) {
        const { data, error } = await supabase.storage.from('audios').createSignedUrl(m.audio_path, 3600)
        if (error) throw error
        u = data.signedUrl
        setUrl(u)
      }
      if (!audio.current) {
        audio.current = new Audio(u)
        audio.current.onended = () => setSonando(false)
      }
      if (sonando) { audio.current.pause(); setSonando(false) } else { await audio.current.play(); setSonando(true) }
    } catch {
      setFallo(true)
    }
  }
  useEffect(() => () => audio.current?.pause(), [])
  return (
    <button type="button" onClick={tocar} className="flex min-w-36 items-center gap-2 py-0.5" aria-label="Escuchar nota de voz">
      <span className={cx('flex h-8 w-8 items-center justify-center rounded-full', mio ? 'bg-white/20' : 'bg-sky-600 text-white')}>
        {sonando ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
      </span>
      <span className="flex h-6 flex-1 items-center gap-[3px]" aria-hidden>
        {[3, 6, 4, 8, 5, 7, 3, 6, 4, 5].map((h, i) => <i key={i} className={cx('w-[3px] rounded-full', mio ? 'bg-white/70' : 'bg-stone-400', sonando && 'animate-pulse')} style={{ height: `${h * 2.5}px` }} />)}
      </span>
      <span className="text-xs font-semibold">{fallo ? 'No se pudo' : `0:${String(m.duracion_s ?? 1).padStart(2, '0')}`}</span>
    </button>
  )
}

function tipoAudio() {
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']) {
    if (window.MediaRecorder?.isTypeSupported?.(t)) return t
  }
  return ''
}

export function useGrabadora({ onListo, onError }) {
  const [grabando, setGrabando] = useState(false)
  const [seg, setSeg] = useState(0)
  const rec = useRef(null)
  const partes = useRef([])
  const inicio = useRef(0)
  const descartar = useRef(false)
  const reloj = useRef(null)

  const parar = useCallback((tirar = false) => {
    descartar.current = tirar
    clearInterval(reloj.current)
    if (rec.current?.state === 'recording') rec.current.stop()
    setGrabando(false)
  }, [])

  const empezar = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { onError('Este teléfono no permite grabar notas de voz aquí. Escribí el mensaje.'); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const tipo = tipoAudio()
      const r = new MediaRecorder(stream, tipo ? { mimeType: tipo, audioBitsPerSecond: 24000 } : undefined)
      partes.current = []
      descartar.current = false
      r.ondataavailable = (e) => e.data.size && partes.current.push(e.data)
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        const dur = Math.max(1, Math.round((Date.now() - inicio.current) / 1000))
        if (descartar.current || dur < 1) return
        onListo(new Blob(partes.current, { type: (r.mimeType || 'audio/webm').split(';')[0] }), Math.min(dur, MAX_SEG))
      }
      rec.current = r
      inicio.current = Date.now()
      r.start()
      setSeg(0)
      setGrabando(true)
      reloj.current = setInterval(() => {
        const s = Math.round((Date.now() - inicio.current) / 1000)
        setSeg(s)
        if (s >= MAX_SEG) parar()
      }, 250)
    } catch {
      onError('Para mandar notas de voz, permití el micrófono.')
    }
  }
  useEffect(() => () => parar(true), [parar])
  return { grabando, seg, empezar, parar }
}

export default function ChatPedido({ pedido, onCerrar, titulo, rol }) {
  const { sesion, avisar } = useApp()
  const uid = sesion?.user?.id
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const fin = useRef(null)
  const abierto = chatAbierto(pedido)
  const activo = pedidoActivo(pedido)

  const msgs = useConsulta(
    () => q(supabase.from('mensajes_pedido').select('*').eq('pedido_id', pedido.id).order('created_at')),
    [pedido.id],
    { tablas: [{ tabla: 'mensajes_pedido', filtro: `pedido_id=eq.${pedido.id}` }] },
  )
  const tels = useConsulta(
    async () => { const { data } = await supabase.rpc('telefono_en_pedido', { p_pedido: pedido.id }); return data ?? [] },
    [pedido.id, pedido.estado],
    { activo },
  )

  useEffect(() => { fin.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs.data?.length])
  useEffect(() => { supabase.rpc('marcar_chat_leido', { p_pedido: pedido.id }).then(() => {}) }, [pedido.id, msgs.data?.length])

  const miRol = rol ?? msgs.data?.find((m) => m.autor_id === uid)?.rol
    ?? (pedido.cliente_id === uid ? 'cliente' : pedido.repartidor_id === uid ? 'repartidor' : 'comercio')

  const mandar = async ({ t, audio, dur }) => {
    setEnviando(true)
    try {
      await rpc('enviar_mensaje_pedido', { p_pedido: pedido.id, p_texto: t ?? null, p_audio: audio ?? null, p_duracion: dur ?? null, p_rol: rol ?? null })
      msgs.recargar()
      return true
    } catch (e) {
      avisar(e.message, 'error')
      return false
    } finally {
      setEnviando(false)
    }
  }

  const grab = useGrabadora({
    onError: (m) => avisar(m, 'error'),
    onListo: async (blob, dur) => {
      setEnviando(true)
      try {
        const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'
        const ruta = `${pedido.id}/${Date.now()}-${uid.slice(0, 8)}.${ext}`
        const { error } = await supabase.storage.from('audios').upload(ruta, blob, { contentType: blob.type === 'audio/m4a' ? 'audio/mp4' : blob.type })
        if (error) throw error
        await mandar({ audio: ruta, dur })
      } catch (e) {
        avisar(e.message || 'No se pudo mandar la nota de voz', 'error')
        setEnviando(false)
      }
    },
  })

  const enviar = async (e) => {
    e?.preventDefault()
    const t = texto.trim()
    if (!t) return
    if (await mandar({ t })) setTexto('')
  }

  const pie = !abierto ? (
    <p className="flex items-center justify-center gap-1.5 py-2 text-sm text-stone-500"><Lock className="h-4 w-4" />El pedido terminó. El chat quedó solo para leer.</p>
  ) : grab.grabando ? (
    <div className="flex items-center gap-2">
      <button type="button" onClick={() => grab.parar(true)} className="flex h-12 w-12 items-center justify-center rounded-xl bg-stone-100 text-stone-600" aria-label="Descartar nota de voz"><Trash2 className="h-5 w-5" /></button>
      <div className="flex flex-1 items-center gap-2 rounded-xl bg-red-50 px-3 py-3 font-bold text-red-700 ring-1 ring-red-200">
        <span className="h-3 w-3 animate-pulse rounded-full bg-red-600" />Grabando… 0:{String(grab.seg).padStart(2, '0')}
        <span className="ml-auto text-xs font-semibold text-red-500">máx. 1 min</span>
      </div>
      <button type="button" onClick={() => grab.parar()} className="flex h-12 w-12 items-center justify-center rounded-xl bg-vecinal-700 text-white" aria-label="Mandar nota de voz"><Send className="h-5 w-5" /></button>
    </div>
  ) : (
    <div>
      <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {(RAPIDAS[miRol] ?? RAPIDAS.cliente).map((r) => (
          <button key={r} type="button" disabled={enviando} onClick={() => mandar({ t: r })}
            className="shrink-0 rounded-full bg-sky-50 px-3 py-1.5 text-sm font-semibold text-sky-900 ring-1 ring-sky-200 active:scale-95 disabled:opacity-50">{r}</button>
        ))}
      </div>
      <form onSubmit={enviar} className="flex gap-2">
        {miRol !== 'coordinador' && <BotonFoto tabla="chat_pedido" refId={pedido.id} rol={rol ?? null} disabled={enviando} onEnviada={msgs.recargar} />}
        <input className={inputClase} placeholder="Escribí un mensaje…" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={500} />
        {texto.trim() ? (
          <button type="submit" disabled={enviando} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-vecinal-700 text-white disabled:opacity-50" aria-label="Enviar"><Send className="h-5 w-5" /></button>
        ) : (
          <button type="button" disabled={enviando} onClick={grab.empezar} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white disabled:opacity-50" aria-label="Grabar nota de voz"><Mic className="h-5 w-5" /></button>
        )}
      </form>
    </div>
  )

  const otros = activo ? (tels.data ?? []).filter((t) => t.quien !== miRol) : []
  const acciones = (
    <AccionesChat tabla="chat_pedido" refId={pedido.id} conReporte={miRol !== 'coordinador' && msgs.data?.some((m) => m.autor_id !== uid)}
      llamar={otros.length ? () => (
        <div className="space-y-2">
          {otros.map((t) => (
            <a key={t.quien} href={`tel:${t.telefono.replace(/[^\d+]/g, '')}`} className="flex min-h-[56px] items-center gap-3 rounded-2xl bg-white px-4 text-base font-bold text-vecinal-800 ring-1 ring-vecinal-300">
              <Phone className="h-5 w-5" /> Llamar {t.quien === 'cliente' ? `a ${t.nombre}` : t.quien === 'repartidor' ? 'al repartidor' : 'al negocio'}
            </a>
          ))}
        </div>
      ) : null} />
  )
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={titulo || 'Chat del pedido'} acciones={acciones} encima pie={pie}>
      <p className="mb-3 text-center text-xs text-stone-500">Este chat se cierra 2 horas después de entregar el pedido.</p>
      <ErrorCaja error={msgs.error} onReintentar={msgs.recargar} />
      {msgs.cargando && !msgs.data ? <Cargando /> : (
        <div className="space-y-2">
          {msgs.data?.length === 0 && <p className="py-6 text-center text-sm text-stone-500">{abierto ? 'Todavía no hay mensajes. Tocá una respuesta rápida o escribí.' : 'No hubo mensajes en este pedido.'}</p>}
          {msgs.data?.map((m) => {
            const mio = rol ? m.rol === rol : m.autor_id === uid
            return (
              <div key={m.id} className={cx('flex', mio ? 'justify-end' : 'justify-start')}>
                <ConOpciones m={m} mio={m.autor_id === uid && mio} tabla="chat_pedido" onCambio={msgs.recargar}><div className={cx('max-w-[80%] rounded-2xl px-3 py-2 text-[15px]', mio ? 'rounded-br-md bg-vecinal-700 text-white' : 'rounded-bl-md bg-stone-100 text-stone-800')}>
                  {!mio && <p className="text-[11px] font-semibold text-vecinal-700">{m.autor || QUIEN[m.rol]} · {QUIEN[m.rol]}</p>}
                  {esBorrado(m) ? <MensajeBorrado mio={mio} /> : m.foto_path ? <FotoMensaje m={m} mio={m.autor_id === uid} tabla="chat_pedido" refId={pedido.id} onCambio={msgs.recargar} /> : m.audio_path ? <NotaDeVoz m={m} mio={mio} /> : <p className="whitespace-pre-wrap break-words">{m.texto}</p>}
                  <p className={cx('mt-0.5 text-right text-[10px]', mio ? 'text-vecinal-100' : 'text-stone-400')}>{marcaEditado(m)}{hora(m.created_at)}</p>
                </div></ConOpciones>
              </div>
            )
          })}
          <div ref={fin} />
        </div>
      )}
    </Hoja>
  )
}
