/** Chat entre un vecino y un oficio, sin dar su número: de un trabajo publicado (040) o de una solicitud de días (044) o de una pregunta (048). */
import { useEffect, useRef, useState } from 'react'
import { MessageCircle, Mic, Send, Trash2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hora } from '../lib/formato.js'
import Llamar from './Llamar.jsx'
import { BotonLlamar } from './Llamada.jsx'
import { puedeLlamar } from '../lib/llamada.js'
import { NotaDeVoz, useGrabadora } from './ChatPedido.jsx'
import { BotonFoto, FotoMensaje } from './FotoChat.jsx'
import { AccionesChat, ConOpciones, MensajeBorrado, esBorrado, marcaEditado } from './OpcionesChat.jsx'
import { Hoja, Cargando, ErrorCaja, inputClase, cx } from './ui.jsx'

const RAPIDAS = {
  comercio: ['¿Qué medidas tiene?', '¿Ya tiene los materiales?', '¿Cuándo puedo ir a ver?'],
  cliente: ['¿Cuánto me cobra?', '¿Cuándo puede venir?', '¿Incluye los materiales?', 'Gracias 🙏'],
}

/** Lo último que dijo el otro y no se ha contestado, justo antes del botón de responder. */
export function PorContestar({ mensajes, rol }) {
  const m = [...mensajes].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0]
  if (!m || m.rol === rol) return null
  return <p className="mt-3 line-clamp-3 w-full whitespace-pre-line rounded-xl bg-sky-50 px-3 py-2 text-base font-semibold text-sky-950 ring-1 ring-sky-200">{m.audio_path ? '🎤 Nota de voz' : m.texto}</p>
}

/** "Responder" si lo último lo dijo el otro, o si todavía no hay mensajes y su solicitud trae una pregunta. */
export function textoContactar(mensajes, rol, descripcion = '') {
  const ultimo = [...mensajes].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0]
  return (ultimo ? ultimo.rol !== rol : rol === 'comercio' && /[¿?]/.test(descripcion)) ? 'Responder' : 'Contactar'
}

