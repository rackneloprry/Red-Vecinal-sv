/**
 * Libreta de Fiado del comercio: solicitudes, clientes de confianza,
 * cargos presenciales, abonos e historial. Todo por RPC atómica.
 */
import { useMemo, useState } from 'react'
import { BookOpen, Check, X, Plus, HandCoins, History, PauseCircle, PlayCircle, Pencil, AlertTriangle, Phone } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, haceCuanto } from '../lib/formato.js'
import { FRECUENCIAS_PAGO, disponibleFiado, usoFiado } from '../lib/negocio.js'
import { BarraCredito, ListaMovimientos } from '../vecino/Fiado.jsx'
import { Boton, Hoja, Campo, inputClase, Interruptor, Segmentado, Cargando, ErrorCaja, Vacio, cx } from '../components/ui.jsx'

function SelectFrecuencia({ valor, onChange }) {
  return (
    <select className={inputClase} value={valor} onChange={(e) => onChange(e.target.value)}>
      {Object.entries(FRECUENCIAS_PAGO).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
    </select>
  )
}

function Solicitud({ c, onListo }) {
  const { coloniaPorId, avisar } = useApp()
  const [limite, setLimite] = useState('10')
  const [frecuencia, setFrecuencia] = useState('semanal')
  const [cargando, setCargando] = useState(null)
  const decidir = async (estado) => {
    setCargando(estado)
    try {
      await rpc('gestionar_cuenta_fiado', { p_cuenta: c.id, p_estado: estado, p_limite: estado === 'activo' ? Number(String(limite).replace(',', '.')) : null, p_frecuencia: estado === 'activo' ? frecuencia : null, p_notas: null })
      avisar(estado === 'activo' ? `Libreta aprobada para ${c.cliente_nombre || 'el vecino'}` : 'Solicitud rechazada')
      onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setCargando(null) }
  }
  return (
    <article className="rounded-2xl bg-white p-4 ring-2 ring-amber-300">
      <p className="font-bold text-stone-900">{c.cliente_nombre || 'Vecino/a sin nombre'}</p>
      <p className="text-xs text-stone-500">{coloniaPorId[c.colonia_id]?.corto ?? 'Colonia no indicada'}{c.pasaje ? ` · ${c.pasaje}` : ''}{c.casa ? ` #${c.casa}` : ''} · {haceCuanto(c.created_at)}</p>
      {c.cliente_telefono && <p className="mt-0.5 flex items-center gap-1 text-xs text-stone-600"><Phone className="h-3 w-3" />{c.cliente_telefono}</p>}
      {c.mensaje_cliente && <p className="mt-2 rounded-lg bg-stone-50 px-3 py-2 text-sm text-stone-700">“{c.mensaje_cliente}”</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Campo etiqueta="Límite ($)"><input className={inputClase} inputMode="decimal" value={limite} onChange={(e) => setLimite(e.target.value)} /></Campo>
        <Campo etiqueta="Paga"><SelectFrecuencia valor={frecuencia} onChange={setFrecuencia} /></Campo>
      </div>
      <div className="mt-3 flex gap-2">
        <Boton className="flex-1" cargando={cargando === 'activo'} disabled={!(Number(String(limite).replace(',', '.')) > 0)} onClick={() => decidir('activo')}><Check className="h-4 w-4" /> Aprobar</Boton>
        <Boton variante="contorno" className="text-red-600" cargando={cargando === 'rechazado'} onClick={() => decidir('rechazado')}><X className="h-4 w-4" /> Rechazar</Boton>
      </div>
    </article>
  )
}

/** Hoja para apuntar compra presencial o registrar abono. */
function HojaMovimiento({ cuenta, tipo, onCerrar }) {
  const { avisar } = useApp()
  const [monto, setMonto] = useState('')
  const [descripcion, setDescripcion] = useState('')
  const [metodo, setMetodo] = useState('efectivo')
  const [validar, setValidar] = useState(true)
  const [cargando, setCargando] = useState(false)
  const n = Number(String(monto).replace(',', '.')) || 0
  const esAbono = tipo === 'abono'
  const saldoNuevo = esAbono ? Math.max(0, Number(cuenta.saldo_actual) - n) : Number(cuenta.saldo_actual) + n
  const excede = !esAbono && validar && n > disponibleFiado(cuenta)

  const guardar = async () => {
    setCargando(true)
    try {
      await rpc('registrar_movimiento_fiado', { p_cuenta: cuenta.id, p_tipo: tipo, p_monto: n, p_metodo: esAbono ? metodo : null, p_descripcion: descripcion || null, p_validar_limite: validar })
      avisar(esAbono ? `Abono de ${usd(Math.min(n, cuenta.saldo_actual))} registrado` : `Compra de ${usd(n)} apuntada`)
      onCerrar()
    } catch (e) { avisar(e.message, 'error') } finally { setCargando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo={esAbono ? 'Registrar abono' : 'Apuntar compra presencial'}
      pie={<Boton tamano="lg" className="w-full" disabled={!(n > 0) || excede} cargando={cargando} onClick={guardar}>
        {esAbono ? <><HandCoins className="h-5 w-5" /> Registrar abono</> : <><Plus className="h-5 w-5" /> Apuntar {n > 0 ? usd(n) : ''}</>}
      </Boton>}>
      <div className="space-y-4">
        <p className="text-sm text-stone-600"><b>{cuenta.cliente_nombre || 'Vecino/a'}</b> debe {usd(cuenta.saldo_actual)} de {usd(cuenta.limite_credito)}.</p>
        <Campo etiqueta="Monto ($)">
          <input className={cx(inputClase, 'text-2xl font-black')} inputMode="decimal" placeholder="0.00" value={monto} onChange={(e) => setMonto(e.target.value)} autoFocus />
        </Campo>
        {esAbono ? (
          <>
            <Segmentado valor={metodo} onChange={setMetodo} opciones={[{ id: 'efectivo', nombre: 'Efectivo' }, { id: 'transferencia', nombre: 'Transferencia' }]} />
            {n > Number(cuenta.saldo_actual) && <p className="text-xs text-amber-800">Es más que el saldo: se registrará {usd(cuenta.saldo_actual)} y la libreta quedará en $0.00.</p>}
          </>
        ) : (
          <>
            <Interruptor id="validar" activo={validar} onChange={setValidar} etiqueta="Respetar el límite de crédito" />
            {excede && <p className="flex items-center gap-1 text-xs font-semibold text-red-700"><AlertTriangle className="h-4 w-4" /> Supera el disponible ({usd(disponibleFiado(cuenta))}). Desactivá el límite si querés apuntarlo igual.</p>}
          </>
        )}
        <Campo etiqueta={esAbono ? 'Nota (opcional)' : 'Qué se llevó'}>
          <input className={inputClase} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} maxLength={200} placeholder={esAbono ? 'Ej. Pago de la semana' : 'Ej. 2 libras de frijol, 1 aceite'} />
        </Campo>
        {n > 0 && <p className="rounded-xl bg-stone-50 px-3 py-2 text-sm">Saldo después: <b>{usd(saldoNuevo)}</b></p>}
      </div>
    </Hoja>
  )
}

function HojaHistorial({ cuenta, onCerrar }) {
  const movs = useConsulta(() => q(supabase.from('movimientos_fiado').select('*').eq('cuenta_fiado_id', cuenta.id).order('created_at', { ascending: false })), [cuenta.id],
    { tablas: [{ tabla: 'movimientos_fiado', filtro: `cuenta_fiado_id=eq.${cuenta.id}` }] })
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`Historial · ${cuenta.cliente_nombre || 'Vecino/a'}`}>
      <BarraCredito cuenta={cuenta} />
      <ErrorCaja error={movs.error} onReintentar={movs.recargar} />
      {movs.cargando && !movs.data ? <Cargando /> : <ListaMovimientos movimientos={movs.data} />}
    </Hoja>
  )
}

