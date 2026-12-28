/**
 * Tablero KDS manos libres: Nuevos / Programados / En preparación / Listos.
 * Alerta sonora + lectura por voz al entrar un pedido (vía Realtime).
 */
import { VerComprobante } from '../components/Comprobante.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Bike, Footprints, ChefHat, CheckCircle2, PackageCheck, XCircle, Clock, Banknote, Smartphone, ShieldCheck, Store, Moon, Gauge, Image as Undo2, MessageSquareWarning, PencilLine } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { usd, hora, minutosHasta, haceCuanto, direccionTexto, enlaceMapa } from '../lib/formato.js'
import { sonarTimbre, hablar } from '../lib/alertas.js'
import { Boton, Cargando, ErrorCaja, Vacio, Hoja, cx } from '../components/ui.jsx'
import { HojaMotivo, MOTIVOS_COMERCIO, MOTIVOS_REGRESAR } from '../components/Motivo.jsx'
import EditarPedidoComercio from './EditarPedidoComercio.jsx'
import { AvisoActivarAvisos } from '../components/AvisosTelefono.jsx'
import { useSearchParams } from 'react-router-dom'
import { MultasPorCobrar, HistorialVecino } from './Cancelaciones.jsx'
import { AnticipoNegocio, AnticiposPorDevolver, HojaPedirAnticipo, useAnticipos, aCobrar } from '../components/Anticipo.jsx'
import { HandCoins } from 'lucide-react'
import ChatPedido, { BotonChat, useChatsSinLeer } from '../components/ChatPedido.jsx'

function textoVoz(p, items) {
  const prods = items.map((i) => `${i.cantidad} ${i.nombre}`).join(', ')
  const entrega = p.tipo_entrega === 'domicilio' ? `Para domicilio en ${direccionTexto(p)}` : `Para recoger, código ${p.codigo_retiro.split('').join(' ')}`
  const prog = p.momento === 'programado' ? `Programado para las ${hora(p.hora_programada)}.` : ''
  const pago = p.metodo_pago === 'efectivo'
    ? (p.paga_con ? `Paga con ${Number(p.paga_con)} dólares, vuelto ${usd(p.vuelto).replace('$', '')}.` : 'Paga en efectivo exacto.')
    : p.metodo_pago === 'fiado' ? `Al fiado, a la libreta de ${p.cliente_nombre || 'el cliente'}.` : 'Pagó por transferencia.'
  return `Nuevo pedido. ${prog} ${entrega}. ${prods}. Total ${usd(p.total).replace('$', '')} dólares. ${pago}`
}

