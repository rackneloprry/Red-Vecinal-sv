/**
 * Pestaña 3: Venta de Garaje con fotos, chat interno y gestión de mis publicaciones.
 */
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Tag, Plus, Repeat, ShieldCheck, MessageCircle, Inbox, LogIn } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { useProximidad } from './useProximidad.js'
import { AvisoRespaldo } from './VecinoApp.jsx'
import ChatGaraje from './ChatGaraje.jsx'
import PublicarGaraje from './PublicarGaraje.jsx'
import { CATEGORIAS_GARAJE } from '../lib/negocio.js'
import { usd, haceCuanto } from '../lib/formato.js'
import Reportar from '../components/Reportar.jsx'
import { Chips, Vacio, Boton, Hoja, EtiquetaProximidad, Interruptor, Cargando, ErrorCaja, Segmentado, cx } from '../components/ui.jsx'

function Precio({ a, grande }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {a.precio != null && <span className={grande ? 'text-2xl font-extrabold' : 'text-base font-extrabold text-stone-900'}>{usd(a.precio)}</span>}
      {a.acepta_cambio && <span className="inline-flex items-center gap-1 rounded-full bg-fuchsia-50 px-2 py-0.5 text-[11px] font-bold text-fuchsia-800 ring-1 ring-inset ring-fuchsia-200"><Repeat className="h-3 w-3" /> Acepto cambio</span>}
    </div>
  )
}

