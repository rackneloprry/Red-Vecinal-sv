/**
 * "Mis Pedidos y Citas" en vivo: línea de estados, ETA que corre en tiempo
 * real, código de retiro y cancelación.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Bike, Footprints, CalendarDays, Receipt, Store, Home, XCircle, Clock } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { usd, hora, fechaHora, fechaLarga, horaTexto, minutosHasta } from '../lib/formato.js'
import { ESTADO_CITA } from '../lib/negocio.js'
import { Boton, Cargando, ErrorCaja, Vacio, Segmentado, Confirmar, cx } from '../components/ui.jsx'
import { MiLibreta } from './Fiado.jsx'

function pasosPedido(p) {
  if (p.tipo_entrega === 'retiro') return [['recibido', 'Recibido'], ['preparando', 'Preparando'], ['listo', `¡Listo para retirar! (#${p.codigo_retiro})`], ['entregado', 'Entregado']]
  return [['recibido', 'Recibido'], ['preparando', 'Preparando'], ['listo', 'Listo'], ['en_camino', p.repartidor_nombre ? `En camino con ${p.repartidor_nombre}` : 'En camino'], ['entregado', 'Entregado']]
}

function Linea({ pasos, actual }) {
  const idx = pasos.findIndex(([k]) => k === actual)
  return (
    <ol className="mt-3 space-y-2">
      {pasos.map(([k, texto], i) => (
        <li key={k} className="flex items-center gap-2.5 text-sm">
          <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold',
            i < idx ? 'bg-vecinal-600 text-white' : i === idx ? 'bg-vecinal-600 text-white ring-4 ring-vecinal-100' : 'bg-stone-200 text-stone-500')}>{i + 1}</span>
          <span className={cx(i === idx ? 'font-bold text-stone-900' : i < idx ? 'text-stone-600' : 'text-stone-400')}>{texto}</span>
        </li>
      ))}
    </ol>
  )
}

function TarjetaPedido({ p, destacado, onCancelar }) {
  useReloj(30000)
  const ref = useRef(null)
  useEffect(() => { if (destacado) ref.current?.scrollIntoView({ block: 'center' }) }, [destacado])
  const abierto = !['entregado', 'cancelado'].includes(p.estado)
  const faltan = minutosHasta(p.eta_entrega_at)
  const listoRetiro = p.tipo_entrega === 'retiro' && p.estado === 'listo'
  return (
    <article ref={ref} className={cx('rounded-2xl bg-white p-4 shadow-card ring-1', destacado ? 'ring-2 ring-vecinal-500' : 'ring-stone-200/70')}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-bold text-stone-900">{p.comercios?.nombre}</p>
          <p className="text-xs text-stone-500">{fechaHora(p.created_at)} · #{p.codigo_retiro}</p>
        </div>
        <span className={cx('flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold', p.tipo_entrega === 'domicilio' ? 'bg-violet-50 text-violet-800' : 'bg-maiz-100 text-maiz-700')}>
          {p.tipo_entrega === 'domicilio' ? <><Bike className="h-3 w-3" /> Domicilio</> : <><Footprints className="h-3 w-3" /> Retiro</>}
        </span>
      </div>
      {listoRetiro && (
        <div className="mt-3 rounded-2xl bg-vecinal-600 p-4 text-center text-white">
          <p className="text-sm font-semibold">¡Listo para retirar! Mostrá este código</p>
          <p className="mt-1 text-4xl font-black tracking-[.2em]">{p.codigo_retiro}</p>
          <p className="mt-1 text-xs text-vecinal-100">{p.comercios?.pasaje}</p>
        </div>
      )}
      {abierto && !listoRetiro ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-stone-50 px-3 py-2 ring-1 ring-stone-200">
          <Clock className="h-5 w-5 text-vecinal-700" />
          <p className="text-sm">{p.momento === 'programado' && p.estado === 'recibido'
            ? <>Programado para <b>{hora(p.hora_programada)}</b> ({fechaHora(p.hora_programada)})</>
            : faltan > 0 ? <>{p.tipo_entrega === 'domicilio' ? 'Llega' : 'Listo'} en <b>~{faltan} min</b> ({hora(p.eta_entrega_at)})</> : <>Ya casi: el negocio está terminando</>}
          </p>
        </div>
      ) : null}
      {p.estado === 'cancelado' ? <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">Cancelado{p.motivo_cancelacion ? `: ${p.motivo_cancelacion}` : ''}</p>
        : <Linea pasos={pasosPedido(p)} actual={p.estado} />}
      <ul className="mt-3 space-y-0.5 border-t border-stone-100 pt-2 text-sm text-stone-600">
        {p.pedido_items?.map((i) => <li key={i.id} className="flex justify-between"><span>{i.cantidad} × {i.nombre}</span><span>{usd(i.subtotal)}</span></li>)}
        {p.tipo_entrega === 'domicilio' && <li className="flex justify-between"><span>Envío</span><span>{Number(p.costo_envio_cliente) === 0 ? 'Gratis' : usd(p.costo_envio_cliente)}</span></li>}
        <li className="flex justify-between font-bold text-stone-900"><span>Total ({p.metodo_pago === 'efectivo' ? `efectivo${p.vuelto != null ? `, vuelto ${usd(p.vuelto)}` : ''}` : p.metodo_pago === 'fiado' ? '📒 a tu libreta de fiado' : 'transferencia'})</span><span>{usd(p.total)}</span></li>
      </ul>
      {p.estado === 'recibido' && <Boton variante="contorno" tamano="sm" className="mt-3 w-full text-red-600" onClick={() => onCancelar(p)}><XCircle className="h-4 w-4" /> Cancelar pedido</Boton>}
    </article>
  )
}

function TarjetaCita({ c, destacada, onCancelar }) {
  const pasos = ['pendiente', 'confirmada', 'en_atencion', 'completada']
  return (
    <article className={cx('rounded-2xl bg-white p-4 shadow-card ring-1', destacada ? 'ring-2 ring-vecinal-500' : 'ring-stone-200/70')}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-bold text-stone-900">{c.servicio_nombre}</p>
          <p className="text-xs text-stone-500">{c.comercios?.nombre}</p>
        </div>
        <span className="flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-700">{c.modalidad === 'en_local' ? <><Store className="h-3 w-3" /> En local</> : <><Home className="h-3 w-3" /> A domicilio</>}</span>
      </div>
      <p className="mt-2 flex items-center gap-2 text-sm text-stone-800"><CalendarDays className="h-4 w-4 text-vecinal-700" /><span className="capitalize">{fechaLarga(c.fecha)}</span> · <b>{horaTexto(c.hora_inicio)}</b></p>
      {c.estado === 'cancelada' ? <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">Cancelada {c.cancelada_por === 'comercio' ? 'por el negocio' : ''}</p>
        : <Linea pasos={pasos.map((k) => [k, ESTADO_CITA[k]])} actual={c.estado} />}
      <p className="mt-2 text-sm font-semibold text-stone-800">{usd(c.precio)} <span className="font-normal text-stone-500">(se paga al atenderte)</span></p>
      {['pendiente', 'confirmada'].includes(c.estado) && <Boton variante="contorno" tamano="sm" className="mt-3 w-full text-red-600" onClick={() => onCancelar(c)}><XCircle className="h-4 w-4" /> Cancelar turno</Boton>}
    </article>
  )
}

export default function MisPedidos() {
  const { sesion, avisar } = useApp()
  const uid = sesion?.user?.id
  const [params] = useSearchParams()
  const [vista, setVista] = useState(params.get('cita') ? 'citas' : params.get('vista') === 'libreta' ? 'libreta' : 'pedidos')
  const [cancelar, setCancelar] = useState(null)
  const [cancelando, setCancelando] = useState(false)
  const estadosPrevios = useRef({})

  const pedidos = useConsulta(
    () => q(supabase.from('pedidos').select('*, comercios(nombre, pasaje), pedido_items(*)').eq('cliente_id', uid).order('created_at', { ascending: false }).limit(40)),
    [uid], { activo: Boolean(uid), tablas: uid ? [{ tabla: 'pedidos', filtro: `cliente_id=eq.${uid}` }] : [] },
  )
  const citas = useConsulta(
    () => q(supabase.from('citas').select('*, comercios(nombre, pasaje)').eq('cliente_id', uid).order('fecha', { ascending: false }).order('hora_inicio', { ascending: false }).limit(40)),
    [uid], { activo: Boolean(uid), tablas: uid ? [{ tabla: 'citas', filtro: `cliente_id=eq.${uid}` }] : [] },
  )

  // Aviso cuando un pedido cambia de estado (listo para retirar, en camino…)
  useEffect(() => {
    for (const p of pedidos.data ?? []) {
      const antes = estadosPrevios.current[p.id]
      if (antes && antes !== p.estado) {
        const msg = p.estado === 'listo' && p.tipo_entrega === 'retiro' ? `¡Listo para retirar! Código #${p.codigo_retiro}`
          : p.estado === 'en_camino' ? `${p.comercios?.nombre}: tu pedido va en camino` : `${p.comercios?.nombre}: ${p.estado}`
        avisar(msg)
        navigator.vibrate?.([200, 100, 200])
      }
      estadosPrevios.current[p.id] = p.estado
    }
  }, [pedidos.data, avisar])

  const { activosP, pasadosP } = useMemo(() => {
    const l = pedidos.data ?? []
    return { activosP: l.filter((p) => !['entregado', 'cancelado'].includes(p.estado)), pasadosP: l.filter((p) => ['entregado', 'cancelado'].includes(p.estado)) }
  }, [pedidos.data])

  const confirmarCancelacion = async () => {
    setCancelando(true)
    try {
      if (cancelar.tipo === 'pedido') await rpc('actualizar_estado_pedido', { p_pedido: cancelar.item.id, p_estado: 'cancelado', p_motivo: 'Cancelado por el cliente' })
      else await rpc('actualizar_estado_cita', { p_cita: cancelar.item.id, p_estado: 'cancelada' })
      avisar('Cancelado')
      setCancelar(null)
    } catch (e) { avisar(e.message, 'error') } finally { setCancelando(false) }
  }

  return (
    <div className="mx-auto min-h-dvh max-w-md bg-stone-100">
      <header className="sticky top-0 z-30 flex items-center gap-2 bg-vecinal-800 px-4 pb-3 pt-[max(.75rem,env(safe-area-inset-top))] text-white">
        <Link to="/" className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></Link>
        <h1 className="flex-1 font-bold">Mis pedidos y turnos</h1>
      </header>
      <main className="space-y-3 px-4 py-4 pb-12">
        <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'pedidos', nombre: 'Pedidos', cuenta: activosP.length }, { id: 'citas', nombre: 'Turnos', cuenta: (citas.data ?? []).filter((c) => ['pendiente', 'confirmada', 'en_atencion'].includes(c.estado)).length }, { id: 'libreta', nombre: '📒 Libreta' }]} />
        {vista === 'pedidos' && (
          <>
            <ErrorCaja error={pedidos.error} onReintentar={pedidos.recargar} />
            {pedidos.cargando && !pedidos.data ? <Cargando /> : (pedidos.data ?? []).length === 0
              ? <Vacio icono={Receipt} titulo="Todavía no has pedido nada" accion={<Link to="/" className="font-semibold text-vecinal-700 underline">Ver negocios de mi colonia</Link>} />
              : (
                <>
                  {activosP.map((p) => <TarjetaPedido key={p.id} p={p} destacado={params.get('nuevo') === p.id} onCancelar={(item) => setCancelar({ tipo: 'pedido', item })} />)}
                  {pasadosP.length > 0 && <h2 className="pt-2 text-sm font-bold uppercase tracking-wide text-stone-500">Anteriores</h2>}
                  {pasadosP.map((p) => <TarjetaPedido key={p.id} p={p} onCancelar={() => {}} />)}
                </>
              )}
          </>
        )}
        {vista === 'libreta' && <MiLibreta />}
        {vista === 'citas' && (
          <>
            <ErrorCaja error={citas.error} onReintentar={citas.recargar} />
            {citas.cargando && !citas.data ? <Cargando /> : (citas.data ?? []).length === 0 ? <Vacio icono={CalendarDays} titulo="No tenés turnos reservados" />
              : citas.data.map((c) => <TarjetaCita key={c.id} c={c} destacada={params.get('cita') === c.id} onCancelar={(item) => setCancelar({ tipo: 'cita', item })} />)}
          </>
        )}
      </main>
      <Confirmar abierta={Boolean(cancelar)} titulo={cancelar?.tipo === 'pedido' ? '¿Cancelar el pedido?' : '¿Cancelar el turno?'}
        texto={cancelar?.tipo === 'pedido' ? 'Solo se puede cancelar mientras el negocio no empieza a prepararlo.' : 'El horario quedará libre para otro vecino.'}
        textoOk="Sí, cancelar" peligro cargando={cancelando} onOk={confirmarCancelacion} onCancelar={() => setCancelar(null)} />
    </div>
  )
}
