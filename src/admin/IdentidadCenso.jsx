/**
 * Panel de Coordinador: verificación de identidad (DUI con fotos) y censo de negocios
 * (registros por revisar, reclamos de dueños, avance y censistas).
 */
import { useEffect, useMemo, useState } from 'react'
import { ShieldCheck, Check, X, AlertTriangle, IdCard, Eye, ClipboardList, MapPin, UserPlus, Trash2, Store, KeyRound, Download } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, haceCuanto, enlaceMapa, direccionTexto } from '../lib/formato.js'
import { formatoDui } from '../lib/negocio.js'
import { LogoNegocio, NombreRubro } from '../components/Negocio.jsx'
import { Boton, Cargando, ErrorCaja, Vacio, Segmentado, inputClase, cx } from '../components/ui.jsx'

const MOTIVO = { comercio: 'Dueño de negocio', proveedor: 'Proveedor', repartidor: 'Repartidor', reclamo: 'Reclamo de negocio censado' }

/** perfil_id → 'aprobada' | 'pendiente' | 'rechazada' (la mejor que tenga). */
export function useEstadosDui() {
  const r = useConsulta(() => q(supabase.from('verificaciones_identidad').select('perfil_id, estado')), [], { tablas: [{ tabla: 'verificaciones_identidad' }] })
  return useMemo(() => {
    const m = {}
    const peso = { aprobada: 3, pendiente: 2, rechazada: 1 }
    for (const v of r.data ?? []) if ((peso[v.estado] ?? 0) > (peso[m[v.perfil_id]] ?? 0)) m[v.perfil_id] = v.estado
    return m
  }, [r.data])
}

export function ChipDui({ estado }) {
  const e = { aprobada: ['DUI verificado', 'bg-vecinal-100 text-vecinal-800'], pendiente: ['DUI por revisar', 'bg-amber-100 text-amber-900'], rechazada: ['DUI rechazado', 'bg-red-100 text-red-800'] }[estado] ?? ['Sin DUI', 'bg-stone-100 text-stone-500']
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold', e[1])}><IdCard className="h-3 w-3" />{e[0]}</span>
}

function Fotos({ v }) {
  const [urls, setUrls] = useState(null)
  const [error, setError] = useState(null)
  const ver = async () => {
    const rutas = [v.foto_frente, v.foto_reverso, v.selfie].filter(Boolean)
    const { data, error: e } = await supabase.storage.from('identidad').createSignedUrls(rutas, 120)
    if (e) setError(e.message); else setUrls(data.map((d) => d.signedUrl))
  }
  if (!v.foto_frente) return null
  if (!urls) return <Boton tamano="sm" variante="contorno" className="mt-2" onClick={ver}><Eye className="h-4 w-4" /> Ver fotos (enlaces de 2 minutos)</Boton>
  return (
    <div className="mt-2 grid grid-cols-3 gap-2">
      {urls.map((u, i) => <a key={u} href={u} target="_blank" rel="noreferrer" className="block"><img src={u} alt={['Frente', 'Reverso', 'Selfie'][i]} className="h-28 w-full rounded-xl object-cover ring-1 ring-stone-200" /><span className="text-[11px] text-stone-500">{['Frente', 'Reverso', 'Selfie'][i]}</span></a>)}
      {error && <p className="col-span-3 text-xs text-red-700">{error}</p>}
    </div>
  )
}

export function Identidad() {
  const [vista, setVista] = useState('revisar')
  return (
    <div className="space-y-3">
      <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'revisar', nombre: 'Por revisar' }, { id: 'archivo', nombre: 'Archivo' }]} />
      {vista === 'revisar' ? <IdentidadPorRevisar /> : <ArchivoIdentidad />}
    </div>
  )
}

