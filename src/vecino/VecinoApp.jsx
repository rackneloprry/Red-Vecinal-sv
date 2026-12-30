/**
 * Vista principal del vecino: encabezado con dirección, búsqueda, interruptor
 * de vecindarios cercanos, 4 pestañas, carrito flotante y acceso a "Mis pedidos".
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Search, MapPin, UtensilsCrossed, Scissors, Tag, Receipt, UserRound, Info, ShoppingBag, ListChecks, Home, LocateFixed, Loader2, ChevronLeft, Mic, Compass, Menu } from 'lucide-react'
import { Carreton } from '../components/IconosPropios.jsx'
import Inicio, { ATAJOS, HojaTienda } from './Inicio.jsx'
import PerfilNegocio from './PerfilNegocio.jsx'
import { useTiendasCercanas } from './Pedir.jsx'
import { useUsarMiUbicacion, permisoUbicacion } from './MiUbicacion.jsx'
import { useBotonAtras, useDobleAtrasParaSalir } from '../hooks/useBotonAtras.js'
import { useVoz } from '../hooks/useVoz.js'
import { useApp } from '../context/AppContext.jsx'
import { supabase } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd } from '../lib/formato.js'
import { calcularEnvio } from '../lib/negocio.js'
import { Hoja, Boton, Cargando, ErrorCaja, cx } from '../components/ui.jsx'
import Bienvenida, { FormUbicacion } from './Ubicacion.jsx'
import EscuchandoVoz, { ErrorVoz } from '../components/EscuchandoVoz.jsx'
import { BotonInstalarArriba } from '../components/InstalarApp.jsx'
import MenuLateral from './MenuLateral.jsx'
import Campana from '../components/Campana.jsx'
import BuscadorColonia from '../components/BuscadorColonia.jsx'
import ComidaTab from './ComidaTab.jsx'
import { FiadoProvider } from './Fiado.jsx'
import { useCatalogo } from '../hooks/useCatalogo.js'
import { useAvisoRespuestas } from './Pedir.jsx'
import { horaSV, renglonesDeFrase } from '../lib/entender.js'
import { hoySV } from '../lib/agendaDias.js'
import { juntar } from '../lib/compras.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { BarraVarios, ResultadoVarios } from './BuscadorVarios.jsx'

// Se descargan aparte: el inicio abre más rápido con datos móviles
const SECCIONES = { servicios: () => import('./ServiciosTab.jsx'), garaje: () => import('./GarajeTab.jsx'), rutas: () => import('./RutasTab.jsx'), pagar: () => import('./Checkout.jsx') }
const ServiciosTab = lazy(SECCIONES.servicios)
const GarajeTab = lazy(SECCIONES.garaje)
const RutasTab = lazy(SECCIONES.rutas)
const Checkout = lazy(SECCIONES.pagar)

const PESTANAS = [
  { id: 'comida', nombre: 'Comida', largo: 'Comida y Diario', icono: UtensilsCrossed },
  { id: 'servicios', nombre: 'Servicios', largo: 'Barrio y Servicios', icono: Scissors },
  { id: 'garaje', nombre: 'Garaje', largo: 'Venta de Garaje', icono: Tag },
  { id: 'rutas', nombre: 'Ambulantes', largo: 'Vendedores ambulantes', icono: Carreton },
]


/** Lo más pedido en la Red a esta hora y lo que este vecino pide siempre (solo conteos). */
export function useRanking() {
  const { sesion } = useApp()
  const uid = sesion?.user?.id
  const r = useConsulta(async () => {
    if (!uid) return { red: {}, mios: {} }
    const [red, mios] = await Promise.all([
      supabase.rpc('mas_pedidos', { p_hora: horaSV() }),
      supabase.rpc('mis_frecuentes'),
    ])
    return {
      red: Object.fromEntries((red.data ?? []).map((x) => [x.producto_id, Number(x.veces)])),
      mios: Object.fromEntries((mios.data ?? []).map((x) => [x.producto_id, Number(x.veces)])),
    }
  }, [uid])
  return r.data
}

