/**
 * "Mis Pedidos y Citas" en vivo: línea de estados, ETA que corre en tiempo
 * real, código de retiro, cancelación con motivo, cambiar el pedido mientras está
 * "Recibido" y pedirle al negocio un cambio o cancelación cuando ya lo empezó.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Bike, Footprints, CalendarDays, Receipt, Store, Home, XCircle, Clock, PencilLine, MessageSquareWarning, Undo2, Repeat2, Loader2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { useConfigRed } from '../hooks/useConfigRed.js'
import { usd, hora, fechaHora, fechaLarga, horaTexto, minutosHasta } from '../lib/formato.js'
import { ESTADO_CITA } from '../lib/negocio.js'
import { Boton, Cargando, ErrorCaja, Vacio, Segmentado, Confirmar, Hoja, cx } from '../components/ui.jsx'
import { MiLibreta } from './Fiado.jsx'
import EditarPedido from './EditarPedido.jsx'
import { HojaMotivo, MOTIVOS_CLIENTE } from '../components/Motivo.jsx'
import { AvisoActivarAvisos } from '../components/AvisosTelefono.jsx'
import { AnticipoVecino, useAnticipos, aCobrar } from '../components/Anticipo.jsx'
import ChatPedido, { BotonChat, useChatsSinLeer, chatAbierto } from '../components/ChatPedido.jsx'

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

/** Pedido cancelado que se ofreció a otras tiendas: las que lo pueden hacer y su precio. */
function OtrasTiendas({ p }) {
  const { avisar } = useApp()
  const navigate = useNavigate()
  const [eligiendo, setEligiendo] = useState(null)
  const ofertas = useConsulta(() => q(supabase.from('ofertas_traspaso').select('id, estado, total, nota, expira_at, comercios(nombre, pasaje, colonia_id)').eq('pedido_id', p.id).order('total')),
    [p.id], { tablas: [{ tabla: 'ofertas_traspaso', filtro: `pedido_id=eq.${p.id}` }] })
  const l = ofertas.data ?? []
  const aceptan = l.filter((o) => o.estado === 'acepta' && new Date(o.expira_at) > new Date())
  const pendientes = l.filter((o) => o.estado === 'pendiente' && new Date(o.expira_at) > new Date())
  if (p.traspasado_a) return <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-vecinal-50 px-3 py-2 text-sm font-semibold text-vecinal-900"><Repeat2 className="h-4 w-4" /> Lo pasaste a otra tienda: está arriba en tus pedidos.</p>
  if (!l.length) return null
  const elegir = async (o) => {
    setEligiendo(o.id)
    try {
      const nuevo = await rpc('elegir_traspaso', { p_oferta: o.id })
      avisar(`Listo: ${o.comercios?.nombre} ya tiene tu pedido`)
      navigate(`/mis-pedidos?nuevo=${nuevo.id}`, { replace: true })
    } catch (e) { avisar(e.message, 'error'); ofertas.recargar() } finally { setEligiendo(null) }
  }
  return (
    <div className="mt-3 space-y-2 rounded-xl bg-violet-50 p-3 ring-1 ring-violet-200">
      <p className="flex items-center gap-1.5 text-sm font-bold text-violet-900"><Repeat2 className="h-4 w-4" /> Otras tiendas cercanas que lo pueden hacer</p>
      {aceptan.map((o) => (
        <div key={o.id} className="flex items-center gap-2 rounded-lg bg-white p-2.5 ring-1 ring-violet-100">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-stone-900">{o.comercios?.nombre}</p>
            <p className="text-xs text-stone-500">{usd(o.total)} + envío · pagás en efectivo al recibir{o.nota ? ` · ${o.nota}` : ''}</p>
          </div>
          <Boton tamano="sm" cargando={eligiendo === o.id} disabled={Boolean(eligiendo)} onClick={() => elegir(o)}>Elegir</Boton>
        </div>
      ))}
      {pendientes.length > 0 && <p className="flex items-center gap-1.5 text-xs text-violet-900"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Esperando que respondan {pendientes.length} tienda{pendientes.length === 1 ? '' : 's'} más…</p>}
      {!aceptan.length && !pendientes.length && <p className="text-xs text-violet-900">Ninguna tienda cercana lo pudo tomar esta vez.</p>}
    </div>
  )
}