/** Identidades conservadas: abrir un DUI o descargar un expediente queda registrado. */
function ArchivoIdentidad() {
  const { avisar } = useApp()
  const [abierta, setAbierta] = useState(null) // { id, dui, urls }
  const [nota, setNota] = useState({})
  const lista = useConsulta(() => rpc('admin_identidades'), [])
  const intentar = async (fn) => { try { await fn() } catch (e) { avisar(e.message, 'error') } }
  const ver = (a) => intentar(async () => {
    const r = await rpc('admin_identidad_abrir', { p_id: a.id })
    const urls = r.fotos.length ? (await supabase.storage.from('identidad').createSignedUrls(r.fotos, 120)).data ?? [] : []
    setAbierta({ id: a.id, dui: r.dui, urls: urls.map((u) => u.signedUrl).filter(Boolean) })
  })
  const reclamo = (a, abierto) => intentar(async () => { await rpc('admin_identidad_reclamo', { p_id: a.id, p_abierto: abierto, p_nota: nota[a.id] ?? null }); avisar(abierto ? 'Se conserva hasta resolver el reclamo' : 'Reclamo cerrado'); lista.recargar() })
  const expediente = (a) => intentar(async () => {
    const e = await rpc('admin_expediente', { p_id: a.id })
    const url = URL.createObjectURL(new Blob([JSON.stringify(e, null, 2)], { type: 'application/json' }))
    const l = document.createElement('a'); l.href = url; l.download = `expediente-${a.id.slice(0, 8)}.json`; l.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">Cada vez que abrís un DUI o descargás un expediente queda registrado. Entregalos solo a la autoridad.</p>
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.cargando && !lista.data ? <Cargando /> : (lista.data ?? []).length === 0 ? <Vacio icono={IdCard} titulo="Sin identidades archivadas" /> : lista.data.map((a) => (
        <article key={a.id} className={cx('space-y-2 rounded-2xl bg-white p-4 ring-1', a.reclamo ? 'ring-2 ring-red-400' : 'ring-stone-200')}>
          <div><p className="font-bold">{a.nombre}</p><p className="text-xs text-stone-500">DUI {a.mascara} · {a.resultado} {haceCuanto(a.creada)} · {a.fotos} imágenes{a.cerrada ? ' · cuenta cerrada' : ''}</p>{a.negocios.length > 0 && <p className="text-xs text-stone-500">{a.negocios.join(', ')}</p>}</div>
          {abierta?.id === a.id ? (
            <>
              <p className="font-mono text-sm font-bold">{abierta.dui ? formatoDui(abierta.dui) : 'Número completo no disponible: se verificó antes de esta política'}</p>
              <div className="grid grid-cols-3 gap-2">{abierta.urls.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="Imagen de identidad" className="h-28 w-full rounded-xl object-cover ring-1 ring-stone-200" /></a>)}</div>
            </>
          ) : <Boton tamano="sm" variante="contorno" onClick={() => ver(a)}><Eye className="h-4 w-4" /> Abrir identidad</Boton>}
          {a.reclamo ? (
            <>
              <p className="text-sm text-red-700"><b>Reclamo abierto:</b> {a.nota}</p>
              <div className="flex flex-wrap gap-2"><Boton tamano="sm" onClick={() => expediente(a)}><Download className="h-4 w-4" /> Descargar expediente</Boton><Boton tamano="sm" variante="contorno" onClick={() => reclamo(a, false)}>Cerrar reclamo</Boton></div>
            </>
          ) : (
            <div className="flex gap-2"><input className={cx(inputClase, 'text-sm')} placeholder="Motivo del reclamo o denuncia" maxLength={300} value={nota[a.id] ?? ''} onChange={(e) => setNota((n) => ({ ...n, [a.id]: e.target.value }))} /><Boton tamano="sm" variante="contorno" disabled={(nota[a.id] ?? '').trim().length < 5} onClick={() => reclamo(a, true)}>Conservar</Boton></div>
          )}
        </article>
      ))}
    </div>
  )
}

