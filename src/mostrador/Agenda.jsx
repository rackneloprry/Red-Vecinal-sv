/**
 * Agenda de Citas del negocio: horarios semanales por modalidad y gestión
 * de citas del día con 1 toque.
 */
import { useState } from 'react'
import { Plus, Trash2, CalendarDays, Store, Home, CheckCircle2, PlayCircle, XCircle, ThumbsUp } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hoyLocal, horaTexto, fechaLarga, DIAS, DIAS_CORTOS, usd, direccionTexto, enlaceMapa } from '../lib/formato.js'
import { ESTADO_CITA } from '../lib/negocio.js'
import { sonarTimbre } from '../lib/alertas.js'
import { Boton, Hoja, Campo, inputClase, Interruptor, ErrorCaja, Cargando, Vacio, Segmentado, cx } from '../components/ui.jsx'

function Horarios({ comercio, onActualizar, esDueno }) {
  const { avisar } = useApp()
  const [nuevo, setNuevo] = useState(false)
  const [dias, setDias] = useState([1, 2, 3, 4, 5])
  const [desde, setDesde] = useState('08:00')
  const [hasta, setHasta] = useState('17:00')
  const [mods, setMods] = useState(['en_local'])
  const disp = useConsulta(() => q(supabase.from('disponibilidad_servicios').select('*').eq('comercio_id', comercio.id).order('dia_semana').order('hora_inicio')), [comercio.id])
  const alternar = (l, set, v) => set(l.includes(v) ? l.filter((x) => x !== v) : [...l, v])

  const agregar = async () => {
    try {
      await q(supabase.from('disponibilidad_servicios').insert(dias.map((d) => ({ comercio_id: comercio.id, dia_semana: d, hora_inicio: desde, hora_fin: hasta, modalidades: mods }))))
      setNuevo(false); disp.recargar(); avisar('Horario agregado')
    } catch (e) { avisar(e.message, 'error') }
  }
  const borrar = async (id) => { try { await q(supabase.from('disponibilidad_servicios').delete().eq('id', id)); disp.recargar() } catch (e) { avisar(e.message, 'error') } }

  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        {esDueno && <Interruptor id="agenda" activo={comercio.agenda_activa} onChange={(v) => onActualizar({ agenda_activa: v })} etiqueta={<span className="font-semibold">Recibir citas por la app</span>} />}
        <p className="mt-1 text-xs text-stone-500">Los vecinos solo ven horas libres dentro de estos bloques. La duración sale de cada servicio.</p>
      </div>
      <ErrorCaja error={disp.error} onReintentar={disp.recargar} />
      {disp.cargando && !disp.data ? <Cargando /> : (
        <ul className="space-y-1.5">
          {disp.data?.length === 0 && <Vacio icono={CalendarDays} titulo="Sin horarios" texto="Agregá tus días y horas de atención." />}
          {disp.data?.map((d) => (
            <li key={d.id} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-stone-200">
              <b className="w-20">{DIAS[d.dia_semana]}</b>
              <span className="flex-1">{horaTexto(d.hora_inicio)} - {horaTexto(d.hora_fin)}</span>
              {d.modalidades.includes('en_local') && <Store className="h-4 w-4 text-stone-500" />}
              {d.modalidades.includes('a_domicilio') && <Home className="h-4 w-4 text-violet-600" />}
              <button type="button" onClick={() => borrar(d.id)} className="rounded-lg p-2 text-red-600 hover:bg-red-50" aria-label="Quitar horario"><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
      <Boton variante="contorno" className="w-full" onClick={() => setNuevo(true)}><Plus className="h-4 w-4" /> Agregar horario</Boton>
      <Hoja abierta={nuevo} onCerrar={() => setNuevo(false)} titulo="Nuevo horario" pie={<Boton tamano="lg" className="w-full" disabled={!dias.length || !mods.length || hasta <= desde} onClick={agregar}>Guardar</Boton>}>
        <div className="space-y-4">
          <div><span className="mb-1 block text-sm font-semibold">Días</span>
            <div className="flex gap-1">{DIAS_CORTOS.map((d, i) => <button key={d} type="button" onClick={() => alternar(dias, setDias, i)} className={cx('h-11 flex-1 rounded-lg text-xs font-bold', dias.includes(i) ? 'bg-vecinal-600 text-white' : 'bg-stone-100')}>{d}</button>)}</div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Campo etiqueta="Desde"><input type="time" className={inputClase} value={desde} onChange={(e) => setDesde(e.target.value)} /></Campo>
            <Campo etiqueta="Hasta"><input type="time" className={inputClase} value={hasta} onChange={(e) => setHasta(e.target.value)} /></Campo>
          </div>
          <div><span className="mb-1 block text-sm font-semibold">Modalidad</span>
            <div className="grid grid-cols-2 gap-2">
              {[['en_local', 'En el local'], ['a_domicilio', 'A domicilio']].map(([id, n]) => <button key={id} type="button" onClick={() => alternar(mods, setMods, id)} className={cx('rounded-xl border-2 py-2.5 text-sm font-semibold', mods.includes(id) ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200')}>{n}</button>)}
            </div>
          </div>
        </div>
      </Hoja>
    </div>
  )
}

/** Vecinos que piden pasar su cita confirmada a otra hora (migración 050), sin importar el día. */
function PidenCambio({ comercio, turnoAbierto, onListo }) {
  const { avisar } = useApp()
  const [enviando, setEnviando] = useState(null)
  const d = useConsulta(() => q(supabase.from('citas').select('*').eq('comercio_id', comercio.id).eq('estado', 'confirmada').eq('cambio_estado', 'pedido').order('cambio_at')), [comercio.id],
    { tablas: [{ tabla: 'citas', filtro: `comercio_id=eq.${comercio.id}` }], onCambio: (p) => { if (p.eventType === 'UPDATE' && p.new?.cambio_estado === 'pedido' && turnoAbierto) sonarTimbre(1) } })
  const responder = async (c, acepta) => {
    setEnviando(c.id)
    try {
      await rpc('responder_cambio_cita', { p_cita: c.id, p_acepta: acepta, p_fecha: c.cambio_fecha, p_hora: c.cambio_hora })
      avisar(acepta ? 'Listo, quedó a la nueva hora' : 'Le avisamos que sigue a su hora'); onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(null); d.recargar() }
  }
  return (d.data ?? []).map((c) => (
    <article key={c.id} className="rounded-2xl bg-white p-4 ring-2 ring-comal-500">
      <p className="text-base font-bold text-stone-700">{c.cliente_nombre || 'Un vecino'} pide cambiar su cita</p>
      <p className="mt-1 text-lg font-black leading-snug text-stone-900 first-letter:uppercase">{fechaLarga(c.cambio_fecha)} · {horaTexto(c.cambio_hora)}</p>
      <p className="text-[15px] text-stone-600">Ahora: {fechaLarga(c.fecha)} · {horaTexto(c.hora_inicio)}</p>
      <p className="text-[15px] text-stone-600">{c.servicio_nombre}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Boton cargando={enviando === c.id} onClick={() => responder(c, true)}>Aceptar</Boton>
        <Boton variante="contorno" disabled={enviando === c.id} onClick={() => responder(c, false)}>No puedo</Boton>
      </div>
    </article>
  ))
}

function CitasDelDia({ comercio, turnoAbierto }) {
  const { avisar } = useApp()
  const [fecha, setFecha] = useState(hoyLocal())
  const citas = useConsulta(() => q(supabase.from('citas').select('*').eq('comercio_id', comercio.id).eq('fecha', fecha).order('hora_inicio')), [comercio.id, fecha],
    { tablas: [{ tabla: 'citas', filtro: `comercio_id=eq.${comercio.id}` }], onCambio: (p) => { if (p.eventType === 'INSERT' && turnoAbierto) sonarTimbre(1) } })
  const cambiar = async (c, estado) => { try { await rpc('actualizar_estado_cita', { p_cita: c.id, p_estado: estado }); citas.recargar() } catch (e) { avisar(e.message, 'error') } }
  // Los vecinos agendan hasta 14 días adelante
  const dias = Array.from({ length: 15 }, (_, k) => hoyLocal(k))
  const conCitas = useConsulta(async () => new Set((await q(supabase.from('citas').select('fecha').eq('comercio_id', comercio.id).in('estado', ['pendiente', 'confirmada', 'en_atencion']).gte('fecha', hoyLocal()))).map((c) => c.fecha)), [comercio.id], { tablas: [{ tabla: 'citas', filtro: `comercio_id=eq.${comercio.id}` }] })
  return (
    <div className="space-y-3">
      <PidenCambio comercio={comercio} turnoAbierto={turnoAbierto} onListo={citas.recargar} />
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
        {dias.map((d, k) => {
          const dow = new Date(`${d}T12:00:00Z`).getUTCDay()
          return <button key={d} type="button" onClick={() => setFecha(d)} className={cx('w-14 shrink-0 rounded-xl border-2 py-1.5 text-center', fecha === d ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200 bg-white')}><span className="block text-[10px] font-bold uppercase text-stone-500">{k === 0 ? 'Hoy' : DIAS_CORTOS[dow]}</span><span className="block text-lg font-black leading-tight">{Number(d.slice(8))}</span><span aria-label={conCitas.data?.has(d) ? 'Con citas' : undefined} className={cx('mx-auto block h-1.5 w-1.5 rounded-full', conCitas.data?.has(d) && 'bg-comal-500')} /></button>
        })}
      </div>
      <ErrorCaja error={citas.error} onReintentar={citas.recargar} />
      {citas.cargando && !citas.data ? <Cargando /> : citas.data?.length === 0 ? <Vacio icono={CalendarDays} titulo="Sin citas este día" /> : citas.data.map((c) => (
        <article key={c.id} className={cx('rounded-2xl bg-white p-4 ring-2', c.estado === 'en_atencion' ? 'ring-vecinal-500' : c.estado === 'pendiente' ? 'ring-amber-400' : 'ring-transparent', ['cancelada', 'completada'].includes(c.estado) && 'opacity-60')}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xl font-black text-stone-900">{horaTexto(c.hora_inicio)} <span className="text-sm font-semibold text-stone-500">- {horaTexto(c.hora_fin)}</span></p>
              <p className="font-semibold">{c.servicio_nombre} · {usd(c.precio)}</p>
              <p className="text-sm text-stone-600">{c.cliente_nombre || 'Vecino/a'}{c.cliente_telefono ? ` · ${c.cliente_telefono}` : ''}</p>
              {c.modalidad === 'a_domicilio' && <p className="text-sm font-semibold text-violet-700">🏠 {direccionTexto(c)}{c.referencia ? ` · ${c.referencia}` : ''}{enlaceMapa(c) && <a href={enlaceMapa(c)} target="_blank" rel="noreferrer" className="ml-2 underline">Ver en mapa</a>}</p>}
              {c.nota && <p className="mt-1 text-sm text-maiz-700">📝 {c.nota}</p>}
            </div>
            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold">{ESTADO_CITA[c.estado]}</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {c.estado === 'pendiente' && <Boton className="flex-1" onClick={() => cambiar(c, 'confirmada')}><ThumbsUp className="h-4 w-4" /> Confirmar</Boton>}
            {['pendiente', 'confirmada'].includes(c.estado) && <Boton variante="suave" className="flex-1" onClick={() => cambiar(c, 'en_atencion')}><PlayCircle className="h-4 w-4" /> Atendiendo ahora</Boton>}
            {['confirmada', 'en_atencion'].includes(c.estado) && <Boton className="flex-1" onClick={() => cambiar(c, 'completada')}><CheckCircle2 className="h-4 w-4" /> Completar</Boton>}
            {['pendiente', 'confirmada', 'en_atencion'].includes(c.estado) && <Boton variante="contorno" className="text-red-600" onClick={() => cambiar(c, 'cancelada')} aria-label="Cancelar cita"><XCircle className="h-4 w-4" /> Cancelar</Boton>}
          </div>
        </article>
      ))}
    </div>
  )
}

export default function Agenda({ comercio, onActualizar, turnoAbierto, esDueno = true }) {
  const [vista, setVista] = useState('citas')
  return (
    <div className="space-y-3">
      <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'citas', nombre: 'Citas' }, { id: 'horarios', nombre: 'Horarios' }]} />
      {vista === 'citas' ? <CitasDelDia comercio={comercio} turnoAbierto={turnoAbierto} /> : <Horarios comercio={comercio} onActualizar={onActualizar} esDueno={esDueno} />}
    </div>
  )
}
