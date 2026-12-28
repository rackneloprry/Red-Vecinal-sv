/** Chat entre un vecino y un oficio, sin dar su número: de un trabajo publicado (040) o de una solicitud de días (044). */
import { useEffect, useRef, useState } from 'react'
import { MessageCircle, Mic, Phone, Send, Trash2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hora } from '../lib/formato.js'
import { NotaDeVoz, useGrabadora } from './ChatPedido.jsx'
import { soloTel } from '../lib/trabajos.js'
import { Hoja, Cargando, ErrorCaja, inputClase, cx } from './ui.jsx'

const RAPIDAS = {
  comercio: ['¿Qué medidas tiene?', '¿Ya tiene los materiales?', '¿Cuándo puedo ir a ver?'],
  cliente: ['¿Cuánto me cobra?', '¿Cuándo puede venir?', '¿Incluye los materiales?', 'Gracias 🙏'],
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

// Un número escrito en el chat se puede tocar para llamar
const NUMERO = /(\b[267]\d{3}[- ]?\d{4}\b)/
const conTelefonos = (texto) => texto.split(NUMERO).map((p, i) => (i % 2 ? <a key={i} href={`tel:${soloTel(p)}`} className="font-bold underline">{p}</a> : p))

/**
 * Con comercioId es el chat de un trabajo publicado; sin él, "trabajo" es la solicitud de días.
 * telefono: a quién llamar (el oficio lo tiene desde que aprueba). miTelefono: el vecino lo manda solo si toca esa respuesta.
 */
export default function ChatTrabajo({ trabajo, comercioId, rol, titulo, telefono, miTelefono, onCerrar }) {
  const c = comercioId ? deTrabajo(trabajo, comercioId) : deDias(trabajo)
  const { avisar, sesion, perfil } = useApp()
  const miNumero = miTelefono || perfil?.telefono
  const uid = sesion?.user?.id
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const fin = useRef(null)
  const msgs = useConsulta(() => q(supabase.from(c.tabla).select('*').match({ [c.col]: trabajo.id, ...c.extra }).order('created_at')), [trabajo.id, comercioId],
    { tablas: [{ tabla: c.tabla, filtro: `${c.col}=eq.${trabajo.id}` }] })
  // Si la otra persona mandó su número en el chat, también sirve para el botón Llamar
  const llamarA = telefono || (msgs.data ?? []).filter((m) => m.rol !== rol && m.texto).map((m) => m.texto.match(NUMERO)?.[0]).filter(Boolean).pop()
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
  const rapidas = rol === 'cliente' && miNumero ? [...RAPIDAS.cliente, `Me puede llamar al ${miNumero}`] : RAPIDAS[rol]
  const enviar = async (e) => { e.preventDefault(); if (texto.trim() && await mandar(texto.trim())) setTexto('') }
  return (
    <Hoja abierta encima onCerrar={onCerrar} titulo={titulo} pie={grab.grabando ? (
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => grab.parar(true)} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-stone-700" aria-label="Descartar nota de voz"><Trash2 className="h-5 w-5" /></button>
        <p className="flex flex-1 items-center gap-2 rounded-xl bg-red-50 px-3 py-3 font-bold text-red-700 ring-1 ring-red-200"><span className="h-3 w-3 animate-pulse rounded-full bg-red-600" />Grabando… 0:{String(grab.seg).padStart(2, '0')}</p>
        <button type="button" onClick={() => grab.parar()} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-vecinal-700 text-white" aria-label="Mandar nota de voz"><Send className="h-5 w-5" /></button>
      </div>
    ) : (
      <div>
        <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1">{rapidas.map((r) => <button key={r} type="button" disabled={enviando} onClick={() => mandar(r)} className="min-h-[36px] shrink-0 rounded-full bg-sky-50 px-3 text-sm font-semibold text-sky-900 ring-1 ring-sky-200 disabled:opacity-50">{r}</button>)}</div>
        <form onSubmit={enviar} className="flex gap-2">
          <input className={inputClase} placeholder="Escribí un mensaje…" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={500} />
          {texto.trim() ? <button type="submit" disabled={enviando} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-vecinal-700 text-white disabled:opacity-50" aria-label="Enviar"><Send className="h-5 w-5" /></button>
            : <button type="button" disabled={enviando} onClick={grab.empezar} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white disabled:opacity-50" aria-label="Grabar nota de voz"><Mic className="h-5 w-5" /></button>}
        </form>
      </div>
    )}>
      {llamarA ? <a href={`tel:${soloTel(llamarA)}`} className="mb-3 flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-vecinal-700 font-bold text-white"><Phone className="h-5 w-5" /> Llamar</a>
        : <button type="button" onClick={() => avisar(rol === 'comercio' ? 'Podés llamarle solo si el vecino lo autoriza. Escribile por aquí' : 'No tiene teléfono registrado', 'error')} className="mb-3 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-stone-100 font-bold text-stone-500"><Phone className="h-5 w-5" /> Llamar</button>}
      <p className="mb-3 line-clamp-2 rounded-xl bg-stone-50 p-3 text-sm text-stone-700 ring-1 ring-stone-200">{trabajo.descripcion}</p>
      <ErrorCaja error={msgs.error} onReintentar={msgs.recargar} />
      {msgs.cargando && !msgs.data ? <Cargando /> : (
        <div className="space-y-2">
          {msgs.data?.length === 0 && <p className="py-6 text-center text-[15px] text-stone-600">Tocá una pregunta, escribí o mandá una nota de voz.</p>}
          {msgs.data?.map((m) => (
            <div key={m.id} className={cx('flex', m.rol === rol ? 'justify-end' : 'justify-start')}>
              <div className={cx('max-w-[80%] rounded-2xl px-3 py-2 text-base', m.rol === rol ? 'rounded-br-md bg-vecinal-700 text-white' : 'rounded-bl-md bg-stone-100 text-stone-800')}>
                {m.audio_path ? <NotaDeVoz m={m} mio={m.rol === rol} /> : <p className="whitespace-pre-wrap break-words">{conTelefonos(m.texto)}</p>}
                <p className={cx('mt-0.5 text-right text-xs', m.rol === rol ? 'text-vecinal-100' : 'text-stone-500')}>{hora(m.created_at)}</p>
              </div>
            </div>
          ))}
          <div ref={fin} />
        </div>
      )}
    </Hoja>
  )
}
