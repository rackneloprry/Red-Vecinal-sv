/**
 * Modo Censo: el censista registra negocios en persona, con el dueño enfrente.
 *  · Ubicación por GPS al abrir (estás frente al negocio) + dirección escrita.
 *  · Tipo de negocio, teléfono, horario y productos sugeridos con precio.
 *  · Últimos 4 dígitos del DUI del dueño (visto en persona) y su permiso: obligatorios.
 *  · Aviso de duplicados (mismo teléfono o a menos de 25 m).
 *  · Sin señal: el registro se guarda en el teléfono y se envía solo al volver la señal.
 * Nada se publica: el coordinador revisa, el dueño reclama con su código y recién ahí sale en la app.
 */
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ClipboardList, Plus, ListChecks, MapPinned, Check, X, AlertTriangle, WifiOff, Copy, Pencil, Store, Send } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { haceCuanto } from '../lib/formato.js'
import { miUbicacion } from '../lib/geo.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { copiarTexto } from '../lib/alertas.js'
import { PRODUCTOS_SUGERIDOS, HORARIOS_RAPIDOS, ESTADO_CENSO } from '../lib/negocio.js'
import SelectorRubro from '../components/SelectorRubro.jsx'
import { Boton, Campo, Cargando, ErrorCaja, Vacio, Hoja, SubirFoto, inputClase, cx } from '../components/ui.jsx'
import AvisoBorrador from '../components/AvisoBorrador.jsx'
import { useBorrador, useEstadoBorrador } from '../hooks/useBorrador.js'
import DireccionConMapa from '../components/DireccionConMapa.jsx'

const COLA = 'censo:cola'
const r6 = (n) => (n == null ? null : Math.round(n * 1e6) / 1e6)
const esSinSenal = (e) => !navigator.onLine || /conexión|Failed to fetch|NetworkError/i.test(e?.message ?? '')

/** Envía los registros guardados sin señal. Devuelve los códigos generados. */
async function enviarCola() {
  const cola = leerPref(COLA, [])
  if (!cola.length || !navigator.onLine) return { enviados: [], quedan: cola.length }
  const enviados = []
  const quedan = []
  for (const item of cola) {
    try { enviados.push(await rpc('censo_registrar', { payload: item })) } catch (e) { if (esSinSenal(e)) quedan.push(item); else enviados.push({ error: e.message, nombre: item.nombre }) }
  }
  guardarPref(COLA, quedan)
  return { enviados, quedan: quedan.length }
}

function CodigoListo({ r, onOtro }) {
  const { avisar } = useApp()
  return (
    <div className="space-y-4 rounded-3xl bg-white p-5 text-center ring-1 ring-stone-200">
      <Check className="mx-auto h-12 w-12 rounded-full bg-vecinal-100 p-2 text-vecinal-700" />
      <p className="text-lg font-bold">{r.nombre} quedó registrado</p>
      <div className="rounded-2xl bg-amber-50 p-4 ring-2 ring-amber-300">
        <p className="text-xs font-bold uppercase tracking-wide text-amber-800">Código para el dueño</p>
        <p className="mt-1 font-mono text-4xl font-black tracking-wider text-stone-900">{r.codigo}</p>
      </div>
      <p className="text-left text-sm text-stone-700">Escribíselo en un papel o dictáselo, y decile:<br /><b>“Entrá a red-vecinal.online → Mi cuenta → Tengo un código de mi negocio, y poné este código, tu nombre y tu DUI.”</b></p>
      <p className="text-left text-xs text-stone-500">El negocio no aparece en la app hasta que el coordinador lo revise y el dueño lo reclame.</p>
      <div className="grid grid-cols-2 gap-2">
        <Boton variante="contorno" onClick={async () => avisar((await copiarTexto(`Tu código de Red Vecinal es ${r.codigo}. Entrá a red-vecinal.online → Mi cuenta → Tengo un código de mi negocio.`)) ? 'Copiado' : 'No se pudo copiar')}><Copy className="h-4 w-4" /> Copiar</Boton>
        <Boton onClick={onOtro}><Plus className="h-4 w-4" /> Registrar otro</Boton>
      </div>
    </div>
  )
}

