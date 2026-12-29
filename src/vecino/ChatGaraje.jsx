/**
 * Mensajería interna de Venta de Garaje (sin salir a WhatsApp).
 * Una conversación = (artículo, comprador). En vivo con Realtime.
 */
import { useEffect, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hora } from '../lib/formato.js'
import { AccionesChat, ConOpciones, MensajeBorrado, esBorrado, marcaEditado } from '../components/OpcionesChat.jsx'
import { Hoja, Cargando, ErrorCaja, inputClase, cx } from '../components/ui.jsx'

export default function ChatGaraje({ articulo, compradorId, onCerrar }) {
  const { sesion, ubicacion, perfil, coloniaPorId, avisar } = useApp()
  const uid = sesion?.user?.id
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const fin = useRef(null)
  const soyVendedor = articulo.vendedor_id === uid

  const msgs = useConsulta(
    () => q(supabase.from('mensajes_garaje').select('*').eq('articulo_id', articulo.id).eq('comprador_id', compradorId).order('created_at')),
    [articulo.id, compradorId],
    { tablas: [{ tabla: 'mensajes_garaje', filtro: `articulo_id=eq.${articulo.id}` }] },
  )

  useEffect(() => { fin.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs.data?.length])

  // Marca como leídos los mensajes recibidos
  useEffect(() => {
    const noLeidos = (msgs.data ?? []).filter((m) => !m.leido && m.remitente_id !== uid).map((m) => m.id)
    if (noLeidos.length) supabase.from('mensajes_garaje').update({ leido: true }).in('id', noLeidos).then(() => {})
  }, [msgs.data, uid])

  const enviar = async (e) => {
    e.preventDefault()
    const t = texto.trim()
    if (!t) return
    setEnviando(true)
    try {
      const alias = perfil?.nombre || ubicacion?.nombre || (soyVendedor ? articulo.vendedor_alias : `Vecino de ${coloniaPorId[ubicacion?.colonia_id]?.corto ?? 'la red'}`)
      await q(supabase.from('mensajes_garaje').insert({ articulo_id: articulo.id, comprador_id: compradorId, remitente_id: uid, remitente_alias: alias, texto: t }))
      setTexto('')
      msgs.recargar()
    } catch (err) {
      avisar(err.message, 'error')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo={articulo.titulo} acciones={<AccionesChat tabla="chat_garaje" refId={`${articulo.id}:${compradorId}`} conReporte={msgs.data?.some((m) => m.remitente_id !== uid)} />}
      pie={<form onSubmit={enviar} className="flex gap-2">
        <input className={inputClase} placeholder={soyVendedor ? 'Responder al vecino…' : '¿Todavía está disponible?'} value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={600} />
        <button type="submit" disabled={enviando || !texto.trim()} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-vecinal-700 text-white disabled:opacity-50" aria-label="Enviar"><Send className="h-5 w-5" /></button>
      </form>}>
      <p className="mb-3 text-center text-xs text-stone-500">Por seguridad, acuerden la entrega en un lugar visible del vecindario.</p>
      <ErrorCaja error={msgs.error} onReintentar={msgs.recargar} />
      {msgs.cargando && !msgs.data ? <Cargando /> : (
        <div className="space-y-2">
          {msgs.data?.length === 0 && <p className="py-6 text-center text-sm text-stone-500">Escribí el primer mensaje.</p>}
          {msgs.data?.map((m) => {
            const mio = m.remitente_id === uid
            return (
              <div key={m.id} className={cx('flex', mio ? 'justify-end' : 'justify-start')}>
                <ConOpciones m={m} mio={mio} tabla="chat_garaje" onCambio={msgs.recargar}><div className={cx('max-w-[80%] rounded-2xl px-3 py-2 text-sm', mio ? 'rounded-br-md bg-vecinal-700 text-white' : 'rounded-bl-md bg-stone-100 text-stone-800')}>
                  {!mio && <p className="text-[11px] font-semibold text-vecinal-700">{m.remitente_alias}</p>}
                  {esBorrado(m) ? <MensajeBorrado mio={mio} /> : <p className="whitespace-pre-wrap break-words">{m.texto}</p>}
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