/** Estado de tienda y fila: botones grandes de 1 toque. */
export function ControlesEnVivo({ comercio, onActualizar }) {
  const estados = [
    { id: 'abierto', n: 'Abierto', i: Store, a: 'bg-vecinal-600 text-white ring-vecinal-600' },
    { id: 'preventa', n: 'Preventa', i: Clock, a: 'bg-maiz-400 text-stone-900 ring-maiz-400' },
    { id: 'agotado', n: 'Agotado', i: XCircle, a: 'bg-stone-500 text-white ring-stone-500' },
    { id: 'cerrado', n: 'Cerrado', i: Moon, a: 'bg-stone-800 text-white ring-stone-800' },
  ]
  const filas = [
    { id: 'normal', n: 'Ritmo normal', a: 'bg-vecinal-600 text-white ring-vecinal-600' },
    { id: 'fila', n: 'Con fila +10 min', a: 'bg-amber-500 text-white ring-amber-500' },
    { id: 'lleno', n: 'Muy lleno +20 min', a: 'bg-red-600 text-white ring-red-600' },
  ]
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-5 gap-1.5">
        {estados.map((e) => (
          <button key={e.id} type="button" onClick={() => onActualizar({ estado_tienda: e.id })}
            className={cx('flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-bold ring-2 transition active:scale-95', comercio.estado_tienda === e.id ? e.a : 'bg-white text-stone-600 ring-stone-200')}>
            <e.i className="h-5 w-5" />{e.n}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {filas.map((f) => (
          <button key={f.id} type="button" onClick={() => onActualizar({ nivel_fila: f.id })}
            className={cx('flex min-h-[56px] items-center justify-center gap-1 rounded-xl px-1 text-xs font-bold ring-2 transition active:scale-95', comercio.nivel_fila === f.id ? f.a : 'bg-white text-stone-600 ring-stone-200')}>
            <Gauge className="h-4 w-4 shrink-0" />{f.n}
          </button>
        ))}
      </div>
    </div>
  )
}

function Ticket({ p, onAccion, onCancelar, onPago, onRegresar, onSolicitud, onEditar, onChat, sinLeer, destacado, anticipo, onPedirAnticipo }) {
  const [verComprobante, setVerComprobante] = useState(false)
  const domicilio = p.tipo_entrega === 'domicilio'
  const minProg = p.momento === 'programado' ? minutosHasta(p.hora_programada) : null
  const urgente = minProg != null && minProg <= 20
  const atraso = p.eta_listo_at && ['recibido', 'preparando'].includes(p.estado) && new Date(p.eta_listo_at).getTime() < Date.now()

  let acciones = []
  if (p.estado === 'recibido') acciones = [['preparando', 'Preparar', ChefHat, 'primario'], ['listo', '¡Listo!', CheckCircle2, 'suave']]
  if (p.estado === 'preparando') acciones = [['listo', '¡Listo!', CheckCircle2, 'primario']]
  if (p.estado === 'listo' && p.quien_reparte === 'cliente_retira') acciones = [['entregado', `Entregado (#${p.codigo_retiro})`, PackageCheck, 'primario']]
  if (p.estado === 'listo' && p.quien_reparte === 'comercio_propio') acciones = [['en_camino', 'Salió con repartidor propio', Bike, 'primario']]
  if (p.estado === 'en_camino' && p.quien_reparte === 'comercio_propio') acciones = [['entregado', 'Entregado', PackageCheck, 'primario']]

  return (
    <article className={cx('rounded-2xl bg-white p-4 shadow-card ring-2', destacado ? 'animate-pulse ring-comal-500' : urgente ? 'ring-amber-500' : atraso ? 'ring-red-400' : 'ring-transparent')}>
      <div className="flex items-start justify-between gap-2">
        <span className={cx('flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-black', domicilio ? 'bg-violet-600 text-white' : 'bg-maiz-400 text-stone-900')}>
          {domicilio ? <><Bike className="h-4 w-4" /> DOMICILIO</> : <><Footprints className="h-4 w-4" /> RECOGER (#{p.codigo_retiro})</>}
        </span>
        <div className="text-right text-xs text-stone-500">
          <p className="font-semibold text-stone-800">{hora(p.created_at)}</p>
          <p>{haceCuanto(p.created_at)}</p>
        </div>
      </div>
      {p.momento === 'programado' && (
        <p className={cx('mt-2 rounded-lg px-2 py-1 text-xs font-bold', urgente ? 'bg-amber-100 text-amber-900' : 'bg-sky-50 text-sky-800')}>
          Programado {hora(p.hora_programada)} {minProg != null && `· faltan ${minProg} min`}
        </p>
      )}
      {p.solicitud_cliente && (
        <div className="mt-2 rounded-xl bg-sky-50 p-3 ring-2 ring-sky-300">
          <p className="flex items-center gap-1.5 text-sm font-extrabold text-sky-900"><MessageSquareWarning className="h-4 w-4" />
            {p.solicitud_cliente === 'cancelar' ? 'El cliente pide CANCELAR' : 'El cliente quiere CAMBIAR algo'}</p>
          {p.solicitud_motivo && <p className="mt-0.5 text-sm text-sky-950">“{p.solicitud_motivo}”</p>}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Boton tamano="sm" variante="contorno" onClick={() => onSolicitud(p, false)}>No se puede</Boton>
            <Boton tamano="sm" variante={p.solicitud_cliente === 'cancelar' ? 'peligro' : 'primario'} onClick={() => onSolicitud(p, true)}>
              {p.solicitud_cliente === 'cancelar' ? 'Sí, cancelar' : 'Que lo cambie'}
            </Boton>
          </div>
        </div>
      )}
      {p.estado === 'recibido' && <HistorialVecino pedidoId={p.id} />}
      <AnticipoNegocio a={anticipo} />
      {p.estado === 'recibido' && onPedirAnticipo && p.cliente_id && (!anticipo || ['rechazado', 'cancelado'].includes(anticipo.estado)) && (
        <button type="button" onClick={() => onPedirAnticipo(p)} className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-violet-800 underline"><HandCoins className="h-3.5 w-3.5" /> Pedir un anticipo (encargos a la medida)</button>
      )}
      {p.propuesta_comercio && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-900 ring-1 ring-sky-200">
          <Clock className="mt-px h-3.5 w-3.5 shrink-0" />Esperando que el vecino acepte: {p.propuesta_comercio.detalle}. Mientras tanto el pedido sigue igual.
        </p>
      )}
      {!p.propuesta_comercio && p.ultimo_cambio && p.modificado_at && Date.now() - new Date(p.modificado_at).getTime() < 3 * 3600e3 && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
          <PencilLine className="mt-px h-3.5 w-3.5 shrink-0" />{p.ultimo_cambio} · {haceCuanto(p.modificado_at)}
        </p>
      )}
      <ul className="mt-3 space-y-1">
        {p.pedido_items?.map((i) => <li key={i.id} className="flex gap-2 text-base"><b className="w-7 text-right text-vecinal-700">{i.cantidad}×</b><span className="flex-1 font-semibold text-stone-900">{i.nombre}</span></li>)}
      </ul>
      {p.nota && <p className="mt-2 rounded-lg bg-maiz-50 px-2 py-1 text-sm text-maiz-700">📝 {p.nota}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-stone-100 pt-2 text-xs text-stone-600">
        <div>
          <p className="font-semibold text-stone-900">{p.cliente_nombre || 'Vecino/a'}</p>
          {domicilio && <p>{direccionTexto(p)}{p.referencia ? ` · ${p.referencia}` : ''}{enlaceMapa(p) && <a href={enlaceMapa(p)} target="_blank" rel="noreferrer" className="ml-2 font-bold underline">Ver en mapa</a>}</p>}
          <BotonChat pedido={p} sinLeer={sinLeer} onAbrir={() => onChat(p)} className="mt-1 px-2.5 py-1.5 text-xs" />
          {domicilio && <p className="mt-0.5 font-semibold">{p.quien_reparte === 'repartidor_red' ? (p.repartidor_nombre ? `Lo lleva: ${p.repartidor_nombre}` : 'Esperando repartidor de la red') : 'Reparto propio'}</p>}
        </div>
        <div className="text-right">
          <p className="text-lg font-black text-stone-900">{usd(p.total)}</p>
          {Number(p.anticipo_pagado) > 0 && <p className="font-bold text-violet-800">Anticipo {usd(p.anticipo_pagado)} · cobrar {usd(aCobrar(p))}</p>}
          {p.metodo_pago === 'efectivo' ? (
            <p className="flex items-center justify-end gap-1"><Banknote className="h-3.5 w-3.5" />{p.paga_con ? `Paga con ${usd(p.paga_con)} · vuelto ${usd(Number(p.paga_con) - aCobrar(p))}` : 'Efectivo exacto'}</p>
          ) : p.metodo_pago === 'fiado' ? (
            <p className="font-bold text-amber-800">📒 Al fiado (ya cargado a su libreta)</p>
          ) : (
            <button type="button" onClick={() => setVerComprobante(true)} className={cx('ml-auto flex items-center gap-1 font-semibold', p.pago_verificado ? 'text-vecinal-700' : 'text-amber-700')}>
              <Smartphone className="h-3.5 w-3.5" />{p.pago_verificado ? 'Transferencia verificada' : 'Ver comprobante'}
            </button>
          )}
          {Number(p.subsidio_envio_comercio) > 0 && <p className="text-fuchsia-700">Envío gratis: asumís {usd(p.subsidio_envio_comercio)}</p>}
          {Number(p.envio_liquidable_comercio) > 0 && <p className="text-violet-700">Liquidás al repartidor {usd(p.envio_liquidable_comercio)}</p>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {acciones.map(([estado, texto, Icono, variante]) => (
          <Boton key={estado} tamano="lg" variante={variante} className="flex-1" onClick={() => onAccion(p, estado)}><Icono className="h-5 w-5" />{texto}</Boton>
        ))}
        {['recibido', 'preparando', 'listo'].includes(p.estado) && <>
          <Boton tamano="lg" variante="contorno" disabled={Boolean(p.propuesta_comercio)} onClick={() => onEditar(p)} aria-label="Proponer un cambio al vecino"><PencilLine className="h-5 w-5" /></Boton>
          <Boton tamano="lg" variante="contorno" className="text-red-600" onClick={() => onCancelar(p)} aria-label="Cancelar pedido"><XCircle className="h-5 w-5" /></Boton>
        </>}
      </div>
      {['preparando', 'listo'].includes(p.estado) && (
        <button type="button" onClick={() => onRegresar(p)} className="mt-2 flex items-center gap-1 text-xs font-bold text-stone-500">
          <Undo2 className="h-3.5 w-3.5" /> Regresar a “{p.estado === 'listo' ? 'En preparación' : 'Nuevos'}” para corregir algo
        </button>
      )}
      <Hoja abierta={verComprobante} onCerrar={() => setVerComprobante(false)} titulo="Comprobante de transferencia"
        pie={<div className="grid grid-cols-2 gap-2">
          <Boton variante="contorno" onClick={() => { onPago(p, false); setVerComprobante(false) }}>No coincide</Boton>
          <Boton onClick={() => { onPago(p, true); setVerComprobante(false) }}><ShieldCheck className="h-4 w-4" /> Pago verificado</Boton>
        </div>}>
        {verComprobante && <VerComprobante ruta={p.comprobante_url} />}
        <p className="mt-3 text-center text-sm">Monto esperado: <b>{usd(p.total)}</b></p>
      </Hoja>
    </article>
  )
}

export default function Tablero({ comercio, turnoAbierto, voz, onActualizar, esDueno = true }) {
  const { avisar } = useApp()
  useReloj(30000)
  const [pestana, setPestana] = useState('nuevos')
  const [cancelar, setCancelar] = useState(null)
  const [regresar, setRegresar] = useState(null)
  const [rechazar, setRechazar] = useState(null)
  const [editar, setEditar] = useState(null)
  const [params] = useSearchParams()
  const [chat, setChat] = useState(() => params.get('chat'))
  useEffect(() => { if (params.get('chat')) setChat(params.get('chat')) }, [params])
  const [pedirAnticipo, setPedirAnticipo] = useState(null)
  const anticipos = useAnticipos({ comercioId: comercio.id })
  const sinLeer = useChatsSinLeer({ abierto: chat })
  const [recientes, setRecientes] = useState([])
  const turnoRef = useRef(turnoAbierto)
  turnoRef.current = turnoAbierto
  const vozRef = useRef(voz)
  vozRef.current = voz

  const pedidos = useConsulta(
    () => q(supabase.from('pedidos').select('*, pedido_items(*)').eq('comercio_id', comercio.id).not('estado', 'in', '(entregado,cancelado)').order('created_at')),
    [comercio.id],
    {
      tablas: [{ tabla: 'pedidos', filtro: `comercio_id=eq.${comercio.id}` }],
      onCambio: async (payload) => {
        const p = payload.new
        // El cliente pidió cancelar/cambiar o cambió su pedido: avisar con sonido
        if (payload.eventType === 'UPDATE' && p && turnoRef.current) {
          const reciente = (t) => t && Date.now() - new Date(t).getTime() < 15000
          if (p.solicitud_cliente && reciente(p.solicitud_at)) {
            sonarTimbre(2)
            if (vozRef.current) hablar(`${p.cliente_nombre || 'Un cliente'} pide ${p.solicitud_cliente === 'cancelar' ? 'cancelar' : 'cambiar'} su pedido. ${p.solicitud_motivo || ''}`)
          } else if (p.ultimo_cambio?.startsWith('El cliente cambió') && reciente(p.modificado_at)) {
            sonarTimbre(2)
            if (vozRef.current) hablar(`${p.cliente_nombre || 'Un cliente'} cambió su pedido.`)
          } else if (/^(Cambio aceptado por el vecino|El cliente no aceptó|El cliente va a cambiar)/.test(p.ultimo_cambio ?? '') && reciente(p.modificado_at)) {
            sonarTimbre(2)
            if (vozRef.current) hablar(`${p.cliente_nombre || 'El cliente'} ${p.ultimo_cambio.startsWith('Cambio aceptado') ? 'aceptó el cambio' : p.ultimo_cambio.startsWith('El cliente no') ? 'no aceptó el cambio' : 'va a cambiar su pedido'}.`)
          } else if (p.estado === 'cancelado' && p.cancelado_por === 'cliente' && reciente(p.cancelado_at)) {
            sonarTimbre(1)
            if (vozRef.current) hablar(`${p.cliente_nombre || 'Un cliente'} canceló su pedido.`)
          }
        }
        if (payload.eventType !== 'INSERT') return
        setRecientes((r) => [...r, p.id])
        setTimeout(() => setRecientes((r) => r.filter((x) => x !== p.id)), 60000)
        if (!turnoRef.current) return
        sonarTimbre(3)
        if (vozRef.current) {
          const { data: items } = await supabase.from('pedido_items').select('*').eq('pedido_id', p.id)
          hablar(textoVoz(p, items ?? []))
        }
      },
    },
  )

  const grupos = useMemo(() => {
    const l = pedidos.data ?? []
    return {
      nuevos: l.filter((p) => p.estado === 'recibido' && (p.momento === 'asap' || minutosHasta(p.hora_programada) <= 20)),
      programados: l.filter((p) => p.estado === 'recibido' && p.momento === 'programado').sort((a, b) => a.hora_programada.localeCompare(b.hora_programada)),
      preparando: l.filter((p) => p.estado === 'preparando'),
      listos: l.filter((p) => ['listo', 'en_camino'].includes(p.estado)),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedidos.data, Math.floor(Date.now() / 60000)])

  // Si hay pedidos nuevos y estoy en otra pestaña, salto a "Nuevos"
  useEffect(() => { if (recientes.length) setPestana('nuevos') }, [recientes.length])

  const accion = async (p, estado, motivo) => {
    try {
      await rpc('actualizar_estado_pedido', { p_pedido: p.id, p_estado: estado, p_motivo: motivo ?? null })
      pedidos.recargar()
    } catch (e) { avisar(e.message, 'error') }
  }
  const llamar = async (fn, args, ok) => {
    try { await rpc(fn, args); if (ok) avisar(ok); pedidos.recargar() } catch (e) { avisar(e.message, 'error'); throw e }
  }
  const solicitud = (p, aceptar) => {
    if (!aceptar) { setRechazar(p); return }
    llamar('responder_solicitud_pedido', { p_pedido: p.id, p_aceptar: true, p_respuesta: null },
      p.solicitud_cliente === 'cancelar' ? 'Pedido cancelado a pedido del cliente' : 'Listo: el cliente ya puede cambiar su pedido').catch(() => {})
  }
  const pago = async (p, ok) => {
    try { await rpc('marcar_pago_verificado', { p_pedido: p.id, p_ok: ok }); pedidos.recargar() } catch (e) { avisar(e.message, 'error') }
  }

  const PESTANAS = [
    { id: 'nuevos', n: 'Nuevos' }, { id: 'programados', n: 'Programados' }, { id: 'preparando', n: 'En preparación' }, { id: 'listos', n: 'Listos' },
  ]
  const lista = grupos[pestana]

  return (
    <div className="space-y-3">
      <ControlesEnVivo comercio={comercio} onActualizar={onActualizar} />
      <AvisoActivarAvisos para="comercio" />
      <MultasPorCobrar comercio={comercio} />
      <AnticiposPorDevolver comercio={comercio} />
      <p className="text-center text-xs text-stone-500">ETA que ven los vecinos ahora: <b>~{comercio.tiempo_base_min + Math.ceil(comercio.pedidos_activos * comercio.min_por_pedido) + ({ fila: 10, lleno: 20 }[comercio.nivel_fila] ?? 0)} min</b> para retirar · {comercio.pedidos_activos} en cola</p>
      <div className="grid grid-cols-4 gap-1 rounded-2xl bg-stone-200 p-1">
        {PESTANAS.map((t) => {
          const n = grupos[t.id].length
          const alerta = t.id === 'programados' && grupos.programados.some((p) => minutosHasta(p.hora_programada) <= 20)
          return (
            <button key={t.id} type="button" onClick={() => setPestana(t.id)}
              className={cx('relative min-h-[52px] rounded-xl px-1 text-xs font-bold leading-tight', pestana === t.id ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600')}>
              {t.n}
              <span className={cx('ml-1 inline-flex min-w-5 justify-center rounded-full px-1.5 text-[11px]', n ? (t.id === 'nuevos' || alerta ? 'bg-comal-500 text-white' : 'bg-stone-800 text-white') : 'bg-stone-300 text-stone-600')}>{n}</span>
            </button>
          )
        })}
      </div>
      <ErrorCaja error={pedidos.error} onReintentar={pedidos.recargar} />
      {pedidos.cargando && !pedidos.data ? <Cargando /> : lista.length === 0 ? (
        <Vacio icono={ChefHat} titulo={pestana === 'nuevos' ? 'Sin pedidos nuevos' : 'Nada por aquí'} texto={turnoAbierto ? 'Te avisamos con sonido cuando entre uno.' : 'Abrí turno para recibir alertas con sonido.'} />
      ) : (
        <div className="space-y-3">{lista.map((p) => <Ticket key={p.id} p={p} destacado={recientes.includes(p.id)} onAccion={accion} onPago={pago} onCancelar={setCancelar} onRegresar={setRegresar} onSolicitud={solicitud} onEditar={setEditar} onChat={(x) => setChat(x.id)} sinLeer={sinLeer[p.id]} anticipo={anticipos.porPedido[p.id]} onPedirAnticipo={esDueno ? setPedirAnticipo : null} />)}</div>
      )}
      {cancelar && (
        <HojaMotivo titulo="¿Por qué cancelás?" opciones={MOTIVOS_COMERCIO} textoOk="Cancelar pedido" peligro
          explicacion={`Pedido de ${cancelar.cliente_nombre || 'un vecino'} por ${usd(cancelar.total)}. El vecino ve el motivo; el stock y el fiado se devuelven solos.`}
          placeholder="Explicale al vecino (ej. se acabó el queso, mañana sí hay)"
          casilla={{ texto: 'Ofrecer este pedido a otras tiendas cercanas', ayuda: 'Las que lo puedan hacer le dan su precio al vecino y él elige. Así no se queda sin su pedido.', inicial: true }}
          onCerrar={() => setCancelar(null)}
          onConfirmar={async (m, ofrecer) => {
            await llamar('actualizar_estado_pedido', { p_pedido: cancelar.id, p_estado: 'cancelado', p_motivo: m }, ofrecer ? null : 'Pedido cancelado')
            if (ofrecer) {
              try {
                const n = await rpc('ofrecer_pedido_a_otras', { p_pedido: cancelar.id })
                avisar(n ? `Pedido cancelado y ofrecido a ${n} tienda${n === 1 ? '' : 's'} cercana${n === 1 ? '' : 's'}` : 'Pedido cancelado. No hay otras tiendas abiertas cerca para ofrecerlo.')
              } catch (e) { avisar(`Cancelado, pero no se pudo ofrecer: ${e.message}`, 'error') }
            }
            setCancelar(null)
          }} />
      )}
      {chat && (pedidos.data ?? []).some((x) => x.id === chat) && (
        <ChatPedido rol="comercio" pedido={pedidos.data.find((x) => x.id === chat)} titulo={`Chat con ${pedidos.data.find((x) => x.id === chat).cliente_nombre || 'el vecino'}`} onCerrar={() => setChat(null)} />
      )}
      {pedirAnticipo && <HojaPedirAnticipo pedido={pedirAnticipo} onCerrar={() => setPedirAnticipo(null)} onListo={() => { setPedirAnticipo(null); anticipos.recargar() }} />}
      {editar && <EditarPedidoComercio pedido={editar} onCerrar={() => setEditar(null)} onListo={() => { setEditar(null); pedidos.recargar() }} />}
      {regresar && (
        <HojaMotivo titulo={`Regresar a “${regresar.estado === 'listo' ? 'En preparación' : 'Nuevos'}”`} opciones={MOTIVOS_REGRESAR} obligatorio={false} textoOk="Regresar"
          explicacion="Para corregir algo antes de entregarlo. El vecino ve que su pedido volvió un paso."
          onCerrar={() => setRegresar(null)}
          onConfirmar={async (m) => { await llamar('revertir_estado_pedido', { p_pedido: regresar.id, p_motivo: m || null }, 'Pedido regresado'); setPestana(regresar.estado === 'listo' ? 'preparando' : 'nuevos'); setRegresar(null) }} />
      )}
      {rechazar && (
        <HojaMotivo titulo="Responderle al vecino" opciones={rechazar.solicitud_cliente === 'cancelar' ? ['Ya está casi listo', 'Ya lo preparamos', 'Ya salió'] : ['Ya está casi listo', 'Hacé otro pedido con lo que falta']}
          textoOk="Enviar respuesta" placeholder="Ej. ya sale en 5 minutos"
          onCerrar={() => setRechazar(null)}
          onConfirmar={async (m) => { await llamar('responder_solicitud_pedido', { p_pedido: rechazar.id, p_aceptar: false, p_respuesta: m }, 'Respuesta enviada'); setRechazar(null) }} />
      )}
    </div>
  )
}
