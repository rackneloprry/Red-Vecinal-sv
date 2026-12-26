/**
 * Fiado del lado del vecino: contexto con sus libretas (en vivo), botón
 * "Solicitar crédito de confianza" y la "Mi Libreta de Fiado".
 */
import { createContext, useContext, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, LogIn, Clock, PauseCircle, HandCoins, ShoppingBag, Store, XCircle } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, fechaHora } from '../lib/formato.js'
import { disponibleFiado, usoFiado, FRECUENCIAS_PAGO, TIPO_MOVIMIENTO } from '../lib/negocio.js'
import { Hoja, Boton, Vacio, Cargando, ErrorCaja, inputClase, cx } from '../components/ui.jsx'

const FiadoCtx = createContext({ cuentas: {}, recargar: () => {} })

export function FiadoProvider({ children }) {
  const { sesion, cuentaReal } = useApp()
  const uid = sesion?.user?.id
  const datos = useConsulta(
    () => (cuentaReal && uid ? q(supabase.from('cuentas_fiado').select('*').eq('cliente_id', uid)) : []),
    [uid, cuentaReal],
    { tablas: cuentaReal && uid ? [{ tabla: 'cuentas_fiado', filtro: `cliente_id=eq.${uid}` }] : [] },
  )
  const valor = useMemo(() => ({
    cuentas: Object.fromEntries((datos.data ?? []).map((c) => [c.comercio_id, c])),
    recargar: datos.recargar,
  }), [datos.data, datos.recargar])
  return <FiadoCtx.Provider value={valor}>{children}</FiadoCtx.Provider>
}

export const useFiado = () => useContext(FiadoCtx)