function HojaLimite({ cuenta, onCerrar }) {
  const { avisar } = useApp()
  const [limite, setLimite] = useState(String(cuenta.limite_credito))
  const [frecuencia, setFrecuencia] = useState(cuenta.frecuencia_pago)
  const [notas, setNotas] = useState(cuenta.notas_comercio ?? '')
  const [cargando, setCargando] = useState(false)
  const guardar = async () => {
    setCargando(true)
    try {
      await rpc('gestionar_cuenta_fiado', { p_cuenta: cuenta.id, p_estado: cuenta.estado, p_limite: Number(String(limite).replace(',', '.')), p_frecuencia: frecuencia, p_notas: notas })
      avisar('Libreta actualizada'); onCerrar()
    } catch (e) { avisar(e.message, 'error') } finally { setCargando(false) }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Editar libreta" pie={<Boton tamano="lg" className="w-full" cargando={cargando} onClick={guardar}>Guardar</Boton>}>
      <div className="space-y-4">
        <Campo etiqueta="Límite de crédito ($)" ayuda={Number(limite) < Number(cuenta.saldo_actual) ? 'Queda por debajo de lo que ya debe: no podrá fiar más hasta abonar.' : null}>
          <input className={inputClase} inputMode="decimal" value={limite} onChange={(e) => setLimite(e.target.value)} />
        </Campo>
        <Campo etiqueta="Frecuencia de pago"><SelectFrecuencia valor={frecuencia} onChange={setFrecuencia} /></Campo>
        <Campo etiqueta="Notas privadas"><textarea className={cx(inputClase, 'min-h-[70px]')} value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={300} placeholder="Solo las ves vos" /></Campo>
      </div>
    </Hoja>
  )
}

