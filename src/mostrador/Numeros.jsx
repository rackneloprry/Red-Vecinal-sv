/**
 * Estadísticas reales del día/semana y Central de Compras en Bloque.
 */
import { useMemo, useState } from 'react'
import { TrendingUp, Banknote, Gift, Bike, Clock, Plus, Trash2, ShoppingCart, Users, BookOpen, HandCoins, Wallet } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, hoyLocal, localAIso } from '../lib/formato.js'
import { INSUMOS_FRECUENTES, envioLiquidable } from '../lib/negocio.js'
import { Boton, Segmentado, Cargando, ErrorCaja, Vacio, Campo, inputClase, cx } from '../components/ui.jsx'

const horaLocal = (iso) => Number(new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'America/El_Salvador', hour: '2-digit', hour12: false }).slice(0, 2)) % 24
const rango = (h) => { const f = (x) => `${x % 12 === 0 ? 12 : x % 12}:00 ${x >= 12 && x < 24 ? 'PM' : 'AM'}`; return `${f(h)} - ${f((h + 1) % 24)}` }

function Kpi({ icono: Icono, etiqueta, valor, nota, tono = 'bg-white' }) {
  return (
    <div className={cx('rounded-2xl p-3 ring-1 ring-stone-200', tono)}>
      <p className="flex items-center gap-1.5 text-xs font-medium text-stone-500"><Icono className="h-3.5 w-3.5" />{etiqueta}</p>
      <p className="mt-1 text-xl font-extrabold text-stone-900">{valor}</p>
      {nota && <p className="text-[11px] text-stone-500">{nota}</p>}
    </div>
  )
}

