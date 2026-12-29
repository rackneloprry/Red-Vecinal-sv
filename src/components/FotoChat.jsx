/** Fotos en los chats donde ya hay trato: pedidos, días y trabajos (migración 055). */
import { useRef, useState } from 'react'
import { Camera, Flag, Loader2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { useConsulta } from '../hooks/useConsulta.js'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { subirFotoPrivada, verFotosSolicitud } from '../lib/imagen.js'
import { rpc } from '../lib/supabase.js'
import { FotoAmpliable } from './VisorFoto.jsx'
import { HojaReportar } from './Reportar.jsx'
import { cx } from './ui.jsx'

export function BotonFoto({ tabla, refId, rol = null, disabled, onEnviada }) {
  const { avisar, cuentaReal } = useApp()
  const ref = useRef(null)
  const [subiendo, setSubiendo] = useState(false)
  const elegir = async (e) => {
    const archivo = e.target.files?.[0]
    e.target.value = ''
    if (!archivo || !(await pedirAutorizacion())) return
    setSubiendo(true)
    try {
      const ruta = await subirFotoPrivada(archivo, 'chat', 'solicitudes') // pasa por el filtro
      await rpc('enviar_foto_chat', { p_tabla: tabla, p_ref: refId, p_ruta: ruta, p_rol: rol })
      onEnviada()
    } catch (err) { avisar(err.message, 'error') } finally { setSubiendo(false) }
  }
  return (
    <>
      <input ref={ref} type="file" accept="image/*" className="hidden" onChange={elegir} aria-label="Elegir foto" />
      <button type="button" disabled={disabled || subiendo} aria-label="Mandar foto" onClick={() => (cuentaReal ? ref.current?.click() : avisar('Para mandar fotos, entrá con tu cuenta de Google', 'error'))}
        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white text-sky-800 ring-1 ring-sky-300 disabled:opacity-60">{subiendo ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />}</button>
    </>
  )
}

/** Lo que se ve en el globo del mensaje. Reportada, ya no se ve. */
export function FotoMensaje({ m, mio, tabla, refId, onCambio }) {
  const [reportar, setReportar] = useState(false)
  const oculta = m.foto_oculta && !mio
  const d = useConsulta(() => verFotosSolicitud([m.foto_path]), [m.foto_path], { activo: !oculta })
  if (oculta) return <p className="flex items-start gap-1.5 text-stone-600"><Flag className="mt-1 h-4 w-4 shrink-0" /> Foto reportada. Ya no se ve y el equipo la va a revisar.</p>
  return (
    <div>
      {d.data?.[0] ? <FotoAmpliable src={d.data[0]} titulo="la foto" className="h-48 w-56 max-w-full rounded-xl" />
        : <div className={cx('flex h-48 w-56 max-w-full items-center justify-center rounded-xl text-sm', mio ? 'bg-white/15' : 'bg-stone-200 text-stone-600')}>{d.error || d.data ? 'No se pudo abrir la foto' : <Loader2 className="h-6 w-6 animate-spin" />}</div>}
      {!mio && <button type="button" onClick={() => setReportar(true)} className="ml-auto mt-1 flex min-h-[36px] items-center gap-1.5 text-sm font-bold text-stone-600"><Flag className="h-4 w-4" /> Reportar</button>}
      {reportar && <HojaReportar tabla={tabla} refId={refId} mensaje={m.id} onCerrar={() => setReportar(false)} onListo={onCambio} />}
    </div>
  )
}
