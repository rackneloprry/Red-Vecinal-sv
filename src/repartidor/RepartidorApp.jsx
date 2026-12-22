/**
 * Modo Repartidor Local: cola en vivo SOLO de pedidos a domicilio que reparte
 * la Red, agrupados por pasaje, con cobro/vuelto claro y resumen del día.
 */
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Bike, MapPin, Banknote, Smartphone, Gift, CheckCircle2, Hand, Store, Undo2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { usd, hora, haceCuanto, hoyLocal, localAIso, minutosHasta, direccionTexto, enlaceMapa } from '../lib/formato.js'
import { ESTADO_PEDIDO, envioLiquidable } from '../lib/negocio.js'
import { Boton, Cargando, ErrorCaja, Vacio, Segmentado, cx } from '../components/ui.jsx'
import { AvisoActivarAvisos } from '../components/AvisosTelefono.jsx'
import { aCobrar } from '../components/Anticipo.jsx'
import ChatPedido, { BotonChat, useChatsSinLeer } from '../components/ChatPedido.jsx'

function Tarjeta({ p, mio, coloniaPorId, onAccion, onChat, sinLeer }) {
  const cobrar = p.metodo_pago === 'efectivo'
  const fiado = p.metodo_pago === 'fiado'
  return (
    <article className={cx('rounded-2xl bg-white p-4 shadow-card ring-2', p.estado === 'listo' ? 'ring-vecinal-500' : 'ring-transparent')}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 font-bold text-stone-900"><Store className="h-4 w-4 text-stone-400" />{p.comercios?.nombre}</p>
          <p className="text-xs text-stone-500">Recoger en {direccionTexto(p.comercios)} · {coloniaPorId[p.comercios?.colonia_id]?.corto}</p>
        </div>
        <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', p.estado === 'listo' ? 'bg-vecinal-600 text-white' : p.estado === 'en_camino' ? 'bg-violet-600 text-white' : 'bg-stone-100 text-stone-600')}>
          {p.estado === 'listo' ? '¡Listo para recoger!' : ESTADO_PEDIDO[p.estado]}
        </span>
      </div>
      <div className="mt-3 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
        <p className="flex items-center gap-1.5 text-base font-black text-stone-900"><MapPin className="h-4 w-4 shrink-0 text-comal-500" />{direccionTexto(p)}</p>
        {enlaceMapa(p) && <a href={enlaceMapa(p)} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800 ring-1 ring-sky-200"><MapPin className="h-3.5 w-3.5" /> Abrir en el mapa</a>}
        <p className="text-xs text-stone-600">{coloniaPorId[p.colonia_id]?.nombre}{p.referencia ? ` · ${p.referencia}` : ''}</p>
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className="text-sm">{p.cliente_nombre || 'Vecino/a'}</p>
          {mio && <BotonChat pedido={p} sinLeer={sinLeer} onAbrir={() => onChat(p)} className="px-2.5 py-1.5 text-xs" />}
        </div>
      </div>
      <div className="mt-3 rounded-xl p-3 ring-1 ring-stone-200">
        {cobrar ? (
          <>
            <p className="flex items-center gap-1.5 text-sm font-bold"><Banknote className="h-4 w-4 text-vecinal-700" />Cobrar {usd(aCobrar(p))} en efectivo</p>
            {Number(p.anticipo_pagado) > 0 && <p className="text-xs font-semibold text-violet-800">Ya dio {usd(p.anticipo_pagado)} de anticipo al negocio (total {usd(p.total)})</p>}
            <p className="text-sm text-stone-600">{p.paga_con ? <>Paga con <b>{usd(p.paga_con)}</b> → llevá <b className="text-comal-600">{usd(Number(p.paga_con) - aCobrar(p))}</b> de vuelto</> : 'Paga exacto'}</p>
          </>
        ) : fiado ? (
          <p className="rounded-lg bg-amber-100 px-2 py-2 text-sm font-black text-amber-900">📒 PEDIDO FIADO — No cobrar al cliente (Envío liquidado por el comercio)</p>
        ) : (
          <p className="flex items-center gap-1.5 text-sm font-bold text-vecinal-800"><Smartphone className="h-4 w-4" />Ya pagó por transferencia{p.pago_verificado ? ' (verificada)' : ' (el negocio la está verificando)'}: no cobrar</p>
        )}
        {Number(p.subsidio_envio_comercio) > 0 && (
          <p className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-fuchsia-50 px-2 py-1.5 text-xs font-semibold text-fuchsia-900">
            <Gift className="mt-px h-3.5 w-3.5 shrink-0" />Envío cubierto por el comercio ({usd(p.subsidio_envio_comercio)}). {cobrar ? 'Cobrar solo subtotal al cliente.' : ''}
          </p>
        )}
        <p className="mt-1.5 text-xs text-stone-500">Tu ganancia: <b className="text-stone-800">{usd(p.tarifa_envio_base)}</b> · {p.pedido_items?.reduce((s, i) => s + i.cantidad, 0)} artículo(s) · pedido {haceCuanto(p.created_at)}</p>
        {p.momento === 'programado' && <p className="text-xs font-semibold text-sky-700">Entregar a las {hora(p.hora_programada)}</p>}
      </div>
      <div className="mt-3 flex gap-2">
        {!mio && <Boton tamano="lg" className="flex-1" onClick={() => onAccion('tomar', p)}><Hand className="h-5 w-5" /> Tomar entrega</Boton>}
        {mio && p.estado === 'listo' && <Boton tamano="lg" className="flex-1" onClick={() => onAccion('en_camino', p)}><Bike className="h-5 w-5" /> En camino</Boton>}
        {mio && p.estado === 'en_camino' && <Boton tamano="lg" className="flex-1" onClick={() => onAccion('entregado', p)}><CheckCircle2 className="h-5 w-5" /> Entregado</Boton>}
        {mio && ['recibido', 'preparando'].includes(p.estado) && <p className="flex-1 self-center text-sm text-stone-500">Esperando que el negocio lo tenga listo… {p.eta_listo_at && `(~${minutosHasta(p.eta_listo_at)} min)`}</p>}
        {mio && ['recibido', 'preparando', 'listo'].includes(p.estado) && <Boton variante="contorno" onClick={() => onAccion('soltar', p)} aria-label="Soltar entrega"><Undo2 className="h-4 w-4" /></Boton>}
      </div>
    </article>
  )
}

export default function RepartidorApp() {
  const { sesion, coloniaPorId, avisar } = useApp()
  const uid = sesion.user.id
  useReloj(30000)
  const [vista, setVista] = useState('disponibles')
  const [params] = useSearchParams()
  const [chat, setChat] = useState(() => (params.get('chat') ? { id: params.get('chat') } : null))
  const sinLeer = useChatsSinLeer({ abierto: chat?.id })

  const cola = useConsulta(
    () => q(supabase.from('pedidos').select('*, comercios(nombre, pasaje, casa, colonia_id), pedido_items(cantidad)')
      .eq('quien_reparte', 'repartidor_red').eq('tipo_entrega', 'domicilio').not('estado', 'in', '(entregado,cancelado)').order('created_at')),
    [], {
      tablas: [{ tabla: 'pedidos', filtro: 'quien_reparte=eq.repartidor_red' }],
    },
  )
  const desde = localAIso(hoyLocal(), '00:00')
  const hoy = useConsulta(() => q(supabase.from('pedidos').select('*, comercios(nombre)').eq('repartidor_id', uid).eq('estado', 'entregado').gte('entregado_at', desde)), [uid, desde],
    { tablas: [{ tabla: 'pedidos', filtro: `repartidor_id=eq.${uid}` }] })

  const disponibles = (cola.data ?? []).filter((p) => !p.repartidor_id)
  const mias = (cola.data ?? []).filter((p) => p.repartidor_id === uid)
  const lista = vista === 'disponibles' ? disponibles : mias

  // Agrupar por vecindario + pasaje para optimizar recorridos
  const grupos = useMemo(() => {
    const m = new Map()
    for (const p of lista) {
      const k = `${coloniaPorId[p.colonia_id]?.corto ?? ''} · ${p.pasaje}`
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(p)
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [lista, coloniaPorId])

  const resumen = useMemo(() => {
    const l = hoy.data ?? []
    const porComercio = {}
    for (const p of l) {
      const k = p.comercios?.nombre ?? 'Comercio'
      porComercio[k] ??= 0
      // efectivo: entregás al comercio subtotal - subsidio; transferencia: el comercio te debe la tarifa
      porComercio[k] += p.metodo_pago === 'efectivo' ? Number(p.subtotal) - Number(p.subsidio_envio_comercio) : -envioLiquidable(p)
    }
    return { entregas: l.length, ganancia: l.reduce((s, p) => s + Number(p.tarifa_envio_base), 0), porComercio }
  }, [hoy.data])

  const accion = async (tipo, p) => {
    try {
      if (tipo === 'tomar') { await rpc('tomar_entrega', { p_pedido: p.id }); avisar('¡Entrega tomada!'); setVista('mias') }
      else if (tipo === 'soltar') { await rpc('soltar_entrega', { p_pedido: p.id }); avisar('Entrega liberada') }
      else await rpc('actualizar_estado_pedido', { p_pedido: p.id, p_estado: tipo })
      cola.recargar(); hoy.recargar()
    } catch (e) { avisar(e.message, 'error'); cola.recargar() }
  }

  return (
    <div className="mx-auto min-h-dvh max-w-md bg-stone-100">
      <header className="sticky top-0 z-30 bg-violet-800 pt-[env(safe-area-inset-top)] text-white">
        <div className="flex items-center gap-2 px-4 py-3">
          <Link to="/cuenta" className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></Link>
          <div className="flex-1"><p className="text-[11px] uppercase tracking-wider text-violet-200">Modo Repartidor</p><p className="font-bold">Entregas del barrio</p></div>
        </div>
      </header>
      <main className="space-y-3 px-4 py-4 pb-12">
        <AvisoActivarAvisos para="repartidor" />
        <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'disponibles', nombre: 'Disponibles', cuenta: disponibles.length }, { id: 'mias', nombre: 'Mis entregas', cuenta: mias.length }, { id: 'resumen', nombre: 'Hoy' }]} />
        <ErrorCaja error={cola.error} onReintentar={cola.recargar} />
        {vista === 'resumen' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200"><p className="text-xs text-stone-500">Ganancia por envíos</p><p className="text-2xl font-black text-vecinal-700">{usd(resumen.ganancia)}</p></div>
              <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200"><p className="text-xs text-stone-500">Entregas hoy</p><p className="text-2xl font-black">{resumen.entregas}</p></div>
            </div>
            <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
              <p className="text-sm font-bold">Liquidar con cada comercio</p>
              {Object.keys(resumen.porComercio).length === 0 ? <p className="mt-2 text-sm text-stone-500">Sin entregas todavía.</p> : (
                <ul className="mt-2 space-y-1.5">{Object.entries(resumen.porComercio).map(([n, v]) => (
                  <li key={n} className="flex justify-between text-sm"><span>{n}</span><b className={v >= 0 ? 'text-stone-900' : 'text-vecinal-700'}>{v >= 0 ? `Entregarle ${usd(v)}` : `Te debe ${usd(-v)}`}</b></li>
                ))}</ul>
              )}
              <p className="mt-2 text-xs text-stone-500">Efectivo: entregás al negocio el subtotal (menos el envío que cubrió). Transferencia o fiado: el negocio te paga la tarifa.</p>
            </div>
          </div>
        ) : cola.cargando && !cola.data ? <Cargando /> : grupos.length === 0 ? (
          <Vacio icono={Bike} titulo={vista === 'disponibles' ? 'No hay entregas pendientes' : 'No tenés entregas activas'} texto="La lista se actualiza sola." />
        ) : grupos.map(([pasaje, ps]) => (
          <section key={pasaje} className="space-y-2">
            <h2 className="flex items-center gap-1.5 pt-1 text-sm font-black uppercase tracking-wide text-violet-800"><MapPin className="h-4 w-4" />{pasaje} <span className="rounded-full bg-violet-100 px-2 text-xs">{ps.length}</span></h2>
            {ps.map((p) => <Tarjeta key={p.id} p={p} mio={p.repartidor_id === uid} coloniaPorId={coloniaPorId} onAccion={accion} onChat={(x) => setChat(x)} sinLeer={sinLeer[p.id]} />)}
          </section>
        ))}
      </main>
      {chat && (cola.data ?? []).some((x) => x.id === chat.id) && (() => {
        const pc = cola.data.find((x) => x.id === chat.id)
        return <ChatPedido rol="repartidor" pedido={pc} titulo={`Chat · ${pc.cliente_nombre || 'Vecino'} y ${pc.comercios?.nombre ?? 'el negocio'}`} onCerrar={() => setChat(null)} />
      })()}
    </div>
  )
}