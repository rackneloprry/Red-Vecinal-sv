/** Reportar una publicación, un negocio, un chat o una foto (migración 055). Quien es reportado no sabe quién fue. */
import { useState } from 'react'
import { Flag } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { Boton, Hoja, inputClase, cx } from './ui.jsx'

export const MOTIVOS_REPORTE = [
  { id: 'ilegal', n: 'Vende algo ilegal' }, { id: 'sexual', n: 'Es contenido sexual' }, { id: 'estafa', n: 'Es una estafa' },
  { id: 'acoso', n: 'Me acosa o me ofende' }, { id: 'otro', n: 'Otra cosa' },
]

/**
 * tabla y refId: qué se reporta. mensaje: id del mensaje si es una foto de un chat.
 * opciones: [{ tabla, refId, nombre }] cuando hay que elegir (el negocio o uno de sus productos).
 */
export function HojaReportar({ tabla, refId, mensaje = null, opciones, onCerrar, onListo }) {
  const { avisar } = useApp()
  const [que, setQue] = useState(0)
  const [motivo, setMotivo] = useState(null)
  const [detalle, setDetalle] = useState('')
  const [enviando, setEnviando] = useState(false)
  const o = opciones?.[que] ?? { tabla, refId }
  const chat = o.tabla.startsWith('chat_')
  const falta = !motivo || (motivo === 'otro' && detalle.trim().length < 5)
  const enviar = async () => {
    setEnviando(true)
    try {
      await rpc('reportar_contenido', { p_tabla: o.tabla, p_ref: o.refId, p_motivo: motivo, p_detalle: detalle.trim() || null, p_mensaje: mensaje })
      avisar('Gracias. El equipo lo va a revisar.'); onListo?.(); onCerrar()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }
  return (
    <Hoja abierta encima onCerrar={onCerrar} titulo={mensaje ? '¿Qué pasa con esta foto?' : '¿Qué pasa con esto?'} pie={<Boton variante="peligro" tamano="lg" className="w-full" disabled={falta} cargando={enviando} onClick={enviar}>Enviar reporte</Boton>}>
      <div className="space-y-3">
        <p className="text-base text-stone-700">La otra persona no sabe quién reportó.{chat && ' El equipo va a leer los últimos 20 mensajes de este chat para decidir.'}{mensaje && ' La foto deja de verse y ya no te puede mandar más.'}</p>
        {opciones?.length > 1 && (
          <label className="block"><span className="mb-1 block text-base font-bold text-stone-900">¿Qué querés reportar?</span>
            <select className={inputClase} value={que} onChange={(e) => setQue(Number(e.target.value))}>{opciones.map((x, i) => <option key={x.refId} value={i}>{x.nombre}</option>)}</select></label>
        )}
        <div className="space-y-2" role="radiogroup" aria-label="Motivo">
          {MOTIVOS_REPORTE.map((m) => (
            <button key={m.id} type="button" role="radio" aria-checked={motivo === m.id} onClick={() => setMotivo(m.id)}
              className={cx('min-h-[52px] w-full rounded-2xl border-2 px-4 text-left text-base font-bold', motivo === m.id ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 text-stone-800')}>{m.n}</button>
          ))}
        </div>
        {motivo && <label className="block"><span className="mb-1 block text-base font-bold text-stone-900">{motivo === 'otro' ? 'Contanos qué pasó' : '¿Algo más? (opcional)'}</span>
          <textarea rows={2} maxLength={300} className={inputClase} value={detalle} onChange={(e) => setDetalle(e.target.value)} /></label>}
      </div>
    </Hoja>
  )
}

/** Enlace pequeño "Reportar" con su hoja. */
export default function Reportar({ texto = 'Reportar', className, onListo, ...que }) {
  const [abierta, setAbierta] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setAbierta(true)} className={cx('mx-auto flex min-h-[44px] items-center justify-center gap-1.5 px-3 text-sm font-bold text-stone-500', className)}><Flag className="h-4 w-4" /> {texto}</button>
      {abierta && <HojaReportar {...que} onListo={onListo} onCerrar={() => setAbierta(false)} />}
    </>
  )
}
