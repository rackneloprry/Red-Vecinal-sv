/**
 * Panel de Coordinador: aprobaciones (comercios, repartidores, ambulantes),
 * monitoreo de pedidos activos y exportación de compras en bloque.
 */
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Store, Users, Route, ClipboardList, ShoppingCart, Check, Pause, Play, Copy, Download, Bike } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { usd, haceCuanto, hora, hoyLocal } from '../lib/formato.js'
import { SUBCATEGORIAS, ESTADO_PEDIDO } from '../lib/negocio.js'
import { copiarTexto } from '../lib/alertas.js'
import { Boton, Cargando, ErrorCaja, Vacio, Segmentado, inputClase, cx } from '../components/ui.jsx'

const ESTADOS_APROB = { pendiente: 'bg-amber-100 text-amber-900', activo: 'bg-vecinal-100 text-vecinal-800', pausado: 'bg-stone-200 text-stone-600' }

function Comercios() {
  const { coloniaPorId, avisar } = useApp()
  const [filtro, setFiltro] = useState('pendiente')
  const lista = useConsulta(() => q(supabase.from('comercios').select('*').order('created_at', { ascending: false })), [], { tablas: [{ tabla: 'comercios' }] })
  const cambiar = async (c, estado) => { try { await rpc('admin_estado_comercio', { p_comercio: c.id, p_estado: estado }); avisar(`${c.nombre}: ${estado}`); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  const items = (lista.data ?? []).filter((c) => c.estado_aprobacion === filtro)
  return (
    <div className="space-y-3">
      <Segmentado valor={filtro} onChange={setFiltro} opciones={['pendiente', 'activo', 'pausado'].map((e) => ({ id: e, nombre: e[0].toUpperCase() + e.slice(1), cuenta: e === 'pendiente' ? (lista.data ?? []).filter((c) => c.estado_aprobacion === e).length : 0 }))} />
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.cargando && !lista.data ? <Cargando /> : items.length === 0 ? <Vacio icono={Store} titulo="Nada por aquí" /> : items.map((c) => (
        <article key={c.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <div className="flex items-start gap-3">
            {c.logo_url ? <img src={c.logo_url} alt="" className="h-12 w-12 rounded-xl object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-stone-100 text-2xl">{SUBCATEGORIAS[c.subcategoria]?.emoji}</span>}
            <div className="min-w-0 flex-1">
              <p className="font-bold">{c.nombre}</p>
              <p className="text-xs text-stone-500">{SUBCATEGORIAS[c.subcategoria]?.nombre} · {coloniaPorId[c.colonia_id]?.nombre} · {c.pasaje}{c.casa ? ` #${c.casa}` : ''}</p>
              <p className="text-xs text-stone-500">Tel. {c.telefono || '—'} · registrado {haceCuanto(c.created_at)}</p>
              {c.descripcion && <p className="mt-1 text-sm text-stone-600">{c.descripcion}</p>}
            </div>
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADOS_APROB[c.estado_aprobacion])}>{c.estado_aprobacion}</span>
          </div>
          <div className="mt-3 flex gap-2">
            {c.estado_aprobacion !== 'activo' && <Boton className="flex-1" onClick={() => cambiar(c, 'activo')}><Check className="h-4 w-4" /> Aprobar</Boton>}
            {c.estado_aprobacion === 'activo' && <Boton variante="contorno" className="flex-1" onClick={() => cambiar(c, 'pausado')}><Pause className="h-4 w-4" /> Pausar</Boton>}
          </div>
        </article>
      ))}
    </div>
  )
}

