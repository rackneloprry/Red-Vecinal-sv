/** Una cita, unos días o una visita: todas se ven igual en "Mis citas". */
import { useEffect, useRef } from 'react'
import { cx } from '../components/ui.jsx'

const ESTADOS = {
  confirmada: ['Confirmada', 'bg-vecinal-100 text-vecinal-800', 'ring-vecinal-400'],
  atencion: ['Te están atendiendo', 'bg-vecinal-100 text-vecinal-800', 'ring-vecinal-400'],
  espera: ['Falta que la aprueben', 'bg-maiz-100 text-maiz-700', 'ring-stone-200'],
  responder: ['Falta tu respuesta', 'bg-comal-500 text-white', 'ring-2 ring-comal-500'],
  terminada: ['Terminada', 'bg-stone-100 text-stone-600', 'ring-stone-200'],
  cancelada: ['Cancelada', 'bg-red-50 text-red-700', 'ring-stone-200'],
}

export function TarjetaAgenda({ estado, etiqueta, cuando, nombre, texto, destacada, children }) {
  const ref = useRef(null)
  useEffect(() => { if (destacada) ref.current?.scrollIntoView({ block: 'center' }) }, [destacada])
  const [porDefecto, color, borde] = ESTADOS[estado]
  return (
    <article ref={ref} className={cx('rounded-2xl bg-white p-4 ring-1', borde, destacada && 'ring-2')}>
      <span className={cx('inline-block rounded-full px-2.5 py-1 text-sm font-bold', color)}>{etiqueta ?? porDefecto}</span>
      <p className={cx('mt-2 text-lg font-black leading-snug first-letter:uppercase', estado === 'cancelada' ? 'text-stone-500 line-through' : 'text-stone-900')}>{cuando}</p>
      <p className="mt-0.5 text-base font-bold text-stone-700">{nombre}</p>
      {texto && <p className="line-clamp-2 text-[15px] text-stone-600">{texto}</p>}
      {children}
    </article>
  )
}
