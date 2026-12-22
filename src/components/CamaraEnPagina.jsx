/**
 * Cámara dentro de la página (sin abrir la app de cámara del teléfono).
 *
 * En teléfonos con poca memoria, abrir la app de cámara hace que Android cierre el
 * navegador por detrás ("Memoria insuficiente para completar la operación anterior") y
 * la persona pierde lo que llevaba. Aquí la foto se toma con la cámara en la misma
 * página. Si el teléfono no lo permite, se ofrece elegir la foto de la galería.
 */
import { useEffect, useRef, useState } from 'react'
import { Camera, ImagePlus, X, RefreshCw, Loader2 } from 'lucide-react'
import { useBotonAtras } from '../hooks/useBotonAtras.js'
import { BotonAyuda } from './ReportarProblema.jsx'

export const camaraEnPaginaDisponible = () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)

export default function CamaraEnPagina({ titulo, ayuda, frontal = false, marco = 'tarjeta', onFoto, onCerrar }) {
  const video = useRef(null)
  const galeria = useRef(null)
  const flujo = useRef(null)
  const [lado, setLado] = useState(frontal ? 'user' : 'environment')
  const [estado, setEstado] = useState('abriendo') // abriendo | lista | error
  const [tomando, setTomando] = useState(false)
  useBotonAtras(true, onCerrar)

  useEffect(() => {
    let vivo = true
    setEstado('abriendo')
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: lado }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (!vivo) { s.getTracks().forEach((t) => t.stop()); return }
        flujo.current = s
        if (video.current) { video.current.srcObject = s; video.current.play().catch(() => {}) }
        setEstado('lista')
      })
      .catch(() => vivo && setEstado('error'))
    return () => { vivo = false; flujo.current?.getTracks().forEach((t) => t.stop()); flujo.current = null }
  }, [lado])

  const tomar = () => {
    const v = video.current
    if (!v?.videoWidth) return
    setTomando(true)
    const c = document.createElement('canvas')
    c.width = v.videoWidth; c.height = v.videoHeight
    const ctx = c.getContext('2d')
    if (lado === 'user') { ctx.translate(c.width, 0); ctx.scale(-1, 1) } // la selfie se guarda como se ve
    ctx.drawImage(v, 0, 0, c.width, c.height)
    c.toBlob((b) => {
      flujo.current?.getTracks().forEach((t) => t.stop())
      setTomando(false)
      if (b) onFoto(new File([b], 'foto.jpg', { type: 'image/jpeg' }))
    }, 'image/jpeg', 0.9)
  }
  const deGaleria = (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFoto(f) }

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label={titulo}>
      <div className="flex items-center gap-2 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
        <p className="min-w-0 flex-1 text-lg font-black">{titulo}</p>
        <button type="button" onClick={onCerrar} aria-label="Cerrar cámara" className="rounded-full p-2 hover:bg-white/10"><X className="h-6 w-6" /></button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <video ref={video} playsInline muted autoPlay className={`h-full w-full object-cover ${lado === 'user' ? '-scale-x-100' : ''}`} />
        {estado === 'lista' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {marco === 'tarjeta'
              ? <div className="aspect-[1.58] w-[86%] rounded-2xl border-4 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
              : <div className="h-[62%] w-[70%] rounded-[40%] border-4 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />}
          </div>
        )}
        {estado === 'abriendo' && <div className="absolute inset-0 flex items-center justify-center"><Loader2 className="h-10 w-10 animate-spin" /></div>}
        {estado === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
            <Camera className="h-10 w-10 text-stone-400" />
            <p className="text-lg font-bold">No pudimos abrir la cámara aquí.</p>
            <p className="text-base text-stone-300">Si el teléfono preguntó por la cámara, tocá <b>Permitir</b>. También podés elegir una foto que ya tengas.</p>
            <BotonAyuda tipo="camara" className="text-stone-200" />
          </div>
        )}
      </div>
      <div className="space-y-2.5 px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
        {ayuda && estado === 'lista' && <p className="text-center text-base leading-snug text-stone-200">{ayuda}</p>}
        <div className="flex items-center justify-center gap-6">
          <button type="button" onClick={() => galeria.current?.click()} className="flex w-20 flex-col items-center gap-1 text-sm font-bold text-stone-200"><ImagePlus className="h-7 w-7" /> Galería</button>
          <button type="button" onClick={tomar} disabled={estado !== 'lista' || tomando} aria-label="Tomar foto"
            className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white bg-white/20 disabled:opacity-40">
            {tomando ? <Loader2 className="h-8 w-8 animate-spin" /> : <span className="h-14 w-14 rounded-full bg-white" />}
          </button>
          <button type="button" onClick={() => setLado((l) => (l === 'user' ? 'environment' : 'user'))} className="flex w-20 flex-col items-center gap-1 text-sm font-bold text-stone-200"><RefreshCw className="h-7 w-7" /> Voltear</button>
        </div>
        <input ref={galeria} type="file" accept="image/*" className="hidden" onChange={deGaleria} />
      </div>
    </div>
  )
}
