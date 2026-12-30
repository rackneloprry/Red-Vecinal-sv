/**
 * Inicio simple del vecino: 8 botones grandes para ir directo a lo que busca,
 * "Tus tiendas" (favoritas y donde ya compró) y "Abiertas cerca de vos".
 * Con "Usar mi ubicación" fuera de casa: lo que ofrece la zona y lo más cerca, en minutos caminando.
 * Cada tienda se abre en una hoja con sus productos (la misma tarjeta de siempre).
 */
import { useMemo, useState } from 'react'
import { ChevronRight, Footprints, ShoppingBag, Store, Croissant, ChefHat, Scissors, Tag, Search, UtensilsCrossed, KeyRound, Hammer, Sparkles, Package } from 'lucide-react'
import { Canasto, LosQuePasan, PupusasServidas, Tortillas } from '../components/IconosPropios.jsx'
import { useApp } from '../context/AppContext.jsx'
import { supabase } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { etaDomicilio, etaRecoger, TARIFAS, ESTADO_TIENDA, subDe, nombreRubro } from '../lib/negocio.js'
import { diaSemanaLocal } from '../lib/formato.js'
import { metrosEntre } from '../lib/distancia.js'
import { buscarEn } from '../lib/entender.js'
import { Hoja, Interruptor, Vacio, InsigniaDemo, cx } from '../components/ui.jsx'
import { LogoNegocio } from '../components/Negocio.jsx'
import { Valoracion } from '../components/Valoracion.jsx'
import TarjetaComercio from './TarjetaComercio.jsx'
import { TarjetaAlquiler } from './Alquileres.jsx'
import NegociosLejanos, { useNegociosLejanos, coincideNegocio } from './NegociosLejanos.jsx'
import { esInmueble, flujoDe } from '../lib/negocio.js'
import { ProximaCita } from './MisCitas.jsx'
import Disponible from './Disponible.jsx'
import AvisosColonia from './AvisosColonia.jsx'
import Reportar from '../components/Reportar.jsx'
import RecomendarNegocio from './RecomendarNegocio.jsx'
import { TarjetaInvitar } from '../components/InvitarVecinos.jsx'
import { comoPregunta } from '../lib/compras.js'
import { MisPreguntas, PreguntarHoja, ProductosEncontrados, useTiendasCercanas } from './Pedir.jsx'
import { useAgregarConConfirmacion } from './VecinoApp.jsx'
import { useProximidad } from './useProximidad.js'
import { AvisoInvitacion } from '../components/Invitacion.jsx'

/** Los 8 botones: a qué pantalla llevan y con qué filtro. */
export const ATAJOS = [
  { id: 'tortillas', n: 'Tortillas', i: Tortillas, cl: 'bg-maiz-100 text-maiz-700', vista: 'comida', sub: 'tortilleria-molino' },
  { id: 'pan', n: 'Pan', i: Croissant, cl: 'bg-maiz-100 text-maiz-700', vista: 'comida', sub: 'pan-de-la-tarde' },
  { id: 'pupusas', n: 'Pupusas', i: PupusasServidas, tam: 'h-10 w-[50px]', cl: 'bg-orange-100 text-comal-600', vista: 'comida', sub: 'pupuseria' },
  { id: 'tienda', n: 'Tienda', i: Store, cl: 'bg-vecinal-100 text-vecinal-700', vista: 'comida', sub: 'tienda' },
  { id: 'casera', n: 'Comida casera', i: ChefHat, cl: 'bg-orange-100 text-comal-600', vista: 'comida', sub: 'comida-casera' },
  { id: 'servicios', n: 'Servicios', i: Scissors, cl: 'bg-vecinal-100 text-vecinal-700', vista: 'servicios' },
  { id: 'oficios', n: 'Oficios', i: Hammer, cl: 'bg-amber-100 text-amber-800', vista: 'servicios', sub: 'cat:oficios' },
  { id: 'belleza', n: 'Belleza', i: Sparkles, cl: 'bg-rose-100 text-rose-700', vista: 'servicios', sub: 'cat:belleza' },
  { id: 'alquileres', n: 'Alquileres', i: KeyRound, cl: 'bg-sky-100 text-sky-800', vista: 'servicios', sub: 'cat:alquileres' },
  { id: 'fletes', n: 'Fletes y mandados', i: Package, cl: 'bg-orange-100 text-comal-600', vista: 'servicios', sub: 'cat:fletes' },
  { id: 'garaje', n: 'Venta de garaje', i: Tag, cl: 'bg-maiz-100 text-maiz-700', vista: 'garaje' },
  { id: 'rutas', n: 'Los que pasan', i: LosQuePasan, tam: 'h-8 w-14', cl: 'bg-orange-100 text-comal-600', vista: 'rutas' },
]

