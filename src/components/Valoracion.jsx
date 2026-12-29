import { Star } from 'lucide-react'
import { cx } from './ui.jsx'
import { resenasDemo } from '../lib/resenasDemo.js'
import { useApp } from '../context/AppContext.jsx'

/** "★ 4.5 (12)" — solo si el negocio ya tiene reseñas. */
export function Valoracion({ comercio, className, grande = false }) {
  const { resenasActivas } = useApp()
  // Negocio de ejemplo: se ve cómo queda, y dice que es ejemplo
  const demo = !comercio?.num_resenas && resenasDemo(comercio)
  if (demo) return <span className={cx('inline-flex items-center gap-1 font-bold text-amber-700', grande ? 'text-lg' : 'text-sm', className)}><Star className={cx('fill-amber-400 text-amber-400', grande ? 'h-5 w-5' : 'h-4 w-4')} />{demo.valoracion.toFixed(1)}<span className="font-semibold text-stone-500">({demo.lista.length} de ejemplo)</span></span>
  if (!resenasActivas || !comercio?.num_resenas) return null
  return (
    <span className={cx('inline-flex items-center gap-1 font-bold text-amber-700', grande ? 'text-lg' : 'text-sm', className)} aria-label={`${comercio.valoracion} de 5 estrellas, ${comercio.num_resenas} reseñas`}>
      <Star className={cx('fill-amber-400 text-amber-400', grande ? 'h-5 w-5' : 'h-4 w-4')} />{Number(comercio.valoracion).toFixed(1)}
      <span className="font-semibold text-stone-500">({comercio.num_resenas})</span>
    </span>
  )
}

/** Fila de estrellas para elegir (grandes, fáciles de tocar). */
export function ElegirEstrellas({ valor, onChange }) {
  return (
    <div className="flex gap-1" role="radiogroup" aria-label="Estrellas">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={valor === n} aria-label={`${n} ${n === 1 ? 'estrella' : 'estrellas'}`} onClick={() => onChange(n)}
          className="flex h-12 w-12 items-center justify-center rounded-xl active:scale-95">
          <Star className={cx('h-9 w-9', n <= valor ? 'fill-amber-400 text-amber-400' : 'text-stone-300')} />
        </button>
      ))}
    </div>
  )
}

export function EstrellasFijas({ n, className }) {
  return <span className={cx('inline-flex', className)} aria-label={`${n} de 5 estrellas`}>{[1, 2, 3, 4, 5].map((i) => <Star key={i} className={cx('h-4 w-4', i <= n ? 'fill-amber-400 text-amber-400' : 'text-stone-300')} />)}</span>
}
