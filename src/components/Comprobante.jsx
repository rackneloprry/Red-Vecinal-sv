/** Comprobante de transferencia: foto privada, solo para quien paga y el negocio del pedido. */
import { useRef, useState } from 'react'
import { Camera, ImageIcon, Loader2, X } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { useConsulta } from '../hooks/useConsulta.js'
import { subirFotoPrivada, verComprobante } from '../lib/imagen.js'
import { Cargando, ErrorCaja, Vacio } from './ui.jsx'

export function VerComprobante({ ruta }) {
  const u = useConsulta(() => verComprobante(ruta), [ruta], { activo: Boolean(ruta) })
  if (!ruta) return <Vacio icono={ImageIcon} titulo="Sin comprobante" />
  if (u.error) return <ErrorCaja error={u.error} onReintentar={u.recargar} />
  if (!u.data) return <Cargando />
  return <img src={u.data} alt="Comprobante" className="w-full rounded-2xl ring-1 ring-stone-200" />
}

export function SubirComprobante({ valor, onChange }) {
  const { avisar } = useApp()
  const ref = useRef(null)
  const [subiendo, setSubiendo] = useState(false)
  const elegir = async (e) => {
    const archivo = e.target.files?.[0]
    e.target.value = ''
    if (!archivo) return
    setSubiendo(true)
    try { onChange(await subirFotoPrivada(archivo, 'pago', 'comprobantes')) } catch (err) { avisar(err.message, 'error') } finally { setSubiendo(false) }
  }
  return (
    <div>
      <input ref={ref} type="file" accept="image/*" className="hidden" onChange={elegir} aria-label="Foto del comprobante" />
      {valor ? (
        <div className="relative">
          <VerComprobante ruta={valor} />
          <button type="button" onClick={() => onChange(null)} className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white" aria-label="Quitar foto"><X className="h-5 w-5" /></button>
        </div>
      ) : (
        <button type="button" onClick={() => ref.current?.click()} disabled={subiendo} className="flex min-h-[120px] w-full flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 text-sm font-semibold text-stone-600">
          {subiendo ? <Loader2 className="h-7 w-7 animate-spin" /> : <Camera className="h-7 w-7" />}{subiendo ? 'Subiendo…' : 'Subir foto del comprobante'}
        </button>
      )}
      <p className="mt-1 text-xs text-stone-500">Solo la ven vos, el negocio y la coordinación de la Red.</p>
    </div>
  )
}