function CarritoFlotante({ catalogo, onAbrir }) {
  const { carrito, anillo } = useApp()
  const comercio = catalogo?.comercios.find((c) => c.id === carrito.comercio_id)
  const cantidad = carrito.items.reduce((s, i) => s + i.cantidad, 0)
  if (!cantidad || !comercio) return null
  const subtotal = carrito.items.reduce((s, i) => s + i.precio * i.cantidad, 0)
  const envio = calcularEnvio({ comercio, anillo: anillo(comercio.colonia_id), subtotal, hayComboGratis: carrito.items.some((i) => i.incluye_envio_gratis), tipoEntrega: 'domicilio' })
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-40 px-4">
      <button type="button" onClick={onAbrir}
        className="pointer-events-auto mx-auto flex w-full max-w-md animate-slide-up items-center gap-3 rounded-2xl bg-vecinal-700 px-4 py-3 text-white shadow-xl shadow-vecinal-900/30 active:scale-[.98]">
        <span className="relative"><ShoppingBag className="h-6 w-6" />
          <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-maiz-400 px-1 text-[11px] font-extrabold text-stone-900">{cantidad}</span>
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-sm font-bold">Ver mi pedido</span>
          <span className="block truncate text-xs text-vecinal-100">{comercio.nombre}{envio.gratis ? ' · Envío gratis' : ''}</span>
        </span>
        <span className="text-base font-extrabold">{usd(subtotal)}</span>
      </button>
    </div>
  )
}

