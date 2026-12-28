/** El vecino decide si da su teléfono. Apagado: no se manda ni se guarda; se escriben por el chat. */
import { Interruptor, inputClase } from './ui.jsx'

export default function PuedeLlamarme({ activo, onActivo, valor, onChange, cuando }) {
  return (
    <div className="space-y-2 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
      <Interruptor id="puede-llamarme" activo={activo} onChange={onActivo} etiqueta="Puede llamarme" />
      {activo && <input className={inputClase} inputMode="tel" aria-label="Tu teléfono" value={valor} onChange={(e) => onChange(e.target.value)} placeholder="7000-0000" />}
      <p className="text-sm text-stone-600">{activo ? `Autorizás que vea tu número ${cuando}.` : 'Tu número no se comparte. Se escriben por el chat de la app.'}</p>
    </div>
  )
}