function Cliente({ c, onAccion }) {
  const { coloniaPorId } = useApp()
  const alerta = usoFiado(c) >= 80
  const activo = c.estado === 'activo'
  return (
    <article className={cx('rounded-2xl bg-white p-4 ring-1', alerta && activo ? 'ring-2 ring-red-300' : 'ring-stone-200', !activo && 'opacity-80')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-bold text-stone-900">{c.cliente_nombre || 'Vecino/a'}</p>
          <p className="text-xs text-stone-500">{coloniaPorId[c.colonia_id]?.corto}{c.pasaje ? ` · ${c.pasaje}` : ''}{c.casa ? ` #${c.casa}` : ''} · paga {FRECUENCIAS_PAGO[c.frecuencia_pago].toLowerCase()}</p>
        </div>
        <div className="text-right">
          <p className={cx('text-xl font-black', alerta ? 'text-red-600' : 'text-stone-900')}>{usd(c.saldo_actual)}</p>
          {!activo && <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[10px] font-bold">PAUSADO</span>}
        </div>
      </div>
      <div className="mt-2"><BarraCredito cuenta={c} /></div>
      {alerta && activo && <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-red-700"><AlertTriangle className="h-3.5 w-3.5" /> Usó el {Math.round(usoFiado(c))}% de su crédito</p>}
      {c.notas_comercio && <p className="mt-1 text-xs italic text-stone-500">📝 {c.notas_comercio}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Boton variante="suave" disabled={!activo} onClick={() => onAccion('cargo_manual', c)}><Plus className="h-4 w-4" /> Apuntar compra presencial</Boton>
        <Boton disabled={Number(c.saldo_actual) <= 0} onClick={() => onAccion('abono', c)}><HandCoins className="h-4 w-4" /> $ Registrar abono</Boton>
      </div>
      <div className="mt-2 flex gap-2">
        <Boton tamano="sm" variante="fantasma" className="flex-1" onClick={() => onAccion('historial', c)}><History className="h-4 w-4" /> Historial</Boton>
        <Boton tamano="sm" variante="fantasma" className="flex-1" onClick={() => onAccion('limite', c)}><Pencil className="h-4 w-4" /> Límite</Boton>
        <Boton tamano="sm" variante="fantasma" className="flex-1" onClick={() => onAccion(activo ? 'pausar' : 'reactivar', c)}>
          {activo ? <><PauseCircle className="h-4 w-4" /> Pausar crédito</> : <><PlayCircle className="h-4 w-4" /> Reactivar</>}
        </Boton>
      </div>
    </article>
  )
}

export default function LibretaFiado({ comercio, onActualizar }) {
  const { avisar } = useApp()
  const [vista, setVista] = useState('clientes')
  const [buscar, setBuscar] = useState('')
  const [hoja, setHoja] = useState(null) // { tipo, cuenta }
  const cuentas = useConsulta(() => q(supabase.from('cuentas_fiado').select('*').eq('comercio_id', comercio.id).order('updated_at', { ascending: false })), [comercio.id],
    { tablas: [{ tabla: 'cuentas_fiado', filtro: `comercio_id=eq.${comercio.id}` }] })

  const { pendientes, clientes, porCobrar, conSaldo } = useMemo(() => {
    const l = cuentas.data ?? []
    const cl = l.filter((c) => ['activo', 'pausado'].includes(c.estado))
    return {
      pendientes: l.filter((c) => c.estado === 'pendiente'),
      clientes: cl.sort((a, b) => Number(b.saldo_actual) - Number(a.saldo_actual)),
      porCobrar: cl.reduce((s, c) => s + Number(c.saldo_actual), 0),
      conSaldo: cl.filter((c) => Number(c.saldo_actual) > 0).length,
    }
  }, [cuentas.data])

  const accion = async (tipo, c) => {
    if (['cargo_manual', 'abono', 'historial', 'limite'].includes(tipo)) return setHoja({ tipo, cuenta: c })
    try {
      await rpc('gestionar_cuenta_fiado', { p_cuenta: c.id, p_estado: tipo === 'pausar' ? 'pausado' : 'activo', p_limite: null, p_frecuencia: null, p_notas: null })
      avisar(tipo === 'pausar' ? 'Crédito pausado: ya no puede comprar al fiado' : 'Crédito reactivado')
      cuentas.recargar()
    } catch (e) { avisar(e.message, 'error') }
  }

  if (!comercio.acepta_fiado && !(cuentas.data ?? []).length) {
    return (
      <div className="space-y-3">
        <Vacio icono={BookOpen} titulo="Libreta de Fiado" texto="Dale crédito controlado a tus clientes de confianza: vos aprobás quién, cuánto y cada cuánto pagan. Todo queda apuntado y el vecino ve su estado de cuenta." />
        <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <Interruptor id="fiado-on" activo={comercio.acepta_fiado} onChange={(v) => onActualizar({ acepta_fiado: v })} etiqueta={<span className="font-semibold">Acepto fiado a clientes aprobados</span>} />
        </div>
      </div>
    )
  }

  const filtrados = clientes.filter((c) => !buscar || `${c.cliente_nombre ?? ''} ${c.pasaje ?? ''}`.toLowerCase().includes(buscar.toLowerCase()))
  const vigente = hoja && (cuentas.data ?? []).find((c) => c.id === hoja.cuenta.id) // datos frescos

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-stone-900 p-4 text-white">
          <p className="text-xs text-stone-400">Total por cobrar en la calle</p>
          <p className="text-2xl font-black">{usd(porCobrar)}</p>
        </div>
        <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <p className="text-xs text-stone-500">Clientes con saldo</p>
          <p className="text-2xl font-black">{conSaldo} <span className="text-sm font-semibold text-stone-500">de {clientes.length}</span></p>
        </div>
      </div>
      {!comercio.acepta_fiado && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">El fiado está desactivado: nadie puede comprar al fiado ni solicitar libreta. Podés seguir cobrando abonos. Activalo en Ajustes.</p>
      )}
      <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'clientes', nombre: 'Clientes de confianza' }, { id: 'solicitudes', nombre: 'Solicitudes', cuenta: pendientes.length }]} />
      <ErrorCaja error={cuentas.error} onReintentar={cuentas.recargar} />
      {cuentas.cargando && !cuentas.data ? <Cargando /> : vista === 'solicitudes' ? (
        pendientes.length === 0 ? <Vacio icono={BookOpen} titulo="Sin solicitudes pendientes" /> : pendientes.map((c) => <Solicitud key={c.id} c={c} onListo={cuentas.recargar} />)
      ) : (
        <>
          {clientes.length > 4 && <input className={inputClase} placeholder="Buscar cliente o pasaje" value={buscar} onChange={(e) => setBuscar(e.target.value)} />}
          {filtrados.length === 0 ? <Vacio icono={BookOpen} titulo="Todavía no tenés clientes de fiado" texto="Cuando apruebes una solicitud aparecerá aquí." />
            : filtrados.map((c) => <Cliente key={c.id} c={c} onAccion={accion} />)}
        </>
      )}
      {hoja && vigente && ['cargo_manual', 'abono'].includes(hoja.tipo) && <HojaMovimiento cuenta={vigente} tipo={hoja.tipo} onCerrar={() => { setHoja(null); cuentas.recargar() }} />}
      {hoja && vigente && hoja.tipo === 'historial' && <HojaHistorial cuenta={vigente} onCerrar={() => setHoja(null)} />}
      {hoja && vigente && hoja.tipo === 'limite' && <HojaLimite cuenta={vigente} onCerrar={() => { setHoja(null); cuentas.recargar() }} />}
    </div>
  )
}
