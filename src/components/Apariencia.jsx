import { useState } from 'react'
import { Sun, Moon, Smartphone } from 'lucide-react'
import { leerTema, guardarTema } from '../lib/tema.js'
import { cx } from './ui.jsx'

const OPCIONES = [
  { id: 'auto', n: 'Como el teléfono', i: Smartphone },
  { id: 'claro', n: 'Claro', i: Sun },
  { id: 'oscuro', n: 'Oscuro', i: Moon },
]

/** Modo claro / oscuro (o como esté el teléfono). Se guarda en este teléfono. */
export default function Apariencia({ className }) {
  const [tema, setTema] = useState(leerTema)
  return (
    <div className={cx('rounded-3xl bg-white p-4 ring-1 ring-stone-200', className)}>
      <p className="text-base font-extrabold text-stone-900">Modo de pantalla</p>
      <p className="text-sm text-stone-600">El modo oscuro cansa menos la vista de noche.</p>
      <div className="mt-3 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Modo de pantalla">
        {OPCIONES.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={tema === o.id} onClick={() => { setTema(o.id); guardarTema(o.id) }}
            className={cx('flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-2xl px-1 text-sm font-bold ring-1',
              tema === o.id ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-stone-50 text-stone-700 ring-stone-200')}>
            <o.i className="h-5 w-5" />{o.n}
          </button>
        ))}
      </div>
    </div>
  )
}
