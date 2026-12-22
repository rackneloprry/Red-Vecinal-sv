/**
 * Lo que el dueño configura de su perfil público (horario por día, lo especial,
 * contacto para pedidos grandes) y sus reseñas con la opción de responder.
 */
import { useEffect, useState } from 'react'
import { Copy, MessageSquareReply } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { DIAS, haceCuanto } from '../lib/formato.js'
import { Boton, Hoja, cx, inputClase } from '../components/ui.jsx'
import { Valoracion, EstrellasFijas } from '../components/Valoracion.jsx'

const ORDEN = [1, 2, 3, 4, 5, 6, 0]
export const semanaVacia = () => [null, ...Array(5).fill(null).map(() => ({ abre: '07:00', cierra: '18:00' })), { abre: '07:00', cierra: '12:00' }]

/** 7 filas: día, abierto sí/no, de qué hora a qué hora. */
export function EditorHorario({ valor, onChange }) {
  // Sin horario guardado no se inventa uno: el dueño lo pone a propósito
  if (!Array.isArray(valor) || valor.length !== 7) {
    return <Boton variante="contorno" className="w-full" onClick={() => onChange(semanaVacia())}>Poner mi horario de la semana</Boton>
  }
  const semana = valor
  const cambiar = (d, x) => onChange(semana.map((v, i) => (i === d ? x : v)))
  const copiarLunes = () => { const l = semana[1]; if (l) onChange(semana.map((v, i) => (i >= 1 && i <= 5 ? { ...l } : v))) }
  return (
    <div className="space-y-2">
      {ORDEN.map((d) => {
        const v = semana[d]
        return (
          <div key={d} className="rounded-xl bg-stone-50 p-2 ring-1 ring-stone-200">
            <button type="button" onClick={() => cambiar(d, v ? null : { abre: '07:00', cierra: '18:00' })} aria-pressed={Boolean(v)}
              className="flex w-full items-center justify-between gap-2 py-1 text-left">
              <span className="text-base font-bold">{DIAS[d]}</span>
              <span className={cx('rounded-full px-3 py-1 text-sm font-bold', v ? 'bg-vecinal-700 text-white' : 'bg-stone-200 text-stone-600')}>{v ? 'Abierto' : 'Cerrado'}</span>
            </button>
            {v && (
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <label className="text-xs font-semibold text-stone-600">Abre<input type="time" aria-label={`${DIAS[d]} abre`} className={cx(inputClase, 'mt-0.5 px-2 text-base')} value={v.abre} onChange={(e) => cambiar(d, { ...v, abre: e.target.value })} /></label>
                <label className="text-xs font-semibold text-stone-600">Cierra<input type="time" aria-label={`${DIAS[d]} cierra`} className={cx(inputClase, 'mt-0.5 px-2 text-base')} value={v.cierra} onChange={(e) => cambiar(d, { ...v, cierra: e.target.value })} /></label>
              </div>
            )}
          </div>
        )
      })}
      <button type="button" onClick={copiarLunes} className="flex items-center gap-1.5 py-1 text-sm font-bold text-vecinal-700"><Copy className="h-4 w-4" /> Usar el horario del lunes de lunes a viernes</button>
      {semana.some((v) => v && v.cierra <= v.abre) && <p className="text-sm font-semibold text-red-700">Revisá: hay un día donde la hora de cerrar es antes de la de abrir.</p>}
      <button type="button" onClick={() => onChange(null)} className="py-1 text-sm text-stone-500 underline">Quitar el horario por día</button>
    </div>
  )
}

/** Reseñas del negocio (vista del dueño): leer y responder. */
export function ResenasDueno({ comercio }) {
  const { avisar } = useApp()
  const [lista, setLista] = useState(null)
  const [responder, setResponder] = useState(null)
  const [texto, setTexto] = useState('')
  const [visibles, setVisibles] = useState(null)
  const cargar = () => {
    rpc('comentarios_visibles', { p_comercio: comercio.id }).then((v) => setVisibles(v === true)).catch(() => setVisibles(false))
    return rpc('resenas_de', { p_comercio: comercio.id }).then((r) => setLista(r ?? [])).catch(() => setLista([]))
  }
  useEffect(() => { cargar() }, [comercio.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const guardar = async () => {
    try { await rpc('responder_resena', { p_resena: responder.id, p_texto: texto }); avisar('Respuesta publicada'); setResponder(null); cargar() } catch (e) { avisar(e.message, 'error') }
  }
  return (
    <section className="mb-4 space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <div className="flex items-center justify-between gap-2"><h3 className="font-bold">Lo que dicen tus clientes</h3><Valoracion comercio={comercio} /></div>
      {visibles === false ? (
        <p className="text-sm text-stone-600">{comercio.num_resenas > 0
          ? `${comercio.num_resenas === 1 ? 'Una persona te calificó' : `${comercio.num_resenas} personas te calificaron`}. Los vecinos ven tus estrellas. Los comentarios escritos los revisa el equipo de Red Vecinal.`
          : 'Todavía no tenés calificaciones. Cuando tus clientes te califiquen, los vecinos van a ver tus estrellas.'}</p>
      ) : lista === null ? <p className="text-sm text-stone-500">Cargando…</p> : lista.length === 0 ? (
        <p className="text-sm text-stone-600">Todavía no tenés reseñas. Pediles a tus clientes que te califiquen desde tu perfil en la app.</p>
      ) : lista.slice(0, 20).map((r) => (
        <div key={r.id} className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
          <div className="flex flex-wrap items-center gap-2"><b>{r.autor}</b><EstrellasFijas n={r.estrellas} /><span className="text-xs text-stone-500">{haceCuanto(r.created_at)}</span></div>
          {r.texto && <p className="mt-1 text-sm">{r.texto}</p>}
          {r.respuesta && <p className="mt-1 text-sm text-stone-600"><b>Tu respuesta:</b> {r.respuesta}</p>}
          <button type="button" onClick={() => { setResponder(r); setTexto(r.respuesta ?? '') }} className="mt-1 flex items-center gap-1 py-1 text-sm font-bold text-vecinal-700"><MessageSquareReply className="h-4 w-4" /> {r.respuesta ? 'Cambiar respuesta' : 'Responder'}</button>
        </div>
      ))}
      <Hoja abierta={Boolean(responder)} onCerrar={() => setResponder(null)} titulo={`Responder a ${responder?.autor ?? ''}`}
        pie={<Boton tamano="lg" className="w-full" onClick={guardar}>Publicar respuesta</Boton>}>
        <p className="mb-2 text-sm text-stone-600">Tu respuesta la ven todos. Agradecé y, si hubo un problema, contá cómo lo resolviste.</p>
        <textarea className={cx(inputClase, 'min-h-[100px]')} value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={300} placeholder="¡Gracias por preferirnos!" />
      </Hoja>
    </section>
  )
}
