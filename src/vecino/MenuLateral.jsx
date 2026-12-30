/** Menú lateral (☰): quién soy, mis negocios con sus avisos, y todo lo que hay en la Red. */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Bell, Bike, CalendarCheck, ChevronRight, ClipboardList, Hammer, LifeBuoy, ListChecks, MapPin, Receipt, Route, Scissors, Share2, ShieldCheck, Store, Tag, Truck, UserRound, UtensilsCrossed, X } from 'lucide-react'
import { Carreton } from '../components/IconosPropios.jsx'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { useBotonAtras } from '../hooks/useBotonAtras.js'
import { useSinLeer } from '../hooks/useNotificaciones.js'
import { HojaInvitar } from '../components/InvitarVecinos.jsx'
import ReportarProblema from '../components/ReportarProblema.jsx'
import { cx } from '../components/ui.jsx'

export default function MenuLateral({ abierto, onCerrar, onIr, onDireccion }) {
  const [hoja, setHoja] = useState(null) // 'invitar' | 'ayuda'
  // Primero se cierra el menú (y su paso de "atrás") y después se abre lo demás
  const luego = (fn) => { onCerrar(); setTimeout(fn, 120) }
  return (
    <>
      {abierto && <Panel onCerrar={onCerrar} onIr={(v) => luego(() => onIr(v))} onDireccion={() => luego(onDireccion)} onHoja={(h) => luego(() => setHoja(h))} />}
      {hoja === 'invitar' && <HojaInvitar onCerrar={() => setHoja(null)} />}
      {hoja === 'ayuda' && <ReportarProblema onCerrar={() => setHoja(null)} />}
    </>
  )
}

