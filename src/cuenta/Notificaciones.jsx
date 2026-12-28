/** Bandeja de notificaciones: todo junto o por negocio, para quien atiende varios (migración 038). */
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Bell, CheckCheck, ShoppingBag, Store } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { hora, hoyLocal } from '../lib/formato.js'
import { diaLargo } from '../lib/disponible.js'
import { AvisoActivarAvisos } from '../components/AvisosTelefono.jsx'
import { Cargando, ErrorCaja, Vacio, cx } from '../components/ui.jsx'

const MIAS = 'mias'
const diaDe = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/El_Salvador' })

export default function Notificaciones() {
  const { sesion, avisar } = useApp()
  const uid = sesion?.user?.id
  const navigate = useNavigate()
  useReloj(60000)
  const [grupo, setGrupo] = useState(null) // null = todas
  const [verTodos, setVerTodos] = useState(false)
  const n = useConsulta(() => q(supabase.from('notificaciones').select('*').order('created_at', { ascending: false }).limit(300)), [uid],
    { activo: Boolean(uid), tablas: uid ? [{ tabla: 'notificaciones', filtro: `perfil_id=eq.${uid}` }] : [] })
  const lista = n.data ?? []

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
        {n.cargando && !n.data ? <Cargando /> : !visibles.length ? <Vacio icono={Bell} titulo="No tenés notificaciones" texto="Aquí quedan los pedidos, turnos y mensajes por 30 días." /> : (
          <ul className="space-y-2">
            {visibles.map((x) => {
              const d = diaDe(x.created_at), nuevoDia = d !== dia
              dia = d
              return (
                <li key={x.id}>
                  {nuevoDia && <p className="pb-1 pt-2 text-sm font-bold capitalize text-stone-500">{d === hoyLocal() ? 'Hoy' : d === hoyLocal(-1) ? 'Ayer' : diaLargo(d)}</p>}
                  <button type="button" onClick={() => abrir(x)} className={cx('flex w-full items-start gap-3 rounded-2xl p-3.5 text-left ring-1', x.leida_at ? 'bg-white ring-stone-200' : 'bg-vecinal-50 ring-vecinal-300')}>
                    <span className={cx('mt-2 h-2.5 w-2.5 shrink-0 rounded-full', x.leida_at ? 'bg-transparent' : 'bg-comal-500')} />
                    <span className="min-w-0 flex-1">
                      {x.negocio_id && !actual && <span className="mb-0.5 flex items-center gap-1 text-sm font-bold text-vecinal-700"><Store className="h-4 w-4 shrink-0" /><span className="truncate">{x.negocio_nombre}</span></span>}
                      <span className={cx('block text-base leading-snug text-stone-900', x.leida_at ? 'font-semibold' : 'font-black')}>{x.titulo}{!x.leida_at && <span className="sr-only"> (sin leer)</span>}</span>
                      <span className="line-clamp-2 block text-[15px] text-stone-600">{x.cuerpo}</span>
                    </span>
                    <span className="shrink-0 text-xs text-stone-500">{hora(x.created_at)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        <p className="text-center text-sm text-stone-500"><Link to="/cuenta" className="underline">Avisos en el teléfono: Mi cuenta</Link></p>
      </main>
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
