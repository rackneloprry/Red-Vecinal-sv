/**
 * Vista principal del vecino: encabezado con dirección, búsqueda, interruptor
 * de colonias vecinas, 4 pestañas, carrito flotante y acceso a "Mis pedidos".
 */
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Search, MapPin, UtensilsCrossed, Scissors, Tag, Route, Receipt, UserRound, Info, ShoppingBag, ListChecks } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, direccionTexto } from '../lib/formato.js'
import { calcularEnvio } from '../lib/negocio.js'
import { Interruptor, Hoja, Boton, Cargando, ErrorCaja, cx } from '../components/ui.jsx'
import Bienvenida, { FormUbicacion } from './Ubicacion.jsx'
import ComidaTab from './ComidaTab.jsx'
import ServiciosTab from './ServiciosTab.jsx'
import GarajeTab from './GarajeTab.jsx'
import RutasTab from './RutasTab.jsx'
import Checkout from './Checkout.jsx'
import { FiadoProvider } from './Fiado.jsx'
import { useCatalogo } from '../hooks/useCatalogo.js'
import { useAvisoRespuestas } from './Pedir.jsx'
import { horaSV } from '../lib/entender.js'

const PESTANAS = [
  { id: 'comida', nombre: 'Comida', largo: 'Comida y Diario', icono: UtensilsCrossed },
  { id: 'servicios', nombre: 'Servicios', largo: 'Barrio y Servicios', icono: Scissors },
  { id: 'garaje', nombre: 'Garaje', largo: 'Venta de Garaje', icono: Tag },
  { id: 'rutas', nombre: 'Ambulantes', largo: 'Vendedores ambulantes', icono: Route },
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
  const { ubicacion, setUbicacion, coloniaPorId, verVecinas, setVerVecinas, sesion, avisar, errorSesion } = useApp()
  const navigate = useNavigate()
  const [pestana, setPestana] = useState('comida')
  const [busqueda, setBusqueda] = useState('')
  const [editando, setEditando] = useState(false)
  const [checkout, setCheckout] = useState(false)
  const catalogo = useCatalogo()
  const ranking = useRanking()
  const uid = sesion?.user?.id
  useAvisoRespuestas(catalogo.data)

  const activos = useConsulta(
    async () => {
      if (!uid) return 0
      const [p, c] = await Promise.all([
        supabase.from('pedidos').select('id', { count: 'exact', head: true }).eq('cliente_id', uid).not('estado', 'in', '(entregado,cancelado)'),
        supabase.from('citas').select('id', { count: 'exact', head: true }).eq('cliente_id', uid).in('estado', ['pendiente', 'confirmada', 'en_atencion']),
      ])
      return (p.count ?? 0) + (c.count ?? 0)
    },
    [uid],
    { tablas: uid ? [{ tabla: 'pedidos', filtro: `cliente_id=eq.${uid}` }, { tabla: 'citas', filtro: `cliente_id=eq.${uid}` }] : [] },
  )

  const actual = PESTANAS.find((p) => p.id === pestana)
  const props = useMemo(() => ({ catalogo: catalogo.data, ranking, busqueda, abrirCarrito: () => setCheckout(true) }), [catalogo.data, ranking, busqueda])

  if (!ubicacion) return <Bienvenida />
  const col = coloniaPorId[ubicacion.colonia_id]

  return (
    <FiadoProvider>
    <div className="mx-auto min-h-dvh max-w-md bg-stone-100 sm:border-x sm:border-stone-200 sm:shadow-xl">
      <header className="sticky top-0 z-30 bg-vecinal-800 pt-[env(safe-area-inset-top)] text-white shadow-md">
        <div className="flex items-center gap-2 px-4 pb-2 pt-3">
          <button type="button" onClick={() => setEditando(true)} className="min-w-0 flex-1 text-left" aria-label="Cambiar mi dirección">
            <span className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-vecinal-200"><MapPin className="h-3 w-3" /> Entregar en</span>
            <span className="block truncate text-[15px] font-bold leading-tight">{col?.corto} · {direccionTexto(ubicacion)}</span>
          </button>
          <Link to="/listas" className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/20" aria-label="Mis listas de compra"><ListChecks className="h-5 w-5" /></Link>
          <Link to="/mis-pedidos" className="relative flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/20" aria-label="Mis pedidos y turnos">
            <Receipt className="h-5 w-5" />
            {activos.data > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-maiz-400 px-1 text-[11px] font-extrabold text-stone-900">{activos.data}</span>}
          </Link>
          <Link to="/cuenta" className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/20" aria-label="Mi cuenta"><UserRound className="h-5 w-5" /></Link>
        </div>
        <div className="px-4 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder={`Buscar en ${actual.largo}…`}
              className="w-full rounded-xl border-0 bg-white py-2.5 pl-9 pr-3 text-base text-stone-900 outline-none placeholder:text-stone-400 focus:ring-2 focus:ring-maiz-300" />
          </div>
        </div>
        <div className="bg-vecinal-900/40 px-4 py-2">
          <Interruptor id="vecinas" claro activo={verVecinas} onChange={setVerVecinas} etiqueta={<span className="text-[13px] font-medium">Ver colonias vecinas</span>} />
        </div>
      </header>

      <main className="px-4 pb-40 pt-4">
        {errorSesion && <div className="mb-3"><ErrorCaja error={errorSesion} /></div>}
        {catalogo.error && <ErrorCaja error={catalogo.error} onReintentar={catalogo.recargar} />}
        {catalogo.cargando && !catalogo.data ? <Cargando /> : (
          <>
            {pestana === 'comida' && <ComidaTab {...props} />}
            {pestana === 'servicios' && <ServiciosTab {...props} />}
            {pestana === 'garaje' && <GarajeTab busqueda={busqueda} />}
            {pestana === 'rutas' && <RutasTab busqueda={busqueda} />}
          </>
        )}
      </main>

      <CarritoFlotante catalogo={catalogo.data} onAbrir={() => setCheckout(true)} />

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="mx-auto grid max-w-md grid-cols-4">
          {PESTANAS.map((p) => (
            <button key={p.id} type="button" onClick={() => { setPestana(p.id); setBusqueda(''); window.scrollTo({ top: 0 }) }}
              className={cx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold', pestana === p.id ? 'text-vecinal-700' : 'text-stone-500')}
              aria-current={pestana === p.id ? 'page' : undefined}>
              <span className={cx('flex h-8 w-14 items-center justify-center rounded-full transition', pestana === p.id && 'bg-vecinal-100')}><p.icono className="h-5 w-5" /></span>
              {p.nombre}
            </button>
          ))}
        </div>
      </nav>

      <Hoja abierta={editando} onCerrar={() => setEditando(false)} titulo="Mi dirección de entrega">
        <FormUbicacion inicial={ubicacion} textoBoton="Guardar dirección" onGuardar={(u) => { setUbicacion(u); setEditando(false); avisar('Dirección actualizada') }} />
      </Hoja>

      {checkout && catalogo.data && (
        <Checkout catalogo={catalogo.data} onCerrar={() => setCheckout(false)}
          onCreado={(pedido) => { setCheckout(false); navigate(`/mis-pedidos?nuevo=${pedido.id}`) }} />
      )}
    </div>
    </FiadoProvider>
  )
}

/** Aviso cuando se activa el respaldo aledaño automáticamente. */
export function AvisoRespaldo({ visible, que = 'resultados' }) {
  const { ubicacion, coloniaPorId, setVerVecinas } = useApp()
  if (!visible) return null
  return (
    <div className="mb-3 flex gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <Info className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p>Todavía no hay {que} en <b>{coloniaPorId[ubicacion?.colonia_id]?.corto}</b>. Te mostramos <b>colonias vecinas</b>.</p>
        <button type="button" onClick={() => setVerVecinas(true)} className="mt-1 text-xs font-semibold underline underline-offset-2">Ver siempre colonias vecinas</button>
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
