/** Los días que los vecinos le piden al oficio: aprobar, proponer otros o cancelar (migración 041). */
import { useState } from 'react'
import { CalendarDays, MapPin, Phone, Users } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { hoySV, textoDias } from '../lib/agendaDias.js'
import { soloTel } from '../lib/trabajos.js'
import { direccionTexto, haceCuanto } from '../lib/formato.js'
import { Boton, Campo, Confirmar, Hoja, Vacio, inputClase, cx } from '../components/ui.jsx'
import { VerFotos } from '../components/FotosPrivadas.jsx'
import { BotonEscribir } from '../components/ChatTrabajo.jsx'
import PedirDias from '../components/PedirDias.jsx'

const ORDEN = { pendiente: 0, propuesta: 1, aprobada: 2 }
const choca = (a, b) => a.id !== b.id && a.dias.some((f) => b.dias.includes(f))

export const sinLeer = (s) => s.mensajes_dias.filter((m) => m.rol === 'cliente' && !m.leido_at).length

export default function MePiden({ comercio, solicitudes, onCambio, onChat }) {
  const { avisar } = useApp()
  const [aprobar, setAprobar] = useState(null) // { s, mueve }
  const [otros, setOtros] = useState(null)
  const [cancelar, setCancelar] = useState(null)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const lista = [...solicitudes].sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado] || (a.desde < b.desde ? -1 : a.desde > b.desde ? 1 : a.created_at < b.created_at ? -1 : 1))
  const pendientes = lista.filter((s) => s.estado === 'pendiente')
  const hacer = async (fn, texto) => { setOcupado(true); try { await fn(); if (texto) avisar(texto) } catch (e) { avisar(e.message, 'error') } finally { setOcupado(false); onCambio() } }
  const confirmar = (s) => hacer(async () => {
    const mueve = await rpc('aprobar_dias', { p_id: s.id, p_ver: true })
    if (mueve?.length) setAprobar({ s, mueve })
    else { await rpc('aprobar_dias', { p_id: s.id }); avisar('Aprobado. Ya está en tus días') }
  })
  if (!lista.length) return <Vacio icono={CalendarDays} titulo="Nadie te ha pedido días" texto="Cuando un vecino elija días en tu agenda, te avisamos y vos decidís." />
  return (
    <>
      {lista.map((s) => {
        const tambien = s.estado === 'pendiente' ? pendientes.filter((x) => choca(s, x)) : []
        const c = [s.solicitudes_dias_contacto].flat()[0]
        const paso = s.estado === 'pendiente' && s.desde < hoySV()
        return (
          <article key={s.id} className={cx('rounded-2xl bg-white p-4 ring-1', s.estado === 'aprobada' ? 'ring-2 ring-vecinal-500' : 'ring-stone-200')}>
            <p className="text-sm font-bold text-vecinal-700">{s.estado === 'aprobada' ? 'Aprobado' : s.estado === 'propuesta' ? `Falta que ${s.alias} responda` : paso ? 'La fecha ya pasó' : `${s.alias} te pide`}</p>
            <p className="text-lg font-black leading-snug text-stone-900 first-letter:uppercase">{s.estado === 'propuesta' ? (s.prop_dias ? textoDias(s.prop_dias) : 'Va a elegir otros días') : textoDias(s.dias)}</p>
            <p className="mt-1 whitespace-pre-line text-base text-stone-800">{s.descripcion}</p>
            <p className="mt-1 flex items-center gap-1 text-sm text-stone-500"><MapPin className="h-4 w-4" /> {s.colonias?.corto} · {haceCuanto(s.created_at)}</p>
            <VerFotos rutas={s.fotos} />
            {tambien.length > 0 && <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-maiz-50 p-2.5 text-[15px] font-bold text-stone-800 ring-1 ring-maiz-200"><Users className="h-5 w-5 shrink-0" /> También {tambien.length === 1 ? 'quiere' : 'quieren'} esos días: {tambien.map((x) => x.alias).join(', ')}</p>}
            {c && s.estado !== 'pendiente' && s.aprobada_at && <>
              <p className="mt-2 text-[15px] text-stone-800"><b>{c.nombre}</b> · {direccionTexto(c)}{c.referencia ? ` · ${c.referencia}` : ''}</p>
              <a href={`tel:${soloTel(c.telefono)}`} className="mt-2 flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-vecinal-700 font-bold text-white"><Phone className="h-5 w-5" /> Llamar {c.telefono}</a></>}
            <BotonEscribir className="mt-3 min-h-[48px] w-full text-base" texto={`Escribirle a ${s.alias}`} sinLeer={sinLeer(s)} onClick={() => onChat(s)} />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {s.estado === 'pendiente' && !paso && <Boton disabled={ocupado} onClick={() => confirmar(s)}>Aprobar</Boton>}
              <Boton variante="contorno" onClick={() => setOtros(s)}>{s.estado === 'aprobada' ? 'Mover días' : 'Proponer otros'}</Boton>
              <button type="button" onClick={() => { setMotivo(''); setCancelar(s) }} className="min-h-[44px] px-2 text-sm font-bold text-stone-600 underline">{s.estado === 'pendiente' ? 'No puedo' : 'Cancelar'}</button>
            </div>
          </article>
        )
      })}
      <Confirmar abierta={Boolean(aprobar)} titulo={`¿Aprobar a ${aprobar?.s.alias ?? ''}?`} cargando={ocupado} textoOk="Aprobar"
        texto={aprobar ? `${aprobar.mueve.map((m) => (m.dias ? `A ${m.alias} le ofrecemos: ${textoDias(m.dias)}.` : `A ${m.alias} le pedimos que elija otros días.`)).join(' ')} Puede aceptar, elegir otros o cancelar.` : ''}
        onCancelar={() => setAprobar(null)} onOk={() => { const { s } = aprobar; setAprobar(null); hacer(() => rpc('aprobar_dias', { p_id: s.id }), 'Aprobado. Ya está en tus días') }} />
      {otros && <PedirDias comercio={comercio} solicitud={otros} rol="negocio" onCerrar={() => setOtros(null)} onListo={onCambio} />}
      {cancelar && (
        <Hoja abierta onCerrar={() => setCancelar(null)} titulo={`Avisarle a ${cancelar.alias}`} pie={<Boton variante="peligro" className="w-full" cargando={ocupado} onClick={() => { const s = cancelar; hacer(() => rpc('cancelar_dias', { p_id: s.id, p_motivo: motivo }), 'Le avisamos').then(() => setCancelar(null)) }}>Cancelar la solicitud</Boton>}>
          <div className="space-y-3">
            <p className="text-[15px] text-stone-700">Si podés otro día, mejor proponéselo y no perdés el trabajo.</p>
            <Boton variante="contorno" className="w-full" onClick={() => { setOtros(cancelar); setCancelar(null) }}>Proponer otros días</Boton>
            <Campo etiqueta="¿Por qué? (opcional)"><input className={inputClase} maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. estoy en otra obra" /></Campo>
          </div>
        </Hoja>
      )}
    </>
  )
}
