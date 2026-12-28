/** Lista típica del rubro: el dueño marca lo que vende poniéndole precio, y se carga todo junto. */
import { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { plantillaDe } from '../lib/plantillas.js'
import { SUBS_PREPARA } from '../lib/negocio.js'
import { Boton, Hoja, inputClase, cx } from '../components/ui.jsx'

export default function ListaInicial({ comercio, yaTiene, onCerrar }) {
  const { avisar } = useApp()
  const [precios, setPrecios] = useState({})
  const [guardando, setGuardando] = useState(false)
  const lista = plantillaDe(comercio.subcategoria).filter((p) => !yaTiene.includes(p.nombre.toLowerCase()))
  const num = (t) => Number(String(t ?? '').replace(',', '.'))
  const elegidos = lista.filter((p) => num(precios[p.nombre]) > 0)
  const guardar = async () => {
    setGuardando(true)
    try {
      await q(supabase.from('productos_servicios').insert(elegidos.map((p, i) => ({
        comercio_id: comercio.id, nombre: p.nombre, precio: +num(precios[p.nombre]).toFixed(2), tipo: p.tipo, duracion_min: p.duracion_min, stock: null, activo: true, orden: i,
        requiere_preparacion: p.tipo === 'producto' ? SUBS_PREPARA.includes(comercio.subcategoria) : null }))))
      avisar(`${elegidos.length} agregados`); onCerrar()
    } catch (e) { avisar(e.message, 'error'); setGuardando(false) }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Empezá con esta lista" pie={<Boton tamano="lg" className="w-full" disabled={!elegidos.length} cargando={guardando} onClick={guardar}>{elegidos.length ? `Agregar ${elegidos.length}` : 'Poné al menos un precio'}</Boton>}>
      <p className="mb-3 text-base text-stone-700">Poné precio solo a lo que ofrecés. Lo demás no se agrega. Después podés sumar fotos.</p>
      <ul className="space-y-2">
        {lista.map((p) => (
          <li key={p.nombre} className={cx('flex items-center gap-3 rounded-xl p-2 pl-3 ring-1', num(precios[p.nombre]) > 0 ? 'bg-vecinal-50 ring-vecinal-300' : 'bg-white ring-stone-200')}>
            <span className="flex-1 font-semibold text-stone-900">{p.nombre}{p.duracion_min && <span className="block text-xs font-normal text-stone-500">{p.duracion_min} min</span>}</span>
            <span className="relative w-28"><span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-stone-500">$</span><input aria-label={`Precio de ${p.nombre}`} inputMode="decimal" className={cx(inputClase, 'pl-7')} value={precios[p.nombre] ?? ''} onChange={(e) => setPrecios((x) => ({ ...x, [p.nombre]: e.target.value }))} placeholder="0.00" /></span>
          </li>
        ))}
      </ul>
    </Hoja>
  )
}
