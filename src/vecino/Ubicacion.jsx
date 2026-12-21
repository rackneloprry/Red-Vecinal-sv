/**
 * Dirección del vecino, como en las tiendas en línea, en dos pasos:
 *  1. Lo general: escribirla como se la diría a un taxista ("10 de Octubre segunda etapa")
 *     o "Estoy en mi casa" (GPS). De ahí sale la colonia (o se elige con un toque).
 *  2. Solo lo que falta: calle o pasaje (botones con los de esa colonia, u "Otro"),
 *     número de casa, el pin bien puesto en el mapa y, si quiere, una referencia.
 * Se guarda { colonia_id, pasaje, casa, lat, lng, referencia, nombre, telefono }.
 */
import { lazy, Suspense, useState } from 'react'
import { Home, ChevronRight, Search, LocateFixed, MapPin, Store, ChevronDown, Loader2, CheckCircle2, Pencil, Flame, Croissant, ShoppingBag, Bike, Check, LogIn } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useCatalogo } from '../hooks/useCatalogo.js'
import { useUsarMiUbicacion, BotonMiUbicacion } from './MiUbicacion.jsx'
import { useApp } from '../context/AppContext.jsx'
import { buscarDireccion, miUbicacion, detectarColonia, dentroDeZona, coloniaDelPunto } from '../lib/geo.js'
import { direccionTexto } from '../lib/formato.js'
import { Boton, Campo, inputClase, cx } from '../components/ui.jsx'

const Mapa = lazy(() => import('../components/Mapa.jsx'))
const r6 = (n) => Math.round(n * 1e6) / 1e6
const OTRO = '__otro__'