function hastaCambio(p, minutos) {
  if (p.estado !== 'recibido') return null
  const base = new Date(p.created_at).getTime() + minutos * 60000
  return Math.max(base, p.cambio_autorizado_hasta ? new Date(p.cambio_autorizado_hasta).getTime() : 0)
}

function Propuesta({ p, onResponder }) {
  const [enviando, setEnviando] = useState(null)
  const pr = p.propuesta_comercio
  const responder = async (r) => { setEnviando(r); try { await onResponder(p, r) } finally { setEnviando(null) } }
  return (
    <div className="mt-3 rounded-2xl bg-sky-50 p-3 ring-2 ring-sky-300">
      <p className="text-sm font-black text-sky-950">El negocio te propone un cambio</p>
      <p className="mt-1 text-sm text-sky-950">{pr.detalle}{pr.motivo ? <> — <i>{pr.motivo}</i></> : ''}</p>
      <p className="mt-1 text-sm text-sky-900">Nuevo total: <b>{usd(pr.total_nuevo)}</b> (antes {usd(p.total)}). Tu pedido no cambia si no aceptás.</p>
      <div className="mt-2 grid gap-2">
        <Boton tamano="sm" cargando={enviando === 'aceptar'} onClick={() => responder('aceptar')}>Aceptar el cambio</Boton>
        <div className="grid grid-cols-2 gap-2">
          <Boton tamano="sm" variante="contorno" cargando={enviando === 'cambiar_yo'} onClick={() => responder('cambiar_yo')}><PencilLine className="h-4 w-4" /> Cambiarlo yo</Boton>
          <Boton tamano="sm" variante="contorno" className="text-red-600" cargando={enviando === 'rechazar'} onClick={() => responder('rechazar')}>No acepto</Boton>
        </div>
      </div>
    </div>
  )
}