function Estadisticas({ comercio }) {
  const [periodo, setPeriodo] = useState('hoy')
  const desde = localAIso(hoyLocal(periodo === 'hoy' ? 0 : -6), '00:00')
  const datos = useConsulta(async () => {
    const [pedidos, movimientos, turnos] = await Promise.all([
      q(supabase.from('pedidos').select('*, pedido_items(*)').eq('comercio_id', comercio.id).gte('created_at', desde).order('created_at')),
      q(supabase.from('movimientos_fiado').select('tipo, monto, metodo_abono, created_at, cuentas_fiado!inner(comercio_id)').eq('cuentas_fiado.comercio_id', comercio.id).gte('created_at', desde)),
      q(supabase.from('citas').select('servicio_nombre, precio, estado').eq('comercio_id', comercio.id).gte('fecha', hoyLocal(periodo === 'hoy' ? 0 : -6)).lte('fecha', hoyLocal(0))),
    ])
    return { pedidos, movimientos, turnos }
  }, [comercio.id, desde], { tablas: [{ tabla: 'pedidos', filtro: `comercio_id=eq.${comercio.id}` }, { tabla: 'citas', filtro: `comercio_id=eq.${comercio.id}` }, { tabla: 'movimientos_fiado' }] })

  const s = useMemo(() => {
    const todos = datos.data?.pedidos ?? []
    const movs = datos.data?.movimientos ?? []
    const ent = todos.filter((p) => p.estado === 'entregado')
    const hechos = (datos.data?.turnos ?? []).filter((t) => t.estado === 'completada')
    const ventaTurnos = hechos.reduce((a, t) => a + Number(t.precio ?? 0), 0)
    const sum = (arr, k) => arr.reduce((a, p) => a + Number(p[k] ?? 0), 0)
    const ef = ent.filter((p) => p.metodo_pago === 'efectivo')
    const tr = ent.filter((p) => p.metodo_pago === 'transferencia')
    // Liquidación con repartidores de la Red:
    // efectivo → el repartidor cobró el total y te debe (subtotal - subsidio);
    // transferencia → el dinero llegó a vos y le debés la tarifa completa.
    const red = ent.filter((p) => p.quien_reparte === 'repartidor_red')
    const repATi = red.filter((p) => p.metodo_pago === 'efectivo').reduce((a, p) => a + Number(p.subtotal) - Number(p.subsidio_envio_comercio), 0)
    // transferencia o fiado → el cliente no le pagó al repartidor: vos le liquidás la tarifa
    const tiARep = red.filter((p) => p.metodo_pago !== 'efectivo').reduce((a, p) => a + envioLiquidable(p), 0)
    const sumaMov = (tipos, metodo) => movs.filter((m) => tipos.includes(m.tipo) && (!metodo || m.metodo_abono === metodo)).reduce((a, m) => a + Number(m.monto), 0)
    const horas = Array(24).fill(0)
    for (const p of todos.filter((x) => x.estado !== 'cancelado')) horas[horaLocal(p.created_at)] += 1
    const max = Math.max(...horas)
    const prods = {}
    for (const p of ent) for (const i of p.pedido_items ?? []) { prods[i.nombre] ??= { n: i.nombre, c: 0, m: 0 }; prods[i.nombre].c += i.cantidad; prods[i.nombre].m += Number(i.subtotal) }
    for (const t of hechos) { prods[t.servicio_nombre] ??= { n: t.servicio_nombre, c: 0, m: 0 }; prods[t.servicio_nombre].c += 1; prods[t.servicio_nombre].m += Number(t.precio ?? 0) }
    return {
      turnos: hechos.length, ventaTurnos, total: sum(ent, 'subtotal') + ventaTurnos, pedidos: ent.length, cancelados: todos.filter((p) => p.estado === 'cancelado').length, abiertos: todos.filter((p) => !['entregado', 'cancelado'].includes(p.estado)).length,
      efectivo: sum(ef, 'total'), transferencia: sum(tr, 'total'), subsidios: sum(ent, 'subsidio_envio_comercio'),
      // Fiado: ventas = cargos (app + presenciales) menos anulaciones; abonos = dinero que entró de la calle
      ventasFiado: sumaMov(['cargo_pedido', 'cargo_manual']) - sumaMov(['anulacion']),
      abonos: sumaMov(['abono']), abonosEf: sumaMov(['abono'], 'efectivo'), abonosTr: sumaMov(['abono'], 'transferencia'),
      neto: repATi - tiARep, horas, max, pico: max ? horas.indexOf(max) : null,
      top: Object.values(prods).sort((a, b) => b.c - a.c).slice(0, 5),
    }
  }, [datos.data])

  if (datos.cargando && !datos.data) return <Cargando />
  return (
    <div className="space-y-3">
      <Segmentado valor={periodo} onChange={setPeriodo} opciones={[{ id: 'hoy', nombre: 'Hoy' }, { id: 'semana', nombre: 'Últimos 7 días' }]} />
      <ErrorCaja error={datos.error} onReintentar={datos.recargar} />
      <div className="grid grid-cols-2 gap-2">
        <Kpi icono={TrendingUp} etiqueta="Total vendido" valor={usd(s.total)} nota={`${s.pedidos} entregados · ${s.abiertos} en curso · ${s.cancelados} cancelados${s.turnos ? ` · ${s.turnos} turnos (${usd(s.ventaTurnos)})` : ''}`} tono="bg-vecinal-50" />
        <Kpi icono={Clock} etiqueta="Hora pico" valor={s.pico != null ? rango(s.pico).split(' - ')[0] : '—'} nota={s.pico != null ? rango(s.pico) : 'Sin pedidos'} />
      </div>
      <h3 className="pt-1 text-xs font-bold uppercase tracking-wide text-stone-500">Dinero vs fiado</h3>
      <div className="grid grid-cols-2 gap-2">
        <Kpi icono={Wallet} etiqueta="Ingresos recibidos" valor={usd(s.efectivo + s.transferencia + s.ventaTurnos)} nota={`Pedidos entregados sin fiado${s.turnos ? ' y turnos completados' : ''}`} tono="bg-vecinal-50" />
        <Kpi icono={BookOpen} etiqueta="Ventas al fiado" valor={usd(s.ventasFiado)} nota="Cargado a libretas (app + tienda)" tono="bg-amber-50" />
        <Kpi icono={HandCoins} etiqueta={periodo === 'hoy' ? 'Abonos cobrados hoy' : 'Abonos cobrados (7 días)'} valor={usd(s.abonos)} nota={`Efectivo ${usd(s.abonosEf)} · Transf. ${usd(s.abonosTr)}`} />
        <Kpi icono={Banknote} etiqueta="Cobrado en efectivo" valor={usd(s.efectivo)} nota={`Transferencia ${usd(s.transferencia)}`} />
      </div>
      <h3 className="pt-1 text-xs font-bold uppercase tracking-wide text-stone-500">Envíos</h3>
      <div className="grid grid-cols-2 gap-2">
        <Kpi icono={Gift} etiqueta="Subsidios de envío" valor={usd(s.subsidios)} nota="Envíos gratis que asumiste" tono="bg-fuchsia-50" />
        <Kpi icono={Bike} etiqueta={s.neto >= 0 ? 'Repartidores te entregan' : 'Debés a repartidores'} valor={usd(Math.abs(s.neto))} nota="Neto a liquidar con la Red" tono="bg-violet-50" />
      </div>
      <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <p className="text-sm font-bold">Horas pico de demanda</p>
        <div className="mt-3 flex h-24 items-end gap-[3px]">
          {s.horas.slice(5, 23).map((n, k) => (
            <div key={k} className="flex h-full flex-1 flex-col justify-end" title={`${rango(k + 5)}: ${n}`}>
              <div className={cx('w-full rounded-t', n === s.max && n > 0 ? 'bg-comal-500' : 'bg-vecinal-300')} style={{ height: `${s.max ? Math.max((n / s.max) * 100, n ? 6 : 2) : 2}%` }} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-stone-400"><span>5 AM</span><span>11 AM</span><span>5 PM</span><span>10 PM</span></div>
      </div>
      <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <p className="text-sm font-bold">Lo más pedido</p>
        {s.top.length === 0 ? <p className="mt-2 text-sm text-stone-500">Aún sin ventas entregadas en este período.</p> : (
          <ol className="mt-2 space-y-2">{s.top.map((p, i) => (
            <li key={p.n} className="flex items-center gap-3 text-sm"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-vecinal-100 text-xs font-bold text-vecinal-800">{i + 1}</span><span className="flex-1">{p.n}</span><span className="text-xs text-stone-500"><b className="text-stone-800">{p.c}</b> u. · {usd(p.m)}</span></li>
          ))}</ol>
        )}
      </div>
    </div>
  )
}

function Compras({ comercio }) {
  const { avisar, coloniaPorId } = useApp()
  const [insumo, setInsumo] = useState('')
  const [unidad, setUnidad] = useState('')
  const [cantidad, setCantidad] = useState('')
  const [alcance, setAlcance] = useState('zona')
  const grupo = coloniaPorId[comercio.colonia_id]?.grupo
  const mias = useConsulta(() => q(supabase.from('compras_consolidadas').select('*').eq('comercio_id', comercio.id).eq('estado', 'pendiente').order('created_at', { ascending: false })), [comercio.id])
  const demanda = useConsulta(() => rpc('demanda_consolidada'), [], { tablas: [{ tabla: 'compras_consolidadas' }] })

  const tabla = useMemo(() => {
    const m = {}
    for (const r of demanda.data ?? []) {
      if (alcance === 'zona' && r.grupo !== grupo) continue
      const k = `${r.insumo}|${r.unidad}`
      m[k] ??= { insumo: r.insumo, unidad: r.unidad, total: 0, tiendas: 0 }
      m[k].total += Number(r.total); m[k].tiendas += Number(r.tiendas)
    }
    return Object.values(m).sort((a, b) => b.total - a.total)
  }, [demanda.data, alcance, grupo])

  const elegir = (v) => { setInsumo(v); const f = INSUMOS_FRECUENTES.find((x) => x.insumo === v); if (f) setUnidad(f.unidad) }
  const anotar = async (e) => {
    e.preventDefault()
    const n = parseInt(cantidad, 10)
    if (!insumo.trim() || !unidad.trim() || !(n > 0)) return
    try {
      await q(supabase.from('compras_consolidadas').insert({ comercio_id: comercio.id, colonia_id: comercio.colonia_id, insumo: insumo.trim(), unidad: unidad.trim().toLowerCase(), cantidad: n }))
      setInsumo(''); setUnidad(''); setCantidad('')
      avisar('Anotado en la compra en bloque'); mias.recargar(); demanda.recargar()
    } catch (err) { avisar(err.message, 'error') }
  }
  const quitar = async (id) => { try { await q(supabase.from('compras_consolidadas').delete().eq('id', id)); mias.recargar(); demanda.recargar() } catch (e) { avisar(e.message, 'error') } }

  return (
    <div className="space-y-3">
      <form onSubmit={anotar} className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <div><p className="text-[11px] font-bold uppercase tracking-wide text-vecinal-700">Reabastecimiento</p><p className="text-sm font-bold">¿Qué necesitás reponer esta semana?</p><p className="text-xs text-stone-500">Se suma con todas las tiendas del vecindario para negociar precio mayorista.</p></div>
        <Campo etiqueta="Insumo"><input className={inputClase} list="insumos" value={insumo} onChange={(e) => elegir(e.target.value)} maxLength={80} placeholder="Ej. Leche (caja 12 L)" /><datalist id="insumos">{INSUMOS_FRECUENTES.map((i) => <option key={i.insumo} value={i.insumo} />)}</datalist></Campo>
        <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
          <Campo etiqueta="Cantidad"><input className={inputClase} type="number" min="1" inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value)} /></Campo>
          <Campo etiqueta="Unidad"><input className={inputClase} value={unidad} onChange={(e) => setUnidad(e.target.value)} maxLength={20} placeholder="cajas" /></Campo>
          <Boton type="submit" className="h-[46px]"><Plus className="h-4 w-4" /> Anotar</Boton>
        </div>
        {mias.data?.length > 0 && (
          <ul className="space-y-1 border-t border-stone-100 pt-2">
            {mias.data.map((c) => <li key={c.id} className="flex items-center gap-2 text-sm"><span className="flex-1">{c.cantidad} {c.unidad} · {c.insumo}</span><button type="button" onClick={() => quitar(c.id)} className="rounded-lg p-2 text-red-600" aria-label="Quitar"><Trash2 className="h-4 w-4" /></button></li>)}
          </ul>
        )}
      </form>
      <div className="rounded-2xl bg-white ring-1 ring-stone-200">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 p-4">
          <div><p className="text-sm font-bold">Demanda agrupada</p><p className="text-xs text-stone-500">Suma de todas las tiendas, en vivo</p></div>
          <Segmentado valor={alcance} onChange={setAlcance} opciones={[{ id: 'zona', nombre: 'Mi zona' }, { id: 'red', nombre: 'Toda la Red' }]} />
        </div>
        <ErrorCaja error={demanda.error} onReintentar={demanda.recargar} />
        {demanda.cargando && !demanda.data ? <Cargando /> : tabla.length === 0 ? <div className="p-4"><Vacio icono={ShoppingCart} titulo="Sin pedidos de insumos todavía" /></div> : (
          <ul className="divide-y divide-stone-100">
            {tabla.map((r) => (
              <li key={`${r.insumo}|${r.unidad}`} className="flex items-center gap-3 px-4 py-2.5">
                <span className="flex-1 text-sm font-medium capitalize text-stone-800">{r.insumo}</span>
                <span className="flex items-center gap-1 text-xs text-stone-500"><Users className="h-3.5 w-3.5" />{r.tiendas}</span>
                <span className="w-28 text-right font-black text-stone-900">{r.total} <span className="text-xs font-normal text-stone-500">{r.unidad}</span></span>
              </li>
            ))}
          </ul>
        )}
        <p className="p-4 pt-2 text-xs text-stone-500">El coordinador consolida esta lista y la negocia con proveedores mayoristas.</p>
      </div>
    </div>
  )
}

export default function Numeros({ comercio }) {
  const [vista, setVista] = useState('stats')
  return (
    <div className="space-y-3">
      <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'stats', nombre: 'Estadísticas' }, { id: 'compras', nombre: 'Compras en bloque' }]} />
      {vista === 'stats' ? <Estadisticas comercio={comercio} /> : <Compras comercio={comercio} />}
    </div>
  )
}