function Panel({ onCerrar, onIr, onDireccion, onHoja }) {
  const { perfil, cuentaReal, sesion } = useApp()
  const uid = sesion?.user?.id
  const sinLeer = useSinLeer()
  const [todos, setTodos] = useState(false)
  useBotonAtras(true, onCerrar)
  useEffect(() => {
    const tecla = (e) => e.key === 'Escape' && onCerrar()
    window.addEventListener('keydown', tecla)
    const antes = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', tecla); document.body.style.overflow = antes }
  }, [onCerrar])
  const mis = useConsulta(async () => {
    const activo = (t, campos) => q(supabase.from(t).select(campos).eq('owner_id', uid).eq('estado_aprobacion', 'activo'))
    const [propios, empleos, rutas, prov] = await Promise.all([
      activo('comercios', 'id, nombre'),
      q(supabase.from('empleados_comercio').select('comercios(id, nombre, estado_aprobacion)').eq('user_id', uid).eq('estado', 'activo')),
      activo('rutas_ambulantes', 'id'), activo('proveedores', 'id'),
    ])
    return { negocios: [...propios, ...empleos.map((e) => e.comercios).filter((c) => c?.estado_aprobacion === 'activo')], ruta: rutas.length > 0, proveedor: prov.length > 0 }
  }, [uid], { activo: Boolean(cuentaReal && uid) })

  const negocios = [...(mis.data?.negocios ?? [])].sort((a, b) => (sinLeer.por[b.id] ?? 0) - (sinLeer.por[a.id] ?? 0) || a.nombre.localeCompare(b.nombre))
  const activa = perfil?.estado === 'activo'
  const modos = [
    activa && perfil?.rol === 'admin' && ['/admin', ShieldCheck, 'Panel de Coordinador'],
    mis.data?.ruta && ['/ambulante', Route, 'Voy pasando'],
    activa && ['repartidor', 'admin'].includes(perfil?.rol) && ['/repartidor', Bike, 'Repartir pedidos'],
    mis.data?.proveedor && ['/proveedor', Truck, 'Vender a tiendas'],
    activa && ['censista', 'admin'].includes(perfil?.rol) && ['/censo', ClipboardList, 'Censo de negocios'],
  ].filter(Boolean)
  const fila = 'flex min-h-[52px] w-full items-center gap-3 rounded-xl px-3 text-left text-base font-bold text-stone-900 active:bg-stone-100'
  const caja = 'relative flex min-h-[76px] flex-col justify-between rounded-2xl bg-white p-3 text-left text-[15px] font-bold leading-tight text-stone-900 ring-1 ring-stone-200'
  const Globo = ({ n, className }) => (n > 0 ? <span className={cx('flex h-6 min-w-6 items-center justify-center rounded-full bg-comal-500 px-1.5 text-xs font-black text-white', className)}>{n > 99 ? '99+' : n}</span> : null)

  return createPortal(
    <div className="fixed inset-0 z-[55]" role="dialog" aria-modal="true" aria-label="Menú">
      <div className="absolute inset-0 animate-fade-in bg-stone-900/50" onClick={onCerrar} />
      <div className="absolute inset-y-0 left-0 flex w-[86%] max-w-sm animate-slide-right flex-col bg-stone-100 font-redonda shadow-2xl">
        <div className="flex items-center gap-2 bg-vecinal-700 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] text-white">
          <Link to="/cuenta" onClick={onCerrar} className="flex min-w-0 flex-1 items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/20"><UserRound className="h-6 w-6" /></span>
            <span className="min-w-0"><span className="block truncate text-lg font-black">{cuentaReal ? perfil?.nombre || 'Vecino/a' : 'Entrá a tu cuenta'}</span>
              <span className="block text-sm text-white/85">{cuentaReal ? 'Ver mi cuenta' : 'O creá una, es gratis'}</span></span>
          </Link>
          <button type="button" onClick={onCerrar} aria-label="Cerrar menú" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"><X className="h-6 w-6" /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-3 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {(negocios.length > 0 || modos.length > 0) && (
            <section>
              <h2 className="px-3 pb-1 text-sm font-bold text-stone-500">{negocios.length > 1 ? 'Mis negocios' : negocios.length ? 'Mi negocio' : 'Mi trabajo'}</h2>
              <div className="rounded-2xl bg-white p-1 ring-1 ring-stone-200">
                {(todos ? negocios : negocios.slice(0, 5)).map((c) => (
                  <Link key={c.id} to={`/mostrador?negocio=${c.id}`} onClick={onCerrar} className={fila}><Store className="h-5 w-5 shrink-0 text-vecinal-700" /><span className="min-w-0 flex-1 truncate">{c.nombre}</span><Globo n={sinLeer.por[c.id]} /><ChevronRight className="h-5 w-5 shrink-0 text-stone-400" /></Link>
                ))}
                {negocios.length > 5 && <button type="button" onClick={() => setTodos(!todos)} className="min-h-[44px] w-full text-sm font-bold text-vecinal-700 underline">{todos ? 'Ver menos' : `Ver los ${negocios.length}`}</button>}
                {modos.map(([to, Icono, texto]) => <Link key={to} to={to} onClick={onCerrar} className={fila}><Icono className="h-5 w-5 shrink-0 text-vecinal-700" /><span className="flex-1">{texto}</span><ChevronRight className="h-5 w-5 shrink-0 text-stone-400" /></Link>)}
              </div>
            </section>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Link to="/notificaciones" onClick={onCerrar} className={caja}><Bell className="h-6 w-6 text-comal-600" />Notificaciones<Globo n={sinLeer.total} className="absolute right-2.5 top-2.5" /></Link>
            <Link to="/mis-pedidos" onClick={onCerrar} className={caja}><Receipt className="h-6 w-6 text-vecinal-700" />Mis pedidos</Link>
            <Link to="/mis-pedidos?vista=citas" onClick={onCerrar} className={caja}><CalendarCheck className="h-6 w-6 text-vecinal-700" />Mis citas</Link>
            <Link to="/?ver=servicios&mias=1" onClick={onCerrar} className={caja}><Hammer className="h-6 w-6 text-vecinal-700" />Mis publicaciones</Link>
            <Link to="/listas" onClick={onCerrar} className={caja}><ListChecks className="h-6 w-6 text-vecinal-700" />Mis listas</Link>
            {[['comida', UtensilsCrossed, 'Comida y tiendas'], ['servicios', Scissors, 'Servicios'], ['garaje', Tag, 'Venta de garaje'], ['rutas', Carreton, 'Vendedores ambulantes']].map(([v, Icono, texto]) => (
              <button key={v} type="button" onClick={() => onIr(v)} className={caja}><Icono className="h-6 w-6 text-vecinal-700" />{texto}</button>
            ))}
            <button type="button" onClick={onDireccion} className={caja}><MapPin className="h-6 w-6 text-vecinal-700" />Mi dirección</button>
          </div>
          <div className="rounded-2xl bg-white p-1 ring-1 ring-stone-200">
            <Link to="/cuenta?registrar=comercio" onClick={onCerrar} className={fila}><Store className="h-5 w-5 text-stone-500" />{negocios.length ? 'Agregar otro negocio' : 'Registrar mi negocio'}</Link>
            <button type="button" onClick={() => onHoja('invitar')} className={fila}><Share2 className="h-5 w-5 text-stone-500" />Invitar a mis vecinos</button>
            <button type="button" onClick={() => onHoja('ayuda')} className={fila}><LifeBuoy className="h-5 w-5 text-stone-500" />Ayuda</button>
          </div>
          <p className="text-center text-sm text-stone-500"><Link to="/privacidad" onClick={onCerrar} className="underline">Privacidad</Link> · <Link to="/terminos" onClick={onCerrar} className="underline">Condiciones</Link></p>
        </div>
      </div>
    </div>,
    document.body,
  )
}
