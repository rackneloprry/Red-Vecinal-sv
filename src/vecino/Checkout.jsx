/**
 * Checkout 100% nativo: tipo de entrega con doble ETA honesta, momento
 * (lo antes posible / programado), envío gratis dinámico, efectivo con
 * cálculo de vuelto o transferencia con comprobante. El servidor valida todo.
 */
import { SubirComprobante } from '../components/Comprobante.jsx'
import { useEffect, useMemo, useState } from 'react'
import { Minus, Plus, Trash2, Footprints, Bike, AlertTriangle, Banknote, Smartphone, Copy, MapPin, Gift, CalendarClock, Zap, BookOpen } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { rpc } from '../lib/supabase.js'
import { direccionCompleta, usd, hoyLocal, localAIso, direccionTexto, centavos } from '../lib/formato.js'
import { FormUbicacion } from './Ubicacion.jsx'
import { calcularEnvio, etaRecoger, MIN_REPARTO, NIVEL_FILA, opcionesPagaCon, disponibleFiado, flujoDe } from '../lib/negocio.js'
import { useFiado } from './Fiado.jsx'
import { datosDeTransferencia } from '../lib/transferencia.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { copiarTexto } from '../lib/alertas.js'
import { Hoja, Boton, ErrorCaja, Campo, inputClase, EtiquetaProximidad, cx } from '../components/ui.jsx'