/** Estado del fiado en la tarjeta de un comercio con acepta_fiado. */
export function BotonFiado({ comercio }) {
  const { cuentaReal, avisar } = useApp()
  const { cuentas, recargar } = useFiado()
  const [abierta, setAbierta] = useState(false)
  const [mensaje, setMensaje] = useState('')
  const [enviando, setEnviando] = useState(false)
  if (!comercio.acepta_fiado) return null
  const cuenta = cuentas[comercio.id]

  if (cuenta?.estado === 'activo') {
    return <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 ring-1 ring-amber-200"><BookOpen className="h-4 w-4" /> Tenés fiado aquí · disponible {usd(disponibleFiado(cuenta))}</p>
  }
  if (cuenta?.estado === 'pendiente') return <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-stone-600"><Clock className="h-4 w-4" /> Tu solicitud de crédito está en revisión</p>
  if (cuenta?.estado === 'pausado') return <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-stone-600"><PauseCircle className="h-4 w-4" /> Tu libreta está pausada por el negocio</p>
  if (cuenta?.estado === 'rechazado') return null

  const enviar = async () => {
    if (!(await pedirAutorizacion())) return
    setEnviando(true)
    try {
      await rpc('solicitar_fiado', { p_comercio: comercio.id, p_mensaje: mensaje || null })
      avisar('Solicitud enviada. El negocio te avisará.')
      setAbierta(false)
      recargar()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }

  return (
    <>
      <Boton variante="contorno" tamano="sm" className="mt-2 w-full" onClick={() => setAbierta(true)}><BookOpen className="h-4 w-4 text-amber-700" /> Solicitar crédito de confianza</Boton>
      <Hoja abierta={abierta} onCerrar={() => setAbierta(false)} titulo="Crédito de confianza"
        pie={cuentaReal ? <Boton tamano="lg" className="w-full" cargando={enviando} onClick={enviar}>Enviar solicitud</Boton> : null}>
        {cuentaReal ? (
          <div className="space-y-3 text-sm text-stone-600">
            <p><b>{comercio.nombre}</b> puede darte una libreta de fiado: comprás ahora y pagás según lo que acuerden. El negocio decide si la aprueba y cuál es tu límite.</p>
            <p>Le compartimos tu nombre, teléfono y dirección del perfil para que te identifique.</p>
            <textarea className={cx(inputClase, 'min-h-[70px] text-sm')} placeholder="Mensaje opcional: ej. Soy la vecina del Pasaje 4, casa 9" value={mensaje} onChange={(e) => setMensaje(e.target.value)} maxLength={300} />
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-stone-600">Para pedir fiado necesitás una cuenta, así el negocio sabe quién sos y tu libreta queda guardada.</p>
            <Link to="/cuenta" className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-vecinal-700 font-semibold text-white"><LogIn className="h-5 w-5" /> Crear cuenta o entrar</Link>
          </div>
        )}
      </Hoja>
    </>
  )
}

export function BarraCredito({ cuenta, oscura = false }) {
  const uso = usoFiado(cuenta)
  return (
    <div>
      <div className={cx('h-2.5 overflow-hidden rounded-full', oscura ? 'bg-white/20' : 'bg-stone-200')}>
        <div className={cx('h-full rounded-full transition-all', uso >= 80 ? 'bg-red-500' : uso >= 50 ? 'bg-amber-500' : 'bg-vecinal-500')} style={{ width: `${uso}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[11px] font-semibold">
        <span>Debés {usd(cuenta.saldo_actual)}</span>
        <span>Límite {usd(cuenta.limite_credito)}</span>
      </div>
    </div>
  )
}

export function ListaMovimientos({ movimientos }) {
  if (!movimientos?.length) return <p className="py-3 text-center text-sm text-stone-500">Sin movimientos todavía.</p>
  return (
    <ol className="divide-y divide-stone-100">
      {movimientos.map((m) => {
        const t = TIPO_MOVIMIENTO[m.tipo]
        const resta = t.signo === '−'
        const Icono = m.tipo === 'abono' ? HandCoins : m.tipo === 'anulacion' ? XCircle : m.tipo === 'cargo_manual' ? Store : ShoppingBag
        return (
          <li key={m.id} className="flex gap-3 py-2.5">
            <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full', resta ? 'bg-vecinal-100 text-vecinal-700' : 'bg-amber-100 text-amber-800')}><Icono className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-stone-900">{t.texto}{m.metodo_abono ? ` (${m.metodo_abono})` : ''}</p>
              {m.descripcion && <p className="text-xs text-stone-600">{m.descripcion}</p>}
              <p className="text-[11px] text-stone-400">{fechaHora(m.created_at)}</p>
            </div>
            <div className="text-right">
              <p className={cx('text-sm font-black', resta ? 'text-vecinal-700' : 'text-stone-900')}>{t.signo}{usd(m.monto)}</p>
              <p className="text-[11px] text-stone-500">Saldo {usd(m.saldo_resultante)}</p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** "Mi Libreta de Fiado" en Mis pedidos y citas. */
export function MiLibreta() {
  const { sesion, cuentaReal } = useApp()
  const uid = sesion?.user?.id
  const datos = useConsulta(
    () => q(supabase.from('cuentas_fiado').select('*, comercios(nombre, pasaje), movimientos_fiado(*)').eq('cliente_id', uid)
      .order('updated_at', { ascending: false }).order('created_at', { referencedTable: 'movimientos_fiado', ascending: false })),
    [uid], { activo: cuentaReal, tablas: cuentaReal ? [{ tabla: 'cuentas_fiado', filtro: `cliente_id=eq.${uid}` }, { tabla: 'movimientos_fiado' }] : [] },
  )
  if (!cuentaReal) {
    return <Vacio icono={BookOpen} titulo="Tu libreta de fiado" texto="Iniciá sesión para pedir crédito a los negocios de confianza y ver tu estado de cuenta."
      accion={<Link to="/cuenta" className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-vecinal-700 px-4 font-semibold text-white"><LogIn className="h-4 w-4" /> Entrar</Link>} />
  }
  if (datos.cargando && !datos.data) return <Cargando />
  if (datos.error) return <ErrorCaja error={datos.error} onReintentar={datos.recargar} />
  const lista = (datos.data ?? []).filter((c) => c.estado !== 'rechazado')
  if (!lista.length) return <Vacio icono={BookOpen} titulo="Todavía no tenés libretas" texto="En los negocios que dan fiado vas a ver el botón “Solicitar crédito de confianza”." />
  const totalDeuda = lista.reduce((s, c) => s + Number(c.saldo_actual), 0)
  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-stone-900 p-4 text-white">
        <p className="text-xs uppercase tracking-wide text-stone-400">Total que debés</p>
        <p className="text-3xl font-black">{usd(totalDeuda)}</p>
        <p className="text-xs text-stone-400">en {lista.filter((c) => Number(c.saldo_actual) > 0).length} negocio(s)</p>
      </div>
      {lista.map((c) => (
        <article key={c.id} className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="flex items-center gap-1.5 font-bold text-stone-900"><BookOpen className="h-4 w-4 text-amber-700" />{c.comercios?.nombre}</p>
              <p className="text-xs text-stone-500">Pago {FRECUENCIAS_PAGO[c.frecuencia_pago].toLowerCase()} · {c.comercios?.pasaje}</p>
            </div>
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', c.estado === 'activo' ? 'bg-vecinal-100 text-vecinal-800' : c.estado === 'pendiente' ? 'bg-amber-100 text-amber-900' : 'bg-stone-200 text-stone-600')}>
              {c.estado === 'activo' ? 'Activa' : c.estado === 'pendiente' ? 'En revisión' : 'Pausada'}
            </span>
          </div>
          {c.estado !== 'pendiente' && (
            <>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-stone-50 p-2.5"><p className="text-[11px] text-stone-500">Saldo actual</p><p className="text-xl font-black">{usd(c.saldo_actual)}</p></div>
                <div className="rounded-xl bg-vecinal-50 p-2.5"><p className="text-[11px] text-vecinal-700">Crédito disponible</p><p className="text-xl font-black text-vecinal-800">{usd(disponibleFiado(c))}</p></div>
              </div>
              <div className="mt-2"><BarraCredito cuenta={c} /></div>
              <h3 className="mt-3 text-xs font-bold uppercase tracking-wide text-stone-500">Historial</h3>
              <ListaMovimientos movimientos={c.movimientos_fiado} />
            </>
          )}
        </article>
      ))}
    </div>
  )
}