export function BotonEscribir({ sinLeer = 0, onClick, texto = 'Contactar', className }) {
  return (
    <button type="button" onClick={onClick} aria-label={sinLeer ? `${texto}, ${sinLeer} mensajes nuevos` : texto}
      className={cx('relative inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-bold ring-1 active:scale-95', sinLeer ? 'bg-sky-600 text-white ring-sky-600' : 'bg-white text-sky-800 ring-sky-300', className)}>
      <MessageCircle className="h-4 w-4" /> {texto}
      {sinLeer > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-comal-500 px-1 text-[11px] font-black text-white ring-2 ring-white">{sinLeer > 9 ? '9+' : sinLeer}</span>}
    </button>
  )
}

const deTrabajo = (t, cid) => ({ tabla: 'mensajes_trabajo', col: 'trabajo_id', extra: { comercio_id: cid }, carpeta: `trabajo/${t.id}/${cid}`, enviar: ['enviar_mensaje_trabajo', { p_trabajo: t.id, p_comercio: cid }], leer: ['leer_chat_trabajo', { p_trabajo: t.id, p_comercio: cid }] })
const deDias = (s) => ({ tabla: 'mensajes_dias', col: 'solicitud_id', extra: {}, carpeta: `dias/${s.id}`, enviar: ['enviar_mensaje_dias', { p_solicitud: s.id }], leer: ['leer_chat_dias', { p_solicitud: s.id }] })

const deConsulta = (s) => ({ tabla: 'mensajes_consulta', col: 'consulta_id', extra: {}, carpeta: `consulta/${s.id}`, enviar: ['enviar_mensaje_consulta', { p_consulta: s.id }], leer: ['leer_chat_consulta', { p_consulta: s.id }] })

/**
 * Con comercioId es el chat de un trabajo publicado; sin él, "trabajo" es la solicitud de días.
 * Con tipo 'consulta' es la conversación que empezó con una pregunta; espera: texto mientras no le responden.
 * telefono: el del oficio, si lo tiene público. El del vecino va con permiso (Llamar.jsx).
 */
export default function ChatTrabajo({ trabajo, comercioId, rol, titulo, telefono, tipo = comercioId ? 'trabajo' : 'dias', llamadas = true, espera = null, onCerrar }) {
  const c = tipo === 'consulta' ? deConsulta(trabajo) : comercioId ? deTrabajo(trabajo, comercioId) : deDias(trabajo)
  const { avisar, sesion } = useApp()
  const uid = sesion?.user?.id
  const tablaRep = `chat_${tipo}`
  const refRep = comercioId ? `${trabajo.id}:${comercioId}` : trabajo.id
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const fin = useRef(null)
  const msgs = useConsulta(() => q(supabase.from(c.tabla).select('*').match({ [c.col]: trabajo.id, ...c.extra }).order('created_at')), [trabajo.id, comercioId],
    { tablas: [{ tabla: c.tabla, filtro: `${c.col}=eq.${trabajo.id}` }] })
  const porLeer = (msgs.data ?? []).filter((m) => m.rol !== rol && !m.leido_at).length
  useEffect(() => { fin.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs.data?.length])
  useEffect(() => { if (porLeer) supabase.rpc(...c.leer).then(() => {}) }, [porLeer, trabajo.id, comercioId]) // eslint-disable-line react-hooks/exhaustive-deps
  const mandar = async (t, audio, dur) => {
    setEnviando(true)
    try { await rpc(c.enviar[0], { ...c.enviar[1], p_texto: t ?? null, ...(audio ? { p_audio: audio, p_duracion: dur } : {}) }); msgs.recargar(); return true } catch (e) { avisar(e.message, 'error'); return false } finally { setEnviando(false) }
  }
  const grab = useGrabadora({
    onError: (m) => avisar(m, 'error'),
    onListo: async (blob, dur) => {
      setEnviando(true)
      const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'
      const ruta = `${c.carpeta}/${uid}-${Date.now()}.${ext}`
      const { error } = await supabase.storage.from('audios').upload(ruta, blob, { contentType: blob.type })
      if (error) { avisar('No se pudo mandar la nota de voz', 'error'); setEnviando(false); return }
      await mandar(null, ruta, dur)
    },
  })
  const enviar = async (e) => { e.preventDefault(); if (texto.trim() && await mandar(texto.trim())) setTexto('') }
  const otro = { tipo, refId: trabajo.id, comercioId: comercioId ?? trabajo.comercio_id }
  const porApp = llamadas && puedeLlamar()
  const acciones = (
    <AccionesChat tabla={tablaRep} refId={refRep} conReporte={msgs.data?.some((m) => m.rol !== rol)}
      llamar={porApp || telefono || tipo !== 'consulta' ? (cerrar) => (
        <>
          {porApp && <><BotonLlamar className="mb-1 min-h-[56px]" {...otro} nombre={titulo} onLlamar={cerrar} /><p className="mb-4 text-center text-sm text-stone-600">Gratis con internet. Nadie ve tu número.</p></>}
          <Llamar {...otro} rol={rol} telefono={telefono} quien={titulo} />
        </>
      ) : null} />
  )
  return (
    <Hoja abierta encima onCerrar={onCerrar} titulo={titulo} acciones={acciones} pie={espera ? <p className="py-1 text-center text-[15px] font-semibold text-stone-700">{espera}</p> : grab.grabando ? (
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => grab.parar(true)} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-stone-700" aria-label="Descartar nota de voz"><Trash2 className="h-5 w-5" /></button>
        <p className="flex flex-1 items-center gap-2 rounded-xl bg-red-50 px-3 py-3 font-bold text-red-700 ring-1 ring-red-200"><span className="h-3 w-3 animate-pulse rounded-full bg-red-600" />Grabando… 0:{String(grab.seg).padStart(2, '0')}</p>
        <button type="button" onClick={() => grab.parar()} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-vecinal-700 text-white" aria-label="Mandar nota de voz"><Send className="h-5 w-5" /></button>
      </div>
    ) : (
      <div>
        <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1">{RAPIDAS[rol].map((r) => <button key={r} type="button" disabled={enviando} onClick={() => mandar(r)} className="min-h-[36px] shrink-0 rounded-full bg-sky-50 px-3 text-sm font-semibold text-sky-900 ring-1 ring-sky-200 disabled:opacity-50">{r}</button>)}</div>
        <form onSubmit={enviar} className="flex gap-2">
          {tipo !== 'consulta' && <BotonFoto tabla={tablaRep} refId={refRep} disabled={enviando} onEnviada={msgs.recargar} />}
          <input className={inputClase} placeholder="Escribí un mensaje…" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={500} />
          {texto.trim() ? <button type="submit" disabled={enviando} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-vecinal-700 text-white disabled:opacity-50" aria-label="Enviar"><Send className="h-5 w-5" /></button>
            : <button type="button" disabled={enviando} onClick={grab.empezar} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white disabled:opacity-50" aria-label="Grabar nota de voz"><Mic className="h-5 w-5" /></button>}
        </form>
      </div>
    )}>
      <Llamar {...otro} rol={rol} quien={titulo} soloPedido />
      {trabajo.descripcion && <p className="mb-3 line-clamp-2 rounded-xl bg-stone-50 p-3 text-sm text-stone-700 ring-1 ring-stone-200">{trabajo.descripcion}</p>}
      <ErrorCaja error={msgs.error} onReintentar={msgs.recargar} />
      {msgs.cargando && !msgs.data ? <Cargando /> : (
        <div className="space-y-2">
          {msgs.data?.length === 0 && <p className="py-6 text-center text-[15px] text-stone-600">Tocá una pregunta, escribí o mandá una nota de voz.</p>}
          {msgs.data?.map((m) => (
            <div key={m.id} className={cx('flex', m.rol === rol ? 'justify-end' : 'justify-start')}>
              <ConOpciones m={m} mio={m.autor_id === uid && m.rol === rol} tabla={tablaRep} onCambio={msgs.recargar}><div className={cx('max-w-[80%] rounded-2xl px-3 py-2 text-base', m.rol === rol ? 'rounded-br-md bg-vecinal-700 text-white' : 'rounded-bl-md bg-stone-100 text-stone-800')}>
                {esBorrado(m) ? <MensajeBorrado mio={m.rol === rol} /> : m.foto_path ? <FotoMensaje m={m} mio={m.autor_id === uid} tabla={tablaRep} refId={refRep} onCambio={msgs.recargar} /> : m.audio_path ? <NotaDeVoz m={m} mio={m.rol === rol} /> : <p className="whitespace-pre-wrap break-words">{m.texto}</p>}
                <p className={cx('mt-0.5 text-right text-xs', m.rol === rol ? 'text-vecinal-100' : 'text-stone-500')}>{marcaEditado(m)}{hora(m.created_at)}</p>
              </div></ConOpciones>
            </div>
          ))}
          <div ref={fin} />
        </div>
      )}
    </Hoja>
  )
}