function FormCenso({ coloniasPermitidas, inicial, onRegistrado, onGuardadoSinSenal }) {
  const { coloniaPorId, avisar } = useApp()
  const borrador = useEstadoBorrador('censo', { activo: !inicial }) // si se sale sin querer, lo llenado no se pierde
  const [f, setF] = useBorrador('censo', 'f', {
    colonia_id: inicial?.colonia_id ?? coloniasPermitidas[0] ?? '', nombre: inicial?.nombre ?? '', subcategoria: 'tienda', rubro_texto: '',
    direccion: inicial?.referencia ?? '', telefono: inicial?.telefono ?? '', horario: '', descripcion: '',
    dueno_nombre: '', dui_ultimos4: '', notas: '',
  }, { activo: !inicial })
  const [punto, setPunto] = useBorrador('censo', 'punto', null, { activo: !inicial })
  const [productos, setProductos] = useBorrador('censo', 'productos', () => (PRODUCTOS_SUGERIDOS.tienda ?? []).map(([nombre, precio]) => ({ nombre, precio, si: false })), { activo: !inicial })
  const [foto, setFoto] = useBorrador('censo', 'foto', null, { activo: !inicial })
  const [duiVisto, setDuiVisto] = useState(false)
  const [permiso, setPermiso] = useState(false)
  const [dups, setDups] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const cambiarTipo = (sub, texto = '') => {
    setF((x) => ({ ...x, subcategoria: sub ?? '', rubro_texto: texto }))
    setProductos((PRODUCTOS_SUGERIDOS[sub] ?? []).map(([nombre, precio]) => ({ nombre, precio, si: false })))
  }
  const valido = f.colonia_id && f.subcategoria && f.nombre.trim().length >= 3 && f.direccion.trim().length >= 3 && f.telefono.replace(/\D/g, '').length >= 8
    && f.dueno_nombre.trim().length >= 3 && /^\d{4}$/.test(f.dui_ultimos4) && duiVisto && permiso

  const payload = async () => {
    let yo = null
    try { yo = await miUbicacion() } catch { /* sin GPS: se guarda sin la ubicación del censista */ }
    return {
      ...f, nombre: f.nombre.trim(), direccion: f.direccion.trim(), telefono: f.telefono.trim(), dueno_nombre: f.dueno_nombre.trim(),
      foto_url: foto, lat: r6(punto?.lat), lng: r6(punto?.lng), censista_lat: r6(yo?.lat), censista_lng: r6(yo?.lng),
      dui_visto: duiVisto, consentimiento: permiso,
      productos: productos.filter((p) => p.si && p.nombre.trim() && Number(p.precio) > 0).map((p) => ({ nombre: p.nombre.trim(), precio: Number(p.precio).toFixed(2) })),
    }
  }
  const guardar = async (ignorarDuplicados = false) => {
    setEnviando(true); setError(null)
    const datos = await payload()
    try {
      if (!ignorarDuplicados) {
        const d = await rpc('censo_duplicados', { p_telefono: datos.telefono, p_lat: datos.lat, p_lng: datos.lng })
        if (d?.length) { setDups(d); return }
      }
      const hecho = await rpc('censo_registrar', { payload: datos })
      borrador.borrar()
      onRegistrado(hecho)
    } catch (e) {
      if (esSinSenal(e)) {
        guardarPref(COLA, [...leerPref(COLA, []), datos])
        avisar('Sin señal: guardado en el teléfono. Se envía solo al volver la señal.')
        borrador.borrar()
      onGuardadoSinSenal()
      } else setError(e.message)
    } finally { setEnviando(false) }
  }

  return (
    <div className="space-y-4 rounded-3xl bg-white p-4 ring-1 ring-stone-200">
        <AvisoBorrador estado={borrador} />
      {coloniasPermitidas.length > 1 && (
        <div>
          <span className="mb-1 block text-sm font-semibold text-stone-700">Colonia</span>
          <div className="grid grid-cols-2 gap-2">
            {coloniasPermitidas.map((id) => <button key={id} type="button" onClick={() => setF((x) => ({ ...x, colonia_id: id }))} className={cx('rounded-xl border-2 px-2 py-2 text-xs font-semibold', f.colonia_id === id ? 'border-amber-500 bg-amber-50' : 'border-stone-200')}>{coloniaPorId[id]?.nombre}</button>)}
          </div>
        </div>
      )}
      <Campo etiqueta="Nombre del negocio"><input className={inputClase} value={f.nombre} onChange={set('nombre')} maxLength={80} placeholder="Ej. Tortillería La Bendición" /></Campo>
      <SelectorRubro principal={f.subcategoria} texto={f.rubro_texto} conExtras={false} onCambio={({ principal, texto }) => cambiarTipo(principal, texto)} />
      <DireccionConMapa etiqueta="Dirección (como la dice el dueño)" texto={f.direccion} onTexto={(v) => setF((x) => ({ ...x, direccion: v }))} punto={punto} onPunto={setPunto} coloniaId={f.colonia_id} gpsAlAbrir textoGps="Estoy en el negocio" />
      <Campo etiqueta="Teléfono del negocio"><input className={inputClase} inputMode="tel" value={f.telefono} onChange={set('telefono')} maxLength={20} placeholder="7XXX-XXXX" /></Campo>
      <div>
        <span className="mb-1 block text-sm font-semibold text-stone-700">Horario</span>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {HORARIOS_RAPIDOS.map((h) => <button key={h} type="button" onClick={() => setF((x) => ({ ...x, horario: h }))} className={cx('rounded-full border px-2.5 py-1 text-xs font-semibold', f.horario === h ? 'border-amber-500 bg-amber-50' : 'border-stone-300')}>{h}</button>)}
        </div>
        <input className={inputClase} value={f.horario} onChange={set('horario')} maxLength={80} placeholder="O escribilo" />
      </div>
      <div>
        <span className="mb-1 block text-sm font-semibold text-stone-700">¿Qué vende y a qué precio?</span>
        <div className="space-y-1.5">
          {productos.map((p, i) => (
            <div key={i} className={cx('flex items-center gap-2 rounded-xl p-1.5', p.si ? 'bg-amber-50' : 'bg-stone-50')}>
              <input type="checkbox" className="h-5 w-5" checked={p.si} onChange={(e) => setProductos((l) => l.map((x, j) => (j === i ? { ...x, si: e.target.checked } : x)))} aria-label={`Vende ${p.nombre}`} />
              <input className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-sm" value={p.nombre} onChange={(e) => setProductos((l) => l.map((x, j) => (j === i ? { ...x, nombre: e.target.value, si: true } : x)))} maxLength={80} />
              <span className="text-sm text-stone-500">$</span>
              <input className="w-20 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-right text-sm" inputMode="decimal" value={p.precio} onChange={(e) => setProductos((l) => l.map((x, j) => (j === i ? { ...x, precio: e.target.value.replace(/[^0-9.]/g, ''), si: true } : x)))} />
            </div>
          ))}
          <Boton variante="fantasma" tamano="sm" onClick={() => setProductos((l) => [...l, { nombre: '', precio: '', si: true }])}><Plus className="h-4 w-4" /> Agregar otro producto</Boton>
        </div>
      </div>
      <div><span className="mb-1 block text-sm font-semibold text-stone-700">Foto del rótulo o del producto (con permiso)</span><SubirFoto compacto valor={foto} onChange={setFoto} carpeta="censo" /></div>

      <div className="space-y-3 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
        <p className="text-sm font-bold text-amber-900">Datos del dueño (no se publican)</p>
        <Campo etiqueta="Nombre completo del dueño"><input className={inputClase} value={f.dueno_nombre} onChange={set('dueno_nombre')} maxLength={80} /></Campo>
        <Campo etiqueta="Últimos 4 dígitos de su DUI" ayuda="Del DUI 01234567-8, los últimos 4 son 5678. No anotes el número completo.">
          <input className={cx(inputClase, 'w-32 text-center text-xl font-bold tracking-[.3em]')} inputMode="numeric" maxLength={4} value={f.dui_ultimos4} onChange={(e) => setF((x) => ({ ...x, dui_ultimos4: e.target.value.replace(/\D/g, '').slice(0, 4) }))} />
        </Campo>
        <label className="flex items-start gap-2 text-sm text-stone-800"><input type="checkbox" className="mt-0.5 h-5 w-5" checked={duiVisto} onChange={(e) => setDuiVisto(e.target.checked)} /><span>Vi el DUI del dueño <b>en persona</b> y el nombre coincide.</span></label>
        <label className="flex items-start gap-2 text-sm text-stone-800"><input type="checkbox" className="mt-0.5 h-5 w-5" checked={permiso} onChange={(e) => setPermiso(e.target.checked)} /><span><b>El dueño aceptó</b> que su negocio aparezca en Red Vecinal y recibir pedidos por la app.</span></label>
      </div>
      <Campo etiqueta="Notas para el coordinador (opcional)"><input className={inputClase} value={f.notas} onChange={set('notas')} maxLength={300} placeholder="Ej. Abre solo por la tarde los domingos" /></Campo>
      <ErrorCaja error={error} />
      <Boton tamano="lg" className="w-full" disabled={!valido} cargando={enviando} onClick={() => guardar(false)}><Send className="h-5 w-5" /> Guardar registro</Boton>
      {!valido && <p className="text-center text-xs text-stone-500">Faltan: {[!f.nombre.trim() && 'nombre', f.direccion.trim().length < 3 && 'dirección', f.telefono.replace(/\D/g, '').length < 8 && 'teléfono', f.dueno_nombre.trim().length < 3 && 'dueño', !/^\d{4}$/.test(f.dui_ultimos4) && '4 dígitos del DUI', !duiVisto && 'ver el DUI', !permiso && 'permiso del dueño'].filter(Boolean).join(', ')}</p>}

      <Hoja abierta={Boolean(dups)} onCerrar={() => setDups(null)} titulo="¿Ya está registrado?"
        pie={<div className="grid grid-cols-2 gap-2"><Boton variante="contorno" onClick={() => setDups(null)}>Revisar</Boton><Boton onClick={() => { setDups(null); guardar(true) }}>Es otro, guardar</Boton></div>}>
        <p className="mb-3 flex gap-2 text-sm text-amber-900"><AlertTriangle className="h-5 w-5 shrink-0" /> Encontramos negocios parecidos. Si es el mismo, no lo registres dos veces.</p>
        <ul className="space-y-2">
          {(dups ?? []).map((d) => (
            <li key={d.id} className="rounded-xl bg-stone-50 p-3 text-sm">
              <b>{d.nombre}</b> · {coloniaPorId[d.colonia_id]?.corto}, {d.pasaje}
              <span className="block text-xs text-stone-500">{d.mismo_telefono ? 'Mismo teléfono' : ''}{d.mismo_telefono && d.distancia_m != null ? ' · ' : ''}{d.distancia_m != null ? `a ${d.distancia_m} m` : ''} · {ESTADO_CENSO[d.estado_aprobacion]?.texto ?? d.estado_aprobacion}</span>
            </li>
          ))}
        </ul>
      </Hoja>
    </div>
  )
}

