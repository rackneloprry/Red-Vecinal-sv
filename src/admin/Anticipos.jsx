/**
 * Coordinador: reclamos de anticipos y devoluciones vencidas (migración 029).
 * Red Vecinal no guarda el dinero; aquí se decide quién tiene razón y si se pausa al negocio.
 */
import { useState } from 'react'
import { HandCoins } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { useConfigRed } from '../hooks/useConfigRed.js'
import { usd, fechaHora } from '../lib/formato.js'
import { Boton, Cargando, Vacio, Segmentado, Interruptor, inputClase, cx } from '../components/ui.jsx'

function Topes() {
  const { avisar } = useApp()
  const { anticipoMaxPct, anticipoMaxMonto, recargar } = useConfigRed()
  const [pct, setPct] = useState(null)
  const [monto, setMonto] = useState(null)
  const guardar = async () => {
    try {
      if (pct !== null) await rpc('admin_config', { p_clave: 'anticipo_max_pct', p_valor: Number(pct) })
      if (monto !== null) await rpc('admin_config', { p_clave: 'anticipo_max_monto', p_valor: Number(monto) })
      avisar('Topes guardados'); setPct(null); setMonto(null); recargar()
    } catch (e) { avisar(e.message, 'error') }
  }
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <p className="text-sm font-bold">Topes de anticipo</p>
      <p className="text-xs text-stone-500">Lo máximo que un negocio verificado puede pedir por pedido.</p>
      <div className="mt-2 flex items-center gap-2 text-sm">
        <input className={cx(inputClase, 'w-20')} inputMode="numeric" value={pct ?? anticipoMaxPct} onChange={(e) => setPct(e.target.value.replace(/\D/g, ''))} /> %
        <span className="text-stone-400">y hasta</span>$
        <input className={cx(inputClase, 'w-24')} inputMode="numeric" value={monto ?? anticipoMaxMonto} onChange={(e) => setMonto(e.target.value.replace(/\D/g, ''))} />
        <Boton tamano="sm" onClick={guardar} disabled={pct === null && monto === null}>Guardar</Boton>
      </div>
    </div>
  )
}

function Caso({ a, onListo }) {
  const { avisar } = useApp()
  const [nota, setNota] = useState('')
  const [pausar, setPausar] = useState(false)
  const resolver = async (d) => {
    try { await rpc('admin_resolver_anticipo', { p_anticipo: a.id, p_decision: d, p_nota: nota, p_pausar: pausar }); avisar('Resuelto'); onListo() } catch (e) { avisar(e.message, 'error') }
  }
  const vencido = a.estado === 'por_devolver' && new Date(a.devolver_antes) < new Date()
  return (
    <li className="rounded-2xl bg-white p-3 text-sm ring-1 ring-stone-200">
      <p className="font-bold">{usd(a.monto)} · {a.comercios?.nombre} → {a.pedidos?.cliente_nombre || 'Vecino'} <span className="font-normal text-stone-500">#{a.pedidos?.codigo_retiro}</span></p>
      <p className="text-xs text-stone-500">Pedido {a.pedidos?.estado} · pagado por {a.metodo ?? '—'} · {fechaHora(a.created_at)}</p>
      {a.estado === 'en_reclamo' && <p className="mt-1 rounded-lg bg-red-50 px-2 py-1 text-red-900">Reclamo de{a.reclamo_por === 'cliente' ? 'l vecino' : 'l negocio'}: {a.reclamo}</p>}
      {vencido && <p className="mt-1 rounded-lg bg-red-50 px-2 py-1 font-semibold text-red-900">Devolución de {usd(a.monto_devolver)} vencida desde {fechaHora(a.devolver_antes)}</p>}
      <input className={cx(inputClase, 'mt-2')} placeholder="Cómo se resolvió (lo ven los dos)" value={nota} onChange={(e) => setNota(e.target.value)} />
      <div className="mt-2"><Interruptor id={`pz-${a.id}`} activo={pausar} onChange={setPausar} etiqueta="Pausar al negocio" /></div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <Boton tamano="sm" variante="peligro" disabled={nota.trim().length < 3} onClick={() => resolver('devolver')}>Debe devolver</Boton>
        <Boton tamano="sm" variante="contorno" disabled={nota.trim().length < 3} onClick={() => resolver('a_favor_comercio')}>A favor del negocio</Boton>
        <Boton tamano="sm" variante="contorno" disabled={nota.trim().length < 3} onClick={() => resolver('devuelto')}>Ya se devolvió</Boton>
      </div>
    </li>
  )
}

export default function Anticipos() {
  const [vista, setVista] = useState('casos')
  const r = useConsulta(
    () => q(supabase.from('anticipos').select('*, comercios(nombre), pedidos(cliente_nombre, codigo_retiro, estado)').order('actualizado_at', { ascending: false }).limit(200)),
    [], { tablas: [{ tabla: 'anticipos' }] },
  )
  const l = r.data ?? []
  const casos = l.filter((a) => a.estado === 'en_reclamo' || (a.estado === 'por_devolver' && new Date(a.devolver_antes) < new Date()))
  const lista = vista === 'casos' ? casos : l
  return (
    <div className="space-y-3">
      <p className="flex items-start gap-2 rounded-2xl bg-violet-50 p-3 text-sm text-violet-950 ring-1 ring-violet-200"><HandCoins className="mt-0.5 h-5 w-5 shrink-0" />Red Vecinal no guarda estos anticipos: el vecino le paga directo al negocio. Aquí resolvés reclamos y devoluciones vencidas, y podés pausar al negocio que no cumple.</p>
      <Topes />
      <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'casos', nombre: 'Por resolver', cuenta: casos.length }, { id: 'todos', nombre: 'Todos' }]} />
      {r.cargando && !r.data ? <Cargando /> : lista.length === 0 ? <Vacio icono={HandCoins} titulo={vista === 'casos' ? 'Nada por resolver' : 'Sin anticipos todavía'} /> : (
        <ul className="space-y-2">
          {lista.map((a) => vista === 'casos'
            ? <Caso key={a.id} a={a} onListo={r.recargar} />
            : <li key={a.id} className="rounded-xl bg-white p-2.5 text-sm ring-1 ring-stone-200"><b>{usd(a.monto)}</b> · {a.comercios?.nombre} · {a.estado.replace('_', ' ')} · <span className="text-xs text-stone-500">{fechaHora(a.created_at)}</span></li>)}
        </ul>
      )}
    </div>
  )
}
