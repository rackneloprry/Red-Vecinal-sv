/**
 * Mientras el micrófono escucha: panel grande abajo (como Waze o Google) con un círculo
 * rojo que late, "Te escucho, hablá ahora" y lo que va entendiendo. Imposible no notarlo.
 * "Listo" usa lo dicho; "Cancelar" lo descarta. Tocar fuera también termina.
 */
import { createPortal } from 'react-dom'
import { Mic } from 'lucide-react'

export default function EscuchandoVoz({ voz, ejemplo = 'Por ejemplo: “tortillas y huevos”' }) {
  if (!voz?.escuchando) return null
  return createPortal(
    <div className="fixed inset-0 z-[95] flex flex-col justify-end bg-black/60 animate-fade-in" onClick={voz.parar} role="dialog" aria-modal="true" aria-label="Escuchando">
      <div className="rounded-t-[28px] bg-stone-900 px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-8 text-center text-white animate-slide-up" onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={voz.parar} className="relative mx-auto flex h-36 w-36 items-center justify-center" aria-label="Listo, ya terminé de hablar">
          <span className="absolute inset-0 rounded-full bg-red-500/60 animate-onda" />
          <span className="absolute inset-0 rounded-full bg-red-500/60 animate-onda-2" />
          <span className="absolute inset-0 rounded-full bg-red-300" />
          <span className="relative flex h-24 w-24 items-center justify-center rounded-full bg-red-500 shadow-lg"><Mic className="h-12 w-12 text-white" /></span>
        </button>
        <p className="mt-6 text-3xl font-black" aria-live="polite">Te escucho…</p>
        <p className="mt-1 text-lg text-stone-300">Hablá ahora</p>
        <p className="mx-auto mt-4 min-h-[3.5rem] max-w-sm text-xl font-semibold leading-snug text-white">{voz.parcial || <span className="text-base font-normal text-stone-400">{ejemplo}</span>}</p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button type="button" onClick={voz.cancelar} className="min-h-[56px] rounded-2xl bg-white/10 text-lg font-bold ring-1 ring-white/25">Cancelar</button>
          <button type="button" onClick={voz.parar} className="min-h-[56px] rounded-2xl bg-[#ffffff] text-lg font-black text-[#1c1917]">Listo</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Aviso cuando el micrófono no funcionó (sin permiso o no se escuchó nada). */
export function ErrorVoz({ texto }) {
  return createPortal(
    <div className="fixed inset-x-3 top-[max(.75rem,env(safe-area-inset-top))] z-[96] rounded-2xl bg-stone-900 p-4 text-base font-semibold text-white shadow-xl animate-fade-in" role="alert">{texto}</div>,
    document.body,
  )
}
