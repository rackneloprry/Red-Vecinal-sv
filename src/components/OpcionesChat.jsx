/** Lo común a todos los chats: llamar y reportar desde arriba, y editar o borrar los mensajes propios (migración 057). */
import { useState } from 'react'
import { Flag, MoreVertical, Pencil, Phone, Trash2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { HojaReportar } from './Reportar.jsx'
import { Boton, Hoja, inputClase, cx } from './ui.jsx'

const EDITABLE_MS = 15 * 60e3
const icono = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:scale-95'
const fila = 'flex min-h-[56px] w-full items-center gap-3 rounded-2xl px-4 text-left text-base font-bold ring-1'

/** Van junto al título. llamar: contenido de la hoja del teléfono (función que recibe cerrar) o null si no hay cómo llamar. */
export function AccionesChat({ llamar, tabla, refId, conReporte }) {
  const [hoja, setHoja] = useState(null) // llamar | mas | reportar
  const cerrar = () => setHoja(null)
  return (
    <>
      {llamar && <button type="button" aria-label="Llamar" onClick={() => setHoja('llamar')} className={cx(icono, 'bg-vecinal-50 text-vecinal-800')}><Phone className="h-5 w-5" /></button>}
      {conReporte && <button type="button" aria-label="Más opciones" onClick={() => setHoja('mas')} className={cx(icono, 'text-stone-600')}><MoreVertical className="h-5 w-5" /></button>}
      {hoja === 'llamar' && <Hoja abierta encima onCerrar={cerrar} titulo="Llamar">{llamar(cerrar)}</Hoja>}
      {hoja === 'mas' && <Hoja abierta encima onCerrar={cerrar} titulo="Opciones"><button type="button" onClick={() => setHoja('reportar')} className={cx(fila, 'text-red-700 ring-stone-200')}><Flag className="h-5 w-5" /> Reportar este chat</button></Hoja>}
      {hoja === 'reportar' && <HojaReportar tabla={tabla} refId={refId} onCerrar={cerrar} />}
    </>
  )
}

export const esBorrado = (m) => Boolean(m.borrado_at)
export function MensajeBorrado({ mio }) {
  return <p className={cx('flex items-center gap-1.5 italic', mio ? 'text-white/80' : 'text-stone-500')}><Trash2 className="h-4 w-4 shrink-0" /> {mio ? 'Borraste este mensaje' : 'Mensaje borrado'}</p>
}
export const marcaEditado = (m) => (m.editado_at && !m.borrado_at ? 'Editado · ' : '')

/**
 * Envuelve el globo de un mensaje propio: con los tres puntos (o dejándolo presionado) sale Editar y Borrar.
 * En los del otro, solo pone el globo.
 */
export function ConOpciones({ m, mio, tabla, onCambio, children }) {
  const { avisar } = useApp()
  const [hoja, setHoja] = useState(null) // opciones | editar | borrar
  const [texto, setTexto] = useState('')
  const [ocupado, setOcupado] = useState(false)
  if (!mio || esBorrado(m) || m.es_llamada) return children
  const editable = m.texto && !m.audio_path && !m.foto_path && Date.now() - new Date(m.created_at).getTime() < EDITABLE_MS
  const cambiar = async (nuevo) => {
    setOcupado(true)
    try { await rpc('cambiar_mensaje', { p_tabla: tabla, p_id: m.id, p_texto: nuevo }); setHoja(null); onCambio() } catch (e) { avisar(e.message, 'error') } finally { setOcupado(false) }
  }
  const que = m.foto_path ? 'esta foto' : m.audio_path ? 'esta nota de voz' : 'este mensaje'
  return (
    <>
      <button type="button" aria-label="Opciones del mensaje" onClick={() => setHoja('opciones')} className="-mr-1 flex h-11 w-9 shrink-0 items-center justify-center self-center text-stone-400"><MoreVertical className="h-5 w-5" /></button>
      <div className="contents select-none" onContextMenu={(e) => { e.preventDefault(); setHoja('opciones') }}>{children}</div>
      {hoja === 'opciones' && (
        <Hoja abierta encima onCerrar={() => setHoja(null)} titulo="Tu mensaje">
          <div className="space-y-2">
            {editable && <button type="button" onClick={() => { setTexto(m.texto); setHoja('editar') }} className={cx(fila, 'text-stone-900 ring-stone-200')}><Pencil className="h-5 w-5" /> Editar</button>}
            <button type="button" onClick={() => setHoja('borrar')} className={cx(fila, 'text-red-700 ring-stone-200')}><Trash2 className="h-5 w-5" /> Borrar</button>
            {!editable && !m.audio_path && !m.foto_path && <p className="px-1 text-sm text-stone-600">Se puede editar en los primeros 15 minutos.</p>}
          </div>
        </Hoja>
      )}
      {hoja === 'editar' && (
        <Hoja abierta encima onCerrar={() => setHoja(null)} titulo="Editar mensaje" pie={<Boton tamano="lg" className="w-full" cargando={ocupado} disabled={!texto.trim()} onClick={() => cambiar(texto.trim())}>Guardar</Boton>}>
          <textarea rows={4} maxLength={500} aria-label="Mensaje" className={inputClase} value={texto} onChange={(e) => setTexto(e.target.value)} />
          <p className="mt-2 text-sm text-stone-600">Va a decir “Editado”.</p>
        </Hoja>
      )}
      {hoja === 'borrar' && (
        <Hoja abierta encima onCerrar={() => setHoja(null)} titulo={`¿Borrar ${que}?`} pie={<div className="grid grid-cols-2 gap-2"><Boton variante="contorno" onClick={() => setHoja(null)}>Volver</Boton><Boton variante="peligro" cargando={ocupado} onClick={() => cambiar(null)}>Borrar</Boton></div>}>
          <p className="text-base text-stone-700">Se borra para los dos. En su lugar va a decir “Mensaje borrado”.</p>
        </Hoja>
      )}
    </>
  )
}
