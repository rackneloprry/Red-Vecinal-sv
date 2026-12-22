/**
 * Multas por cancelar tarde (migración 028):
 *  - PoliticaCancelacion: el dueño elige sus porcentajes, sin pasar los topes de la red.
 *  - MultasPorCobrar: las multas pendientes de sus vecinos ("Ya me pagó" o "Perdonar").
 *  - HistorialVecino: aviso en el pedido si el vecino canceló tarde antes.
 */
import { useState } from 'react'
import { AlertTriangle, Scale } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, haceCuanto } from '../lib/formato.js'
import { TOPES_CANCELACION, POLITICA_INICIAL } from '../lib/negocio.js'
import { Boton } from '../components/ui.jsx'

const FILAS = [
  ['preparando', 'Pedido en preparación', 'de lo que ya estabas preparando'],
  ['en_camino', 'Pedido en camino', 'de lo preparado, más el envío'],
  ['turno_24h', 'Turno con menos de 24 h', 'del precio del servicio'],
  ['turno_mismo_dia', 'Turno el mismo día', 'del precio del servicio'],
]

export function PoliticaCancelacion({ comercio }) {
  const { avisar } = useApp()
  const [guardada, setGuardada] = useState(() => ({ ...POLITICA_INICIAL, ...(comercio.politica_cancelacion ?? {}) }))
  const [p, setP] = useState(guardada)
  const [guardando, setGuardando] = useState(false)
  const cambiado = JSON.stringify(p) !== JSON.stringify(guardada)
  const guardar = async () => {
    setGuardando(true)
    try { await rpc('guardar_politica_cancelacion', { p_comercio: comercio.id, p_politica: p }); avisar('Política guardada'); setGuardada(p) } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }
  return (
    <section className="mt-4 rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
      <h2 className="flex items-center gap-2 font-bold text-stone-900"><Scale className="h-5 w-5 text-vecinal-700" /> Si te cancelan tarde</h2>
      <p className="mt-1 text-sm text-stone-600">Multa que paga el vecino si cancela cuando ya invertiste en su pedido. Solo cuenta lo que se prepara al momento o a la medida (lo marcás en cada producto); lo que tenés listo en el estante no genera multa. Si cancela antes de que empecés, no paga nada.</p>
      <div className="mt-3 space-y-3">
        {FILAS.map(([k, t, ayuda]) => (
          <label key={k} className="block">
            <span className="flex items-baseline justify-between text-sm"><b className="text-stone-900">{t}</b><span className="text-lg font-black text-vecinal-800">{p[k]} %</span></span>
            <input type="range" min="0" max={TOPES_CANCELACION[k]} step="5" value={p[k]} onChange={(e) => setP((x) => ({ ...x, [k]: Number(e.target.value) }))} className="w-full accent-vecinal-700" />
            <span className="text-xs text-stone-500">{ayuda} · máximo de la red: {TOPES_CANCELACION[k]} %</span>
          </label>
        ))}
      </div>
      <Boton className="mt-3 w-full" disabled={!cambiado} cargando={guardando} onClick={guardar}>Guardar política</Boton>
    </section>
  )
}

export function MultasPorCobrar({ comercio }) {
  const { avisar } = useApp()
  const r = useConsulta(
    () => q(supabase.from('penalizaciones').select('id, monto, detalle, created_at, pedido_id, cita_id, pedidos(cliente_nombre, codigo_retiro), citas(cliente_nombre)').eq('comercio_id', comercio.id).eq('estado', 'pendiente').order('created_at', { ascending: false })),
    [comercio.id], { tablas: [{ tabla: 'penalizaciones', filtro: `comercio_id=eq.${comercio.id}` }] },
  )
  const resolver = async (m, estado) => {
    try { await rpc('resolver_penalizacion', { p_id: m.id, p_estado: estado }); avisar(estado === 'pagada' ? 'Multa marcada como pagada' : 'Multa perdonada'); r.recargar() } catch (e) { avisar(e.message, 'error') }
  }
  if (!r.data?.length) return null
  return (
    <section className="rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
      <p className="text-sm font-black text-amber-950">Multas por cobrar ({r.data.length})</p>
      <ul className="mt-2 space-y-2">
        {r.data.map((m) => (
          <li key={m.id} className="rounded-xl bg-white p-2.5 text-sm ring-1 ring-amber-100">
            <p><b>{usd(m.monto)}</b> · {m.pedidos?.cliente_nombre || m.citas?.cliente_nombre || 'Vecino'}{m.pedidos?.codigo_retiro ? ` · #${m.pedidos.codigo_retiro}` : ''} · <span className="text-xs text-stone-500">{haceCuanto(m.created_at)}</span></p>
            <p className="text-xs text-stone-600">{m.detalle}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Boton tamano="sm" onClick={() => resolver(m, 'pagada')}>Ya me pagó</Boton>
              <Boton tamano="sm" variante="contorno" onClick={() => resolver(m, 'perdonada')}>Perdonar</Boton>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-amber-900">Mientras tenga una multa pendiente, ese vecino no puede volver a pedirte.</p>
    </section>
  )
}

export function HistorialVecino({ pedidoId }) {
  const r = useConsulta(async () => (await rpc('historial_cancelaciones', { p_pedido: pedidoId }))?.[0] ?? null, [pedidoId])
  const h = r.data
  if (!h || (!h.tardias && !h.multas_pendientes)) return null
  return (
    <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-800 ring-1 ring-red-200">
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
      {h.tardias > 0 && `Canceló tarde ${h.tardias} ${h.tardias === 1 ? 'vez' : 'veces'} en los últimos 3 meses.`}{h.multas_pendientes > 0 && ` Tiene ${h.multas_pendientes} multa${h.multas_pendientes === 1 ? '' : 's'} sin pagar con otros negocios.`}
    </p>
  )
}
