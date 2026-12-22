import { RotateCcw, Save } from 'lucide-react'

/** "Seguimos donde te quedaste" al abrir un formulario con borrador guardado. */
export default function AvisoBorrador({ estado }) {
  if (!estado?.restaurado) return null
  return (
    <div className="flex items-center gap-2.5 rounded-2xl bg-sky-50 px-3.5 py-3 text-sky-950 ring-1 ring-sky-200">
      <Save className="h-5 w-5 shrink-0 text-sky-700" />
      <p className="min-w-0 flex-1 text-sm leading-snug"><b>Seguimos donde te quedaste.</b> Guardamos lo que ya habías llenado.</p>
      <button type="button" onClick={estado.descartar} className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-sky-800 underline underline-offset-2">
        <RotateCcw className="h-4 w-4" /> Empezar de nuevo
      </button>
    </div>
  )
}
