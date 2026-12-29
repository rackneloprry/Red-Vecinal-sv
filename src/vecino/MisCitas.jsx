/**
 * "Mis citas": todo lo agendado en un solo lugar y por fecha.
 *   · citas con hora (barbería, uñas), días con un oficio y visitas para ver un trabajo publicado.
 *   · ProximaCita: la tarjeta de Inicio con lo que sigue.
 */
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { CalendarCheck, CalendarClock, CalendarDays, ChevronRight, MessageCircle } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hoySV, sumarDias, textoDias } from '../lib/agendaDias.js'
import { horaTexto, usd } from '../lib/formato.js'
import { Cargando, ErrorCaja, Vacio, cx } from '../components/ui.jsx'
import { useMisDias, useTarjetasDias } from './MisDias.jsx'
import { TarjetaAgenda } from './TarjetaAgenda.jsx'

const laHora = (h) => horaTexto(h).replace(' ', '\u00a0') // que "PM" no quede solo en otra línea
const corto = (n) => n?.split(' —')[0] ?? 'El negocio'
const enSV = (iso) => { const d = new Date(iso); return { fecha: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/El_Salvador' }).format(d), hora: d.toLocaleTimeString('en-GB', { timeZone: 'America/El_Salvador', hour: '2-digit', minute: '2-digit' }) } }
/** "Hoy", "Mañana" o "jueves 31 de diciembre" */
const cuandoEs = (fecha) => (fecha === hoySV() ? 'Hoy' : fecha === sumarDias(hoySV(), 1) ? 'Mañana' : textoDias([fecha]))

/** { proximas, pasadas }: cada una { tipo, id, fecha, hora, estado, x } */
export function useMisCitas(uid) {
  const citas = useConsulta(
    () => q(supabase.from('citas').select('*, comercios(nombre, pasaje)').eq('cliente_id', uid).order('fecha', { ascending: false }).order('hora_inicio', { ascending: false }).limit(40)),
    [uid], { activo: Boolean(uid), tablas: uid ? [{ tabla: 'citas', filtro: `cliente_id=eq.${uid}` }] : [] },
  )
  const dias = useMisDias(uid)
  const visitas = useConsulta(
    async () => (await q(supabase.from('trabajos').select('id, descripcion, estado, propuestas(id, comercio_id, tipo, visita_at, visita_ok, estado, comercios(nombre))').eq('cliente_id', uid).in('estado', ['abierto', 'pactado']).order('created_at', { ascending: false }).limit(20)))
      .flatMap((t) => t.propuestas.filter((p) => p.tipo === 'visita' && p.visita_ok && p.visita_at && ['enviada', 'aceptada'].includes(p.estado)).map((p) => ({ ...p, trabajo_id: t.id, descripcion: t.descripcion }))),
    [uid], { activo: Boolean(uid), tablas: uid ? [{ tabla: 'trabajos', filtro: `cliente_id=eq.${uid}` }, { tabla: 'propuestas' }] : [] },
  )
  const listas = useMemo(() => {
    const hoy = hoySV()
    const proximas = [], pasadas = []
    for (const c of citas.data ?? []) {
      const viva = ['pendiente', 'confirmada', 'en_atencion'].includes(c.estado) && c.fecha >= hoy;
      (viva ? proximas : pasadas).push({ tipo: 'cita', id: c.id, fecha: c.fecha, hora: c.hora_inicio, estado: c.estado, x: c })
    }
    for (const s of dias.data ?? []) {
      const suyos = (s.estado === 'propuesta' ? s.prop_dias : s.dias) ?? s.dias ?? []
      const fecha = [...suyos].sort().find((f) => f >= hoy) ?? s.hasta;
      (s.estado === 'aprobada' && s.hasta < hoy ? pasadas : proximas).push({ tipo: 'dias', id: s.id, fecha, hora: '', estado: s.estado, x: s })
    }
    for (const v of visitas.data ?? []) {
      const { fecha, hora } = enSV(v.visita_at)
      if (fecha >= hoy) proximas.push({ tipo: 'visita', id: v.id, fecha, hora, estado: 'confirmada', x: v })
    }
    const orden = (a, b) => `${a.fecha} ${a.hora}`.localeCompare(`${b.fecha} ${b.hora}`)
    // Lo que espera respuesta del vecino va primero
    proximas.sort((a, b) => (b.estado === 'propuesta') - (a.estado === 'propuesta') || orden(a, b))
    return { proximas, pasadas: pasadas.sort((a, b) => orden(b, a)) }
  }, [citas.data, dias.data, visitas.data])
  const partes = [citas, dias, visitas]
  return { ...listas, citas, dias, lista: partes.every((p) => p.data || p.error), error: partes.find((p) => p.error)?.error, recargar: () => partes.forEach((p) => p.recargar()) }
}

export function MisCitas({ m, destacada, onCancelar }) {
  const dias = useTarjetasDias(m.dias)
  const dibujar = (e, pasada) => (e.tipo === 'dias' ? dias.tarjeta(e.x, pasada) : e.tipo === 'visita' ? <Visita key={e.id} v={e.x} e={e} /> : <Cita key={e.id} c={e.x} pasada={pasada} destacada={destacada === e.id} onCancelar={onCancelar} />)
  if (!m.lista) return <Cargando />
  return (
    <div className="space-y-3">
      <ErrorCaja error={m.error} onReintentar={m.recargar} />
      {!m.proximas.length && !m.error && <Vacio icono={CalendarDays} titulo="No tenés nada agendado" texto="Aquí vas a ver tus citas, los días con un oficio y las visitas." accion={<Link to="/?ver=servicios" className="font-semibold text-vecinal-700 underline">Ver servicios</Link>} />}
      {m.proximas.map((e) => dibujar(e, false))}
      {m.pasadas.length > 0 && <h2 className="pt-2 text-lg font-black text-stone-900">Anteriores</h2>}
      {m.pasadas.map((e) => dibujar(e, true))}
      {dias.hojas}
    </div>
  )
}

const ESTADO = { pendiente: 'espera', confirmada: 'confirmada', en_atencion: 'atencion', completada: 'terminada', cancelada: 'cancelada' }

function Cita({ c, pasada, destacada, onCancelar }) {
  const abierta = ['pendiente', 'confirmada'].includes(c.estado) && !pasada
  const vencida = pasada && ['pendiente', 'confirmada', 'en_atencion'].includes(c.estado)
  return (
    <TarjetaAgenda estado={vencida ? 'terminada' : ESTADO[c.estado]} etiqueta={vencida ? 'Ya pasó' : c.estado === 'cancelada' && c.cancelada_por === 'comercio' ? 'La canceló el negocio' : undefined} destacada={destacada}
      cuando={`${cuandoEs(c.fecha)} · ${laHora(c.hora_inicio)}`} nombre={corto(c.comercios?.nombre)} texto={`${c.servicio_nombre} · ${usd(c.precio)}`}>
      {!pasada && <p className="text-[15px] text-stone-600">{c.modalidad === 'en_local' ? 'Vas al local' : 'Llegan a tu casa'}. Pagás al terminar.</p>}
      {abierta && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Link to={`/negocio/${c.comercio_id}`} className="inline-flex min-h-[44px] items-center rounded-xl bg-white px-4 text-base font-bold text-stone-800 ring-1 ring-stone-300">Ver negocio</Link>
          <button type="button" onClick={() => onCancelar(c)} className="min-h-[44px] px-2 text-sm font-bold text-stone-600 underline">Cancelar</button>
        </div>
      )}
    </TarjetaAgenda>
  )
}

function Visita({ v, e }) {
  return (
    <TarjetaAgenda estado="confirmada" etiqueta="Visita confirmada" cuando={`${cuandoEs(e.fecha)} · ${laHora(e.hora)}`} nombre={corto(v.comercios?.nombre)} texto={v.descripcion}>
      <p className="text-[15px] text-stone-600">Llega a tu casa a ver el trabajo.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link to={`/?ver=servicios&hablar=${v.trabajo_id}_${v.comercio_id}`} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white px-3 text-sm font-bold text-sky-800 ring-1 ring-sky-300"><MessageCircle className="h-4 w-4" /> Contactar</Link>
        <Link to="/?ver=servicios&mias=1" className="inline-flex min-h-[44px] items-center px-2 text-sm font-bold text-stone-600 underline">Ver mi publicación</Link>
      </div>
    </TarjetaAgenda>
  )
}

/** En Inicio, solo si hay algo agendado. */
export function ProximaCita() {
  const { sesion } = useApp()
  const m = useMisCitas(sesion?.user?.id)
  const vivas = m.proximas.filter((e) => e.estado !== 'cancelada')
  const e = vivas[0]
  if (!e) return null
  const responder = e.estado === 'propuesta'
  const Icono = responder ? CalendarClock : CalendarCheck
  const nombre = corto(e.x.comercios?.nombre)
  const estado = ['pendiente'].includes(e.estado) ? 'Falta que la aprueben' : e.estado === 'en_atencion' ? 'Te están atendiendo' : 'Confirmada'
  return (
    <Link to="/mis-pedidos?vista=citas" className={cx('flex items-center gap-3 rounded-2xl p-4 active:scale-[.99]', responder ? 'bg-comal-500 text-white' : 'bg-white text-stone-900 ring-1 ring-stone-200')}>
      <Icono className={cx('h-8 w-8 shrink-0', !responder && 'text-vecinal-700')} />
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-black leading-tight first-letter:uppercase">{responder ? 'Te propone otros días' : `${cuandoEs(e.fecha)}${e.hora ? ` · ${laHora(e.hora)}` : ''}`}</span>
        <span className="block truncate text-base font-bold">{nombre}</span>
        <span className={cx('block text-[15px]', responder ? '' : 'text-stone-600')}>{responder ? 'Falta tu respuesta' : estado}{vivas.length > 1 && ` · y ${vivas.length - 1} más`}</span>
      </span>
      <ChevronRight className="h-6 w-6 shrink-0" />
    </Link>
  )
}
