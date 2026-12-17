/**
 * Dirección del vecino: un solo cuadro para escribirla como la dice
 * ("Col. 10 de Octubre 2ª Etapa, Polígono 5, Block C, Senda 4, casa 12") + un mapa
 * con pin. La búsqueda se limita a San Marcos, el GPS es opcional y la colonia se
 * deduce del texto (o se elige con un toque). Se guarda en el teléfono (y en el
 * perfil si hay sesión) para autocompletar las entregas.
 */
import { lazy, Suspense, useState } from 'react'
import { Home, ChevronRight, Truck, HeartHandshake, Clock, Search, LocateFixed, MapPin, Scissors, Store, ChevronDown, Loader2, CheckCircle2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { buscarDireccion, miUbicacion, detectarColonia, dentroDeZona } from '../lib/geo.js'
import { Boton, Campo, inputClase, cx } from '../components/ui.jsx'

const Mapa = lazy(() => import('../components/Mapa.jsx'))
const r6 = (n) => Math.round(n * 1e6) / 1e6

export function FormUbicacion({ inicial, onGuardar, textoBoton = 'Guardar' }) {
  const { colonias, coloniaPorId } = useApp()
  const textoInicial = inicial?.pasaje ? [inicial.pasaje, inicial.casa ? `casa ${inicial.casa}` : ''].filter(Boolean).join(', ') : ''
  const [texto, setTexto] = useState(textoInicial)
  const [coloniaId, setColoniaId] = useState(inicial?.colonia_id ?? '')
  const [eligioColonia, setEligioColonia] = useState(false)   // solo un toque manual desactiva la detección
  const [punto, setPunto] = useState(inicial?.lat != null ? { lat: Number(inicial.lat), lng: Number(inicial.lng) } : null)
  const [buscando, setBuscando] = useState(null)
  const [mensaje, setMensaje] = useState(null)
  const [extra, setExtra] = useState(Boolean(inicial?.referencia || inicial?.nombre || inicial?.telefono))
  const [referencia, setReferencia] = useState(inicial?.referencia ?? '')
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [telefono, setTelefono] = useState(inicial?.telefono ?? '')

  const cambiarTexto = (v) => {
    setTexto(v)
    if (!eligioColonia) { const c = detectarColonia(v, colonias); if (c) setColoniaId(c) }
  }
  const buscar = async () => {
    setBuscando('texto'); setMensaje(null)
    try {
      const r = await buscarDireccion(texto, coloniaPorId[coloniaId])
      if (!r) setMensaje({ tipo: 'aviso', texto: 'No la encontramos en el mapa. Tocá tu casa en el mapa para marcarla.' })
      else {
        setPunto({ lat: r.lat, lng: r.lng })
        setMensaje(r.exacta ? { tipo: 'ok', texto: 'La encontramos. Si el pin no quedó en tu casa, movelo con el dedo.' }
          : { tipo: 'aviso', texto: 'Encontramos tu colonia, pero no tu casa exacta. Tocá tu casa en el mapa o arrastrá el pin.' })
      }
    } catch (e) { setMensaje({ tipo: 'aviso', texto: e.message }) } finally { setBuscando(null) }
  }
  const gps = async () => {
    setBuscando('gps'); setMensaje(null)
    try {
      const p = await miUbicacion()
      if (!dentroDeZona(p.lat, p.lng)) setMensaje({ tipo: 'aviso', texto: 'Tu ubicación no está en la zona de la Red (San Marcos). Si estás lejos de casa, tocá tu casa en el mapa.' })
      else {
        setPunto({ lat: p.lat, lng: p.lng })
        setMensaje({ tipo: 'ok', texto: p.precision > 60 ? `Te ubicamos con poca precisión (unos ${p.precision} m). Revisá que el pin esté en tu casa.` : '¡Listo! Revisá que el pin esté en tu casa.' })
      }
    } catch (e) { setMensaje({ tipo: 'aviso', texto: e.message }) } finally { setBuscando(null) }
  }

  const valido = coloniaId && (texto.trim().length >= 4 || punto)
  const guardar = (e) => {
    e.preventDefault()
    if (!valido) return
    onGuardar({
      colonia_id: coloniaId, pasaje: texto.trim() || 'Ubicación marcada en el mapa', casa: '',
      lat: punto ? r6(punto.lat) : null, lng: punto ? r6(punto.lng) : null,
      referencia: referencia.trim(), nombre: nombre.trim(), telefono: telefono.trim(),
    })
  }

  return (
    <form className="space-y-4" onSubmit={guardar}>
      <div>
        <label htmlFor="direccion" className="mb-1 block text-base font-bold text-stone-800">Escribí tu dirección</label>
        <p className="mb-2 text-sm text-stone-500">Como se la dirías a un taxista.</p>
        <textarea id="direccion" rows={3} className={cx(inputClase, 'text-lg leading-snug')} value={texto} onChange={(e) => cambiarTexto(e.target.value)} maxLength={200}
          placeholder="Ej. Col. 10 de Octubre 2ª Etapa, Polígono 5, Block C, Senda 4, casa 12" />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Boton variante="suave" tamano="lg" className="text-sm" disabled={texto.trim().length < 3 || Boolean(buscando)} onClick={buscar}>
          {buscando === 'texto' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />} Buscar en el mapa
        </Boton>
        <Boton variante="contorno" tamano="lg" className="text-sm" disabled={Boolean(buscando)} onClick={gps}>
          {buscando === 'gps' ? <Loader2 className="h-5 w-5 animate-spin" /> : <LocateFixed className="h-5 w-5" />} Estoy en mi casa
        </Boton>
      </div>
      {mensaje && <p className={cx('rounded-xl p-3 text-sm', mensaje.tipo === 'ok' ? 'bg-vecinal-50 text-vecinal-900' : 'bg-amber-50 text-amber-900')}>{mensaje.texto}</p>}

      <div>
        <Suspense fallback={<div className="flex h-[220px] items-center justify-center rounded-2xl bg-stone-100 text-sm text-stone-500"><Loader2 className="mr-2 h-5 w-5 animate-spin" /> Cargando mapa…</div>}>
          <Mapa punto={punto} onMover={(p) => { setPunto(p); setMensaje(null) }} />
        </Suspense>
        <p className="mt-1.5 flex items-center gap-1 text-xs text-stone-500"><MapPin className="h-3.5 w-3.5" />{punto ? 'Arrastrá el pin o tocá el mapa si no está en tu casa.' : 'Tocá tu casa en el mapa para marcarla (opcional, pero ayuda al repartidor).'}</p>
      </div>

      <div>
        <span className="mb-2 block text-base font-bold text-stone-800">Tu colonia</span>
        <div className="grid grid-cols-2 gap-2">
          {colonias.map((c) => (
            <button key={c.id} type="button" onClick={() => { setColoniaId(c.id); setEligioColonia(true) }}
              className={cx('min-h-[56px] rounded-2xl border-2 px-3 py-2 text-left text-sm font-semibold leading-tight transition',
                coloniaId === c.id ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 bg-white text-stone-700')}>
              {c.nombre}
            </button>
          ))}
        </div>
      </div>

      <button type="button" onClick={() => setExtra((x) => !x)} className="flex w-full items-center justify-between rounded-xl bg-stone-50 px-3 py-2.5 text-sm font-semibold text-stone-700">
        Agregar referencia, nombre o teléfono (opcional) <ChevronDown className={cx('h-4 w-4 transition', extra && 'rotate-180')} />
      </button>
      {extra && (
        <div className="space-y-3">
          <Campo etiqueta="Referencia"><input className={inputClase} placeholder="Frente a la iglesia, portón verde" value={referencia} onChange={(e) => setReferencia(e.target.value)} maxLength={80} /></Campo>
          <div className="grid grid-cols-2 gap-3">
            <Campo etiqueta="Tu nombre"><input className={inputClase} placeholder="Ej. Niña Carmen" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} /></Campo>
            <Campo etiqueta="Teléfono"><input className={inputClase} inputMode="tel" placeholder="7XXX-XXXX" value={telefono} onChange={(e) => setTelefono(e.target.value)} maxLength={15} /></Campo>
          </div>
        </div>
      )}

      {valido && (
        <div className="rounded-2xl bg-vecinal-50 p-3 text-sm text-vecinal-900 ring-1 ring-vecinal-200">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-vecinal-700"><CheckCircle2 className="h-4 w-4" /> Así le llega al repartidor</p>
          <p className="mt-1 font-semibold">{texto.trim() || 'Ubicación marcada en el mapa'}</p>
          <p className="text-xs">{coloniaPorId[coloniaId]?.nombre} · {punto ? '📍 con punto en el mapa' : 'sin punto en el mapa'}</p>
        </div>
      )}
      <Boton type="submit" tamano="lg" className="w-full" disabled={!valido}>{textoBoton} <ChevronRight className="h-5 w-5" /></Boton>
      {!coloniaId && texto.trim().length >= 4 && <p className="text-center text-sm font-semibold text-amber-800">Tocá tu colonia para continuar.</p>}
      <p className="text-center text-xs text-stone-500">No necesitás crear cuenta. Tu dirección solo la ve el negocio al que le pedís.</p>
    </form>
  )
}

export default function Bienvenida() {
  const { setUbicacion } = useApp()
  return (
    <div className="min-h-dvh bg-gradient-to-b from-vecinal-800 via-vecinal-700 to-vecinal-600">
      <div className="mx-auto max-w-md px-5 pb-10 pt-[max(2.5rem,env(safe-area-inset-top))]">
        <div className="mb-6 text-white">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25"><Home className="h-7 w-7" /></div>
          <h1 className="text-3xl font-extrabold tracking-tight">Red Vecinal</h1>
          <p className="mt-1 text-vecinal-100">Lo que necesitás, a la vuelta de la esquina.</p>
          <ul className="mt-5 space-y-2 text-sm text-vecinal-50">
            <li className="flex items-center gap-2"><Clock className="h-4 w-4 shrink-0 text-maiz-300" /> Tiempo de espera real antes de salir de tu casa</li>
            <li className="flex items-center gap-2"><Truck className="h-4 w-4 shrink-0 text-maiz-300" /> Envíos desde 35 centavos con repartidores locales</li>
            <li className="flex items-center gap-2"><Scissors className="h-4 w-4 shrink-0 text-maiz-300" /> Reservá turno en barberías, salones y más</li>
            <li className="flex items-center gap-2"><HeartHandshake className="h-4 w-4 shrink-0 text-maiz-300" /> Venta de garaje y rutas de comerciantes ambulantes</li>
            <li className="flex items-center gap-2"><Store className="h-4 w-4 shrink-0 text-maiz-300" /> ¿Tenés negocio? Comprá al por mayor a proveedores de la zona</li>
          </ul>
        </div>
        <div className="rounded-3xl bg-white p-5 shadow-xl"><FormUbicacion onGuardar={setUbicacion} textoBoton="Entrar a mi colonia" /></div>
      </div>
    </div>
  )
}