function Bandeja({ uid, onAbrir }) {
  const conv = useConsulta(async () => {
    const filas = await q(supabase.from('mensajes_garaje').select('*, venta_garaje(id, titulo, vendedor_id, vendedor_alias, fotos, colonia_id, precio, acepta_cambio)').order('created_at', { ascending: false }).limit(300))
    const mapa = new Map()
    for (const m of filas) {
      const k = `${m.articulo_id}:${m.comprador_id}`
      if (!mapa.has(k)) mapa.set(k, { ...m, sinLeer: 0 })
      if (!m.leido && m.remitente_id !== uid) mapa.get(k).sinLeer += 1
    }
    return [...mapa.values()]
  }, [uid], { tablas: [{ tabla: 'mensajes_garaje' }] })
  if (conv.cargando && !conv.data) return <Cargando />
  if (conv.error) return <ErrorCaja error={conv.error} onReintentar={conv.recargar} />
  if (!conv.data?.length) return <Vacio icono={Inbox} titulo="Sin conversaciones" texto="Cuando escribás o te escriban por un artículo, aparecerá aquí." />
  return (
    <ul className="space-y-2">
      {conv.data.map((c) => (
        <li key={`${c.articulo_id}:${c.comprador_id}`}>
          <button type="button" onClick={() => onAbrir(c.venta_garaje, c.comprador_id)} className="flex w-full items-center gap-3 rounded-2xl bg-white p-3 text-left shadow-card ring-1 ring-stone-200/70">
            {c.venta_garaje?.fotos?.[0] ? <img src={c.venta_garaje.fotos[0]} alt="" className="h-12 w-12 rounded-xl object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-stone-100 text-xl">📦</span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-stone-900">{c.venta_garaje?.titulo}</span>
              <span className="block truncate text-xs text-stone-500">{c.venta_garaje?.vendedor_id === uid ? 'Te escribió un interesado' : `Vendedor: ${c.venta_garaje?.vendedor_alias}`} · {c.texto}</span>
            </span>
            {c.sinLeer > 0 && <span className="rounded-full bg-comal-500 px-2 py-0.5 text-[11px] font-bold text-white">{c.sinLeer}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}

export default function GarajeTab({ busqueda }) {
  const { sesion, cuentaReal, avisar } = useApp()
  const uid = sesion?.user?.id
  const [vista, setVista] = useState('explorar')
  const [cat, setCat] = useState('todos')
  const [soloCambio, setSoloCambio] = useState(false)
  const [detalle, setDetalle] = useState(null)
  const [chat, setChat] = useState(null)
  const [publicando, setPublicando] = useState(false)
  const [pedirLogin, setPedirLogin] = useState(false)

  const arts = useConsulta(
    () => q(supabase.from('venta_garaje').select('*').in('estado', ['activo', 'vendido']).order('created_at', { ascending: false }).limit(200)),
    [], { tablas: [{ tabla: 'venta_garaje' }] },
  )
  const base = useMemo(() => (arts.data ?? []).filter((a) => a.estado === 'activo' && (cat === 'todos' || a.categoria === cat) && (!soloCambio || a.acepta_cambio)), [arts.data, cat, soloCambio])
  const { items, respaldo } = useProximidad(base, { busqueda, textoDe: (a) => `${a.titulo} ${a.descripcion ?? ''}` })
  const mios = (arts.data ?? []).filter((a) => a.vendedor_id === uid)
  const misPausados = useConsulta(
    () => (cuentaReal ? q(supabase.from('venta_garaje').select('*').eq('vendedor_id', uid).eq('estado', 'pausado')) : []),
    [uid, cuentaReal], { tablas: cuentaReal ? [{ tabla: 'venta_garaje', filtro: `vendedor_id=eq.${uid}` }] : [] },
  )

  const cambiarEstado = async (a, estado) => {
    try {
      await q(supabase.from('venta_garaje').update({ estado }).eq('id', a.id))
      avisar(estado === 'vendido' ? 'Marcado como vendido' : estado === 'pausado' ? 'Publicación pausada' : 'Publicación activa')
      arts.recargar(); misPausados.recargar()
    } catch (e) { avisar(e.message, 'error') }
  }

  const abrirPublicar = () => (cuentaReal ? setPublicando(true) : setPedirLogin(true))

  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-extrabold text-stone-900">Venta de Garaje</h1>
          <p className="text-sm text-stone-500">Entre vecinos verificados de tu vecindario.</p>
        </div>
        <Boton tamano="sm" onClick={abrirPublicar}><Plus className="h-4 w-4" /> Publicar</Boton>
      </div>
      <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'explorar', nombre: 'Explorar' }, { id: 'mensajes', nombre: 'Mensajes' }, ...(cuentaReal ? [{ id: 'mios', nombre: 'Mis artículos' }] : [])]} />

      {vista === 'explorar' && (
        <>
          <Chips opciones={[{ id: 'todos', nombre: 'Todo' }, ...CATEGORIAS_GARAJE]} valor={cat} onChange={setCat} />
          <Interruptor id="cambio" activo={soloCambio} onChange={setSoloCambio} etiqueta="Solo los que aceptan cambio" />
          <AvisoRespaldo visible={respaldo} que="artículos publicados" />
          <ErrorCaja error={arts.error} onReintentar={arts.recargar} />
          {arts.cargando && !arts.data ? <Cargando /> : items.length === 0 ? (
            <Vacio icono={Tag} titulo="Nada publicado aquí todavía" texto="¡Sé el primero en publicar algo en tu vecindario!" accion={<Boton onClick={abrirPublicar}><Plus className="h-4 w-4" /> Publicar artículo</Boton>} />
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {items.map((a) => (
                <button key={a.id} type="button" onClick={() => setDetalle(a)} className="flex flex-col overflow-hidden rounded-2xl bg-white text-left shadow-card ring-1 ring-stone-200/70 active:scale-[.98]">
                  {a.fotos?.[0] ? <img src={a.fotos[0]} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" />
                    : <div className="flex aspect-[4/3] items-center justify-center bg-stone-100 text-4xl">{CATEGORIAS_GARAJE.find((c) => c.id === a.categoria)?.emoji}</div>}
                  <div className="flex flex-1 flex-col gap-1 p-3">
                    <p className="line-clamp-2 text-sm font-semibold leading-tight text-stone-900">{a.titulo}</p>
                    <Precio a={a} />
                    <div className="mt-auto pt-1">
                      <EtiquetaProximidad anillo={a.anillo} coloniaId={a.colonia_id} conEnvio={false} />
                      <p className="mt-1 text-[11px] text-stone-400">{haceCuanto(a.created_at)}</p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {vista === 'mensajes' && <Bandeja uid={uid} onAbrir={(articulo, comprador) => setChat({ articulo, comprador })} />}

      {vista === 'mios' && (
        <div className="space-y-2">
          {[...mios, ...(misPausados.data ?? [])].length === 0 && <Vacio icono={Tag} titulo="No has publicado nada" />}
          {[...mios, ...(misPausados.data ?? [])].map((a) => (
            <div key={a.id} className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
              {a.fotos?.[0] ? <img src={a.fotos[0]} alt="" className="h-14 w-14 rounded-xl object-cover" /> : <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-stone-100 text-2xl">📦</span>}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{a.titulo}</p>
                <p className={cx('text-xs font-semibold', a.estado === 'activo' ? 'text-vecinal-700' : 'text-stone-500')}>{a.estado === 'activo' ? 'Activo' : a.estado === 'vendido' ? 'Vendido' : 'Pausado'}</p>
              </div>
              <div className="flex flex-col gap-1">
                {a.estado === 'activo' && <Boton tamano="sm" variante="suave" onClick={() => cambiarEstado(a, 'vendido')}>Vendido</Boton>}
                {a.estado === 'activo' && <Boton tamano="sm" variante="contorno" onClick={() => cambiarEstado(a, 'pausado')}>Pausar</Boton>}
                {a.estado !== 'activo' && <Boton tamano="sm" variante="contorno" onClick={() => cambiarEstado(a, 'activo')}>Reactivar</Boton>}
              </div>
            </div>
          ))}
        </div>
      )}

      <Hoja abierta={Boolean(detalle)} onCerrar={() => setDetalle(null)} titulo="Detalle del artículo"
        pie={detalle && detalle.vendedor_id !== uid && <Boton tamano="lg" className="w-full" onClick={() => { setChat({ articulo: detalle, comprador: uid }); setDetalle(null) }}><MessageCircle className="h-5 w-5" /> Escribir al vecino</Boton>}>
        {detalle && (
          <div className="space-y-3">
            {detalle.fotos?.length > 0 ? (
              <div className="no-scrollbar -mx-5 flex snap-x snap-mandatory gap-2 overflow-x-auto px-5">
                {detalle.fotos.map((u) => <img key={u} src={u} alt="" className="aspect-[4/3] w-[85%] shrink-0 snap-center rounded-2xl object-cover" />)}
              </div>
            ) : <div className="flex aspect-video items-center justify-center rounded-2xl bg-stone-100 text-6xl">{CATEGORIAS_GARAJE.find((c) => c.id === detalle.categoria)?.emoji}</div>}
            <h3 className="text-lg font-bold text-stone-900">{detalle.titulo}</h3>
            <Precio a={detalle} grande />
            {detalle.descripcion && <p className="whitespace-pre-line text-sm text-stone-600">{detalle.descripcion}</p>}
            <p className="text-sm text-stone-600">Estado: <b>{detalle.estado_articulo}</b> · {haceCuanto(detalle.created_at)}</p>
            <div className="flex items-center gap-2 rounded-xl bg-vecinal-50 p-3 text-sm text-vecinal-900">
              <ShieldCheck className="h-5 w-5 shrink-0 text-vecinal-600" />
              <span><b>{detalle.vendedor_alias}</b> · Residente con cuenta verificada. <EtiquetaProximidad anillo={detalle.anillo} coloniaId={detalle.colonia_id} conEnvio={false} /></span>
            </div>
            {detalle.vendedor_id !== uid && <Reportar tabla="venta_garaje" refId={detalle.id} />}
          </div>
        )}
      </Hoja>

      <Hoja abierta={pedirLogin} onCerrar={() => setPedirLogin(false)} titulo="Iniciá sesión para publicar">
        <p className="text-sm text-stone-600">Para cuidar a la comunidad, solo vecinos con cuenta pueden publicar. Comprar y escribir a vendedores no necesita cuenta.</p>
        <Link to="/cuenta" className="mt-4 flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-vecinal-700 font-semibold text-white"><LogIn className="h-5 w-5" /> Crear cuenta o entrar</Link>
      </Hoja>

      {publicando && <PublicarGaraje onCerrar={() => setPublicando(false)} onPublicado={() => arts.recargar()} />}
      {chat && <ChatGaraje articulo={chat.articulo} compradorId={chat.comprador} onCerrar={() => setChat(null)} />}
    </section>
  )
}
