/** Bandeja de notificaciones: todo junto o por negocio, para quien atiende varios (migración 038). */
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Bell, CheckCheck, ShoppingBag, Store, Trash2, Undo2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { hora, hoyLocal } from '../lib/formato.js'
import { diaLargo } from '../lib/disponible.js'
import { AvisoActivarAvisos } from '../components/AvisosTelefono.jsx'
import { Cargando, Confirmar, ErrorCaja, Vacio, cx } from '../components/ui.jsx'

const MIAS = 'mias'
const diaDe = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/El_Salvador' })

const DESHACER_MS = 5000
/** El aviso de una llamada que ya pasó no invita a contestar. */
const textoDe = (x) => (/^llamada-/.test(x.etiqueta) && x.titulo.includes('Te llama ') && Date.now() - new Date(x.created_at).getTime() > 90e3
  ? { ...x, titulo: x.titulo.replace('Te llama ', 'Te llamó '), cuerpo: 'Tocá para verlo' } : x)

export default function Notificaciones() {
  const { sesion, avisar } = useApp()
  const uid = sesion?.user?.id
  const navigate = useNavigate()
  useReloj(60000)
  const [grupo, setGrupo] = useState(null) // null = todas
  const [verTodos, setVerTodos] = useState(false)
  const n = useConsulta(() => q(supabase.from('notificaciones').select('*').order('created_at', { ascending: false }).limit(300)), [uid],
    { activo: Boolean(uid), tablas: uid ? [{ tabla: 'notificaciones', filtro: `perfil_id=eq.${uid}` }] : [] })
  // Borrar: se quita al instante y por 5 segundos se puede deshacer
  const [fuera, setFuera] = useState([]) // ids que ya no se ven
  const [ultimas, setUltimas] = useState([]) // las que se pueden deshacer
  const [borrarTodas, setBorrarTodas] = useState(false)
  const espera = useRef({ filas: [], reloj: null })
  const confirmarBorrado = useRef(null)
  confirmarBorrado.current = async () => {
    const { filas, reloj } = espera.current
    clearTimeout(reloj); espera.current = { filas: [], reloj: null }
    setUltimas([])
    if (!filas.length) return
    try {
      await Promise.all(filas.filter((x) => !x.leida_at).map((x) => rpc('leer_notificaciones', { p_etiqueta: x.etiqueta }).catch(() => {}))) // la campana deja de contarlas
      await q(supabase.from('notificaciones').delete().in('id', filas.map((x) => x.id)))
    } catch { setFuera((ids) => ids.filter((id) => !filas.some((x) => x.id === id))); avisar('No se pudieron borrar. Probá otra vez', 'error') }
  }
  const borrar = (filas) => {
    clearTimeout(espera.current.reloj)
    const juntas = [...espera.current.filas, ...filas]
    espera.current = { filas: juntas, reloj: setTimeout(() => confirmarBorrado.current(), DESHACER_MS) }
    setFuera((ids) => [...ids, ...filas.map((x) => x.id)]); setUltimas(juntas)
  }
  const deshacer = () => {
    clearTimeout(espera.current.reloj)
    const ids = espera.current.filas.map((x) => x.id)
    espera.current = { filas: [], reloj: null }
    setFuera((l) => l.filter((id) => !ids.includes(id))); setUltimas([])
  }
  useEffect(() => { // si sale de la pantalla o cierra la app, se borran de una vez
    const ya = () => { if (document.visibilityState === 'hidden') confirmarBorrado.current() }
    document.addEventListener('visibilitychange', ya)
    return () => { document.removeEventListener('visibilitychange', ya); confirmarBorrado.current() }
  }, [])
  const lista = (n.data ?? []).filter((x) => !fuera.includes(x.id)).map(textoDe)

  const mapa = new Map()
  for (const x of lista) {
    const id = x.negocio_id ?? MIAS
    const g = mapa.get(id) ?? { id, nombre: x.negocio_id ? x.negocio_nombre ?? 'Mi negocio' : 'Mis compras', sinLeer: 0 }
    if (!x.leida_at) g.sinLeer++
    mapa.set(id, g)
  }
  const grupos = [...mapa.values()].sort((a, b) => b.sinLeer - a.sinLeer || a.nombre.localeCompare(b.nombre))
  const actual = mapa.has(grupo) ? grupo : null
  const visibles = lista.filter((x) => !actual || (x.negocio_id ?? MIAS) === actual)
  const sinLeer = visibles.filter((x) => !x.leida_at)

  const abrir = (x) => {
    if (!x.leida_at) rpc('leer_notificaciones', { p_etiqueta: x.etiqueta }).catch(() => {})
    const u = new URL(x.url, window.location.origin)
    u.searchParams.delete('aviso')
    navigate(u.pathname + u.search)
  }
  const leerTodas = async () => {
    try {
      if (actual === MIAS) await Promise.all(sinLeer.map((x) => rpc('leer_notificaciones', { p_etiqueta: x.etiqueta })))
      else await rpc('leer_notificaciones', { p_negocio: actual })
      n.recargar()
    } catch (e) { avisar(e.message, 'error') }
  }

  let dia = null
  return (
    <div className="mx-auto min-h-dvh max-w-md bg-stone-100">
      <header className="sticky top-0 z-30 flex items-center gap-2 bg-vecinal-800 px-4 pb-3 pt-[max(.75rem,env(safe-area-inset-top))] text-white">
        <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))} className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></button>
        <h1 className="flex-1 text-lg font-bold">Notificaciones</h1>
        {sinLeer.length > 0 && <button type="button" onClick={leerTodas} className="flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-sm font-bold"><CheckCheck className="h-5 w-5" /> Marcar leídas</button>}
      </header>
      <main className="space-y-4 px-4 py-4 pb-12">
        <AvisoActivarAvisos para="bandeja" />
        <ErrorCaja error={n.error} onReintentar={n.recargar} />
        {grupos.length > 1 && (
          <div className="space-y-2">
            <Grupo activo={!actual} onClick={() => setGrupo(null)} icono={Bell} nombre="Todas" sinLeer={grupos.reduce((s, g) => s + g.sinLeer, 0)} />
            <div className="grid grid-cols-2 gap-2">
              {(verTodos ? grupos : grupos.filter((g, i) => i < 6 || g.id === actual)).map((g) => (
                <Grupo key={g.id} activo={actual === g.id} onClick={() => setGrupo(actual === g.id ? null : g.id)} icono={g.id === MIAS ? ShoppingBag : Store} nombre={g.nombre} sinLeer={g.sinLeer} />
              ))}
            </div>
            {grupos.length > 6 && <button type="button" onClick={() => setVerTodos(!verTodos)} className="min-h-[44px] w-full text-sm font-bold text-vecinal-700 underline">{verTodos ? 'Ver menos' : `Ver los ${grupos.length}`}</button>}
          </div>
        )}
        {n.cargando && !n.data ? <Cargando /> : !visibles.length ? <Vacio icono={Bell} titulo="No tenés notificaciones" texto="Aquí quedan los pedidos, citas y mensajes por 30 días." /> : (
          <ul className="space-y-2">
            {visibles.map((x) => {
              const d = diaDe(x.created_at), nuevoDia = d !== dia
              dia = d
              return (
                <li key={x.id}>
                  {nuevoDia && <p className="pb-1 pt-2 text-sm font-bold capitalize text-stone-500">{d === hoyLocal() ? 'Hoy' : d === hoyLocal(-1) ? 'Ayer' : diaLargo(d)}</p>}
                  <Deslizable onBorrar={() => borrar([x])}>
                    <Tarjeta x={x} negocio={x.negocio_id && !actual} onAbrir={() => abrir(x)} onBorrar={() => borrar([x])} />
                  </Deslizable>
                </li>
              )
            })}
          </ul>
        )}
        {visibles.length > 1 && <button type="button" onClick={() => setBorrarTodas(true)} className="mx-auto flex min-h-[44px] items-center gap-1.5 px-3 text-sm font-bold text-stone-600"><Trash2 className="h-4 w-4" /> {actual ? 'Borrar todas las de aquí' : 'Borrar todas'}</button>}
        <p className="text-center text-sm text-stone-500"><Link to="/cuenta" className="underline">Avisos en el teléfono: Mi cuenta</Link></p>
      </main>
      {ultimas.length > 0 && (
        <div role="status" className="fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 mx-auto flex w-[calc(100%-2rem)] max-w-sm items-center gap-2 rounded-2xl bg-black py-1.5 pl-4 pr-1.5 text-white shadow-xl ring-1 ring-white/20">
          <span className="flex-1 text-base font-semibold">{ultimas.length === 1 ? 'Notificación borrada' : `${ultimas.length} borradas`}</span>
          <button type="button" onClick={deshacer} className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/15 px-3 text-base font-bold"><Undo2 className="h-4 w-4" /> Deshacer</button>
        </div>
      )}
      <Confirmar abierta={borrarTodas} titulo={`¿Borrar ${visibles.length} notificaciones?`} texto="Tus pedidos, citas y chats no se borran: siguen en su lugar." textoOk="Borrar" peligro onOk={() => { setBorrarTodas(false); borrar(visibles) }} onCancelar={() => setBorrarTodas(false)} />
    </div>
  )
}

