/** Fotos que el vecino le manda a un solo oficio al pedirle días (migración 043). Nadie más las ve. */
import { useRef, useState } from 'react'
import { ImagePlus, Loader2, X } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { useConsulta } from '../hooks/useConsulta.js'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { subirFotoPrivada, verFotosSolicitud } from '../lib/imagen.js'
import { FotoAmpliable } from './VisorFoto.jsx'

export function VerFotos({ rutas }) {
  const d = useConsulta(() => verFotosSolicitud(rutas), [rutas?.join()], { activo: Boolean(rutas?.length) })
  if (!rutas?.length) return null
  return <div className="mt-2 flex gap-2 overflow-x-auto">{(d.data ?? []).map((u, i) => <FotoAmpliable key={rutas[i]} src={u} titulo="lo que necesita" className="h-28 w-28 rounded-xl" />)}{d.error && <p className="text-sm text-red-700">{d.error}</p>}</div>
}

/** valor: [{ ruta, vista }] */
export function SubirFotos({ valor, onChange, max = 4 }) {
  const { avisar } = useApp()
  const ref = useRef(null)
  const [subiendo, setSubiendo] = useState(false)
  const elegir = async (e) => {
    const archivos = [...(e.target.files ?? [])].slice(0, max - valor.length)
    e.target.value = ''
    if (!archivos.length || !(await pedirAutorizacion())) return
    setSubiendo(true)
    const nuevas = []
    try { for (const a of archivos) nuevas.push({ ruta: await subirFotoPrivada(a, 'dias', 'solicitudes'), vista: URL.createObjectURL(a) }) } catch (err) { avisar(err.message, 'error') } finally { setSubiendo(false); if (nuevas.length) onChange([...valor, ...nuevas]) }
  }
  return (
    <div>
      <input ref={ref} type="file" accept="image/*" multiple className="hidden" onChange={elegir} aria-label="Fotos de lo que necesitás" />
      <div className="grid grid-cols-4 gap-2">
        {valor.map((f) => (
          <div key={f.ruta} className="relative aspect-square overflow-hidden rounded-xl ring-1 ring-stone-200"><img src={f.vista} alt="" className="h-full w-full object-cover" />
            <button type="button" onClick={() => onChange(valor.filter((x) => x !== f))} className="absolute right-0 top-0 flex h-9 w-9 items-center justify-center" aria-label="Quitar foto"><span className="rounded-full bg-black/70 p-1 text-white"><X className="h-4 w-4" /></span></button></div>
        ))}
        {valor.length < max && <button type="button" disabled={subiendo} onClick={() => ref.current?.click()} className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-stone-300 bg-stone-50 text-xs font-semibold text-stone-600">{subiendo ? <Loader2 className="h-6 w-6 animate-spin" /> : <ImagePlus className="h-6 w-6" />}{subiendo ? 'Subiendo' : 'Agregar'}</button>}
      </div>
    </div>
  )
}