function Corregir({ reg, onCerrar, onListo }) {
  const { avisar } = useApp()
  const c = reg.comercios
  const [f, setF] = useState({ nombre: c.nombre, telefono: [c.comercios_privado].flat()[0]?.telefono ?? '', direccion: c.pasaje ?? '', horario: c.horario ?? '' })
  const [enviando, setEnviando] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Corregir registro"
      pie={<Boton tamano="lg" className="w-full" cargando={enviando} onClick={async () => { setEnviando(true); try { await rpc('censo_corregir', { p_comercio: c.id, payload: f }); avisar('Corregido. Vuelve a revisión.'); onListo() } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) } }}>Guardar y enviar a revisión</Boton>}>
      <div className="space-y-3">
        {reg.motivo_rechazo && <p className="rounded-xl bg-red-50 p-2.5 text-sm text-red-800">Motivo: {reg.motivo_rechazo}</p>}
        <Campo etiqueta="Nombre"><input className={inputClase} value={f.nombre} onChange={set('nombre')} maxLength={80} /></Campo>
        <Campo etiqueta="Teléfono"><input className={inputClase} value={f.telefono} onChange={set('telefono')} maxLength={20} /></Campo>
        <Campo etiqueta="Dirección"><input className={inputClase} value={f.direccion} onChange={set('direccion')} maxLength={200} /></Campo>
        <Campo etiqueta="Horario"><input className={inputClase} value={f.horario} onChange={set('horario')} maxLength={80} /></Campo>
      </div>
    </Hoja>
  )
}