export default function VecinoApp() {
  const { ubicacion, setUbicacion, visita, setVisita, zona, coloniaPorId, cargarColonias, sesion, avisar, errorSesion, perfilNegocio, abrirPerfil, carrito } = useApp()
  const { id: idRuta } = useParams()
  const [tiendaId, setTiendaId] = useState(null)
  const [otroLugar, setOtroLugar] = useState(false) // hoja "Otro lugar"
  const [permiso, setPermiso] = useState('prompt')
  const mirando = visita?.modo === 'explorar'
  const navigate = useNavigate()
  const [vista, setVista] = useState('inicio')
  const [subInicial, setSubInicial] = useState(null)
  const [busqueda, setBusqueda] = useState('')
  // Varios productos a la vez: quedan en el teléfono por si cierra la app a medias
  const [elegidos, setElegidosEstado] = useState(() => leerPref('buscador:elegidos', []))
  const [buscado, setBuscado] = useState(false)
  const [sugiriendo, setSugiriendo] = useState(false) // con las sugerencias abiertas, lo de abajo no se mueve
  const setElegidos = useCallback((x) => { setElegidosEstado(x); guardarPref('buscador:elegidos', x.length ? x : null); if (!x.length) setBuscado(false) }, [])
  useBotonAtras(buscado, () => setBuscado(false))
  const [editando, setEditando] = useState(false)
  const [checkout, setCheckout] = useState(false)
  const catalogo = useCatalogo([perfilNegocio, tiendaId])
  // Ya con el inicio a la vista, se trae lo demás para que abra al instante
  useEffect(() => { const t = setTimeout(() => Object.values(SECCIONES).forEach((f) => f().catch(() => {})), 4000); return () => clearTimeout(t) }, [])
  const ranking = useRanking()
  const uid = sesion?.user?.id
  const mi = useUsarMiUbicacion()
  // "Otro lugar": si el teléfono ya dio permiso, se usa la ubicación de una vez; si no (o si
  // resulta que está en su casa), se abre la hoja para buscar el lugar o usar la ubicación.
  const abrirOtroLugar = async () => {
    const p = await permisoUbicacion()
    setPermiso(p)
    if (p === 'granted' && !visita) mi.ubicar({ siEnCasa: () => setOtroLugar(true) })
    else setOtroLugar(true)
  }
  useAvisoRespuestas(catalogo.data)
  // Enlace compartido red-vecinal.online/negocio/ID: abre el perfil de ese negocio
  useEffect(() => { if (idRuta) { abrirPerfil(idRuta); navigate('/', { replace: true }) } }, [idRuta]) // eslint-disable-line react-hooks/exhaustive-deps
  const cercanas = useTiendasCercanas(catalogo.data)
  const { intentar, modal: modalAgregar } = useAgregarConConfirmacion()
  const perfilC = perfilNegocio ? catalogo.data?.comercios.find((c) => c.id === perfilNegocio) : null
  const tiendaC = tiendaId ? catalogo.data?.comercios.find((c) => c.id === tiendaId) : null
  const pedirDesdePerfil = (c) => {
    abrirPerfil(null)
    if (c.categoria === 'comida') setTiendaId(c.id)
    else { setVista('servicios'); setSubInicial(c.subcategoria); setBusqueda(c.nombre); window.scrollTo({ top: 0 }) }
  }
  const perfil = perfilC && (
    <PerfilNegocio comercio={perfilC} productos={catalogo.data?.porComercio[perfilC.id] ?? []} onPedir={() => pedirDesdePerfil(perfilC)} onCerrar={() => abrirPerfil(null)} />
  )

  const activos = useConsulta(
    async () => {
      if (!uid) return 0
      const [p, c, d] = await Promise.all([
        supabase.from('pedidos').select('id', { count: 'exact', head: true }).eq('cliente_id', uid).not('estado', 'in', '(entregado,cancelado)'),
        supabase.from('citas').select('id', { count: 'exact', head: true }).eq('cliente_id', uid).in('estado', ['pendiente', 'confirmada', 'en_atencion']).gte('fecha', hoySV()),
        supabase.from('solicitudes_dias').select('id', { count: 'exact', head: true }).eq('cliente_id', uid).neq('estado', 'cancelada').gte('hasta', hoySV()),
      ])
      return (p.count ?? 0) + (c.count ?? 0) + (d.count ?? 0)
    },
    [uid],
    { tablas: uid ? [{ tabla: 'pedidos', filtro: `cliente_id=eq.${uid}` }, { tabla: 'citas', filtro: `cliente_id=eq.${uid}` }, { tabla: 'solicitudes_dias', filtro: `cliente_id=eq.${uid}` }] : [] },
  )

  const ir = (v, sub = null) => { setVista(v); setSubInicial(sub); setBusqueda(''); window.scrollTo({ top: 0 }) }
  // Desde un aviso: abre esa sección (/?ver=servicios)
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const v = params.get('ver')
    if (!v) return
    setParams((p) => { p.delete('ver'); return p }, { replace: true })
    if (PESTANAS.some((x) => x.id === v)) setTimeout(() => ir(v), 50)
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps
  // En una sección (Comida, Servicios…), "atrás" del teléfono vuelve al inicio
  useBotonAtras(vista !== 'inicio', () => ir('inicio'))
  // En la pantalla principal: primer "atrás" sube, actualiza y avisa; el segundo sale
  useDobleAtrasParaSalir(vista === 'inicio', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
    catalogo.recargar?.()
    avisar('Tocá atrás otra vez para salir')
  })
  const props = useMemo(() => ({ catalogo: catalogo.data, ranking, busqueda, abrirCarrito: () => setCheckout(true) }), [catalogo.data, ranking, busqueda])

  // El buscador ya no se ve: aparece la lupa arriba a la izquierda
  const cajaBuscar = useRef(null)
  const campoBuscar = useRef(null)
  const [lupa, setLupa] = useState(false)
  const [menu, setMenu] = useState(false)
  const cerrarMenu = useCallback(() => setMenu(false), [])
  const sinLugar = !ubicacion && !visita
  useEffect(() => {
    if (!cajaBuscar.current) return undefined
    const o = new IntersectionObserver(([e]) => setLupa(!e.isIntersecting && e.boundingClientRect.top < 100), { rootMargin: '-64px 0px 0px 0px' })
    o.observe(cajaBuscar.current)
    return () => o.disconnect()
  }, [sinLugar])
  const irABuscar = () => { campoBuscar.current?.focus({ preventScroll: true }); window.scrollTo({ top: 0 }) }

  if (sinLugar) return <><Bienvenida />{perfil}</>
  const col = coloniaPorId[zona?.colonia_id]
  const casa = coloniaPorId[ubicacion?.colonia_id]
  const actual = PESTANAS.find((p) => p.id === vista)
  const tituloSub = subInicial ? ATAJOS.find((a) => a.sub === subInicial)?.n : null
  const titulo = tituloSub ?? actual?.largo
  const fondo = visita ? 'bg-maiz-700' : 'bg-vecinal-700'

  return (
    <FiadoProvider>
    <div className="mx-auto min-h-dvh max-w-md bg-crema font-redonda sm:border-x sm:border-stone-200 sm:shadow-xl">
      {/* Fijo al bajar: ☰, dónde estás y la campana. El buscador se va y queda como lupa a la izquierda. */}
      <header className={cx('sticky top-0 z-30 px-2 pt-[calc(env(safe-area-inset-top)+0.25rem)] text-white', fondo, lupa && 'shadow-md')}>
        <div className="flex h-14 items-center gap-1">
          <button type="button" onClick={() => setMenu(true)} aria-label="Abrir menú" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"><Menu className="h-7 w-7" /></button>
          {vista !== 'inicio' && <button type="button" onClick={() => ir('inicio')} className="flex h-11 shrink-0 items-center rounded-xl pr-2 text-base font-extrabold" aria-label="Volver al inicio"><ChevronLeft className="h-6 w-6" />{!lupa && 'Inicio'}</button>}
          {lupa && <button type="button" onClick={irABuscar} aria-label="Buscar" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"><Search className="h-6 w-6" /></button>}
          {vista === 'inicio' && !visita ? (
            <button type="button" onClick={() => setEditando(true)} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 text-left" aria-label="Cambiar mi vecindario o dirección">
              <MapPin className="h-5 w-5 shrink-0" />
              <span className="line-clamp-2 min-w-0 flex-1 text-base font-black leading-tight">{casa?.corto}</span>
            </button>
          ) : <span className={cx('min-w-0 flex-1 truncate font-extrabold', vista === 'inicio' || lupa ? 'text-base' : 'text-right text-sm text-white/85')}>{lupa && vista !== 'inicio' ? titulo : visita ? `${mirando ? 'Viendo' : 'Estás en'} ${col?.corto ?? ''}` : casa?.corto}</span>}
          <Campana />
          {vista === 'inicio' && !visita && !lupa && <BotonInstalarArriba onCambiar={() => setEditando(true)} />}
        </div>
      </header>
      <div className={cx('rounded-b-[26px] px-4 pb-4 pt-2 text-white', fondo)}>
        {vista === 'inicio' ? (
          <>
            <div className="grid grid-cols-2 rounded-2xl bg-black/20 p-1">
              <button type="button" aria-pressed={!visita} onClick={() => visita && (ubicacion ? setVisita(null) : setEditando(true))} className={cx('flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-base font-black', !visita && 'bg-white text-vecinal-800')}><Home className="h-5 w-5" /> Mi casa</button>
              <button type="button" aria-pressed={Boolean(visita)} onClick={abrirOtroLugar} disabled={mi.cargando} className={cx('flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl text-base font-black', visita && 'bg-white text-amber-800')}>
                {mi.cargando ? <Loader2 className="h-5 w-5 animate-spin" /> : <Compass className="h-5 w-5" />} Otro lugar
              </button>
            </div>
            {visita ? (
              <>
                <p className="mt-3 text-base leading-snug text-amber-100">{mirando ? 'Esto es lo que hay en este vecindario y alrededor.' : 'Esto es lo que hay cerca de vos ahora.'}{ubicacion ? ' Tu dirección de casa sigue guardada.' : ''}</p>
                <button type="button" onClick={abrirOtroLugar} className="mt-2.5 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-white/15 px-3.5 text-[15px] font-extrabold"><Search className="h-[18px] w-[18px]" /> Buscar otro lugar</button>
              </>
            ) : <h1 className="mt-3.5 text-[28px] font-black leading-tight">¿Qué necesitás hoy?</h1>}
          </>
        ) : <h1 className="text-[22px] font-black leading-tight">{titulo}</h1>}
        <div ref={cajaBuscar}>
          {vista === 'inicio' ? (
            <BarraVarios campo={campoBuscar} texto={busqueda} onTexto={setBusqueda} elegidos={elegidos} onElegidos={setElegidos} buscado={buscado} abierto={sugiriendo} setAbierto={setSugiriendo} catalogo={catalogo.data} ranking={ranking}
              onBuscar={(items) => setBuscado(items.length > 0)} onNegocio={(c) => { setBusqueda(''); abrirPerfil(c.id) }}>
              <BotonVozBuscar onTexto={(t) => { const r = renglonesDeFrase(t); if (r.length > 1 || elegidos.length) { setElegidos(juntar(elegidos, r)); setBusqueda('') } else setBusqueda(t) }} />
            </BarraVarios>
          ) : (
            <div className="mt-3 flex items-center gap-2.5 rounded-[18px] bg-white py-1.5 pl-4 pr-1.5">
              <Search className="h-[22px] w-[22px] shrink-0 text-stone-500" />
              <input ref={campoBuscar} type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} aria-label="Buscar"
                placeholder={`Buscar en ${actual?.largo ?? 'la Red'}…`} className="h-11 min-w-0 flex-1 border-0 bg-transparent text-[17px] text-stone-900 outline-none placeholder:text-stone-400" />
              <BotonVozBuscar onTexto={setBusqueda} />
            </div>
          )}
        </div>
      </div>
      <MenuLateral abierto={menu} onCerrar={cerrarMenu} onIr={ir} onDireccion={() => setEditando(true)} />

      <main className="px-4 pb-40 pt-5">
        {errorSesion && <div className="mb-3"><ErrorCaja error={errorSesion} /></div>}
        {catalogo.error && <ErrorCaja error={catalogo.error} onReintentar={catalogo.recargar} />}
        {catalogo.cargando || !catalogo.data ? !catalogo.error && <Cargando /> : (
          <Suspense fallback={<Cargando />}>
            {vista === 'inicio' && (buscado && elegidos.length > 0 ? <ResultadoVarios elegidos={elegidos} onElegidos={setElegidos} catalogo={catalogo.data} abrirCarrito={props.abrirCarrito} onOtro={irABuscar} /> : <Inicio {...props} busqueda={sugiriendo ? '' : busqueda} onIr={ir} />)}
            {vista === 'comida' && <ComidaTab key={`c-${subInicial}`} {...props} subInicial={subInicial} />}
            {vista === 'servicios' && <ServiciosTab key={`s-${subInicial}`} {...props} subInicial={subInicial} />}
            {vista === 'garaje' && <GarajeTab busqueda={busqueda} />}
            {vista === 'rutas' && <RutasTab busqueda={busqueda} />}
          </Suspense>
        )}
      </main>

      <CarritoFlotante catalogo={catalogo.data} onAbrir={() => setCheckout(true)} />

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto grid max-w-md grid-cols-4">
          <button type="button" onClick={() => ir('inicio')} aria-current={vista === 'inicio' ? 'page' : undefined}
            className={cx('flex min-h-[60px] flex-col items-center justify-center gap-0.5 text-[13px] font-extrabold', vista === 'inicio' ? 'text-vecinal-700' : 'text-stone-600')}>
            <Home className="h-6 w-6" /> Inicio
          </button>
          <Link to="/mis-pedidos" className="relative flex min-h-[60px] flex-col items-center justify-center gap-0.5 text-[13px] font-extrabold text-stone-600">
            <Receipt className="h-6 w-6" /> <span className="whitespace-nowrap text-[12px] tracking-tight">Pedidos y citas</span>
            {activos.data > 0 && <span className="absolute right-[22%] top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-maiz-400 px-1 text-[11px] font-black text-stone-900">{activos.data}</span>}
          </Link>
          <Link to="/listas" className="flex min-h-[60px] flex-col items-center justify-center gap-0.5 text-[13px] font-extrabold text-stone-600"><ListChecks className="h-6 w-6" /> Mis listas</Link>
          <Link to="/cuenta" className="flex min-h-[60px] flex-col items-center justify-center gap-0.5 text-[13px] font-extrabold text-stone-600"><UserRound className="h-6 w-6" /> Mi cuenta</Link>
        </div>
      </nav>

      <Hoja abierta={editando} onCerrar={() => setEditando(false)} titulo={ubicacion ? 'Mi casa' : 'Elegí tu casa'}>
        <FormUbicacion inicial={ubicacion ?? (visita ? { colonia_id: visita.colonia_id } : null)} textoBoton="Guardar dirección" onGuardar={(u) => { setUbicacion(u); setVisita(null); setEditando(false); avisar('Dirección guardada') }} />
      </Hoja>
      {mi.vista}
      <Hoja abierta={otroLugar} onCerrar={() => setOtroLugar(false)} titulo="Otro lugar">
        <p className="mb-3 text-base leading-snug text-stone-700">Mirá qué negocios hay en cualquier lugar, aunque no vivas ni estés ahí. Tu casa no cambia.</p>
        {otroLugar && (permiso !== 'granted' || mirando) && (
          <button type="button" onClick={() => { setOtroLugar(false); mi.ubicar() }} disabled={mi.cargando}
            className="mb-3 flex min-h-[60px] w-full items-center gap-3 rounded-2xl border-2 border-vecinal-200 bg-vecinal-50 px-4 text-left">
            {mi.cargando ? <Loader2 className="h-6 w-6 shrink-0 animate-spin text-vecinal-700" /> : <LocateFixed className="h-6 w-6 shrink-0 text-vecinal-700" />}
            <span><span className="block text-lg font-black text-vecinal-800">Usar mi ubicación</span><span className="block text-sm text-stone-600">Lo que hay donde estás ahora</span></span>
          </button>
        )}
        {otroLugar && <p className="mb-2 text-sm font-bold text-stone-600">O buscá el lugar por su nombre</p>}
        {otroLugar && (
          <BuscadorColonia explorar placeholder="Escribí el nombre del lugar" onElegir={async (c) => {
            await cargarColonias([c.id])
            if (c.id === ubicacion?.colonia_id) { setVisita(null); avisar('Ese es tu vecindario') }
            else setVisita({ colonia_id: c.id, lat: c.lat != null ? Number(c.lat) : null, lng: c.lng != null ? Number(c.lng) : null, modo: 'explorar' })
            setOtroLugar(false); ir('inicio')
          }} />
        )}
      </Hoja>

      {perfil}
      {tiendaC && <HojaTienda comercio={tiendaC} catalogo={catalogo.data} ranking={ranking} cercanas={cercanas} onAgregar={intentar} abrirCarrito={() => { setTiendaId(null); setCheckout(true) }} onCerrar={() => setTiendaId(null)} />}
      {modalAgregar}
      {checkout && catalogo.data && (!carrito.comercio_id || catalogo.listo(carrito.comercio_id)) && (
        <Suspense fallback={null}><Checkout catalogo={catalogo.data} onCerrar={() => setCheckout(false)}
          onCreado={(pedido) => { setElegidos([]); setCheckout(false); navigate(`/mis-pedidos?nuevo=${pedido.id}`) }} /></Suspense>
      )}
    </div>
    </FiadoProvider>
  )
}