function OpcionEntrega({ activa, onClick, icono: Icono, titulo, precio, eta, deshabilitada, nota }) {
  return (
    <button type="button" onClick={onClick} disabled={deshabilitada}
      className={cx('flex flex-col items-start gap-1 rounded-2xl border-2 p-3 text-left transition disabled:opacity-40',
        activa ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200 bg-white')}>
      <span className="flex items-center gap-1.5 text-sm font-bold text-stone-900"><Icono className="h-5 w-5 text-vecinal-700" />{titulo}</span>
      <span className="text-xs font-semibold text-stone-700">{precio}</span>
      <span className="text-2xl font-extrabold leading-none text-stone-900">~{eta}<span className="text-sm font-semibold"> min</span></span>
      <span className="text-[11px] text-stone-500">{nota}</span>
    </button>
  )
}

export default function Checkout({ catalogo, onCerrar, onCreado }) {
  const { carrito, cambiarCantidad, vaciarCarrito, ubicacion, setUbicacion, visita, zona, anilloDesde, coloniaPorId, avisar, cuentaReal, taxonomia } = useApp()
  const { cuentas } = useFiado()
  const comercio = catalogo.comercios.find((c) => c.id === carrito.comercio_id)
  const productos = catalogo.porComercio[carrito.comercio_id] ?? []

  // Precios y stock siempre desde el catálogo en vivo
  const items = carrito.items
    .map((i) => {
      const p = productos.find((x) => x.id === i.producto_id)
      return p ? { ...i, precio: Number(p.precio), stock: p.stock, incluye_envio_gratis: p.incluye_envio_gratis, nombre: p.nombre } : null
    })
    .filter(Boolean)

  // El envío se cobra desde la casa del vecino aunque esté mirando otro vecindario
  const origen = (ubicacion ?? zona)?.colonia_id
  const a = comercio ? anilloDesde(origen, comercio.colonia_id) : 'inter'
  // De visita en otro vecindario, lo normal es pasar a traerlo
  const [tipo, setTipo] = useState(comercio?.acepta_domicilio && !(visita && comercio?.acepta_retiro) ? 'domicilio' : 'retiro')
  const faltaDireccion = tipo === 'domicilio' && !direccionCompleta(ubicacion)
  const fueraDeHorario = comercio && ['cerrado', 'agotado'].includes(comercio.estado_tienda)
  const [momento, setMomento] = useState(fueraDeHorario ? 'programado' : 'asap')
  const permiteFuturo = flujoDe(taxonomia, comercio) === 'encargo' || comercio?.categoria === 'servicios'
  const [fechaProg, setFechaProg] = useState(hoyLocal(permiteFuturo ? 1 : 0))
  const [horaProg, setHoraProg] = useState('')
  // Fiado: solo con sesión iniciada y libreta activa en este comercio
  const cuentaFiado = cuentaReal && comercio?.acepta_fiado && cuentas[comercio.id]?.estado === 'activo' ? cuentas[comercio.id] : null
  const metodos = [comercio?.acepta_efectivo && 'efectivo', comercio?.acepta_transferencia && 'transferencia', cuentaFiado && 'fiado'].filter(Boolean)
  const [metodo, setMetodo] = useState(metodos[0] ?? 'efectivo')
  const cuenta = useConsulta(() => datosDeTransferencia(comercio.id), [comercio?.id], { activo: Boolean(comercio) && metodo === 'transferencia' })
  const [pagaCon, setPagaCon] = useState(null)
  const [pagaOtro, setPagaOtro] = useState('')
  const [comprobante, setComprobante] = useState(null)
  const [nombre, setNombre] = useState(ubicacion?.nombre ?? '')
  const [telefono, setTelefono] = useState(ubicacion?.telefono ?? '')
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => { if (fueraDeHorario) setMomento('programado') }, [fueraDeHorario])

  const subtotal = +items.reduce((s, i) => s + i.precio * i.cantidad, 0).toFixed(2)
  const hayComboGratis = items.some((i) => i.incluye_envio_gratis)
  const envio = comercio ? calcularEnvio({ comercio, anillo: a, subtotal, hayComboGratis, tipoEntrega: tipo }) : { costoCliente: 0 }
  const total = +(subtotal + envio.costoCliente).toFixed(2)
  const etaR = comercio ? etaRecoger(comercio) : 0
  const etaD = etaR + (MIN_REPARTO[a] ?? MIN_REPARTO.inter)

  // Barra de progreso hacia envío gratis (solo si el candado lo permite para este vecindario)
  const minimo = comercio?.envio_gratis_minimo != null ? Number(comercio.envio_gratis_minimo) : null
  const candadoBloquea = comercio?.envio_gratis_solo_local && a !== 'local'
  const faltaParaGratis = tipo === 'domicilio' && minimo && !envio.gratis && !candadoBloquea ? +(minimo - subtotal).toFixed(2) : 0

  const pagaConFinal = metodo === 'efectivo' ? (pagaCon === 'otro' ? Number(pagaOtro) || null : pagaCon) : null
  const vuelto = pagaConFinal != null ? +(pagaConFinal - total).toFixed(2) : null
  const opcionesPago = useMemo(() => opcionesPagaCon(total), [total])

  const horaProgramadaIso = momento === 'programado' && horaProg ? localAIso(fechaProg, horaProg) : null
  const validoProgramado = momento === 'asap' || (horaProgramadaIso && new Date(horaProgramadaIso).getTime() > Date.now() + 15 * 60000)
  const disponible = cuentaFiado ? disponibleFiado(cuentaFiado) : 0
  const faltaFiado = metodo === 'fiado' ? +(total - disponible).toFixed(2) : 0
  const listo = items.length > 0 && !faltaDireccion && validoProgramado && (metodo !== 'transferencia' || comprobante) && (vuelto == null || vuelto >= 0) && faltaFiado <= 0

  if (!comercio) {
    return <Hoja abierta onCerrar={onCerrar} titulo="Tu pedido"><p className="py-8 text-center text-sm text-stone-500">Este comercio ya no está disponible.</p><Boton variante="contorno" className="w-full" onClick={() => { vaciarCarrito(); onCerrar() }}>Vaciar carrito</Boton></Hoja>
  }

  const confirmar = async () => {
    if (!(await pedirAutorizacion())) return
    setEnviando(true)
    setError(null)
    try {
      const pedido = await rpc('crear_pedido_con_stock', {
        payload: {
          comercio_id: comercio.id, tipo_entrega: tipo, momento, hora_programada: horaProgramadaIso,
          ...(tipo === 'domicilio'
            ? { colonia_id: ubicacion.colonia_id, pasaje: ubicacion.pasaje, casa: ubicacion.casa ?? '', referencia: ubicacion.referencia, lat: ubicacion.lat ?? null, lng: ubicacion.lng ?? null }
            : { colonia_id: origen, pasaje: direccionCompleta(ubicacion) ? ubicacion.pasaje : 'Pasa a traerlo al local', casa: ubicacion?.casa ?? '', referencia: ubicacion?.referencia ?? null, lat: null, lng: null }),
          cliente_nombre: nombre, cliente_telefono: telefono, metodo_pago: metodo, paga_con: pagaConFinal,
          comprobante_url: metodo === 'transferencia' ? comprobante : null, nota,
          items: items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad })),
        },
      })
      vaciarCarrito()
      avisar(`¡Pedido enviado! Código #${pedido.codigo_retiro}`)
      onCreado(pedido)
    } catch (e) {
      setError(e.message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Tu pedido"
      pie={faltaDireccion ? (
        <Boton tamano="lg" variante="contorno" className="w-full" onClick={() => document.getElementById('falta-direccion')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
          Falta tu dirección: agregala abajo
        </Boton>
      ) : (
        <Boton tamano="lg" className="w-full" disabled={!listo} cargando={enviando} onClick={confirmar}>
          Confirmar pedido · {usd(total)}
        </Boton>
      )}>
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-bold text-stone-900">{comercio.nombre}</p>
            <EtiquetaProximidad anillo={a} coloniaId={comercio.colonia_id} className="mt-1" />
          </div>
          <button type="button" onClick={() => { vaciarCarrito(); onCerrar() }} className="flex items-center gap-1 p-2 text-xs font-semibold text-red-600"><Trash2 className="h-3.5 w-3.5" /> Vaciar</button>
        </div>

        <ul className="divide-y divide-stone-100 rounded-2xl ring-1 ring-stone-200">
          {items.map((i) => (
            <li key={i.producto_id} className="flex items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium leading-tight text-stone-800">{i.nombre}</p>
                <p className="text-xs text-stone-500">{usd(i.precio)} c/u{i.stock != null && i.stock < 10 ? ` · quedan ${i.stock}` : ''}</p>
              </div>
              <div className="flex items-center gap-1 rounded-full bg-stone-100 p-0.5">
                <button type="button" onClick={() => cambiarCantidad(i.producto_id, -1)} className="rounded-full p-2 hover:bg-white" aria-label="Quitar uno"><Minus className="h-3.5 w-3.5" /></button>
                <span className="w-5 text-center text-sm font-bold">{i.cantidad}</span>
                <button type="button" onClick={() => cambiarCantidad(i.producto_id, 1)} className="rounded-full p-2 hover:bg-white" aria-label="Agregar uno"><Plus className="h-3.5 w-3.5" /></button>
              </div>
              <span className="w-14 text-right text-sm font-bold">{usd(i.precio * i.cantidad)}</span>
            </li>
          ))}
        </ul>

        <div>
          <p className="mb-2 text-sm font-semibold text-stone-700">¿Cómo lo recibís?</p>
          <div className="grid grid-cols-2 gap-2">
            <OpcionEntrega activa={tipo === 'retiro'} onClick={() => setTipo('retiro')} deshabilitada={!comercio.acepta_retiro}
              icono={Footprints} titulo="Voy a traerlo" precio="$0.00" eta={etaR} nota={`Retirás en ${comercio.pasaje}`} />
            <OpcionEntrega activa={tipo === 'domicilio'} onClick={() => setTipo('domicilio')} deshabilitada={!comercio.acepta_domicilio}
              icono={Bike} titulo="Envío a domicilio" eta={etaD}
              precio={calcularEnvio({ comercio, anillo: a, subtotal, hayComboGratis, tipoEntrega: 'domicilio' }).gratis ? 'Envío gratis' : usd(calcularEnvio({ comercio, anillo: a, subtotal, hayComboGratis, tipoEntrega: 'domicilio' }).tarifa)}
              nota={comercio.tiene_reparto_propio ? 'Lo lleva el mismo negocio' : 'Repartidor del barrio'} />
          </div>
          <p className="mt-1.5 text-[11px] text-stone-500">Tiempo calculado con {comercio.pedidos_activos} pedido(s) en cola ahora mismo.</p>
          {NIVEL_FILA[comercio.nivel_fila]?.aviso && (
            <p className="mt-2 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 ring-1 ring-amber-200">
              <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
              Alta demanda: {NIVEL_FILA[comercio.nivel_fila].aviso.toLowerCase()} {tipo === 'retiro' && 'Esperá la alerta “Listo para retirar (#Código)” antes de salir al local.'}
            </p>
          )}
        </div>

        {faltaParaGratis > 0 && (
          <div className="rounded-2xl bg-fuchsia-50 p-3 ring-1 ring-fuchsia-200">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-fuchsia-900"><Gift className="h-4 w-4" /> Agregá {usd(faltaParaGratis)} más para envío gratis</p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-fuchsia-100">
              <div className="h-full rounded-full bg-fuchsia-500 transition-all" style={{ width: `${Math.min((subtotal / minimo) * 100, 100)}%` }} />
            </div>
          </div>
        )}
        {tipo === 'domicilio' && candadoBloquea && (minimo || comercio.envio_gratis_siempre || hayComboGratis) && (
          <p className="text-xs text-stone-500">El envío gratis de este negocio aplica solo dentro de su vecindario.</p>
        )}

        <div>
          <p className="mb-2 text-sm font-semibold text-stone-700">¿Cuándo?</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={fueraDeHorario} onClick={() => setMomento('asap')}
              className={cx('flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-sm font-semibold disabled:opacity-40', momento === 'asap' ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200')}>
              <Zap className="h-4 w-4" /> Lo antes posible
            </button>
            <button type="button" onClick={() => setMomento('programado')}
              className={cx('flex items-center gap-2 rounded-xl border-2 px-3 py-2.5 text-sm font-semibold', momento === 'programado' ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200')}>
              <CalendarClock className="h-4 w-4" /> Programar hora
            </button>
          </div>
          {fueraDeHorario && <p className="mt-1.5 text-xs text-stone-500">El negocio está {comercio.estado_tienda === 'cerrado' ? 'cerrado' : 'sin producto'} ahora: programá tu pedido.</p>}
          {momento === 'programado' && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Campo etiqueta="Día">
                {permiteFuturo
                  ? <input type="date" className={inputClase} value={fechaProg} min={hoyLocal()} max={hoyLocal(30)} onChange={(e) => setFechaProg(e.target.value)} />
                  : <input className={inputClase} value="Hoy" disabled />}
              </Campo>
              <Campo etiqueta="Hora"><input type="time" className={inputClase} value={horaProg} step={900} onChange={(e) => setHoraProg(e.target.value)} /></Campo>
              {horaProg && !validoProgramado && <p className="col-span-2 text-xs text-red-600">Elegí una hora al menos 15 minutos después de ahora.</p>}
            </div>
          )}
        </div>

        <div>
          <p className="mb-2 text-sm font-semibold text-stone-700">Método de pago</p>
          <div className="grid grid-cols-2 gap-2">
            {[{ id: 'efectivo', nombre: 'Efectivo contra entrega', icono: Banknote }, { id: 'transferencia', nombre: 'Transferencia / Chivo / Nequi', icono: Smartphone }].map((m) => (
              <button key={m.id} type="button" disabled={!metodos.includes(m.id)} onClick={() => setMetodo(m.id)}
                className={cx('flex flex-col items-start gap-1 rounded-2xl border-2 p-3 text-left text-xs font-semibold leading-tight disabled:opacity-40',
                  metodo === m.id ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 text-stone-600')}>
                <m.icono className="h-5 w-5" />{m.nombre}{!metodos.includes(m.id) && <span className="font-normal">No disponible</span>}
              </button>
            ))}
          </div>
          {cuentaFiado && (
            <button type="button" onClick={() => setMetodo('fiado')}
              className={cx('mt-2 flex w-full items-center gap-2 rounded-2xl border-2 p-3 text-left text-sm font-semibold', metodo === 'fiado' ? 'border-amber-500 bg-amber-50 text-amber-900' : 'border-stone-200 text-stone-700')}>
              <BookOpen className="h-5 w-5 text-amber-700" />
              <span className="flex-1">📒 Pagar con Fiado <span className="font-normal">(Disponible: {usd(disponible)})</span></span>
            </button>
          )}
          {metodo === 'fiado' && (faltaFiado > 0
            ? <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200">Te faltan <b>{usd(faltaFiado)}</b> de crédito. Quitá productos o elegí otro método de pago.</p>
            : <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">Se carga {usd(total)} a tu libreta. Te quedarán {usd(disponible - total)} disponibles. No le pagás nada al repartidor.</p>)}
          {metodo === 'efectivo' && (
            <div className="mt-3">
              <p className="mb-1.5 text-xs font-semibold text-stone-600">¿Con cuánto pagás?</p>
              <div className="flex flex-wrap gap-2">
                {opcionesPago.map((v) => (
                  <button key={v} type="button" onClick={() => setPagaCon(v)}
                    className={cx('min-h-[40px] rounded-xl border-2 px-3 text-sm font-bold', pagaCon === v ? 'border-vecinal-600 bg-vecinal-600 text-white' : 'border-stone-200')}>
                    {v === total ? 'Exacto' : usd(v)}
                  </button>
                ))}
                <button type="button" onClick={() => setPagaCon('otro')} className={cx('min-h-[40px] rounded-xl border-2 px-3 text-sm font-bold', pagaCon === 'otro' ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200')}>Otro</button>
              </div>
              {pagaCon === 'otro' && <input className={cx(inputClase, 'mt-2')} inputMode="decimal" placeholder="Ej. 20.00" value={pagaOtro} onChange={(e) => setPagaOtro(e.target.value.replace(',', '.'))} />}
              {vuelto != null && (vuelto >= 0
                ? <p className="mt-2 rounded-xl bg-vecinal-50 px-3 py-2 text-sm text-vecinal-900">Tu vuelto: <b>{usd(vuelto)}</b></p>
                : <p className="mt-2 text-xs text-red-600">El monto es menor que el total.</p>)}
            </div>
          )}
          {metodo === 'transferencia' && (
            <div className="mt-3 space-y-2">
              <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
                <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Transferí {usd(total)} a</p>
                <p className="mt-1 whitespace-pre-line text-sm font-semibold text-stone-800">{cuenta.data || (cuenta.error ? 'No se pudieron cargar los datos de la cuenta.' : cuenta.data == null ? 'Cargando…' : 'El negocio no registró sus datos de cuenta.')}</p>
                {cuenta.error && <button type="button" onClick={cuenta.recargar} className="mt-1 min-h-[44px] text-sm font-bold text-vecinal-700 underline">Probar otra vez</button>}
                {cuenta.data && (
                  <button type="button" className="mt-2 flex items-center gap-1 text-xs font-semibold text-vecinal-700"
                    onClick={async () => avisar((await copiarTexto(cuenta.data)) ? 'Datos copiados' : 'No se pudo copiar', 'ok')}>
                    <Copy className="h-3.5 w-3.5" /> Copiar datos
                  </button>
                )}
              </div>
              <SubirComprobante valor={comprobante} onChange={setComprobante} />
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-stone-500"><MapPin className="h-3.5 w-3.5" /> {tipo === 'domicilio' ? 'Entregar en' : 'Tus datos'}</p>
          {tipo === 'domicilio' && faltaDireccion ? (
            <div className="mt-2" id="falta-direccion">
              <p className="mb-2 text-base font-bold text-stone-900">¿A dónde te lo llevamos?</p>
              <FormUbicacion inicial={ubicacion ?? { colonia_id: origen }} textoBoton="Usar esta dirección"
                onGuardar={(u) => { setUbicacion({ ...ubicacion, ...u, nombre: u.nombre || nombre, telefono: u.telefono || telefono }); avisar('Dirección guardada para tus próximos pedidos') }} />
            </div>
          ) : tipo === 'domicilio' ? (
            <>
              <p className="mt-1 text-sm font-semibold text-stone-800">{coloniaPorId[ubicacion.colonia_id]?.nombre}</p>
              <p className="text-sm text-stone-700">{direccionTexto(ubicacion)}{ubicacion.referencia ? ` · ${ubicacion.referencia}` : ''}</p>
            </>
          ) : (
            <p className="mt-1 text-sm text-stone-700">Pasás a traerlo a <b>{comercio.nombre}</b> · {comercio.pasaje}</p>
          )}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <input className={inputClase} placeholder="Tu nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} />
            <input className={inputClase} inputMode="tel" placeholder="Teléfono" value={telefono} onChange={(e) => setTelefono(e.target.value)} maxLength={15} />
          </div>
        </div>
        <textarea className={cx(inputClase, 'min-h-[60px] text-sm')} placeholder="Nota para el negocio (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} />

        <div className="space-y-1.5 text-sm">
          <div className="flex justify-between text-stone-600"><span>Subtotal</span><span>{usd(subtotal)}</span></div>
          {tipo === 'domicilio' && (
            <div className="flex justify-between text-stone-600">
              <span>Envío {envio.gratis && <span className="text-fuchsia-700">(lo cubre el negocio)</span>}</span>
              <span>{envio.gratis ? <><s className="mr-1 text-stone-400">{usd(envio.tarifa)}</s>Gratis</> : <>{usd(envio.costoCliente)}{Number(envio.costoCliente) < 1 && <span className="ml-1 text-xs text-stone-500">({centavos(envio.costoCliente)})</span>}</>}</span>
            </div>
          )}
          <div className="flex justify-between pt-1 text-lg font-extrabold text-stone-900"><span>Total</span><span>{usd(total)}</span></div>
          {tipo === 'domicilio' && !comercio.tiene_reparto_propio && <p className="text-xs text-vecinal-700">💚 El 100% del envío es para el repartidor del barrio.</p>}
        </div>
        <ErrorCaja error={error} />
      </div>
    </Hoja>
  )
}