function IdentidadPorRevisar() {
  const { avisar } = useApp()
  const [motivo, setMotivo] = useState({})
  const pend = useConsulta(() => q(supabase.from('verificaciones_identidad').select('*, perfiles!verificaciones_identidad_perfil_id_fkey(nombre, telefono)').eq('estado', 'pendiente').neq('motivo', 'reclamo').order('created_at')), [],
    { tablas: [{ tabla: 'verificaciones_identidad' }] })
  const decidir = async (v, aprobar) => {
    try {
      const r = await rpc('admin_verificacion', { p_id: v.id, p_aprobar: aprobar, p_motivo: motivo[v.id] ?? null })
      const fotos = (r?.fotos ?? []).filter(Boolean)
      if (fotos.length) await supabase.storage.from('identidad').remove(fotos)
      avisar(aprobar ? 'Identidad aprobada' : 'Verificación rechazada')
      pend.recargar()
    } catch (e) { avisar(e.message, 'error') }
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">Compará el nombre y el número con las fotos, y que la cara de la selfie sea la del DUI. Al decidir pasan al archivo, con los plazos de la Política de Privacidad.</p>
      <ErrorCaja error={pend.error} onReintentar={pend.recargar} />
      {pend.cargando && !pend.data ? <Cargando /> : pend.data?.length === 0 ? <Vacio icono={ShieldCheck} titulo="No hay identidades por revisar" /> : pend.data.map((v) => (
        <article key={v.id} className={cx('rounded-2xl bg-white p-4 ring-1', v.alerta ? 'ring-2 ring-red-400' : 'ring-stone-200')}>
          <div className="flex items-start justify-between gap-2">
            <div><p className="font-bold">{v.nombre_completo}</p><p className="text-xs text-stone-500">{MOTIVO[v.motivo]} · cuenta “{v.perfiles?.nombre || 'sin nombre'}” · {haceCuanto(v.created_at)}</p></div>
            <span className="shrink-0 whitespace-nowrap rounded-lg bg-stone-900 px-2 py-1 font-mono text-sm font-bold tracking-wider text-white">{formatoDui(v.dui)}</span>
          </div>
          {v.alerta && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-red-700"><AlertTriangle className="h-4 w-4" />{v.alerta}</p>}
          <Fotos v={v} />
          <input className={cx(inputClase, 'mt-3 text-sm')} placeholder="Motivo si la rechazás (lo ve la persona)" maxLength={200} value={motivo[v.id] ?? ''} onChange={(e) => setMotivo((m) => ({ ...m, [v.id]: e.target.value }))} />
          <div className="mt-2 flex gap-2">
            <Boton className="flex-1" onClick={() => decidir(v, true)}><Check className="h-4 w-4" /> Aprobar</Boton>
            <Boton variante="contorno" onClick={() => decidir(v, false)}><X className="h-4 w-4" /> Rechazar</Boton>
          </div>
        </article>
      ))}
    </div>
  )
}

const SELECT_CENSO = '*, censista:perfiles!censo_registros_censado_por_fkey(nombre), comercios!inner(*, comercios_privado(telefono), productos_servicios(nombre, precio))'

function PorRevisar() {
  const { coloniaPorId, avisar } = useApp()
  const [motivo, setMotivo] = useState({})
  const lista = useConsulta(() => q(supabase.from('censo_registros').select(SELECT_CENSO).eq('comercios.estado_aprobacion', 'censo_revision').order('created_at')), [],
    { tablas: [{ tabla: 'censo_registros' }, { tabla: 'comercios' }] })
  const decidir = async (r, aprobar) => {
    try { await rpc('admin_censo_revisar', { p_comercio: r.comercio_id, p_aprobar: aprobar, p_motivo: motivo[r.comercio_id] ?? null }); avisar(aprobar ? 'Aprobado: queda esperando al dueño' : 'Rechazado'); lista.recargar() } catch (e) { avisar(e.message, 'error') }
  }
  const dist = (r) => {
    const c = r.comercios
    if (c.lat == null || r.censista_lat == null) return null
    return Math.round(Math.hypot((c.lng - r.censista_lng) * 111320 * Math.cos((c.lat * Math.PI) / 180), (c.lat - r.censista_lat) * 110540))
  }
  if (lista.cargando && !lista.data) return <Cargando />
  return (
    <div className="space-y-3">
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.data?.length === 0 && <Vacio icono={ClipboardList} titulo="No hay registros del censo por revisar" />}
      {lista.data?.map((r) => {
        const c = r.comercios
        const d = dist(r)
        return (
          <article key={r.comercio_id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
            <div className="flex gap-3">
              <LogoNegocio comercio={c} tamano="h-14 w-14" tono="ambar" />
              <div className="min-w-0 flex-1">
                <p className="font-bold">{c.nombre}</p>
                <p className="text-xs text-stone-500"><NombreRubro comercio={c} /> · {coloniaPorId[c.colonia_id]?.corto} · {direccionTexto(c)}</p>
                <p className="text-xs text-stone-500">Tel. {[c.comercios_privado].flat()[0]?.telefono || '—'} · {c.horario || 'sin horario'}{enlaceMapa(c) && <> · <a href={enlaceMapa(c)} target="_blank" rel="noreferrer" className="font-semibold text-sky-700 underline">ver en mapa</a></>}</p>
              </div>
            </div>
            {c.productos_servicios?.length > 0 && <p className="mt-2 text-sm text-stone-700">{c.productos_servicios.map((p) => `${p.nombre} ${usd(p.precio)}`).join(' · ')}</p>}
            <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl bg-stone-50 p-2.5 text-xs">
              <p><span className="text-stone-500">Dueño:</span> <b>{r.dueno_nombre}</b></p>
              <p><span className="text-stone-500">DUI:</span> <b>••••{r.dui_ultimos4}</b></p>
              <p><span className="text-stone-500">Censista:</span> {r.censista?.nombre ?? '—'}</p>
              <p><span className="text-stone-500">Vio DUI y permiso:</span> {r.dui_visto && r.consentimiento ? '✓' : '✗'}</p>
              <p className="col-span-2"><span className="text-stone-500">Censista estaba</span> {d == null ? 'sin GPS' : <b className={d > 80 ? 'text-red-700' : ''}>{d} m del negocio{d > 80 ? ' ⚠' : ''}</b>} · {haceCuanto(r.created_at)}</p>
              {r.notas && <p className="col-span-2"><span className="text-stone-500">Notas:</span> {r.notas}</p>}
            </div>
            <input className={cx(inputClase, 'mt-3 text-sm')} placeholder="Motivo si lo rechazás (lo ve el censista)" maxLength={200} value={motivo[r.comercio_id] ?? ''} onChange={(e) => setMotivo((m) => ({ ...m, [r.comercio_id]: e.target.value }))} />
            <div className="mt-2 flex gap-2">
              <Boton className="flex-1" onClick={() => decidir(r, true)}><Check className="h-4 w-4" /> Aprobar registro</Boton>
              <Boton variante="contorno" onClick={() => decidir(r, false)}><X className="h-4 w-4" /> Rechazar</Boton>
            </div>
          </article>
        )
      })}
    </div>
  )
}

function Reclamos() {
  const { coloniaPorId, avisar } = useApp()
  const [motivo, setMotivo] = useState({})
  const lista = useConsulta(async () => {
    const regs = await q(supabase.from('censo_registros').select(SELECT_CENSO).eq('comercios.estado_aprobacion', 'reclamo_revision').order('created_at'))
    if (!regs.length) return []
    const verifs = await q(supabase.from('verificaciones_identidad').select('*').eq('motivo', 'reclamo').eq('estado', 'pendiente').in('referencia_id', regs.map((r) => r.comercio_id)))
    let correos = {}
    try { correos = Object.fromEntries((await rpc('admin_perfiles')).map((p) => [p.id, p.email])) } catch { /* sin correos */ }
    return regs.map((r) => ({ ...r, verif: verifs.find((v) => v.referencia_id === r.comercio_id), correo: correos[r.comercios.owner_id] }))
  }, [], { tablas: [{ tabla: 'censo_registros' }, { tabla: 'comercios' }, { tabla: 'verificaciones_identidad' }] })
  const decidir = async (r, aprobar) => {
    try { await rpc('admin_reclamo', { p_comercio: r.comercio_id, p_aprobar: aprobar, p_motivo: motivo[r.comercio_id] ?? null }); avisar(aprobar ? '¡Negocio activo! Ya aparece en la app.' : 'Reclamo rechazado. El negocio vuelve a esperar a su dueño.'); lista.recargar() } catch (e) { avisar(e.message, 'error') }
  }
  if (lista.cargando && !lista.data) return <Cargando />
  return (
    <div className="space-y-3">
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.data?.length === 0 && <Vacio icono={KeyRound} titulo="No hay reclamos de dueños por verificar" />}
      {lista.data?.map((r) => {
        const v = r.verif
        const coincide4 = v?.dui && v.dui.slice(-4) === r.dui_ultimos4
        const norm = (t) => (t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter((w) => w.length > 2)
        const nombresComunes = norm(r.dueno_nombre).filter((w) => norm(v?.nombre_completo).includes(w)).length
        return (
          <article key={r.comercio_id} className={cx('rounded-2xl bg-white p-4 ring-1', v?.alerta ? 'ring-2 ring-red-400' : 'ring-stone-200')}>
            <p className="font-bold">{r.comercios.nombre}</p>
            <p className="text-xs text-stone-500">{coloniaPorId[r.comercios.colonia_id]?.corto} · {direccionTexto(r.comercios)} · censado por {r.censista?.nombre ?? '—'}</p>
            <table className="mt-3 w-full text-sm">
              <thead><tr className="text-left text-xs text-stone-500"><th className="pb-1 font-semibold" /><th className="pb-1 font-semibold">Censo (en persona)</th><th className="pb-1 font-semibold">Reclamo</th></tr></thead>
              <tbody>
                <tr className="border-t border-stone-100"><td className="py-1.5 text-xs text-stone-500">Nombre</td><td>{r.dueno_nombre}</td><td className={nombresComunes ? 'text-vecinal-800' : 'font-bold text-red-700'}>{v?.nombre_completo ?? '—'} {nombresComunes ? '✓' : '⚠'}</td></tr>
                <tr className="border-t border-stone-100"><td className="py-1.5 text-xs text-stone-500">DUI</td><td>••••{r.dui_ultimos4}</td><td className={coincide4 ? 'font-mono text-vecinal-800' : 'font-mono font-bold text-red-700'}>{formatoDui(v?.dui)} {coincide4 ? '✓' : '⚠'}</td></tr>
                <tr className="border-t border-stone-100"><td className="py-1.5 text-xs text-stone-500">Cuenta</td><td colSpan={2} className="text-xs">{r.correo ?? '—'}</td></tr>
              </tbody>
            </table>
            {v?.alerta && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-red-700"><AlertTriangle className="h-4 w-4" />{v.alerta}</p>}
            <input className={cx(inputClase, 'mt-3 text-sm')} placeholder="Motivo si lo rechazás" maxLength={200} value={motivo[r.comercio_id] ?? ''} onChange={(e) => setMotivo((m) => ({ ...m, [r.comercio_id]: e.target.value }))} />
            <div className="mt-2 flex gap-2">
              <Boton className="flex-1" onClick={() => decidir(r, true)}><Store className="h-4 w-4" /> Aprobar y activar</Boton>
              <Boton variante="contorno" onClick={() => decidir(r, false)}><X className="h-4 w-4" /> Rechazar</Boton>
            </div>
          </article>
        )
      })}
    </div>
  )
}

function Avance() {
  const { colonias } = useApp()
  const lista = useConsulta(() => q(supabase.from('censo_registros').select('censado_por, censista:perfiles!censo_registros_censado_por_fkey(nombre), comercios!inner(colonia_id, estado_aprobacion)')), [],
    { tablas: [{ tabla: 'censo_registros' }, { tabla: 'comercios' }] })
  const resumen = (clave) => {
    const m = {}
    for (const r of lista.data ?? []) {
      const k = clave(r)
      m[k] ??= { registrados: 0, aprobados: 0, reclamados: 0, activos: 0 }
      const e = r.comercios.estado_aprobacion
      m[k].registrados++
      if (!['censo_revision', 'rechazado'].includes(e)) m[k].aprobados++
      if (['reclamo_revision', 'activo', 'pausado'].includes(e)) m[k].reclamados++
      if (e === 'activo') m[k].activos++
    }
    return m
  }
  if (lista.cargando && !lista.data) return <Cargando />
  const porCensista = resumen((r) => r.censista?.nombre ?? 'Sin nombre')
  const porColonia = resumen((r) => r.comercios.colonia_id)
  const Tabla = ({ titulo, datos, nombre }) => (
    <section className="rounded-2xl bg-white ring-1 ring-stone-200">
      <p className="rounded-t-2xl bg-stone-900 px-4 py-2 text-sm font-bold text-white">{titulo}</p>
      {Object.keys(datos).length === 0 ? <p className="p-4 text-sm text-stone-500">Todavía no hay registros.</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-[11px] uppercase text-stone-500"><th className="px-4 py-2" /><th>Registr.</th><th>Aprob.</th><th>Reclam.</th><th className="pr-4">Activos</th></tr></thead>
          <tbody>{Object.entries(datos).map(([k, d]) => <tr key={k} className="border-t border-stone-100"><td className="px-4 py-2 font-semibold">{nombre(k)}</td><td>{d.registrados}</td><td>{d.aprobados}</td><td>{d.reclamados}</td><td className="pr-4 font-bold text-vecinal-700">{d.activos}</td></tr>)}</tbody>
        </table>
      )}
    </section>
  )
  return (
    <div className="space-y-3">
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      <Tabla titulo="Por censista" datos={porCensista} nombre={(k) => k} />
      <Tabla titulo="Por colonia" datos={porColonia} nombre={(k) => colonias.find((c) => c.id === k)?.corto ?? k} />
    </div>
  )
}

function Censistas() {
  const { colonias, avisar } = useApp()
  const [buscar, setBuscar] = useState('')
  const [editando, setEditando] = useState({})
  const actuales = useConsulta(() => q(supabase.from('perfiles').select('id, nombre, colonias_censo').eq('rol', 'censista').order('nombre')), [], { tablas: [{ tabla: 'perfiles' }] })
  const personas = useConsulta(() => rpc('admin_perfiles'), [])
  useEffect(() => { setEditando(Object.fromEntries((actuales.data ?? []).map((p) => [p.id, p.colonias_censo]))) }, [actuales.data])
  const guardar = async (id, cols) => { try { await rpc('admin_censista', { p_perfil: id, p_colonias: cols }); avisar(cols.length ? 'Censista guardado' : 'Ya no es censista'); actuales.recargar(); personas.recargar() } catch (e) { avisar(e.message, 'error') } }
  const candidatos = (personas.data ?? []).filter((p) => p.rol === 'cliente' && buscar.trim().length >= 2 && `${p.email} ${p.nombre}`.toLowerCase().includes(buscar.toLowerCase())).slice(0, 5)
  const Chips = ({ id }) => (
    <div className="mt-2 grid grid-cols-2 gap-1.5">
      {colonias.map((c) => { const sel = (editando[id] ?? []).includes(c.id); return <button key={c.id} type="button" onClick={() => setEditando((e) => ({ ...e, [id]: sel ? (e[id] ?? []).filter((x) => x !== c.id) : [...(e[id] ?? []), c.id] }))} className={cx('rounded-lg border-2 px-2 py-1.5 text-[11px] font-semibold', sel ? 'border-amber-500 bg-amber-50' : 'border-stone-200')}>{c.nombre}</button> })}
    </div>
  )
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">Los censistas solo pueden registrar negocios en sus vecindarios. No aprueban nada ni ven pedidos.</p>
      <ErrorCaja error={actuales.error} onReintentar={actuales.recargar} />
      {(actuales.data ?? []).map((p) => (
        <article key={p.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <div className="flex items-center justify-between gap-2"><p className="font-bold">{p.nombre || 'Sin nombre'}</p><button type="button" onClick={() => guardar(p.id, [])} className="flex items-center gap-1 text-xs font-semibold text-red-600"><Trash2 className="h-3.5 w-3.5" /> Quitar</button></div>
          <Chips id={p.id} />
          <Boton tamano="sm" className="mt-2" disabled={!(editando[p.id] ?? []).length} onClick={() => guardar(p.id, editando[p.id])}>Guardar vecindarios</Boton>
        </article>
      ))}
      <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <p className="flex items-center gap-1.5 font-bold"><UserPlus className="h-4 w-4" /> Agregar censista</p>
        <p className="text-xs text-stone-500">La persona primero crea su cuenta en la app. Buscala por correo o nombre.</p>
        <input className={cx(inputClase, 'mt-2')} placeholder="Correo o nombre" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        {candidatos.map((p) => (
          <div key={p.id} className="mt-3 rounded-xl bg-stone-50 p-3">
            <p className="text-sm font-semibold">{p.nombre || 'Sin nombre'} <span className="font-normal text-stone-500">· {p.email}</span></p>
            <Chips id={p.id} />
            <Boton tamano="sm" className="mt-2" disabled={!(editando[p.id] ?? []).length} onClick={() => { guardar(p.id, editando[p.id]); setBuscar('') }}><MapPin className="h-4 w-4" /> Hacer censista</Boton>
          </div>
        ))}
      </section>
    </div>
  )
}

export function Censo() {
  const [vista, setVista] = useState('revisar')
  return (
    <div className="space-y-3">
      <Segmentado className="w-full" valor={vista} onChange={setVista} opciones={[{ id: 'revisar', nombre: 'Por revisar' }, { id: 'reclamos', nombre: 'Reclamos' }, { id: 'avance', nombre: 'Avance' }, { id: 'censistas', nombre: 'Censistas' }]} />
      {vista === 'revisar' && <PorRevisar />}
      {vista === 'reclamos' && <Reclamos />}
      {vista === 'avance' && <Avance />}
      {vista === 'censistas' && <Censistas />}
    </div>
  )
}