/** Micrófono junto al buscador del inicio: lo que dice el vecino se escribe en la búsqueda. */
function BotonVozBuscar({ onTexto }) {
  const voz = useVoz({ onTexto })
  if (!voz.disponible) return null
  return (
    <>
      <button type="button" onClick={voz.escuchando ? voz.parar : voz.empezar} aria-label={voz.escuchando ? 'Dejar de escuchar' : 'Decirlo con la voz'}
        className={cx('flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px]', voz.escuchando ? 'bg-red-500 text-white' : 'bg-maiz-100 text-maiz-700')}>
        <Mic className="h-[22px] w-[22px]" />
      </button>
      <EscuchandoVoz voz={voz} ejemplo="Por ejemplo: “pupusas”, “barbero” o “Tiendita Lidia”" />
      {voz.error && <ErrorVoz texto={voz.error} />}
    </>
  )
}

/** Aviso cuando se activa el respaldo aledaño automáticamente. */
export function AvisoRespaldo({ visible, que = 'resultados' }) {
  const { zona: ubicacion, coloniaPorId, setVerVecinas } = useApp()
  if (!visible) return null
  return (
    <div className="mb-3 flex gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <Info className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p>Todavía no hay {que} en <b>{coloniaPorId[ubicacion?.colonia_id]?.corto}</b>. Te mostramos <b>vecindarios cercanos</b>.</p>
        <button type="button" onClick={() => setVerVecinas(true)} className="mt-1 text-xs font-semibold underline underline-offset-2">Ver siempre vecindarios cercanos</button>
      </div>
    </div>
  )
}

/** Modal cuando el carrito ya tiene productos de otro comercio. */
export function useAgregarConConfirmacion() {
  const { agregar, avisar } = useApp()
  const [pendiente, setPendiente] = useState(null)
  const intentar = (comercio, producto) => {
    if (!agregar(comercio, producto)) setPendiente({ comercio, producto })
    else avisar(`Agregado: ${producto.nombre}`)
  }
  const modal = (
    <Hoja abierta={Boolean(pendiente)} onCerrar={() => setPendiente(null)} titulo="¿Empezar otro pedido?"
      pie={<div className="grid grid-cols-2 gap-2">
        <Boton variante="contorno" onClick={() => setPendiente(null)}>Mantener</Boton>
        <Boton onClick={() => { agregar(pendiente.comercio, pendiente.producto, { reemplazar: true }); avisar(`Pedido nuevo con ${pendiente.comercio.nombre}`); setPendiente(null) }}>Vaciar y agregar</Boton>
      </div>}>
      <p className="text-sm text-stone-600">Cada pedido va a un solo comercio. ¿Vaciamos tu carrito para pedirle a <b>{pendiente?.comercio.nombre}</b>?</p>
    </Hoja>
  )
  return { intentar, modal }
}