function Grupo({ activo, onClick, icono: Icono, nombre, sinLeer }) {
  return (
    <button type="button" aria-pressed={activo} onClick={onClick} className={cx('flex min-h-[52px] w-full items-center gap-2 rounded-xl border-2 px-3 text-left', activo ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-800' : 'border-stone-200 bg-white text-stone-800')}>
      <Icono className="h-5 w-5 shrink-0" />
      <span className="line-clamp-2 min-w-0 flex-1 text-sm font-bold leading-tight">{nombre}</span>
      {sinLeer > 0 && <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-comal-500 px-1.5 text-xs font-black text-white">{sinLeer}</span>}
    </button>
  )
}

/** Se desliza a la izquierda para borrar. Hacia arriba y abajo la pantalla se mueve normal. */
function Deslizable({ children, onBorrar }) {
  const [x, setX] = useState(0)
  const [suelta, setSuelta] = useState(true)
  const toque = useRef(null)
  const caja = useRef(null)
  const empezar = (e) => { const t = e.touches[0]; toque.current = { x: t.clientX, y: t.clientY, lado: null } }
  const mover = (e) => {
    const t = e.touches[0], c = toque.current
    if (!c) return
    const dx = t.clientX - c.x, dy = t.clientY - c.y
    if (c.lado === null && Math.hypot(dx, dy) > 10) { c.lado = Math.abs(dx) > Math.abs(dy) * 1.3; if (c.lado) setSuelta(false) }
    if (c.lado) setX(Math.min(0, dx))
  }
  const soltar = () => {
    const c = toque.current
    toque.current = null
    setSuelta(true)
    if (!c?.lado) return
    const ancho = caja.current?.offsetWidth ?? 360
    if (x < -ancho * 0.35) { setX(-ancho); setTimeout(onBorrar, 160) } else setX(0)
  }
  return (
    <div ref={caja} className="relative overflow-hidden rounded-2xl" onTouchStart={empezar} onTouchMove={mover} onTouchEnd={soltar} onTouchCancel={() => { toque.current = null; setSuelta(true); setX(0) }} style={{ touchAction: 'pan-y' }}>
      {x < 0 && <div aria-hidden className="absolute inset-0 flex items-center justify-end gap-2 rounded-2xl bg-red-600 pr-5 text-base font-bold text-white"><Trash2 className="h-6 w-6" /> Borrar</div>}
      <div className={cx('relative rounded-2xl bg-stone-100', suelta && 'transition-transform duration-150')} style={x ? { transform: `translateX(${x}px)` } : undefined}>{children}</div>
    </div>
  )
}

function Tarjeta({ x, negocio, onAbrir, onBorrar }) {
  return (
    <div className={cx('flex rounded-2xl border', x.leida_at ? 'border-stone-200 bg-white' : 'border-vecinal-300 bg-vecinal-50')}>
      <button type="button" onClick={onAbrir} className="flex min-w-0 flex-1 items-start gap-3 py-3.5 pl-3.5 text-left">
        <span className={cx('mt-2 h-2.5 w-2.5 shrink-0 rounded-full', x.leida_at ? 'bg-transparent' : 'bg-comal-500')} />
        <span className="min-w-0 flex-1">
          {negocio && <span className="mb-0.5 flex items-center gap-1 text-sm font-bold text-vecinal-700"><Store className="h-4 w-4 shrink-0" /><span className="truncate">{x.negocio_nombre}</span></span>}
          <span className={cx('block text-base leading-snug text-stone-900', x.leida_at ? 'font-semibold' : 'font-black')}>{x.titulo}{!x.leida_at && <span className="sr-only"> (sin leer)</span>}</span>
          <span className="line-clamp-2 block text-[15px] text-stone-600">{x.cuerpo}</span>
        </span>
      </button>
      <div className="flex shrink-0 flex-col items-end justify-between">
        <span className="whitespace-nowrap pr-3.5 pt-3.5 text-xs text-stone-500">{hora(x.created_at)}</span>
        <button type="button" onClick={onBorrar} aria-label={`Borrar: ${x.titulo}`} className="flex h-11 w-12 items-center justify-center text-stone-400"><Trash2 className="h-5 w-5" /></button>
      </div>
    </div>
  )
}