const abierta = (c) => !['cerrado', 'agotado'].includes(c.estado_tienda)
const minutosCaminando = (m) => Math.max(1, Math.round(m / 80))

/** Una línea por negocio: logo, nombre, si está abierto y cuánto tarda. */
function FilaNegocio({ comercio, detalle, izquierda, onClick }) {
  const { taxonomia } = useApp()
  const oficio = flujoDe(taxonomia, comercio) === 'cotizacion_servicio' // no abre ni cierra: trabaja por solicitud
  const cfg = ESTADO_TIENDA[comercio.estado_tienda] ?? ESTADO_TIENDA.cerrado
  const estado = comercio.estado_tienda === 'preventa' && comercio.preventa_horario
    ? `Apartalo: ${comercio.preventa_horario.replace(/^sale\s+/i, 'sale ')}`
    : esInmueble(comercio) ? 'Se alquila' : oficio ? 'Agendá un día'
    : abierta(comercio) ? (comercio.categoria === 'comida' ? 'Abierta ahora' : 'Atiende hoy') : cfg.texto
  return (
    <button type="button" onClick={onClick}
      className="flex w-full items-center gap-3 rounded-[20px] bg-white p-3.5 text-left shadow-[0_1px_2px_rgba(6,78,59,.06),0_4px_14px_rgba(6,78,59,.07)] active:scale-[.99]">
      {izquierda ?? <LogoNegocio comercio={comercio} tamano="h-14 w-14" />}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-lg font-black leading-tight text-stone-900">{comercio.nombre} <InsigniaDemo visible={comercio.es_demo} className="align-middle" /></span>
        <Valoracion comercio={comercio} />
        <span className={cx('text-[15px] font-bold', esInmueble(comercio) || oficio ? 'text-sky-800' : abierta(comercio) ? (comercio.estado_tienda === 'preventa' ? 'text-maiz-700' : 'text-vecinal-700') : 'text-stone-500')}>{estado}</span>
        {detalle && <span className="text-[15px] text-stone-600">{detalle}</span>}
      </span>
      <ChevronRight className="h-6 w-6 shrink-0 text-stone-400" />
    </button>
  )
}