function MisRegistros({ uid, esAdmin }) {
  const { coloniaPorId, avisar } = useApp()
  const [corregir, setCorregir] = useState(null)
  let consulta = supabase.from('censo_registros').select('*, comercios(id, nombre, estado_aprobacion, colonia_id, pasaje, horario, comercios_privado(telefono))').order('created_at', { ascending: false }).limit(100)
  if (!esAdmin) consulta = consulta.eq('censado_por', uid)
  const lista = useConsulta(() => q(consulta), [uid, esAdmin], { tablas: [{ tabla: 'censo_registros' }, { tabla: 'comercios' }] })
  if (lista.cargando && !lista.data) return <Cargando />
  return (
    <div className="space-y-3">
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.data?.length === 0 && <Vacio icono={ClipboardList} titulo="Todavía no registraste negocios" />}
      {lista.data?.map((r) => {
        const e = r.comercios?.estado_aprobacion
        return (
          <article key={r.comercio_id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
            <span className={cx('inline-block rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADO_CENSO[e]?.clase)}>{ESTADO_CENSO[e]?.texto ?? e}</span>
            <p className="mt-1 font-bold">{r.comercios?.nombre}</p>
            <p className="text-xs text-stone-500">{coloniaPorId[r.comercios?.colonia_id]?.corto} · {r.comercios?.pasaje} · {haceCuanto(r.created_at)}</p>
            {['censo_revision', 'esperando_dueno'].includes(e) && (
              <button type="button" onClick={async () => avisar((await copiarTexto(r.codigo_reclamo)) ? 'Código copiado' : 'No se pudo copiar')} className="mt-2 inline-flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-1.5 font-mono text-lg font-black tracking-wider text-stone-900 ring-1 ring-amber-300">
                {r.codigo_reclamo} <Copy className="h-4 w-4 text-amber-700" />
              </button>
            )}
            {e === 'rechazado' && r.motivo_rechazo && <p className="mt-2 text-sm text-red-700">Motivo: {r.motivo_rechazo}</p>}
            {['censo_revision', 'esperando_dueno', 'rechazado'].includes(e) && <Boton tamano="sm" variante="contorno" className="mt-2" onClick={() => setCorregir(r)}><Pencil className="h-4 w-4" /> Corregir</Boton>}
          </article>
        )
      })}
      {corregir && <Corregir reg={corregir} onCerrar={() => setCorregir(null)} onListo={() => { setCorregir(null); lista.recargar() }} />}
    </div>
  )
}

function PorVisitar({ onRegistrar }) {
  const { coloniaPorId, avisar } = useApp()
  const lista = useConsulta(() => q(supabase.from('recomendaciones_negocio').select('*').eq('estado', 'por_visitar').order('colonia_id').order('created_at')), [],
    { tablas: [{ tabla: 'recomendaciones_negocio' }] })
  const marcar = async (r, estado) => { try { await q(supabase.from('recomendaciones_negocio').update({ estado }).eq('id', r.id)); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  if (lista.cargando && !lista.data) return <Cargando />
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">Negocios que los vecinos recomendaron en tus colonias.</p>
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.data?.length === 0 && <Vacio icono={MapPinned} titulo="Nada pendiente por visitar" texto="Cuando un vecino recomiende un negocio de tu zona, aparece aquí." />}
      {lista.data?.map((r) => (
        <article key={r.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <p className="font-bold">{r.nombre}</p>
          <p className="text-xs text-stone-500">{coloniaPorId[r.colonia_id]?.corto}{r.referencia ? ` · ${r.referencia}` : ''}{r.telefono ? ` · Tel. ${r.telefono}` : ''} · {haceCuanto(r.created_at)}</p>
          <div className="mt-3 flex gap-2">
            <Boton className="flex-1" tamano="sm" onClick={() => onRegistrar(r)}><Store className="h-4 w-4" /> Registrarlo</Boton>
            <Boton tamano="sm" variante="contorno" onClick={() => marcar(r, 'descartado')}><X className="h-4 w-4" /> No existe / no quiere</Boton>
          </div>
        </article>
      ))}
    </div>
  )
}

export default function CensoApp() {
  const { perfil, sesion, colonias, avisar } = useApp()
  const esAdmin = perfil?.rol === 'admin'
  const permitidas = esAdmin ? colonias.map((c) => c.id) : (perfil?.colonias_censo ?? [])
  const [vista, setVista] = useState('nuevo')
  const [listo, setListo] = useState(null)
  const [desde, setDesde] = useState(null)
  const [clave, setClave] = useState(0)
  const [cola, setCola] = useState(() => leerPref(COLA, []).length)

  const procesarCola = useCallback(async () => {
    const r = await enviarCola()
    setCola(r.quedan)
    const ok = r.enviados.filter((x) => x.codigo)
    if (ok.length) avisar(`Se enviaron ${ok.length} registro(s) guardados sin señal. Sus códigos están en Mis registros.`)
    const mal = r.enviados.filter((x) => x.error)
    if (mal.length) avisar(`No se pudo enviar “${mal[0].nombre}”: ${mal[0].error}`, 'error')
  }, [avisar])
  useEffect(() => {
    procesarCola()
    window.addEventListener('online', procesarCola)
    return () => window.removeEventListener('online', procesarCola)
  }, [procesarCola])

  const nuevo = (rec = null) => { setListo(null); setDesde(rec); setClave((k) => k + 1); setVista('nuevo') }
  return (
    <div className="mx-auto min-h-dvh max-w-md bg-stone-100">
      <header className="sticky top-0 z-30 bg-amber-700 pt-[env(safe-area-inset-top)] text-white">
        <div className="flex items-center gap-2 px-4 py-3">
          <Link to="/cuenta" className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></Link>
          <div><p className="text-[11px] uppercase tracking-wider text-amber-100">Modo Censo</p><p className="font-bold">{perfil?.nombre || 'Censista'}</p></div>
        </div>
        <div className="grid grid-cols-3">
          {[{ id: 'nuevo', n: 'Nuevo negocio', i: Plus }, { id: 'mios', n: 'Mis registros', i: ListChecks }, { id: 'visitar', n: 'Por visitar', i: MapPinned }].map((v) => (
            <button key={v.id} type="button" onClick={() => (v.id === 'nuevo' ? nuevo() : setVista(v.id))} className={cx('flex items-center justify-center gap-1.5 border-b-2 py-2.5 text-xs font-bold', vista === v.id ? 'border-white text-white' : 'border-transparent text-amber-100')}>
              <v.i className="h-4 w-4" />{v.n}
            </button>
          ))}
        </div>
      </header>
      <main className="space-y-3 px-4 py-4 pb-16">
        {cola > 0 && (
          <div className="flex items-center gap-2 rounded-2xl bg-stone-900 p-3 text-sm text-white">
            <WifiOff className="h-5 w-5 shrink-0 text-amber-300" />
            <span className="flex-1">{cola} registro(s) guardados sin señal. Se envían solos al volver la señal.</span>
            <Boton tamano="sm" variante="maiz" onClick={procesarCola}>Enviar</Boton>
          </div>
        )}
        {!permitidas.length && <Vacio icono={ClipboardList} titulo="No tenés vecindarios asignados" texto="Pedile al coordinador que te asigne los vecindarios donde vas a censar." />}
        {vista === 'nuevo' && permitidas.length > 0 && (listo
          ? <CodigoListo r={listo} onOtro={() => nuevo()} />
          : <FormCenso key={clave} coloniasPermitidas={permitidas} inicial={desde}
              onRegistrado={async (r) => {
                setListo(r)
                if (desde?.id) await supabase.from('recomendaciones_negocio').update({ estado: 'visitado' }).eq('id', desde.id)
                window.scrollTo({ top: 0 })
              }}
              onGuardadoSinSenal={() => { setCola(leerPref(COLA, []).length); nuevo() }} />)}
        {vista === 'mios' && <MisRegistros uid={sesion.user.id} esAdmin={esAdmin} />}
        {vista === 'visitar' && <PorVisitar onRegistrar={(r) => nuevo(r)} />}
      </main>
    </div>
  )
}
