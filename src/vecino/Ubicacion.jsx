/**
 * Onboarding rápido del vecino: Colonia → Calle/Pasaje (o campo abierto) → Casa #.
 * Se guarda en el teléfono (y en el perfil si hay sesión) para autocompletar entregas.
 */
import { useState } from 'react'
import { MapPin, Home, ChevronRight, Truck, HeartHandshake, Clock, Megaphone } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { Boton, Campo, inputClase, cx } from '../components/ui.jsx'

const OTRO = '__otro__'

export function FormUbicacion({ inicial, onGuardar, textoBoton = 'Guardar' }) {
  const { colonias } = useApp()
  const [coloniaId, setColoniaId] = useState(inicial?.colonia_id ?? '')
  const colonia = colonias.find((c) => c.id === coloniaId)
  const enLista = inicial?.pasaje && colonia?.pasajes.includes(inicial.pasaje)
  const [pasajeSel, setPasajeSel] = useState(inicial?.pasaje ? (enLista ? inicial.pasaje : OTRO) : '')
  const [pasajeOtro, setPasajeOtro] = useState(inicial?.pasaje && !enLista ? inicial.pasaje : '')
  const [casa, setCasa] = useState(inicial?.casa ?? '')
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [telefono, setTelefono] = useState(inicial?.telefono ?? '')
  const [referencia, setReferencia] = useState(inicial?.referencia ?? '')

  const pasaje = pasajeSel === OTRO ? pasajeOtro.trim() : pasajeSel
  const valido = coloniaId && pasaje && casa.trim()

  return (
    <form className="space-y-5" onSubmit={(e) => {
      e.preventDefault()
      if (valido) onGuardar({ colonia_id: coloniaId, pasaje, casa: casa.trim(), nombre: nombre.trim(), telefono: telefono.trim(), referencia: referencia.trim() })
    }}>
      <div>
        <span className="mb-2 block text-sm font-semibold text-stone-700">1. ¿En qué colonia vivís?</span>
        <div className="grid grid-cols-2 gap-2">
          {colonias.map((c) => (
            <button key={c.id} type="button" onClick={() => setColoniaId(c.id)}
              className={cx('min-h-[64px] rounded-2xl border-2 px-3 py-3 text-left text-sm font-semibold leading-tight transition',
                coloniaId === c.id ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 bg-white text-stone-700')}>
              <MapPin className={cx('mb-1 h-4 w-4', coloniaId === c.id ? 'text-vecinal-600' : 'text-stone-400')} />
              {c.nombre}
            </button>
          ))}
        </div>
      </div>
      <Campo etiqueta="2. Calle o pasaje">
        <select className={inputClase} value={pasajeSel} onChange={(e) => setPasajeSel(e.target.value)} disabled={!colonia} required>
          <option value="">{colonia ? 'Elegí tu calle o pasaje' : 'Primero elegí tu colonia'}</option>
          {colonia?.pasajes.map((p) => <option key={p} value={p}>{p}</option>)}
          {colonia && <option value={OTRO}>Otro (escribirlo)</option>}
        </select>
      </Campo>
      {pasajeSel === OTRO && <input className={inputClase} placeholder="Ej. Senda Los Almendros" value={pasajeOtro} onChange={(e) => setPasajeOtro(e.target.value)} maxLength={60} autoFocus />}
      <div className="grid grid-cols-[1fr_1.4fr] gap-3">
        <Campo etiqueta="3. Casa #"><input className={inputClase} placeholder="Ej. 24-B" value={casa} onChange={(e) => setCasa(e.target.value)} maxLength={12} required /></Campo>
        <Campo etiqueta="Tu nombre (opcional)"><input className={inputClase} placeholder="Ej. Niña Carmen" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} /></Campo>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Campo etiqueta="Teléfono (opcional)"><input className={inputClase} inputMode="tel" placeholder="7XXX-XXXX" value={telefono} onChange={(e) => setTelefono(e.target.value)} maxLength={15} /></Campo>
        <Campo etiqueta="Referencia (opcional)"><input className={inputClase} placeholder="Portón verde" value={referencia} onChange={(e) => setReferencia(e.target.value)} maxLength={80} /></Campo>
      </div>
      <Boton type="submit" tamano="lg" className="w-full" disabled={!valido}>{textoBoton} <ChevronRight className="h-5 w-5" /></Boton>
      <p className="text-center text-xs text-stone-500">No necesitás crear cuenta. Tu dirección solo la ve el comercio al que le pedís.</p>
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
            <li className="flex items-center gap-2"><Truck className="h-4 w-4 shrink-0 text-maiz-300" /> Envíos desde $0.35 con repartidores locales</li>
            <li className="flex items-center gap-2"><HeartHandshake className="h-4 w-4 shrink-0 text-maiz-300" /> Citas, venta de garaje y rutas de comerciantes ambulantes</li>
            <li className="flex items-center gap-2"><Megaphone className="h-4 w-4 shrink-0 text-maiz-300" /> Anunciantes y proveedores de tu zona</li>
          </ul>
        </div>
        <div className="rounded-3xl bg-white p-5 shadow-xl"><FormUbicacion onGuardar={setUbicacion} textoBoton="Entrar a mi colonia" /></div>
      </div>
    </div>
  )
}