function Personas() {
  const { sesion, avisar } = useApp()
  const lista = useConsulta(() => rpc('admin_perfiles'), [], { tablas: [{ tabla: 'perfiles' }] })
  const [buscar, setBuscar] = useState('')
  const cambiar = async (p, rol, estado = 'activo') => { try { await rpc('admin_rol_perfil', { p_perfil: p.id, p_rol: rol, p_estado: estado }); avisar('Actualizado'); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  const items = (lista.data ?? []).filter((p) => !buscar || `${p.email} ${p.nombre}`.toLowerCase().includes(buscar.toLowerCase()))
  return (
    <div className="space-y-3">
      <input className={inputClase} placeholder="Buscar por correo o nombre" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.cargando && !lista.data ? <Cargando /> : items.map((p) => (
        <article key={p.id} className={cx('rounded-2xl bg-white p-4 ring-1', p.solicitud_rol ? 'ring-2 ring-amber-400' : 'ring-stone-200')}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="truncate font-bold">{p.nombre || 'Sin nombre'}</p><p className="truncate text-xs text-stone-500">{p.email}{p.telefono ? ` · ${p.telefono}` : ''}</p></div>
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold capitalize', p.estado === 'pausado' ? 'bg-stone-200' : 'bg-vecinal-100 text-vecinal-800')}>{p.rol}{p.estado === 'pausado' ? ' (pausado)' : ''}</span>
          </div>
          {p.solicitud_rol && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-amber-900"><Bike className="h-4 w-4" /> Pide ser repartidor</p>}
          {p.id !== sesion.user.id && (
            <div className="mt-3 flex flex-wrap gap-2">
              {p.solicitud_rol === 'repartidor' && <Boton tamano="sm" onClick={() => cambiar(p, 'repartidor')}><Check className="h-4 w-4" /> Aprobar repartidor</Boton>}
              <select className="rounded-lg border border-stone-300 px-2 py-1.5 text-sm" value={p.rol} onChange={(e) => cambiar(p, e.target.value)} aria-label="Rol">
                {['cliente', 'comercio', 'repartidor', 'admin'].map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
              {p.estado === 'activo' ? <Boton tamano="sm" variante="contorno" onClick={() => cambiar(p, p.rol, 'pausado')}><Pause className="h-4 w-4" /> Pausar</Boton>
                : <Boton tamano="sm" variante="contorno" onClick={() => cambiar(p, p.rol, 'activo')}><Play className="h-4 w-4" /> Reactivar</Boton>}
            </div>
          )}
        </article>
      ))}
    </div>
  )
}

function Rutas() {
  const { coloniaPorId, avisar } = useApp()
  const lista = useConsulta(() => q(supabase.from('rutas_ambulantes').select('*').order('created_at', { ascending: false })), [], { tablas: [{ tabla: 'rutas_ambulantes' }] })
  const [aval, setAval] = useState({})
  const cambiar = async (r, estado) => { try { await rpc('admin_estado_ruta', { p_ruta: r.id, p_estado: estado, p_avalado_por: aval[r.id] ?? null }); avisar('Actualizado'); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  return (
    <div className="space-y-3">
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.cargando && !lista.data ? <Cargando /> : lista.data?.length === 0 ? <Vacio icono={Route} titulo="Sin rutas registradas" /> : lista.data.map((r) => (
        <article key={r.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <div className="flex items-start justify-between gap-2">
            <div><p className="font-bold">{r.nombre} · {r.oficio}</p><p className="text-xs text-stone-500">{r.colonias.map((c) => coloniaPorId[c]?.corto).join(', ')} · {r.hora_inicio.slice(0, 5)}-{r.hora_fin.slice(0, 5)}</p></div>
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADOS_APROB[r.estado_aprobacion])}>{r.estado_aprobacion}</span>
          </div>
          <label className="mt-2 block text-xs font-semibold text-stone-600">Avalado por (verificá con quien lo avala)
            <input className={cx(inputClase, 'mt-1 text-sm')} defaultValue={r.avalado_por} onChange={(e) => setAval((a) => ({ ...a, [r.id]: e.target.value }))} />
          </label>
          <div className="mt-3 flex gap-2">
            {r.estado_aprobacion !== 'activo' && <Boton className="flex-1" onClick={() => cambiar(r, 'activo')}><Check className="h-4 w-4" /> Aprobar</Boton>}
            {r.estado_aprobacion === 'activo' && <Boton variante="contorno" className="flex-1" onClick={() => cambiar(r, 'pausado')}><Pause className="h-4 w-4" /> Pausar</Boton>}
          </div>
        </article>
      ))}
    </div>
  )
}

function Pedidos() {
  useReloj(30000)
  const { coloniaPorId } = useApp()
  const lista = useConsulta(() => q(supabase.from('pedidos').select('*, comercios(nombre)').not('estado', 'in', '(entregado,cancelado)').order('created_at')), [], { tablas: [{ tabla: 'pedidos' }] })
  const total = (lista.data ?? []).reduce((s, p) => s + Number(p.total), 0)
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200"><p className="text-xs text-stone-500">Pedidos activos</p><p className="text-2xl font-black">{lista.data?.length ?? '—'}</p></div>
        <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200"><p className="text-xs text-stone-500">En juego</p><p className="text-2xl font-black">{usd(total)}</p></div>
      </div>
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.cargando && !lista.data ? <Cargando /> : lista.data?.length === 0 ? <Vacio icono={ClipboardList} titulo="Sin pedidos activos" /> : (
        <ul className="divide-y divide-stone-100 rounded-2xl bg-white ring-1 ring-stone-200">
          {lista.data.map((p) => {
            const atrasado = p.eta_entrega_at && new Date(p.eta_entrega_at) < Date.now() - 10 * 60000
            const sinRep = p.quien_reparte === 'repartidor_red' && !p.repartidor_id && p.estado === 'listo'
            return (
              <li key={p.id} className={cx('px-4 py-3 text-sm', (atrasado || sinRep) && 'bg-red-50')}>
                <div className="flex justify-between gap-2"><b>{p.comercios?.nombre}</b><span className="text-xs font-bold">{ESTADO_PEDIDO[p.estado]}</span></div>
                <p className="text-xs text-stone-500">#{p.codigo_retiro} · {p.tipo_entrega === 'domicilio' ? `🛵 ${coloniaPorId[p.colonia_id]?.corto}, ${p.pasaje}` : '🏃 Retiro'} · {usd(p.total)} · {hora(p.created_at)}</p>
                {sinRep && <p className="text-xs font-bold text-red-700">Listo y sin repartidor asignado</p>}
                {atrasado && <p className="text-xs font-bold text-red-700">Pasó su hora estimada</p>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function Compras() {
  const { coloniaPorId, colonias, avisar } = useApp()
  const dem = useConsulta(() => rpc('demanda_consolidada'), [], { tablas: [{ tabla: 'compras_consolidadas' }] })
  const nombreGrupo = (g) => colonias.filter((c) => c.grupo === g).map((c) => c.nombre).join(' + ')
  const porZona = useMemo(() => {
    const z = {}
    for (const r of dem.data ?? []) {
      z[r.grupo] ??= { total: {}, colonias: {} }
      const k = `${r.insumo}|${r.unidad}`
      z[r.grupo].total[k] = (z[r.grupo].total[k] ?? 0) + Number(r.total)
      z[r.grupo].colonias[r.colonia_id] ??= []
      z[r.grupo].colonias[r.colonia_id].push(r)
    }
    return z
  }, [dem.data])

  const texto = () => {
    const l = [`PEDIDO CONSOLIDADO RED VECINAL — ${hoyLocal()}`, '']
    for (const [g, z] of Object.entries(porZona)) {
      l.push(`ZONA: ${nombreGrupo(g)}`)
      for (const [k, t] of Object.entries(z.total)) { const [ins, u] = k.split('|'); l.push(`  • ${ins}: ${t} ${u}`) }
      for (const [col, rs] of Object.entries(z.colonias)) l.push(`    ${coloniaPorId[col]?.nombre}: ${rs.map((r) => `${r.insumo} ${r.total} ${r.unidad} (${r.tiendas} tiendas)`).join('; ')}`)
      l.push('')
    }
    return l.join('\n')
  }
  const csv = () => {
    const filas = [['zona', 'colonia', 'insumo', 'unidad', 'total', 'tiendas'], ...(dem.data ?? []).map((r) => [nombreGrupo(r.grupo), coloniaPorId[r.colonia_id]?.nombre, r.insumo, r.unidad, r.total, r.tiendas])]
    const contenido = filas.map((f) => f.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([`\uFEFF${contenido}`], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = `compras-red-vecinal-${hoyLocal()}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const marcarEnviado = async () => {
    try { await q(supabase.from('compras_consolidadas').update({ estado: 'enviado' }).eq('estado', 'pendiente')); avisar('Lista marcada como enviada al proveedor'); dem.recargar() } catch (e) { avisar(e.message, 'error') }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Boton onClick={async () => avisar((await copiarTexto(texto())) ? 'Lista copiada' : 'No se pudo copiar', 'ok')}><Copy className="h-4 w-4" /> Copiar lista</Boton>
        <Boton variante="contorno" onClick={csv}><Download className="h-4 w-4" /> Exportar CSV</Boton>
      </div>
      <ErrorCaja error={dem.error} onReintentar={dem.recargar} />
      {dem.cargando && !dem.data ? <Cargando /> : Object.keys(porZona).length === 0 ? <Vacio icono={ShoppingCart} titulo="Sin pedidos de insumos pendientes" /> : Object.entries(porZona).map(([g, z]) => (
        <section key={g} className="rounded-2xl bg-white ring-1 ring-stone-200">
          <p className="rounded-t-2xl bg-vecinal-800 px-4 py-2 text-sm font-bold text-white">Total {nombreGrupo(g)}</p>
          <ul className="divide-y divide-stone-100">
            {Object.entries(z.total).sort((a, b) => b[1] - a[1]).map(([k, t]) => { const [ins, u] = k.split('|'); return <li key={k} className="flex justify-between px-4 py-2 text-sm"><span className="capitalize">{ins}</span><b>{t} {u}</b></li> })}
          </ul>
          <div className="space-y-1 border-t border-stone-100 px-4 py-2 text-xs text-stone-500">
            {Object.entries(z.colonias).map(([col, rs]) => <p key={col}><b>{coloniaPorId[col]?.nombre}:</b> {rs.map((r) => `${r.insumo} ${r.total} ${r.unidad}`).join(' · ')}</p>)}
          </div>
        </section>
      ))}
      {(dem.data ?? []).length > 0 && <Boton variante="suave" className="w-full" onClick={marcarEnviado}><Check className="h-4 w-4" /> Marcar lista como enviada al proveedor</Boton>}
    </div>
  )
}

export default function AdminApp() {
  const [vista, setVista] = useState('comercios')
  const VISTAS = [
    { id: 'comercios', n: 'Comercios', i: Store }, { id: 'personas', n: 'Personas', i: Users }, { id: 'rutas', n: 'Rutas', i: Route },
    { id: 'pedidos', n: 'Pedidos', i: ClipboardList }, { id: 'compras', n: 'Compras', i: ShoppingCart },
  ]
  return (
    <div className="mx-auto min-h-dvh max-w-2xl bg-stone-100">
      <header className="sticky top-0 z-30 bg-stone-900 pt-[env(safe-area-inset-top)] text-white">
        <div className="flex items-center gap-2 px-4 py-3">
          <Link to="/cuenta" className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></Link>
          <div><p className="text-[11px] uppercase tracking-wider text-stone-400">Coordinación</p><p className="font-bold">Panel de Coordinador</p></div>
        </div>
        <div className="no-scrollbar flex overflow-x-auto px-2">
          {VISTAS.map((v) => (
            <button key={v.id} type="button" onClick={() => setVista(v.id)} className={cx('flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-bold', vista === v.id ? 'border-maiz-400 text-white' : 'border-transparent text-stone-400')}>
              <v.i className="h-4 w-4" />{v.n}
            </button>
          ))}
        </div>
      </header>
      <main className="px-4 py-4 pb-12">
        {vista === 'comercios' && <Comercios />}
        {vista === 'personas' && <Personas />}
        {vista === 'rutas' && <Rutas />}
        {vista === 'pedidos' && <Pedidos />}
        {vista === 'compras' && <Compras />}
      </main>
    </div>
  )
}