function TarjetaPedido({ p, destacado, onCancelar, onCambiar, onSolicitar, onChat, sinLeer, minutosCambio = 10, onPropuesta, anticipo }) {
  useReloj(30000)
  const ref = useRef(null)
  useEffect(() => { if (destacado) ref.current?.scrollIntoView({ block: 'center' }) }, [destacado])
  const abierto = !['entregado', 'cancelado'].includes(p.estado)
  const faltan = minutosHasta(p.eta_entrega_at)
  const listoRetiro = p.tipo_entrega === 'retiro' && p.estado === 'listo'
  const hasta = hastaCambio(p, minutosCambio)
  const puedeCambiar = hasta != null && Date.now() < hasta && !p.propuesta_comercio
  return (
    <article ref={ref} className={cx('rounded-2xl bg-white p-4 shadow-card ring-1', destacado ? 'ring-2 ring-vecinal-500' : 'ring-stone-200/70')}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-bold text-stone-900">{p.comercios?.nombre}</p>
          <p className="text-xs text-stone-500">{fechaHora(p.created_at)} · #{p.codigo_retiro}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
        <span className={cx('flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold', p.tipo_entrega === 'domicilio' ? 'bg-violet-50 text-violet-800' : 'bg-maiz-100 text-maiz-700')}>
          {p.tipo_entrega === 'domicilio' ? <><Bike className="h-3 w-3" /> Domicilio</> : <><Footprints className="h-3 w-3" /> Retiro</>}
        </span>
        {onChat && (chatAbierto(p) || sinLeer > 0) && <BotonChat pedido={p} sinLeer={sinLeer} onAbrir={() => onChat(p)} />}
        </div>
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
      {p.solicitud_cliente && abierto && (
        <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-sky-200">
          <MessageSquareWarning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Le pediste al negocio {p.solicitud_cliente === 'cancelar' ? 'cancelar' : 'cambiar'} el pedido. <b>Esperando su respuesta…</b></span>
        </p>
      )}
      {!p.solicitud_cliente && p.solicitud_respuesta && abierto && (
        <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950 ring-1 ring-amber-200"><b>El negocio respondió:</b> {p.solicitud_respuesta}</p>
      )}
      {abierto && p.ultimo_cambio?.startsWith('El negocio lo regresó') && p.modificado_at && Date.now() - new Date(p.modificado_at).getTime() < 3 * 3600e3 && (
        <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-stone-100 px-3 py-2 text-xs text-stone-700"><Undo2 className="mt-px h-3.5 w-3.5 shrink-0" />{p.ultimo_cambio.replace('El negocio lo regresó a', 'El negocio regresó tu pedido a')}</p>
      )}
      {abierto && p.ultimo_cambio?.startsWith('El negocio cambió tu pedido') && (
        <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950 ring-1 ring-amber-200"><PencilLine className="mt-0.5 h-4 w-4 shrink-0" />{p.ultimo_cambio}</p>
      )}
      {p.traspasado_de && abierto && <p className="mt-3 flex items-center gap-1.5 rounded-xl bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-900"><Repeat2 className="h-4 w-4" /> Pedido que pasó de otra tienda · pagás en efectivo al recibir</p>}
      {p.estado === 'cancelado' ? (
        <>
          <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
            <b>{p.cancelado_por === 'cliente' ? 'Cancelaste este pedido' : p.cancelado_por === 'comercio' ? 'El negocio canceló el pedido' : 'Pedido cancelado'}</b>
            {p.motivo_cancelacion ? <>: {p.motivo_cancelacion}</> : ''}
          </p>
          {(p.buscando_otra_tienda || p.traspasado_a) && <OtrasTiendas p={p} />}
        </>
      )
        : <Linea pasos={pasosPedido(p)} actual={p.estado} />}
      <ul className="mt-3 space-y-0.5 border-t border-stone-100 pt-2 text-sm text-stone-600">
        {p.pedido_items?.map((i) => <li key={i.id} className="flex justify-between"><span>{i.cantidad} × {i.nombre}</span><span>{usd(i.subtotal)}</span></li>)}
        {p.tipo_entrega === 'domicilio' && <li className="flex justify-between"><span>Envío</span><span>{Number(p.costo_envio_cliente) === 0 ? 'Gratis' : usd(p.costo_envio_cliente)}</span></li>}
        <li className="flex justify-between font-bold text-stone-900"><span>Total ({p.metodo_pago === 'efectivo' ? `efectivo${p.vuelto != null ? `, vuelto ${usd(p.vuelto)}` : ''}` : p.metodo_pago === 'fiado' ? '📒 a tu libreta de fiado' : 'transferencia'})</span><span>{usd(p.total)}</span></li>
      </ul>
      <AnticipoVecino a={anticipo} nombreNegocio={p.comercios?.nombre ?? 'El negocio'} />
      {Number(p.anticipo_pagado) > 0 && abierto && <p className="mt-2 text-right text-sm font-bold text-violet-900">Ya diste {usd(p.anticipo_pagado)} · al recibir pagás {usd(aCobrar(p))}</p>}
      {abierto && p.propuesta_comercio && onPropuesta && <Propuesta p={p} onResponder={onPropuesta} />}
      {p.estado === 'recibido' && !p.propuesta_comercio && (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {puedeCambiar
              ? <Boton variante="contorno" tamano="sm" onClick={() => onCambiar(p)}><PencilLine className="h-4 w-4" /> Cambiar pedido</Boton>
              : <Boton variante="contorno" tamano="sm" disabled={Boolean(p.solicitud_cliente)} onClick={() => onSolicitar({ ...p, _tipo: 'cambiar' })}><MessageSquareWarning className="h-4 w-4" /> Pedir un cambio</Boton>}
            <Boton variante="contorno" tamano="sm" className="text-red-600" onClick={() => onCancelar(p)}><XCircle className="h-4 w-4" /> Cancelar</Boton>
          </div>
          <p className="mt-1.5 text-center text-xs text-stone-500">
            {puedeCambiar ? <>Podés cambiarlo vos hasta las <b>{hora(new Date(hasta).toISOString())}</b>; después, el negocio tiene que autorizarlo.</> : 'Ya pasó el tiempo para cambiarlo vos: el negocio tiene que autorizar el cambio.'}
          </p>
        </>
      )}
      {['preparando', 'listo', 'en_camino'].includes(p.estado) && !p.propuesta_comercio && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {p.estado !== 'en_camino'
            ? <Boton variante="contorno" tamano="sm" disabled={Boolean(p.solicitud_cliente)} onClick={() => onSolicitar({ ...p, _tipo: 'cambiar' })}><MessageSquareWarning className="h-4 w-4" /> Pedir un cambio</Boton>
            : <span />}
          <Boton variante="contorno" tamano="sm" className="text-red-600" onClick={() => onCancelar(p)}><XCircle className="h-4 w-4" /> Cancelar</Boton>
        </div>
      )}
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
  const [editar, setEditar] = useState(null)
  const [solicitar, setSolicitar] = useState(null) // { p, tipo: null | 'cambiar' | 'cancelar' }
  const [chatId, setChatId] = useState(params.get('chat'))
  const sinLeer = useChatsSinLeer({ abierto: chatId })
  const { minutosCambio } = useConfigRed()
  const anticiposV = useAnticipos({ clienteId: uid })
  const responderPropuesta = async (p, r) => {
    try {
      await rpc('responder_propuesta_pedido', { p_pedido: p.id, p_respuesta: r })
      if (r === 'cambiar_yo') setEditar(p)
      avisar(r === 'aceptar' ? 'Listo, aceptaste el cambio' : r === 'rechazar' ? 'Le avisamos al negocio que no aceptaste' : 'Ya podés cambiar tu pedido')
      pedidos.recargar()
    } catch (e) { avisar(e.message, 'error') }
  }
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
        const nombres = { recibido: 'tu pedido volvió a "Recibido"', preparando: 'están preparando tu pedido', listo: 'tu pedido está listo', entregado: 'pedido entregado', cancelado: `pedido cancelado${p.motivo_cancelacion ? `: ${p.motivo_cancelacion}` : ''}` }
        const msg = p.estado === 'listo' && p.tipo_entrega === 'retiro' ? `¡Listo para retirar! Código #${p.codigo_retiro}`
          : p.estado === 'en_camino' ? `${p.comercios?.nombre}: tu pedido va en camino`
          : p.estado === 'recibido' && p.solicitud_respuesta ? `${p.comercios?.nombre}: ya podés cambiar tu pedido`
          : `${p.comercios?.nombre}: ${nombres[p.estado] ?? p.estado}`
        avisar(msg)
        navigator.vibrate?.([200, 100, 200])
      }
      estadosPrevios.current[p.id] = p.estado
    }
  }, [pedidos.data, avisar])

  const { activosP, pasadosP } = useMemo(() => {
    const l = pedidos.data ?? []
    // Un cancelado que se está ofreciendo a otras tiendas sigue "activo" para el vecino
    const vivo = (p) => !['entregado', 'cancelado'].includes(p.estado) || (p.estado === 'cancelado' && p.buscando_otra_tienda && !p.traspasado_a && Date.now() - new Date(p.cancelado_at ?? p.created_at).getTime() < 3600e3)
    return { activosP: l.filter(vivo), pasadosP: l.filter((p) => !vivo(p)) }
  }, [pedidos.data])

  const [costo, setCosto] = useState(null)
  useEffect(() => {
    setCosto(null)
    if (!cancelar) return
    const tarde = cancelar.tipo === 'pedido' ? cancelar.item.estado !== 'recibido' : cancelar.item.estado === 'confirmada'
    if (!tarde) { setCosto({ monto: 0 }); return }
    const f = cancelar.tipo === 'pedido' ? rpc('costo_cancelar_pedido', { p_pedido: cancelar.item.id }) : rpc('costo_cancelar_cita', { p_cita: cancelar.item.id })
    f.then((r) => setCosto({ ...(r?.[0] ?? { monto: 0 }), tarde: true })).catch((e) => { avisar(e.message, 'error'); setCancelar(null) })
  }, [cancelar, avisar])
  const multas = useConsulta(
    () => q(supabase.from('penalizaciones').select('id, monto, detalle, created_at, comercios(nombre)').eq('cliente_id', uid).eq('estado', 'pendiente').order('created_at', { ascending: false })),
    [uid], { activo: Boolean(uid), tablas: uid ? [{ tabla: 'penalizaciones', filtro: `cliente_id=eq.${uid}` }] : [] },
  )

  const cancelarPedido = async (motivo) => {
    try {
      if (costo?.tarde) await rpc('cancelar_pedido_tarde', { p_pedido: cancelar.item.id, p_motivo: motivo, p_monto_visto: Number(costo.monto) })
      else await rpc('actualizar_estado_pedido', { p_pedido: cancelar.item.id, p_estado: 'cancelado', p_motivo: motivo })
      avisar('Pedido cancelado')
      setCancelar(null)
      pedidos.recargar()
    } catch (e) { avisar(e.message, 'error'); pedidos.recargar(); throw e }
  }
  const enviarSolicitud = async (motivo) => {
    try {
      await rpc('solicitar_cambio_pedido', { p_pedido: solicitar.p.id, p_tipo: solicitar.tipo, p_motivo: motivo })
      avisar('Listo, le avisamos al negocio. Te mostramos aquí su respuesta.')
      setSolicitar(null)
      pedidos.recargar()
    } catch (e) { avisar(e.message, 'error'); throw e }
  }
  const confirmarCancelacion = async () => {
    setCancelando(true)
    try {
      await rpc('cancelar_cita_cliente', { p_cita: cancelar.item.id, p_monto_visto: Number(costo?.monto ?? 0) })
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
        {(multas.data ?? []).length > 0 && (
          <div className="rounded-2xl bg-red-50 p-3 ring-1 ring-red-200">
            <p className="text-sm font-black text-red-900">Tenés multas por cancelar tarde</p>
            <ul className="mt-1 space-y-1 text-sm text-red-900">
              {multas.data.map((m) => <li key={m.id}><b>{usd(m.monto)}</b> con {m.comercios?.nombre ?? 'un negocio'} · <span className="text-xs">{m.detalle}</span></li>)}
            </ul>
            <p className="mt-1 text-xs text-red-800">Pagásela al negocio (en efectivo o transferencia) y ellos la marcan como pagada. Hasta entonces no podés pedirles de nuevo.</p>
          </div>
        )}
        {vista === 'pedidos' && (
          <>
            {activosP.length > 0 && <AvisoActivarAvisos para="vecino" />}
            <ErrorCaja error={pedidos.error} onReintentar={pedidos.recargar} />
            {pedidos.cargando && !pedidos.data ? <Cargando /> : (pedidos.data ?? []).length === 0
              ? <Vacio icono={Receipt} titulo="Todavía no has pedido nada" accion={<Link to="/" className="font-semibold text-vecinal-700 underline">Ver negocios de mi vecindario</Link>} />
              : (
                <>
                  {activosP.map((p) => <TarjetaPedido key={p.id} p={p} destacado={params.get('nuevo') === p.id} onCancelar={(item) => setCancelar({ tipo: 'pedido', item })} onCambiar={setEditar} onSolicitar={(x) => setSolicitar({ p: x, tipo: x._tipo ?? null })} minutosCambio={minutosCambio} onPropuesta={responderPropuesta} anticipo={anticiposV.porPedido[p.id]} onChat={(x) => setChatId(x.id)} sinLeer={sinLeer[p.id]} />)}
                  {pasadosP.length > 0 && <h2 className="pt-2 text-sm font-bold uppercase tracking-wide text-stone-500">Anteriores</h2>}
                  {pasadosP.map((p) => <TarjetaPedido key={p.id} p={p} onCancelar={() => {}} anticipo={anticiposV.porPedido[p.id]} onChat={(x) => setChatId(x.id)} sinLeer={sinLeer[p.id]} />)}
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
      {chatId && (pedidos.data ?? []).some((x) => x.id === chatId) && (
        <ChatPedido rol="cliente" pedido={pedidos.data.find((x) => x.id === chatId)} titulo={`Chat con ${pedidos.data.find((x) => x.id === chatId).comercios?.nombre ?? 'el negocio'}`} onCerrar={() => setChatId(null)} />
      )}
      <Confirmar abierta={cancelar?.tipo === 'cita' && costo != null} titulo="¿Cancelar el turno?"
        texto={Number(costo?.monto) > 0 ? `Cancelar ahora cuesta ${usd(costo.monto)} (${costo.detalle}). Queda como deuda con el negocio y no podrás reservar con ellos hasta pagarla.` : 'El horario quedará libre para otro vecino. No tiene costo.'}
        textoOk={Number(costo?.monto) > 0 ? `Cancelar y pagar ${usd(costo.monto)}` : 'Sí, cancelar'} peligro cargando={cancelando} onOk={confirmarCancelacion} onCancelar={() => setCancelar(null)} />
      {cancelar?.tipo === 'pedido' && costo != null && (
        <HojaMotivo titulo={Number(costo.monto) > 0 ? `Cancelar cuesta ${usd(costo.monto)}` : '¿Por qué cancelás?'} opciones={MOTIVOS_CLIENTE}
          textoOk={Number(costo.monto) > 0 ? `Cancelar y pagar ${usd(costo.monto)}` : 'Cancelar pedido'} peligro
          explicacion={!costo.tarde
            ? `Pedido en ${cancelar.item.comercios?.nombre ?? 'el negocio'}. El negocio ve el motivo. Si te faltó algo, mejor usá “Cambiar pedido”.`
            : Number(costo.monto) > 0
              ? `${cancelar.item.comercios?.nombre ?? 'El negocio'} ya invirtió en tu pedido: ${costo.detalle}. ${cancelar.item.metodo_pago === 'fiado' ? 'La multa se carga a tu libreta de fiado.' : 'Queda como deuda con ese negocio y no podrás pedirle de nuevo hasta pagarla.'} ¿Mejor recibirlo? Si lo recibís, no hay multa.`
              : `${costo.detalle}. El negocio ve el motivo y queda en tu historial que cancelaste tarde.`}
          onCerrar={() => setCancelar(null)} onConfirmar={cancelarPedido} />
      )}
      {editar && <EditarPedido pedido={editar} onCerrar={() => setEditar(null)} onListo={() => { setEditar(null); pedidos.recargar() }} />}
      {solicitar && !solicitar.tipo && (
        <Hoja abierta onCerrar={() => setSolicitar(null)} titulo="¿Qué necesitás?">
          <p className="text-sm text-stone-600"><b>{solicitar.p.comercios?.nombre}</b> ya {solicitar.p.estado === 'listo' ? 'tiene listo' : 'está preparando'} tu pedido, así que le preguntamos primero. Te avisamos aquí cuando responda.</p>
          <div className="mt-3 grid gap-2">
            <Boton tamano="lg" variante="contorno" className="justify-start" onClick={() => setSolicitar({ ...solicitar, tipo: 'cambiar' })}><PencilLine className="h-5 w-5" /> Me faltó algo o quiero cambiarlo</Boton>
            <Boton tamano="lg" variante="contorno" className="justify-start text-red-600" onClick={() => setSolicitar({ ...solicitar, tipo: 'cancelar' })}><XCircle className="h-5 w-5" /> Quiero cancelarlo</Boton>
          </div>
        </Hoja>
      )}
      {solicitar?.tipo === 'cambiar' && (
        <HojaMotivo titulo="Pedir un cambio" opciones={['Me faltó agregar algo', 'Quiero quitar algo', 'Quiero cambiar un producto']} textoOk="Enviar al negocio"
          explicacion="Si el negocio acepta, tu pedido vuelve a “Recibido” y lo podés cambiar vos mismo."
          placeholder="¿Qué te faltó? Ej. 2 horchatas más" onCerrar={() => setSolicitar(null)} onConfirmar={enviarSolicitud} />
      )}
      {solicitar?.tipo === 'cancelar' && (
        <HojaMotivo titulo="Pedir que lo cancelen" opciones={MOTIVOS_CLIENTE} textoOk="Enviar al negocio" peligro
          explicacion="El negocio ya lo empezó: decide si lo puede cancelar." onCerrar={() => setSolicitar(null)} onConfirmar={enviarSolicitud} />
      )}
    </div>
  )
}