export default function Inicio({ catalogo, ranking, busqueda, abrirCarrito, onIr }) {
  const { anillo, infoNegocio, compararNegocios, verVecinas, setVerVecinas, visita, zona, coloniaPorId, taxonomia, abrirPerfil } = useApp()
  const [abiertoId, setAbiertoId] = useState(null)
  const [preguntar, setPreguntar] = useState(null)
  const cercanas = useTiendasCercanas(catalogo)
  const { intentar, modal } = useAgregarConConfirmacion()

  const activos = useMemo(() => catalogo.comercios.filter((c) => c.estado_aprobacion === 'activo'), [catalogo])
  const { items, respaldo } = useProximidad(activos, { busqueda: '', textoDe: (c) => c.nombre })
  const ordenados = useMemo(() => [...items].sort((a, b) => compararNegocios(a, b)), [items, compararNegocios])

  const detalleDe = (c) => {
    if (c.categoria !== 'comida') return nombreRubro(taxonomia, c)
    const a = anillo(c.colonia_id) ?? 'inter'
    const envio = `Envío ${Math.round(TARIFAS[a] * 100)} ¢`
    return c.acepta_domicilio ? `Te llega en ${etaDomicilio(c, a)} min · ${envio}` : `Listo en ${Math.max(5, etaRecoger(c))} min para pasar a traer`
  }
  const abrir = (c) => (c.categoria === 'comida' ? setAbiertoId(c.id) : onIr('servicios', c.subcategoria))
  const comercioAbierto = catalogo.comercios.find((c) => c.id === abiertoId)

  // Búsqueda desde el inicio: productos en las tiendas + negocios que coinciden
  const q = busqueda.trim()
  const negociosBuscados = useMemo(() => {
    if (q.length < 2) return []
    return ordenados.filter((c) => coincideNegocio(q, [c.nombre, c.descripcion, nombreRubro(taxonomia, c)].join(' '), c.nombre)
      || buscarEn(q, catalogo.porComercio[c.id] ?? [], 0.8).length > 0).slice(0, 8)
  }, [q, ordenados, catalogo, taxonomia])

  // Si lo que busca está lejos (fuera de los vecindarios cercanos), igual se muestra aparte
  const lejanos = useNegociosLejanos(busqueda, catalogo, ordenados)

  // Fuera de casa: qué hay en la zona y lo más cerca en metros
  const hoyDia = diaSemanaLocal()
  const rutasHoy = useConsulta(async () => {
    if (!visita) return 0
    const { count } = await supabase.from('rutas_ambulantes').select('id', { count: 'exact', head: true })
      .eq('estado_aprobacion', 'activo').contains('colonias', [visita.colonia_id]).contains('dias', [hoyDia])
    return count ?? 0
  }, [visita?.colonia_id, hoyDia])
  const enZona = visita ? ordenados.filter((c) => c.anillo === 'local') : []
  const cerca = visita ? [...enZona].map((c) => ({ c, m: metrosEntre(visita, c) })).sort((a, b) => (a.m ?? 1e9) - (b.m ?? 1e9)).slice(0, 8) : []

  const mios = ordenados.filter((c) => { const i = infoNegocio(c); return i.favorito || i.veces > 0 })
  const abiertasCerca = ordenados.filter((c) => c.categoria === 'comida' && !mios.includes(c)).slice(0, 6)
  const miColonia = coloniaPorId[zona?.colonia_id]
  const sinNegocios = !visita && (respaldo || items.length === 0)

  if (q.length >= 2) {
    return (
      <section className="space-y-4">
        <ProductosEncontrados busqueda={busqueda} catalogo={catalogo} tiendas={cercanas} onAgregar={intentar} onPreguntar={() => setPreguntar(comoPregunta(q))} />
        {negociosBuscados.length > 0 && (
          <div>
            <h2 className="mb-2.5 px-1 text-xl font-black">Negocios</h2>
            <div className="space-y-2.5">{negociosBuscados.map((c) => <FilaNegocio key={c.id} comercio={c} detalle={detalleDe(c)} onClick={() => abrirPerfil(c.id)} />)}</div>
          </div>
        )}
        <NegociosLejanos lejanos={lejanos} onAbierto={(c) => abrirPerfil(c.id)} />
        {!negociosBuscados.length && !lejanos.length && <Vacio icono={Search} titulo={`No encontramos “${q}”`} texto="Preguntale a las tiendas cercanas: a veces lo tienen y no lo han subido." />}
        {preguntar && <PreguntarHoja textoInicial={preguntar} cercanas={cercanas} catalogo={catalogo} onCerrar={() => setPreguntar(null)} onEnviada={() => setPreguntar(null)} />}
        {comercioAbierto && <HojaTienda comercio={comercioAbierto} catalogo={catalogo} ranking={ranking} cercanas={cercanas} onAgregar={intentar} abrirCarrito={abrirCarrito} onCerrar={() => setAbiertoId(null)} />}
        {modal}
      </section>
    )
  }

  return (
    <section className="space-y-6">
      <AvisoInvitacion />
      <ProximaCita />
      <MisPreguntas catalogo={catalogo} abrirCarrito={abrirCarrito} />

      <Disponible />

      {sinNegocios && (
        <div className="rounded-[20px] bg-maiz-100 p-4 text-amber-950">
          <p className="text-lg font-black leading-tight">Todavía no hay negocios en {miColonia?.corto ?? 'tu vecindario'}</p>
          <p className="mt-1 text-base leading-snug">{items.length ? 'Te mostramos los más cercanos. ' : 'Red Vecinal recién está llegando a tu zona. '}¿Conocés una tienda, pupusería o tortillería de tu vecindario? Recomendala abajo y la invitamos.</p>
        </div>
      )}

      {visita && (
        <div>
          <h2 className="mb-3 px-1 text-xl font-black">Lo que ofrece esta zona</h2>
          <div className="grid grid-cols-2 gap-2.5">
            {[
              ['Comida', enZona.filter((c) => c.categoria === 'comida' && subDe(taxonomia, c)?.categoria?.slug === 'alimentos' && abierta(c)).length, 'abiertas', UtensilsCrossed, 'bg-orange-100', 'text-comal-600', () => onIr('comida')],
              ['Tiendas', enZona.filter((c) => c.categoria === 'comida' && subDe(taxonomia, c)?.categoria?.slug === 'tienda' && abierta(c)).length, 'abiertas', Store, 'bg-vecinal-100', 'text-vecinal-700', () => onIr('comida', 'tienda')],
              ['Servicios', enZona.filter((c) => c.categoria === 'servicios').length, 'disponibles', Scissors, 'bg-sky-100', 'text-sky-700', () => onIr('servicios')],
              ['Pasan hoy', rutasHoy.data ?? 0, (rutasHoy.data ?? 0) === 1 ? 'vendedor' : 'vendedores', Canasto, 'bg-maiz-100', 'text-maiz-700', () => onIr('rutas')],
            ].map(([n, cant, que, I, bg, fg, ir]) => (
              <button key={n} type="button" onClick={ir} className={cx('flex min-h-[68px] items-center gap-2.5 rounded-[18px] px-3 py-2.5 text-left', bg)}>
                <span className={cx('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white', fg)}><I className="h-5 w-5" /></span>
                <span><span className="block text-base font-black leading-tight">{n}</span><span className="block text-sm font-bold text-stone-600">{cant} {que}</span></span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-4 gap-x-2 gap-y-3">
        {ATAJOS.map((t) => (
          <button key={t.id} type="button" onClick={() => onIr(t.vista, t.sub)} className="flex flex-col items-center gap-1.5">
            <span className={cx('flex h-[72px] w-[72px] items-center justify-center rounded-[22px]', t.cl)}><t.i className={t.tam ?? 'h-8 w-8'} strokeWidth={2} /></span>
            <span className="text-center text-sm font-extrabold leading-tight text-stone-800">{t.n}</span>
          </button>
        ))}
      </div>

      {visita ? (
        <div>
          <h2 className="mb-3 px-1 text-xl font-black">{visita.modo === 'explorar' ? `Negocios en ${coloniaPorId[visita.colonia_id]?.corto ?? 'este vecindario'} y alrededor` : 'Más cerca de vos'}</h2>
          {cerca.length === 0 ? <Vacio icono={Store} titulo="Todavía no hay negocios aquí" texto={`Aún no hay negocios registrados en ${coloniaPorId[visita.colonia_id]?.corto ?? 'este vecindario'}.`} /> : (
            <div className="space-y-2.5">
              {cerca.map(({ c, m }) => (
                <FilaNegocio key={c.id} comercio={c} detalle={nombreRubro(taxonomia, c)} onClick={() => abrir(c)}
                  izquierda={visita.modo === 'explorar' ? undefined : <span className="flex w-14 shrink-0 flex-col items-center text-maiz-700"><Footprints className="h-6 w-6" /><span className="text-sm font-black">{m != null ? `${minutosCaminando(m)} min` : 'cerca'}</span></span>} />
              ))}
            </div>
          )}
          <div className="mt-3 flex gap-3 rounded-[20px] bg-maiz-100 p-4 text-amber-950">
            <ShoppingBag className="mt-0.5 h-6 w-6 shrink-0" />
            <p className="text-base leading-snug">{visita.modo === 'explorar' ? <>Podés pedir y <b>pasar a traerlo</b>. Si el negocio queda cerca de tu casa, también te lo pueden llevar.</> : <>Si pedís desde aquí, la tienda te lo tiene listo para <b>pasar a traerlo</b>. También podés pedir que te lo lleven a tu casa.</>}</p>
          </div>
        </div>
      ) : (
        <>
          {mios.length > 0 && (
            <div>
              <h2 className="mb-3 px-1 text-xl font-black">Tus tiendas</h2>
              <div className="space-y-2.5">{mios.slice(0, 5).map((c) => <FilaNegocio key={c.id} comercio={c} detalle={detalleDe(c)} onClick={() => abrir(c)} />)}</div>
            </div>
          )}
          <div>
            <h2 className="mb-3 px-1 text-xl font-black">{respaldo ? 'Las más cercanas a tu vecindario' : 'Abiertas cerca de vos'}</h2>
            {abiertasCerca.length === 0 ? (
              <Vacio icono={Store} titulo="Todavía no hay tiendas cerca" texto="Recomendanos una de tu vecindario y la invitamos a Red Vecinal." />
            ) : (
              <div className="space-y-2.5">{abiertasCerca.map((c) => <FilaNegocio key={c.id} comercio={c} detalle={detalleDe(c)} onClick={() => abrir(c)} />)}</div>
            )}
            <button type="button" onClick={() => onIr('comida')} className="mt-3 min-h-[52px] w-full rounded-2xl border-2 border-vecinal-200 bg-white text-base font-extrabold text-vecinal-800">Ver todas las tiendas</button>
          </div>
        </>
      )}

      <AvisosColonia />
      <div className="rounded-2xl bg-white px-4 py-3 ring-1 ring-stone-200">
        <Interruptor id="vecinas-inicio" activo={verVecinas} onChange={setVerVecinas} etiqueta={<span className="text-base font-semibold">Mostrar también vecindarios cercanos</span>} />
      </div>
      <TarjetaInvitar />
      <RecomendarNegocio />
      {comercioAbierto && <HojaTienda comercio={comercioAbierto} catalogo={catalogo} ranking={ranking} cercanas={cercanas} onAgregar={intentar} abrirCarrito={abrirCarrito} onCerrar={() => setAbiertoId(null)} />}
      {modal}
    </section>
  )
}

/** La tienda abierta en una hoja, con su tarjeta completa (productos, preguntar, fiado). */
export function HojaTienda({ comercio, catalogo, ranking, cercanas, onAgregar, abrirCarrito, onCerrar }) {
  const { anillo, carrito, sesion } = useApp()
  const enCarrito = carrito.comercio_id === comercio.id ? carrito.items.reduce((s, i) => s + i.cantidad, 0) : 0
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={comercio.nombre}
      pie={enCarrito > 0 ? <button type="button" onClick={() => { onCerrar(); abrirCarrito() }} className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl bg-vecinal-700 text-lg font-black text-white"><ShoppingBag className="h-5 w-5" /> Ver mi pedido ({enCarrito})</button> : null}>
      {esInmueble(comercio) ? <TarjetaAlquiler comercio={{ ...comercio, anillo: anillo(comercio.colonia_id) }} productos={catalogo.porComercio[comercio.id] ?? []} /> : <TarjetaComercio comercio={{ ...comercio, anillo: anillo(comercio.colonia_id) }} productos={catalogo.porComercio[comercio.id] ?? []} ranking={ranking} cercanas={cercanas} onAgregar={onAgregar} />}
      {comercio.owner_id !== sesion?.user?.id && <Reportar opciones={[{ tabla: 'comercios', refId: comercio.id, nombre: 'El negocio' }, ...(catalogo.porComercio[comercio.id] ?? []).map((p) => ({ tabla: 'productos_servicios', refId: p.id, nombre: p.nombre }))]} />}
    </Hoja>
  )
}
