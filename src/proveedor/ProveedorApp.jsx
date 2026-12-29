/**
 * Modo Proveedor: solicitudes de tiendas (visita / cotización) en vivo,
 * demanda sumada de su zona (sin nombres de tiendas), ofertas por volumen y perfil.
 */
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Inbox, TrendingUp, Tag, Building2, Check, X, CheckCheck, Phone, MapPin, Plus, Pencil, Trash2, Truck } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, haceCuanto, DIAS_CORTOS, direccionTexto } from '../lib/formato.js'
import { CATEGORIAS_PROVEEDOR, ESTADO_SOLICITUD_PROVEEDOR, diasTexto } from '../lib/negocio.js'
import { Boton, Cargando, ErrorCaja, Vacio, Hoja, Campo, Interruptor, Confirmar, inputClase, cx } from '../components/ui.jsx'
import RegistrarProveedor from './RegistrarProveedor.jsx'
import { TarjetaVentaCasas } from './VentaCasas.jsx'

function Solicitudes({ proveedor }) {
  const { coloniaPorId, avisar } = useApp()
  const [respuesta, setRespuesta] = useState({})
  const lista = useConsulta(
    () => q(supabase.from('solicitudes_proveedor').select('*, comercios(nombre, telefono_contacto, colonia_id, pasaje, casa)').eq('proveedor_id', proveedor.id).order('created_at', { ascending: false }).limit(60)),
    [proveedor.id], { tablas: [{ tabla: 'solicitudes_proveedor', filtro: `proveedor_id=eq.${proveedor.id}` }] },
  )
  const responder = async (s, estado) => {
    try { await rpc('responder_solicitud_proveedor', { p_solicitud: s.id, p_estado: estado, p_respuesta: respuesta[s.id] ?? null }); lista.recargar() } catch (e) { avisar(e.message, 'error') }
  }
  if (lista.cargando && !lista.data) return <Cargando />
  const abiertas = (lista.data ?? []).filter((s) => ['pendiente', 'aceptada'].includes(s.estado))
  const cerradas = (lista.data ?? []).filter((s) => !['pendiente', 'aceptada'].includes(s.estado))
  const Tarjeta = ({ s }) => (
    <article className={cx('rounded-2xl bg-white p-4 ring-1', s.estado === 'pendiente' ? 'ring-2 ring-comal-500' : 'ring-stone-200')}>
      <span className={cx('inline-block rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADO_SOLICITUD_PROVEEDOR[s.estado].clase)}>{s.tipo === 'cotizacion' ? 'Cotización' : 'Visita'} · {ESTADO_SOLICITUD_PROVEEDOR[s.estado].texto}</span>
      <p className="mt-1 font-bold text-stone-900">{s.comercios?.nombre ?? 'Tienda'}</p>
      <p className="flex items-center gap-1 text-xs text-stone-500"><MapPin className="h-3 w-3 shrink-0" />{coloniaPorId[s.comercios?.colonia_id]?.corto} · {direccionTexto(s.comercios)} · {haceCuanto(s.created_at)}</p>
      <p className="mt-2 rounded-xl bg-stone-50 p-2.5 text-sm text-stone-800">“{s.mensaje}”</p>
      {s.respuesta && <p className="mt-1 text-xs text-stone-500">Tu respuesta: {s.respuesta}</p>}
      {s.comercios?.telefono_contacto && <a href={`tel:${s.comercios.telefono_contacto}`} className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-vecinal-700"><Phone className="h-4 w-4" />{s.comercios.telefono_contacto}</a>}
      {s.estado === 'pendiente' && (
        <>
          <input className={cx(inputClase, 'mt-3 text-sm')} placeholder="Respuesta (opcional): Paso el martes 9 am" maxLength={300} value={respuesta[s.id] ?? ''} onChange={(e) => setRespuesta((r) => ({ ...r, [s.id]: e.target.value }))} />
          <div className="mt-2 flex gap-2">
            <Boton className="flex-1" onClick={() => responder(s, 'aceptada')}><Check className="h-4 w-4" /> Aceptar</Boton>
            <Boton variante="contorno" onClick={() => responder(s, 'rechazada')}><X className="h-4 w-4" /> No puedo</Boton>
          </div>
        </>
      )}
      {s.estado === 'aceptada' && <Boton className="mt-3 w-full" variante="suave" onClick={() => responder(s, 'atendida')}><CheckCheck className="h-4 w-4" /> Marcar como atendida</Boton>}
    </article>
  )
  return (
    <div className="space-y-3">
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {abiertas.length === 0 ? <Vacio icono={Inbox} titulo="Sin solicitudes abiertas" texto="Cuando una tienda te pida visita o cotización, aparece aquí al instante." /> : abiertas.map((s) => <Tarjeta key={s.id} s={s} />)}
      {cerradas.length > 0 && <h2 className="pt-2 text-sm font-bold uppercase tracking-wide text-stone-500">Anteriores</h2>}
      {cerradas.map((s) => <Tarjeta key={s.id} s={s} />)}
    </div>
  )
}

function FormOferta({ proveedor, inicial, onCerrar, onListo }) {
  const { avisar } = useApp()
  const [f, setF] = useState({ insumo: inicial?.insumo ?? '', unidad: inicial?.unidad ?? '', precio: inicial?.precio ?? '', minimo: inicial?.minimo ?? 1, vigente_hasta: inicial?.vigente_hasta ?? '', nota: inicial?.nota ?? '' })
  const [guardando, setGuardando] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const valido = f.insumo.trim().length >= 2 && f.unidad.trim() && Number(f.precio) > 0 && Number(f.minimo) >= 1
  const guardar = async () => {
    setGuardando(true)
    const datos = { insumo: f.insumo.trim(), unidad: f.unidad.trim().toLowerCase(), precio: Number(f.precio), minimo: Number(f.minimo), vigente_hasta: f.vigente_hasta || null, nota: f.nota.trim() || null }
    try {
      if (inicial?.id) await q(supabase.from('ofertas_proveedor').update(datos).eq('id', inicial.id))
      else await q(supabase.from('ofertas_proveedor').insert({ ...datos, proveedor_id: proveedor.id }))
      avisar('Oferta guardada'); onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={inicial?.id ? 'Editar oferta' : 'Nueva oferta por volumen'}
      pie={<Boton tamano="lg" className="w-full" disabled={!valido} cargando={guardando} onClick={guardar}>Guardar oferta</Boton>}>
      <div className="space-y-3">
        <Campo etiqueta="Producto"><input className={inputClase} value={f.insumo} onChange={set('insumo')} maxLength={80} placeholder="Ej. Fardo de agua en bolsa" /></Campo>
        <div className="grid grid-cols-3 gap-2">
          <Campo etiqueta="Unidad"><input className={inputClase} value={f.unidad} onChange={set('unidad')} maxLength={30} placeholder="fardo" /></Campo>
          <Campo etiqueta="Precio c/u"><input className={inputClase} type="number" inputMode="decimal" min="0.01" step="0.01" value={f.precio} onChange={set('precio')} /></Campo>
          <Campo etiqueta="Mínimo"><input className={inputClase} type="number" inputMode="numeric" min="1" value={f.minimo} onChange={set('minimo')} /></Campo>
        </div>
        <Campo etiqueta="Válida hasta (opcional)"><input className={inputClase} type="date" value={f.vigente_hasta ?? ''} onChange={set('vigente_hasta')} /></Campo>
        <Campo etiqueta="Nota (opcional)"><input className={inputClase} value={f.nota} onChange={set('nota')} maxLength={200} placeholder="Precio si se juntan 3 tiendas o más" /></Campo>
      </div>
    </Hoja>
  )
}

function Demanda({ onOfertar }) {
  const { coloniaPorId } = useApp()
  const dem = useConsulta(() => rpc('demanda_para_proveedor'), [], { tablas: [{ tabla: 'compras_consolidadas' }] })
  const filas = useMemo(() => {
    const m = {}
    for (const r of dem.data ?? []) {
      const k = `${r.insumo}|${r.unidad}`
      m[k] ??= { insumo: r.insumo, unidad: r.unidad, total: 0, tiendas: 0, colonias: [] }
      m[k].total += Number(r.total); m[k].tiendas += Number(r.tiendas); m[k].colonias.push(coloniaPorId[r.colonia_id]?.corto)
    }
    return Object.values(m).sort((a, b) => b.total - a.total)
  }, [dem.data, coloniaPorId])
  return (
    <div className="space-y-3">
      <p className="rounded-2xl bg-sky-50 p-3 text-sm text-sky-900 ring-1 ring-sky-200">Lo que las tiendas de tu zona anotaron para comprar en grupo. No mostramos qué tienda pidió qué: hacé una oferta por volumen y todas la ven.</p>
      <ErrorCaja error={dem.error} onReintentar={dem.recargar} />
      {dem.cargando && !dem.data ? <Cargando /> : filas.length === 0 ? <Vacio icono={TrendingUp} titulo="Sin demanda anotada por ahora" texto="Se actualiza en vivo cuando las tiendas agregan insumos." /> : (
        <ul className="divide-y divide-stone-100 rounded-2xl bg-white ring-1 ring-stone-200">
          {filas.map((r) => (
            <li key={`${r.insumo}|${r.unidad}`} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-bold text-stone-900 first-letter:uppercase">{r.insumo}</p>
                <p className="text-xs text-stone-500">{r.tiendas} {r.tiendas === 1 ? 'tienda' : 'tiendas'} · {[...new Set(r.colonias)].join(', ')}</p>
              </div>
              <p className="text-right text-lg font-black">{r.total}<span className="block text-[11px] font-semibold text-stone-500">{r.unidad}</span></p>
              <Boton tamano="sm" variante="suave" onClick={() => onOfertar({ insumo: r.insumo, unidad: r.unidad, minimo: 1 })}><Tag className="h-4 w-4" /> Ofertar</Boton>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Ofertas({ proveedor, onEditar }) {
  const { avisar } = useApp()
  const [borrar, setBorrar] = useState(null)
  const lista = useConsulta(() => q(supabase.from('ofertas_proveedor').select('*').eq('proveedor_id', proveedor.id).order('created_at', { ascending: false })), [proveedor.id],
    { tablas: [{ tabla: 'ofertas_proveedor', filtro: `proveedor_id=eq.${proveedor.id}` }] })
  const cambiar = async (o, cambios) => { try { await q(supabase.from('ofertas_proveedor').update(cambios).eq('id', o.id)); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  return (
    <div className="space-y-3">
      <Boton className="w-full" onClick={() => onEditar({})}><Plus className="h-4 w-4" /> Nueva oferta</Boton>
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.cargando && !lista.data ? <Cargando /> : lista.data?.length === 0 ? <Vacio icono={Tag} titulo="Todavía no publicás ofertas" texto="Las tiendas aprobadas de tu zona las ven en su pestaña Surtir." /> : lista.data.map((o) => (
        <article key={o.id} className={cx('rounded-2xl bg-white p-4 ring-1 ring-stone-200', !o.activa && 'opacity-60')}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-bold first-letter:uppercase">{o.insumo}</p>
              <p className="text-sm text-stone-600"><b>{usd(o.precio)}</b> por {o.unidad} · mínimo {o.minimo}</p>
              {o.vigente_hasta && <p className="text-xs text-stone-500">Válida hasta {o.vigente_hasta}</p>}
              {o.nota && <p className="text-xs text-stone-500">{o.nota}</p>}
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={() => onEditar(o)} className="rounded-lg p-2 text-stone-500 hover:bg-stone-100" aria-label="Editar oferta"><Pencil className="h-4 w-4" /></button>
              <button type="button" onClick={() => setBorrar(o)} className="rounded-lg p-2 text-red-600 hover:bg-red-50" aria-label="Borrar oferta"><Trash2 className="h-4 w-4" /></button>
            </div>
          </div>
          <div className="mt-2"><Interruptor id={`of-${o.id}`} activo={o.activa} onChange={(v) => cambiar(o, { activa: v })} etiqueta={o.activa ? 'Visible para las tiendas' : 'Oculta'} /></div>
        </article>
      ))}
      <Confirmar abierta={Boolean(borrar)} titulo="¿Borrar oferta?" texto={`Se quita “${borrar?.insumo}” para todas las tiendas.`} textoOk="Borrar" peligro
        onCancelar={() => setBorrar(null)} onOk={async () => { try { await q(supabase.from('ofertas_proveedor').delete().eq('id', borrar.id)); setBorrar(null); lista.recargar() } catch (e) { avisar(e.message, 'error') } }} />
    </div>
  )
}

function Perfil({ proveedor, onEditar }) {
  const { coloniaPorId } = useApp()
  const cat = CATEGORIAS_PROVEEDOR[proveedor.categoria]
  const Fila = ({ e, v }) => (v ? <p className="text-sm"><span className="font-semibold text-stone-500">{e}: </span>{v}</p> : null)
  return (
    <div className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <div className="flex items-center gap-3">
        {proveedor.logo_url ? <img src={proveedor.logo_url} alt="" className="h-14 w-14 rounded-xl object-cover" /> : <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-sky-50 text-2xl">{cat?.emoji}</span>}
        <div><p className="text-lg font-extrabold">{proveedor.nombre}</p><p className="text-sm text-stone-500">{cat?.nombre}</p></div>
      </div>
      <Fila e="Contacto" v={[proveedor.contacto, proveedor.telefono].filter(Boolean).join(' · ')} />
      <Fila e="Productos" v={proveedor.productos} />
      <Fila e="Colonias" v={proveedor.colonias.map((c) => coloniaPorId[c]?.corto).join(', ')} />
      <Fila e="Días de visita" v={diasTexto(proveedor.dias_visita, DIAS_CORTOS)} />
      <Fila e="Pedido mínimo" v={proveedor.pedido_minimo} />
      <Fila e="Condiciones" v={proveedor.condiciones} />
      <Fila e="Descripción" v={proveedor.descripcion} />
      <Boton variante="contorno" className="w-full" onClick={onEditar}><Pencil className="h-4 w-4" /> Editar datos</Boton>
    </div>
  )
}

export default function ProveedorApp() {
  const { sesion } = useApp()
  const uid = sesion.user.id
  const [vista, setVista] = useState('solicitudes')
  const [oferta, setOferta] = useState(null)
  const [editar, setEditar] = useState(false)
  const mios = useConsulta(() => q(supabase.from('proveedores').select('*').eq('owner_id', uid).order('created_at')), [uid],
    { tablas: [{ tabla: 'proveedores', filtro: `owner_id=eq.${uid}` }] })
  const proveedor = (mios.data ?? []).find((p) => p.estado_aprobacion === 'activo')
  const pendientes = useConsulta(
    async () => (proveedor ? (await supabase.from('solicitudes_proveedor').select('id', { count: 'exact', head: true }).eq('proveedor_id', proveedor.id).eq('estado', 'pendiente')).count ?? 0 : 0),
    [proveedor?.id], { activo: Boolean(proveedor), tablas: proveedor ? [{ tabla: 'solicitudes_proveedor', filtro: `proveedor_id=eq.${proveedor.id}` }] : [] },
  )

  if (mios.cargando && !mios.data) return <Cargando className="min-h-dvh" />
  const VISTAS = [
    { id: 'solicitudes', n: 'Solicitudes', i: Inbox, badge: pendientes.data },
    { id: 'demanda', n: 'Demanda', i: TrendingUp },
    { id: 'ofertas', n: 'Ofertas', i: Tag },
    { id: 'perfil', n: 'Datos', i: Building2 },
  ]
  return (
    <div className="mx-auto min-h-dvh max-w-2xl bg-stone-100">
      <header className="sticky top-0 z-30 bg-sky-900 pt-[env(safe-area-inset-top)] text-white">
        <div className="flex items-center gap-2 px-4 py-3">
          <Link to="/cuenta" className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></Link>
          <div className="min-w-0"><p className="text-[11px] uppercase tracking-wider text-sky-200">Modo Proveedor</p><p className="truncate font-bold">{proveedor?.nombre ?? 'Proveedor'}</p></div>
        </div>
        {proveedor && (
          <div className="no-scrollbar flex overflow-x-auto px-2">
            {VISTAS.map((v) => (
              <button key={v.id} type="button" onClick={() => setVista(v.id)} className={cx('relative flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-bold', vista === v.id ? 'border-maiz-400 text-white' : 'border-transparent text-sky-200')}>
                <v.i className="h-4 w-4" />{v.n}
                {v.badge > 0 && <span className="rounded-full bg-comal-500 px-1.5 text-[10px] text-white">{v.badge}</span>}
              </button>
            ))}
          </div>
        )}
      </header>
      <main className="px-4 py-4 pb-12">
        <ErrorCaja error={mios.error} onReintentar={mios.recargar} />
        {!proveedor ? (
          <Vacio icono={Truck} titulo={mios.data?.length ? 'Tu registro está en revisión' : 'Todavía no sos proveedor de la Red'}
            texto={mios.data?.length ? (mios.data[0].estado_aprobacion === 'pausado' ? 'Tu perfil está pausado. Contactá al coordinador.' : 'Cuando el coordinador lo apruebe, esta pantalla se activa sola.') : 'Registrate desde Mi cuenta → “Vendo al por mayor a tiendas”.'} />
        ) : (
          <>
            {vista === 'solicitudes' && <><TarjetaVentaCasas proveedor={proveedor} /><Solicitudes proveedor={proveedor} /></>}
            {vista === 'demanda' && <Demanda onOfertar={(o) => setOferta(o)} />}
            {vista === 'ofertas' && <Ofertas proveedor={proveedor} onEditar={(o) => setOferta(o)} />}
            {vista === 'perfil' && <Perfil proveedor={proveedor} onEditar={() => setEditar(true)} />}
          </>
        )}
      </main>
      {oferta && <FormOferta proveedor={proveedor} inicial={oferta} onCerrar={() => setOferta(null)} onListo={() => { setOferta(null); setVista('ofertas') }} />}
      {editar && <RegistrarProveedor inicial={proveedor} onCerrar={() => setEditar(false)} onListo={() => { setEditar(false); mios.recargar() }} />}
    </div>
  )
}