export function FormUbicacion({ inicial, onGuardar, textoBoton = 'Guardar' }) {
  const { colonias, coloniaPorId } = useApp()
  const [paso, setPaso] = useState(inicial?.colonia_id ? 2 : 1)
  const [general, setGeneral] = useState('')
  const [coloniaId, setColoniaId] = useState(inicial?.colonia_id ?? '')
  const pasajesDe = (id) => coloniaPorId[id]?.pasajes ?? []
  const pasajeIni = (inicial?.pasaje ?? '').trim()
  const [pasaje, setPasaje] = useState(pasajeIni ? (pasajesDe(inicial?.colonia_id).includes(pasajeIni) ? pasajeIni : OTRO) : '')
  const [pasajeOtro, setPasajeOtro] = useState(pasajeIni && !pasajesDe(inicial?.colonia_id).includes(pasajeIni) && pasajeIni !== 'Ubicación marcada en el mapa' ? pasajeIni : '')
  const [casa, setCasa] = useState(inicial?.casa ?? '')
  const [punto, setPunto] = useState(inicial?.lat != null ? { lat: Number(inicial.lat), lng: Number(inicial.lng) } : null)
  const [buscando, setBuscando] = useState(null)
  const [mensaje, setMensaje] = useState(null)
  const [extra, setExtra] = useState(Boolean(inicial?.nombre || inicial?.telefono))
  const [referencia, setReferencia] = useState(inicial?.referencia ?? '')
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [telefono, setTelefono] = useState(inicial?.telefono ?? '')

  const colonia = coloniaPorId[coloniaId]
  const pasajes = colonia?.pasajes ?? []

  const elegirColonia = (id) => {
    setColoniaId(id)
    if (id !== coloniaId) { setPasaje(''); setPasajeOtro('') }
  }

  // Si en lo general ya escribió "pasaje 4" o "casa 12", se lo adelantamos al paso 2
  const adelantarDetalles = (texto, id) => {
    const t = texto.toLowerCase()
    const casaM = t.match(/\b(?:casa|#|n[uú]mero|no\.?)\s*#?\s*([0-9]+[a-z]?)/i)
    if (casaM && !casa) setCasa(casaM[1].toUpperCase())
    const psjM = t.match(/\b(?:pasaje|psje\.?|pje\.?)\s*([0-9]+)/i)
    if (psjM && !pasaje) {
      const hit = (coloniaPorId[id]?.pasajes ?? []).find((p) => new RegExp(`^pasaje ${psjM[1]}\\b`, 'i').test(p))
      if (hit) setPasaje(hit)
    }
  }

  const continuarConTexto = async () => {
    setBuscando('texto'); setMensaje(null)
    const id = detectarColonia(general, colonias) || coloniaId
    if (id) { elegirColonia(id); adelantarDetalles(general, id) }
    try {
      const r = await buscarDireccion(general, coloniaPorId[id])
      if (r && !punto) setPunto({ lat: r.lat, lng: r.lng })
    } catch { /* el mapa es ayuda, no requisito */ }
    setBuscando(null)
    if (id) setPaso(2)
    else setMensaje({ tipo: 'aviso', texto: 'No reconocimos la colonia. Tocá la tuya aquí abajo.' })
  }

  const gps = async () => {
    setBuscando('gps'); setMensaje(null)
    try {
      const p = await miUbicacion()
      if (!dentroDeZona(p.lat, p.lng)) {
        setMensaje({ tipo: 'aviso', texto: 'Tu ubicación no está en la zona de la Red (San Marcos). Escribí tu dirección o elegí tu colonia.' })
        return
      }
      setPunto({ lat: p.lat, lng: p.lng })
      const id = await coloniaDelPunto(p.lat, p.lng, colonias)
      if (id) { elegirColonia(id); setPaso(2) }
      else setMensaje({ tipo: 'ok', texto: 'Te ubicamos en el mapa. Ahora tocá tu colonia.' })
    } catch (e) { setMensaje({ tipo: 'aviso', texto: e.message }) } finally { setBuscando(null) }
  }

  const buscarEnMapa = async () => {
    setBuscando('mapa'); setMensaje(null)
    try {
      const calle = pasaje === OTRO ? pasajeOtro : pasaje
      const r = await buscarDireccion([calle, colonia?.nombre].filter(Boolean).join(', '), colonia)
      if (r) { setPunto({ lat: r.lat, lng: r.lng }); setMensaje({ tipo: 'ok', texto: 'Acercá el pin a tu casa: arrastralo o tocá el mapa.' }) }
      else setMensaje({ tipo: 'aviso', texto: 'No la encontramos. Tocá tu casa en el mapa.' })
    } catch (e) { setMensaje({ tipo: 'aviso', texto: e.message }) } finally { setBuscando(null) }
  }

  const calleFinal = (pasaje === OTRO ? pasajeOtro : pasaje).trim()
  const valido = coloniaId && (calleFinal.length >= 2 || punto) && (casa.toString().trim() || punto || referencia.trim())
  const vista = { pasaje: calleFinal || 'Ubicación marcada en el mapa', casa: casa.toString().trim() }

  const guardar = (e) => {
    e.preventDefault()
    if (!valido) return
    onGuardar({
      colonia_id: coloniaId, pasaje: vista.pasaje, casa: vista.casa,
      lat: punto ? r6(punto.lat) : null, lng: punto ? r6(punto.lng) : null,
      referencia: referencia.trim(), nombre: nombre.trim(), telefono: telefono.trim(),
    })
  }

  const chipsColonia = (
    <div className="grid grid-cols-2 gap-2">
      {colonias.map((c) => (
        <button key={c.id} type="button" onClick={() => { elegirColonia(c.id); if (paso === 1) setPaso(2) }}
          className={cx('min-h-[52px] rounded-2xl border-2 px-3 py-2 text-left text-sm font-semibold leading-tight transition',
            coloniaId === c.id ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 bg-white text-stone-700')}>
          {c.nombre}
        </button>
      ))}
    </div>
  )

  if (paso === 1) {
    return (
      <div className="space-y-4">
        <p className="text-xs font-bold uppercase tracking-wide text-stone-400">Paso 1 de 2 · ¿Dónde vivís?</p>
        <div>
          <label htmlFor="direccion" className="mb-1 block text-base font-bold text-stone-800">Escribí tu dirección</label>
          <p className="mb-2 text-sm text-stone-500">Lo general basta: la colonia y, si querés, el pasaje y la casa.</p>
          <input id="direccion" className={cx(inputClase, 'text-lg')} value={general} maxLength={200} autoComplete="street-address"
            onChange={(e) => setGeneral(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && general.trim().length >= 3) { e.preventDefault(); continuarConTexto() } }}
            placeholder="Ej. 10 de Octubre segunda etapa, pasaje 4" />
        </div>
        <Boton tamano="lg" className="w-full" disabled={general.trim().length < 3 || Boolean(buscando)} onClick={continuarConTexto}>
          {buscando === 'texto' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />} Continuar
        </Boton>
        <div className="flex items-center gap-3 text-xs font-semibold text-stone-400"><span className="h-px flex-1 bg-stone-200" />o<span className="h-px flex-1 bg-stone-200" /></div>
        <Boton variante="contorno" tamano="lg" className="w-full" disabled={Boolean(buscando)} onClick={gps}>
          {buscando === 'gps' ? <Loader2 className="h-5 w-5 animate-spin" /> : <LocateFixed className="h-5 w-5" />} Estoy en mi casa: usar mi ubicación
        </Boton>
        {mensaje && <p className={cx('rounded-xl p-3 text-sm', mensaje.tipo === 'ok' ? 'bg-vecinal-50 text-vecinal-900' : 'bg-amber-50 text-amber-900')}>{mensaje.texto}</p>}
        <div>
          <span className="mb-2 block text-sm font-bold text-stone-700">O tocá tu colonia</span>
          {chipsColonia}
        </div>
        <p className="text-center text-xs text-stone-500">No necesitás crear cuenta. Tu dirección solo la ve el negocio al que le pedís.</p>
      </div>
    )
  }

  return (
    <form className="space-y-4" onSubmit={guardar}>
      <p className="text-xs font-bold uppercase tracking-wide text-stone-400">Paso 2 de 2 · Solo lo que falta</p>
      <div className="flex items-center gap-2 rounded-2xl bg-vecinal-50 p-3 ring-1 ring-vecinal-200">
        <MapPin className="h-5 w-5 shrink-0 text-vecinal-700" />
        <div className="min-w-0 flex-1"><p className="text-[11px] font-bold uppercase text-vecinal-700">Tu colonia</p><p className="font-bold text-vecinal-950">{colonia?.nombre}</p></div>
        <button type="button" onClick={() => setPaso(1)} className="flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold text-vecinal-800 ring-1 ring-vecinal-300"><Pencil className="h-3.5 w-3.5" /> Cambiar</button>
      </div>

      <div>
        <span className="mb-2 block text-base font-bold text-stone-800">Calle o pasaje</span>
        <div className="flex flex-wrap gap-2">
          {pasajes.map((p) => (
            <button key={p} type="button" onClick={() => setPasaje(p)}
              className={cx('rounded-full px-3.5 py-2 text-sm font-semibold ring-1', pasaje === p ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-stone-700 ring-stone-300')}>{p}</button>
          ))}
          <button type="button" onClick={() => setPasaje(OTRO)}
            className={cx('rounded-full px-3.5 py-2 text-sm font-semibold ring-1', pasaje === OTRO ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-stone-700 ring-stone-300')}>{pasajes.length ? 'Otro' : 'Escribirla'}</button>
        </div>
        {pasaje === OTRO && (
          <input className={cx(inputClase, 'mt-2')} autoFocus maxLength={120} value={pasajeOtro} onChange={(e) => setPasajeOtro(e.target.value)}
            placeholder="Ej. Polígono 5, Block C, Senda 4" />
        )}
      </div>

      <div className="grid grid-cols-[8rem_1fr] gap-3">
        <Campo etiqueta="Casa #"><input className={cx(inputClase, 'text-lg font-bold')} inputMode="text" maxLength={10} placeholder="12" value={casa} onChange={(e) => setCasa(e.target.value)} /></Campo>
        <Campo etiqueta="Referencia (opcional)"><input className={inputClase} maxLength={80} placeholder="Portón verde, frente a la iglesia" value={referencia} onChange={(e) => setReferencia(e.target.value)} /></Campo>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-base font-bold text-stone-800">Ubicá bien tu casa</span>
          <div className="flex gap-1">
            <button type="button" onClick={buscarEnMapa} disabled={Boolean(buscando)} className="flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1.5 text-xs font-bold text-stone-700">
              {buscando === 'mapa' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />} Buscar
            </button>
            <button type="button" onClick={gps} disabled={Boolean(buscando)} className="flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1.5 text-xs font-bold text-stone-700">
              {buscando === 'gps' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LocateFixed className="h-3.5 w-3.5" />} Estoy aquí
            </button>
          </div>
        </div>
        <Suspense fallback={<div className="flex h-[220px] items-center justify-center rounded-2xl bg-stone-100 text-sm text-stone-500"><Loader2 className="mr-2 h-5 w-5 animate-spin" /> Cargando mapa…</div>}>
          <Mapa punto={punto} onMover={(p) => { setPunto(p); setMensaje(null) }} />
        </Suspense>
        <p className="mt-1.5 flex items-center gap-1 text-xs text-stone-500"><MapPin className="h-3.5 w-3.5" />{punto ? 'Arrastrá el pin o tocá el mapa si no está en tu casa.' : 'Tocá tu casa en el mapa (opcional, pero ayuda al repartidor).'}</p>
        {mensaje && <p className={cx('mt-2 rounded-xl p-3 text-sm', mensaje.tipo === 'ok' ? 'bg-vecinal-50 text-vecinal-900' : 'bg-amber-50 text-amber-900')}>{mensaje.texto}</p>}
      </div>

      <button type="button" onClick={() => setExtra((x) => !x)} className="flex w-full items-center justify-between rounded-xl bg-stone-50 px-3 py-2.5 text-sm font-semibold text-stone-700">
        Agregar nombre o teléfono (opcional) <ChevronDown className={cx('h-4 w-4 transition', extra && 'rotate-180')} />
      </button>
      {extra && (
        <div className="grid grid-cols-2 gap-3">
          <Campo etiqueta="Tu nombre"><input className={inputClase} placeholder="Ej. Niña Carmen" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} /></Campo>
          <Campo etiqueta="Teléfono"><input className={inputClase} inputMode="tel" placeholder="7XXX-XXXX" value={telefono} onChange={(e) => setTelefono(e.target.value)} maxLength={15} /></Campo>
        </div>
      )}

      {valido && (
        <div className="rounded-2xl bg-white p-3 text-sm text-stone-800 ring-1 ring-stone-200">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-vecinal-700"><CheckCircle2 className="h-4 w-4" /> Así le llega al repartidor</p>
          <p className="mt-1 font-semibold">{direccionTexto(vista)}</p>
          <p className="text-xs text-stone-500">{colonia?.nombre}{referencia.trim() ? ` · ${referencia.trim()}` : ''} · {punto ? '📍 con punto en el mapa' : 'sin punto en el mapa'}</p>
        </div>
      )}
      <Boton type="submit" tamano="lg" className="w-full" disabled={!valido}>{textoBoton} <ChevronRight className="h-5 w-5" /></Boton>
      {!valido && <p className="text-center text-sm text-stone-500">Elegí la calle o pasaje y poné el número de casa (o marcá tu casa en el mapa).</p>}
    </form>
  )
}

/**
 * Bienvenida (solo la primera vez en este teléfono): qué es la app, una sola pregunta
 * "¿En qué colonia vivís?" y listo. Pasaje y casa se piden hasta el primer envío.
 */
export default function Bienvenida() {
  const { colonias, setUbicacion } = useApp()
  const catalogo = useCatalogo()
  const mi = useUsarMiUbicacion(catalogo.data?.comercios)
  const elegir = (id) => setUbicacion({ colonia_id: id, pasaje: '', casa: '' })
  const marca = (Icono, fondo, color) => <span className={`flex h-16 w-16 items-center justify-center rounded-3xl ${fondo} ${color} shadow-sm`}><Icono className="h-8 w-8" /></span>
  return (
    <div className="min-h-dvh bg-crema font-redonda text-stone-900">
      <div className="mx-auto max-w-md pb-10 pt-[env(safe-area-inset-top)]">
        <header className="flex items-center gap-2.5 px-5 pb-3 pt-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-vecinal-700 text-white"><Home className="h-5 w-5" /></span>
          <span className="text-xl font-black text-vecinal-900">Red Vecinal</span>
          <Link to="/cuenta" className="ml-auto flex min-h-[44px] items-center rounded-2xl border-2 border-vecinal-700 px-4 text-base font-extrabold text-vecinal-700">Entrar</Link>
        </header>

        <div className="mx-5 flex items-center justify-center gap-4 rounded-[22px] bg-maiz-100 py-7" aria-hidden="true">
          {marca(Flame, 'bg-orange-100', 'text-comal-600')}
          {marca(Croissant, 'bg-maiz-200', 'text-maiz-700')}
          {marca(Store, 'bg-vecinal-100', 'text-vecinal-700')}
        </div>

        <section className="px-5 pt-5">
          <h1 className="text-[31px] font-black leading-tight text-vecinal-900">Pedí a las tiendas de tu colonia</h1>
          <p className="mt-2 text-lg leading-snug text-stone-700">Tortillas, pupusas, pan y lo de la tienda. Te lo llevan por <b className="text-stone-900">35 centavos</b> o pasás a traerlo.</p>
        </section>

        <section className="mx-4 mt-5 rounded-3xl bg-white p-4 pt-5 shadow-[0_2px_4px_rgba(6,78,59,.06),0_10px_28px_rgba(6,78,59,.10)]">
          <h2 className="mb-3 px-1 text-[22px] font-black">¿En qué colonia vivís?</h2>
          <div className="grid grid-cols-2 gap-2.5">
            {colonias.map((c) => (
              <button key={c.id} type="button" onClick={() => elegir(c.id)}
                className="flex min-h-[76px] items-center rounded-[18px] border-2 border-stone-300 px-3.5 py-3 text-left text-[17px] font-extrabold leading-tight text-stone-900 active:border-vecinal-600 active:bg-vecinal-50">
                {c.corto}
              </button>
            ))}
          </div>
          <BotonMiUbicacion className="mt-3" onClick={mi.ubicar} cargando={mi.cargando} />
        </section>

        <section className="mx-4 mt-3.5 space-y-2.5 rounded-[20px] border-2 border-dashed border-vecinal-200 p-4">
          <p className="text-[17px] font-extrabold">¿Ya usaste Red Vecinal en otro teléfono?</p>
          <p className="text-base leading-snug text-stone-600">Entrá con tu cuenta y te aparecen tu dirección, tus tiendas favoritas y tus pedidos.</p>
          <Link to="/cuenta" className="flex min-h-[52px] items-center justify-center gap-2.5 rounded-2xl bg-vecinal-700 text-[17px] font-extrabold text-white"><LogIn className="h-5 w-5" /> Entrar con Google o correo</Link>
        </section>

        <section className="px-5 pt-7">
          <h2 className="mb-3.5 text-[22px] font-black">Así de fácil</h2>
          <ol className="space-y-3">
            {[[Store, 'bg-vecinal-100 text-vecinal-700', 'Elegís la tienda'], [ShoppingBag, 'bg-maiz-100 text-maiz-700', 'Pedís lo que querés, como en la tienda'], [Bike, 'bg-orange-100 text-comal-600', 'Te lo llevan o pasás a traerlo']].map(([I, cl, t], i) => (
              <li key={t} className="flex items-center gap-3.5">
                <span className={`flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-2xl ${cl}`}><I className="h-6 w-6" /></span>
                <span className="text-lg leading-snug"><b>{i + 1}.</b> {t}</span>
              </li>
            ))}
          </ol>
        </section>

        <ul className="mx-4 mt-7 space-y-2.5 rounded-[20px] bg-vecinal-50 px-4 py-4">
          {['Elegís tu colonia una sola vez', 'Pagás en efectivo al recibir', 'Negocios de tu misma colonia'].map((t) => (
            <li key={t} className="flex items-center gap-2.5 text-[17px] font-bold text-vecinal-900"><Check className="h-5 w-5" strokeWidth={2.6} /> {t}</li>
          ))}
        </ul>

        <p className="px-5 pt-7 text-center"><Link to="/cuenta?registrar=comercio" className="text-base font-extrabold text-vecinal-700 underline underline-offset-4">¿Tenés un negocio? Registralo gratis →</Link></p>
      </div>
      {mi.vista}
    </div>
  )
}
