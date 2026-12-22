/**
 * Foto en tamaño real: se abre al tocar una miniatura (logo del negocio, producto, cuarto
 * en alquiler). Fondo oscuro, la foto entera y un botón grande para cerrar; el botón
 * "atrás" del teléfono también la cierra.
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { X, ZoomIn } from 'lucide-react'
import { useBotonAtras } from '../hooks/useBotonAtras.js'
import { cx } from './ui.jsx'

export function VisorFoto({ src, titulo, onCerrar }) {
  useBotonAtras(true, onCerrar, 'foto')
  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col bg-black/95" role="dialog" aria-modal="true" aria-label={titulo || 'Foto'} onClick={onCerrar}>
      <div className="flex items-center gap-3 px-4 pb-2 pt-[max(.75rem,env(safe-area-inset-top))] text-white">
        <p className="min-w-0 flex-1 truncate text-base font-bold">{titulo}</p>
        <button type="button" onClick={onCerrar} className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15" aria-label="Cerrar foto"><X className="h-7 w-7" /></button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3 pb-[max(.75rem,env(safe-area-inset-bottom))]">
        <img src={src} alt={titulo || ''} className="max-h-full max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
      </div>
    </div>,
    document.body,
  )
}

/** Miniatura que se agranda al tocarla. */
export function FotoAmpliable({ src, titulo, className, lupa = false }) {
  const [abierta, setAbierta] = useState(false)
  if (!src) return null
  return (
    <>
      <button type="button" onClick={(e) => { e.stopPropagation(); setAbierta(true) }} className={cx('relative shrink-0 overflow-hidden', className)} aria-label={`Ver foto${titulo ? ` de ${titulo}` : ''} en grande`}>
        <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" />
        {lupa && <span className="absolute bottom-1 right-1 rounded-full bg-black/55 p-1 text-white"><ZoomIn className="h-3.5 w-3.5" /></span>}
      </button>
      {abierta && <VisorFoto src={src} titulo={titulo} onCerrar={() => setAbierta(false)} />}
    </>
  )
}
