/**
 * Panel de Coordinador: aprobaciones (comercios, repartidores, ambulantes,
 * proveedores y anunciantes con su interruptor),
 * monitoreo de pedidos activos y exportación de compras en bloque.
 */
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Store, Users, Route, ClipboardList, ShoppingCart, Check, Pause, Play, Copy, Download, Bike, Truck, Megaphone, X, Power, IdCard, ClipboardList as Censar, LifeBuoy, ShieldCheck, HandCoins } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { todas, supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { usd, haceCuanto, hora, hoyLocal, fechaHora, normalizar, DIAS_CORTOS } from '../lib/formato.js'
import { LogoNegocio, NombreRubro } from '../components/Negocio.jsx'
import DatosDemo, { AvisoDemo } from './DatosDemo.jsx'
import Reportes from './Reportes.jsx'
import Contenido from './Contenido.jsx'
import Resenas from './Resenas.jsx'
import Anticipos from './Anticipos.jsx'
import Inteligencia, { FichaNegocio } from './Inteligencia.jsx'
import { Star } from 'lucide-react'
import { FlaskConical, BarChart3 } from 'lucide-react'
import { ESTADO_PEDIDO, CATEGORIAS_PROVEEDOR, TIPOS_AVISO, ESTADO_AVISO, diasTexto } from '../lib/negocio.js'
import { useConfigRed } from '../hooks/useConfigRed.js'
import { Identidad, Censo, useEstadosDui, ChipDui } from './IdentidadCenso.jsx'
import { copiarTexto } from '../lib/alertas.js'
import { Boton, Cargando, ErrorCaja, Vacio, Segmentado, Interruptor, InsigniaDemo, inputClase, cx } from '../components/ui.jsx'

const ESTADOS_APROB = { pendiente: 'bg-amber-100 text-amber-900', activo: 'bg-vecinal-100 text-vecinal-800', pausado: 'bg-stone-200 text-stone-600' }

function Comercios() {
  const { coloniaPorId, avisar } = useApp()
  const dui = useEstadosDui()
  const [elegido, setFiltro] = useState(null)
  const [buscar, setBuscar] = useState('')
  const [ficha, setFicha] = useState(null)
  const lista = useConsulta(() => todas(() => supabase.from('comercios').select('*, comercios_privado(telefono)').order('created_at', { ascending: false }).order('id')), [], { tablas: [{ tabla: 'comercios' }] })
  const cambiar = async (c, estado) => { try { await rpc('admin_estado_comercio', { p_comercio: c.id, p_estado: estado }); avisar(`${c.nombre}: ${estado}`); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  const cuantos = (e) => (lista.data ?? []).filter((c) => c.estado_aprobacion === e).length
  // Sin nada por aprobar se abre en los activos, no en una lista vacía
  const filtro = elegido ?? (cuantos('pendiente') ? 'pendiente' : 'activo')
  const items = (lista.data ?? []).filter((c) => c.estado_aprobacion === filtro && normalizar(c.nombre).includes(normalizar(buscar.trim())))
  return (
    <div className="space-y-3">
      <Segmentado valor={filtro} onChange={setFiltro} opciones={['pendiente', 'activo', 'pausado'].map((e) => ({ id: e, nombre: e[0].toUpperCase() + e.slice(1), cuenta: cuantos(e) }))} />
      <input className={inputClase} placeholder="Buscar negocio" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.cargando && !lista.data ? <Cargando /> : items.length === 0 ? <Vacio icono={Store} titulo="Nada por aquí" /> : items.map((c) => (
        <article key={c.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <div className="flex items-start gap-3">
            <LogoNegocio comercio={c} tono="piedra" />
            <div className="min-w-0 flex-1">
              <p className="font-bold">{c.nombre} <InsigniaDemo visible={c.es_demo} className="align-middle" /></p>
              <p className="text-xs text-stone-500"><NombreRubro comercio={c} /> · {coloniaPorId[c.colonia_id]?.nombre} · {c.pasaje}{c.casa ? ` #${c.casa}` : ''}</p>
              <p className="text-xs text-stone-500">Tel. {[c.comercios_privado].flat()[0]?.telefono || '—'} · registrado {haceCuanto(c.created_at)}</p>
              {c.requiere_verificacion && <div className="mt-1"><ChipDui estado={dui[c.owner_id]} /></div>}
              {c.descripcion && <p className="mt-1 text-sm text-stone-600">{c.descripcion}</p>}
            </div>
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADOS_APROB[c.estado_aprobacion])}>{c.estado_aprobacion}</span>
          </div>
          <div className="mt-3 flex gap-2">
            {c.estado_aprobacion !== 'activo' && <Boton className="flex-1" onClick={() => cambiar(c, 'activo')}><Check className="h-4 w-4" /> Aprobar</Boton>}
            {c.estado_aprobacion === 'activo' && <Boton variante="contorno" className="flex-1" onClick={() => cambiar(c, 'pausado')}><Pause className="h-4 w-4" /> Pausar</Boton>}
            <Boton variante="suave" className="flex-1" onClick={() => setFicha(c.id)}><BarChart3 className="h-4 w-4" /> Operación</Boton>
          </div>
        </article>
      ))}
      {ficha && <FichaNegocio id={ficha} onCerrar={() => setFicha(null)} />}
    </div>
  )
}

function Personas() {
  const { sesion, avisar } = useApp()
  const dui = useEstadosDui()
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
          <div className="mt-1"><ChipDui estado={dui[p.id]} /></div>
          {p.solicitud_rol && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-amber-900"><Bike className="h-4 w-4" /> Pide ser repartidor</p>}
          {p.id !== sesion.user.id && (
            <div className="mt-3 flex flex-wrap gap-2">
              {p.solicitud_rol === 'repartidor' && <Boton tamano="sm" onClick={() => cambiar(p, 'repartidor')}><Check className="h-4 w-4" /> Aprobar repartidor</Boton>}
              <select className="rounded-lg border border-stone-300 px-2 py-1.5 text-sm" value={p.rol} onChange={(e) => cambiar(p, e.target.value)} aria-label="Rol">
                {['cliente', 'comercio', 'repartidor', 'censista', 'admin'].map((r) => <option key={r} value={r}>{r}</option>)}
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
      {lista.cargando && !lista.data ? <Cargando /> : lista.data?.length === 0 ? <Vacio icono={Route} titulo="Sin vendedores ambulantes registrados" /> : lista.data.map((r) => (
        <article key={r.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <div className="flex items-start justify-between gap-2">
            <div><p className="font-bold">{r.nombre} · {r.oficio}</p><p className="text-xs text-stone-500">{r.colonias.map((c) => coloniaPorId[c]?.corto).join(', ')} · {r.hora_inicio.slice(0, 5)}-{r.hora_fin.slice(0, 5)}</p></div>
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADOS_APROB[r.estado_aprobacion])}>{r.estado_aprobacion}</span>
          </div>
          {r.proveedor_id ? (
            <p className="mt-2 rounded-xl bg-sky-50 p-2.5 text-xs text-sky-900 ring-1 ring-sky-200">Es la <b>venta a las casas de un proveedor</b>. Se aprueba o pausa junto con el proveedor (pestaña Proveedores); no necesita aval porque verificó su DUI.</p>
          ) : (
          <label className="mt-2 block text-xs font-semibold text-stone-600">Avalado por (verificá con quien lo avala)
            <input className={cx(inputClase, 'mt-1 text-sm')} defaultValue={r.avalado_por} onChange={(e) => setAval((a) => ({ ...a, [r.id]: e.target.value }))} />
          </label>
          )}
          {!r.proveedor_id && <div className="mt-3 flex gap-2">
            {r.estado_aprobacion !== 'activo' && <Boton className="flex-1" onClick={() => cambiar(r, 'activo')}><Check className="h-4 w-4" /> Aprobar</Boton>}
            {r.estado_aprobacion === 'activo' && <Boton variante="contorno" className="flex-1" onClick={() => cambiar(r, 'pausado')}><Pause className="h-4 w-4" /> Pausar</Boton>}
          </div>}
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

function Proveedores() {
  const { coloniaPorId, avisar } = useApp()
  const dui = useEstadosDui()
  const [filtro, setFiltro] = useState('pendiente')
  const lista = useConsulta(() => q(supabase.from('proveedores').select('*').order('created_at', { ascending: false })), [], { tablas: [{ tabla: 'proveedores' }] })
  const cambiar = async (p, estado) => { try { await rpc('admin_estado_proveedor', { p_proveedor: p.id, p_estado: estado }); avisar(`${p.nombre}: ${estado}`); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  const items = (lista.data ?? []).filter((p) => p.estado_aprobacion === filtro)
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">Distribuidoras y marcas que le venden a las tiendas. Solo los comercios aprobados ven el directorio.</p>
      <Segmentado valor={filtro} onChange={setFiltro} opciones={['pendiente', 'activo', 'pausado'].map((e) => ({ id: e, nombre: e[0].toUpperCase() + e.slice(1), cuenta: e === 'pendiente' ? (lista.data ?? []).filter((x) => x.estado_aprobacion === e).length : 0 }))} />
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.cargando && !lista.data ? <Cargando /> : items.length === 0 ? <Vacio icono={Truck} titulo="Nada por aquí" /> : items.map((p) => (
        <article key={p.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <div className="flex items-start gap-3">
            {p.logo_url ? <img src={p.logo_url} alt="" className="h-12 w-12 rounded-xl object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-50 text-2xl">{CATEGORIAS_PROVEEDOR[p.categoria]?.emoji}</span>}
            <div className="min-w-0 flex-1">
              <p className="font-bold">{p.nombre}</p>
              <p className="text-xs text-stone-500">{CATEGORIAS_PROVEEDOR[p.categoria]?.nombre} · {p.contacto || 'sin contacto'} · Tel. {p.telefono}</p>
              <p className="text-xs text-stone-500">{p.colonias.map((c) => coloniaPorId[c]?.corto).join(', ')} · {diasTexto(p.dias_visita, DIAS_CORTOS)} · {haceCuanto(p.created_at)}</p>
              {p.productos && <p className="mt-1 text-sm text-stone-600">{p.productos}</p>}
              {p.requiere_verificacion && <div className="mt-1"><ChipDui estado={dui[p.owner_id]} /></div>}
            </div>
            <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADOS_APROB[p.estado_aprobacion])}>{p.estado_aprobacion}</span>
          </div>
          <div className="mt-3 flex gap-2">
            {p.estado_aprobacion !== 'activo' && <Boton className="flex-1" onClick={() => cambiar(p, 'activo')}><Check className="h-4 w-4" /> Aprobar</Boton>}
            {p.estado_aprobacion === 'activo' && <Boton variante="contorno" className="flex-1" onClick={() => cambiar(p, 'pausado')}><Pause className="h-4 w-4" /> Pausar</Boton>}
          </div>
        </article>
      ))}
    </div>
  )
}

function Anuncios() {
  const { coloniaPorId, avisar } = useApp()
  const { anunciantesActivos, cargando } = useConfigRed()
  const [motivo, setMotivo] = useState({})
  const anunciantes = useConsulta(() => q(supabase.from('anunciantes').select('*').order('created_at', { ascending: false })), [], { tablas: [{ tabla: 'anunciantes' }] })
  const avisos = useConsulta(() => q(supabase.from('avisos').select('*').gt('termina_at', new Date().toISOString()).order('inicia_at')), [], { tablas: [{ tabla: 'avisos' }] })
  const interruptor = async (v) => { try { await rpc('admin_config', { p_clave: 'anunciantes_activos', p_valor: v }); avisar(v ? 'Anunciantes activados' : 'Anunciantes en pausa') } catch (e) { avisar(e.message, 'error') } }
  const estadoAnunciante = async (a, estado) => { try { await rpc('admin_estado_anunciante', { p_anunciante: a.id, p_estado: estado }); anunciantes.recargar(); avisos.recargar() } catch (e) { avisar(e.message, 'error') } }
  const estadoAviso = async (a, estado) => { try { await rpc('admin_estado_aviso', { p_aviso: a.id, p_estado: estado, p_motivo: motivo[a.id] ?? null }); avisos.recargar() } catch (e) { avisar(e.message, 'error') } }
  const porRevisar = (avisos.data ?? []).filter((a) => a.estado === 'pendiente')
  const publicados = (avisos.data ?? []).filter((a) => a.estado === 'aprobado')
  const Aviso = ({ a }) => (
    <article className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><p className="text-[11px] font-bold uppercase text-fuchsia-700">{a.marca}</p><p className="font-bold">{TIPOS_AVISO[a.tipo]?.emoji} {a.titulo}</p></div>
        <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADO_AVISO[a.estado].clase)}>{ESTADO_AVISO[a.estado].texto}</span>
      </div>
      {a.texto && <p className="mt-1 text-sm text-stone-700">{a.texto}</p>}
      <p className="mt-1 text-xs text-stone-500">{fechaHora(a.inicia_at)} → {fechaHora(a.termina_at)} · {a.colonias.map((c) => coloniaPorId[c]?.corto).join(', ')}{a.lugar ? ` · ${a.lugar}` : ''}</p>
      {a.imagen_url && <img src={a.imagen_url} alt="" className="mt-2 h-24 rounded-xl object-cover" />}
      {a.estado === 'pendiente' ? (
        <>
          <input className={cx(inputClase, 'mt-3 text-sm')} placeholder="Motivo si lo rechazás (lo ve el anunciante)" maxLength={200} value={motivo[a.id] ?? ''} onChange={(e) => setMotivo((m) => ({ ...m, [a.id]: e.target.value }))} />
          <div className="mt-2 flex gap-2">
            <Boton className="flex-1" onClick={() => estadoAviso(a, 'aprobado')}><Check className="h-4 w-4" /> Publicar</Boton>
            <Boton variante="contorno" onClick={() => estadoAviso(a, 'rechazado')}><X className="h-4 w-4" /> Rechazar</Boton>
          </div>
        </>
      ) : a.estado === 'aprobado' && <Boton className="mt-3 w-full" variante="contorno" onClick={() => estadoAviso(a, 'pausado')}><Pause className="h-4 w-4" /> Quitar de la app</Boton>}
    </article>
  )
  return (
    <div className="space-y-3">
      <div className={cx('rounded-2xl p-4 ring-1', anunciantesActivos ? 'bg-fuchsia-700 text-white ring-fuchsia-700' : 'bg-white ring-stone-200')}>
        <Interruptor id="anunciantes" claro={anunciantesActivos} activo={anunciantesActivos} disabled={cargando} onChange={interruptor}
          etiqueta={<span className="flex items-center gap-1.5 text-base font-bold"><Power className="h-5 w-5" />{anunciantesActivos ? 'Anunciantes activos' : 'Anunciantes apagados'}</span>} />
        <p className={cx('mt-2 text-xs', anunciantesActivos ? 'text-fuchsia-100' : 'text-stone-500')}>
          {anunciantesActivos ? 'Los vecinos ven los avisos aprobados y cualquiera puede registrarse como anunciante desde Mi cuenta.'
            : 'Nadie ve avisos ni puede registrarse como anunciante. Lo ya creado se conserva para cuando lo actives.'}
        </p>
      </div>
      <ErrorCaja error={anunciantes.error || avisos.error} onReintentar={() => { anunciantes.recargar(); avisos.recargar() }} />
      <h2 className="pt-1 text-sm font-bold uppercase tracking-wide text-stone-500">Avisos por revisar ({porRevisar.length})</h2>
      {porRevisar.length === 0 ? <p className="text-sm text-stone-500">Nada pendiente.</p> : porRevisar.map((a) => <Aviso key={a.id} a={a} />)}
      <h2 className="pt-1 text-sm font-bold uppercase tracking-wide text-stone-500">Publicados y vigentes ({publicados.length})</h2>
      {publicados.length === 0 ? <p className="text-sm text-stone-500">Ninguno.</p> : publicados.map((a) => <Aviso key={a.id} a={a} />)}
      <h2 className="pt-1 text-sm font-bold uppercase tracking-wide text-stone-500">Anunciantes</h2>
      {anunciantes.cargando && !anunciantes.data ? <Cargando /> : (anunciantes.data ?? []).length === 0 ? <Vacio icono={Megaphone} titulo="Sin anunciantes registrados" /> : anunciantes.data.map((a) => (
        <article key={a.id} className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
          <div className="min-w-0 flex-1"><p className="font-bold">{a.marca}</p><p className="text-xs text-stone-500">{a.rubro || 'Sin rubro'} · {a.contacto || '—'} · Tel. {a.telefono}</p></div>
          <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADOS_APROB[a.estado_aprobacion])}>{a.estado_aprobacion}</span>
          {a.estado_aprobacion !== 'activo' ? <Boton tamano="sm" onClick={() => estadoAnunciante(a, 'activo')}><Check className="h-4 w-4" /> Aprobar</Boton>
            : <Boton tamano="sm" variante="contorno" onClick={() => estadoAnunciante(a, 'pausado')}><Pause className="h-4 w-4" /> Pausar</Boton>}
        </article>
      ))}
    </div>
  )
}

export default function AdminApp() {
  const [vista, setVista] = useState(() => ({ apeladas: 'resenas', contenido: 'contenido' })[new URLSearchParams(window.location.search).get('ver')] ?? 'comercios')
  const VISTAS = [
    { id: 'inteligencia', n: 'Inteligencia', i: BarChart3 }, { id: 'comercios', n: 'Comercios', i: Store }, { id: 'personas', n: 'Personas', i: Users }, { id: 'rutas', n: 'Ambulantes', i: Route },
    { id: 'identidad', n: 'Identidad', i: IdCard }, { id: 'censo', n: 'Censo', i: Censar },
    { id: 'proveedores', n: 'Proveedores', i: Truck }, { id: 'anuncios', n: 'Anuncios', i: Megaphone },
    { id: 'pedidos', n: 'Pedidos', i: ClipboardList }, { id: 'compras', n: 'Compras', i: ShoppingCart },
    { id: 'contenido', n: 'Contenido', i: ShieldCheck }, { id: 'reportes', n: 'Reportes', i: LifeBuoy }, { id: 'resenas', n: 'Reseñas', i: Star }, { id: 'anticipos', n: 'Anticipos', i: HandCoins }, { id: 'demo', n: 'Datos demo', i: FlaskConical },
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
        {vista === 'comercios' && <><AvisoDemo onVer={() => setVista('demo')} /><Comercios /></>}
        {vista === 'inteligencia' && <Inteligencia />}
        {vista === 'demo' && <DatosDemo />}
        {vista === 'reportes' && <Reportes />}
        {vista === 'contenido' && <Contenido />}
        {vista === 'resenas' && <Resenas />}
        {vista === 'anticipos' && <Anticipos />}
        {vista === 'personas' && <Personas />}
        {vista === 'rutas' && <Rutas />}
        {vista === 'pedidos' && <Pedidos />}
        {vista === 'compras' && <Compras />}
        {vista === 'proveedores' && <Proveedores />}
        {vista === 'identidad' && <Identidad />}
        {vista === 'censo' && <Censo />}
        {vista === 'anuncios' && <Anuncios />}
      </main>
    </div>
  )
}
