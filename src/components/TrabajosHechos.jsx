/** Fotos de trabajos terminados de un oficio (migración 051): el vecino las desliza y las agranda; el dueño las sube. */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { useBotonAtras } from '../hooks/useBotonAtras.js'
import { Confirmar, SubirFoto } from './ui.jsx'

export const MAX_TRABAJOS = 10

function Visor({ fotos, inicial, titulo, onCerrar }) {
  useBotonAtras(true, onCerrar, 'foto')
  const fila = useRef(null)
  const [i, setI] = useState(inicial)
  useEffect(() => { fila.current?.scrollTo({ left: inicial * fila.current.clientWidth }) }, [inicial])
  const ir = (n) => fila.current?.scrollTo({ left: n * fila.current.clientWidth, behavior: 'smooth' })
  const flecha = 'absolute top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white'
  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col bg-black/95" role="dialog" aria-modal="true" aria-label={titulo}>
      <div className="flex items-center gap-3 px-4 pb-2 pt-[max(.75rem,env(safe-area-inset-top))] text-white">
        <p className="min-w-0 flex-1 truncate text-base font-bold">{titulo}</p>
        <span className="text-base">{i + 1} de {fotos.length}</span>
        <button type="button" onClick={onCerrar} className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15" aria-label="Cerrar fotos"><X className="h-7 w-7" /></button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={fila} onScroll={(e) => setI(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))} className="no-scrollbar flex h-full snap-x snap-mandatory overflow-x-auto">
          {fotos.map((f, n) => <div key={f} className="flex h-full w-full shrink-0 snap-center items-center justify-center p-3 pb-[max(.75rem,env(safe-area-inset-bottom))]"><img src={f} alt={`Trabajo ${n + 1}`} className="max-h-full max-w-full rounded-lg object-contain" /></div>)}
        </div>
        {i > 0 && <button type="button" onClick={() => ir(i - 1)} className={`${flecha} left-3`} aria-label="Foto anterior"><ChevronLeft className="h-7 w-7" /></button>}
        {i < fotos.length - 1 && <button type="button" onClick={() => ir(i + 1)} className={`${flecha} right-3`} aria-label="Foto siguiente"><ChevronRight className="h-7 w-7" /></button>}
      </div>
    </div>,
    document.body,
  )
}

export function TrabajosHechos({ comercio }) {
  const fotos = comercio.fotos_trabajos ?? []
  const [ver, setVer] = useState(null)
  if (!fotos.length) return null
  return (
    <section>
      <h3 className="text-xl font-black">Trabajos hechos {comercio.es_demo && <span className="text-sm font-semibold text-stone-500">· fotos de ejemplo</span>}</h3>
      <div className="no-scrollbar -mx-5 mt-2 flex gap-2 overflow-x-auto px-5">
        {fotos.map((f, i) => (
          <button key={f} type="button" onClick={() => setVer(i)} aria-label={`Ver trabajo ${i + 1} de ${fotos.length}`} className="h-32 w-32 shrink-0 overflow-hidden rounded-2xl ring-1 ring-stone-200">
            <img src={f} alt="" loading="lazy" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      {ver != null && <Visor fotos={fotos} inicial={ver} titulo="Trabajos hechos" onCerrar={() => setVer(null)} />}
    </section>
  )
}

/** En la agenda del oficio: subir y quitar. Cada cambio se guarda de una vez. */
export function EditarTrabajosHechos({ comercio, onActualizar }) {
  const { avisar } = useApp()
  const fotos = comercio.fotos_trabajos ?? []
  const [quitar, setQuitar] = useState(null)
  const guardar = async (l, texto) => { if (await onActualizar({ fotos_trabajos: l })) avisar(texto) }
  return (
    <div>
      <p className="text-sm font-semibold text-stone-700">Trabajos hechos ({fotos.length} de {MAX_TRABAJOS})</p>
      <p className="mb-2 text-sm text-stone-600">Pedile permiso al cliente. Que no se vean personas ni el número de la casa.</p>
      <div className="flex flex-wrap gap-2">
        {fotos.map((f) => <SubirFoto key={f} compacto valor={f} carpeta="trabajos-hechos" onChange={() => setQuitar(f)} />)}
        {fotos.length < MAX_TRABAJOS && <SubirFoto key={`nueva-${fotos.length}`} compacto valor={null} carpeta="trabajos-hechos" onChange={(u) => u && guardar([...fotos, u], 'Foto agregada')} />}
      </div>
      <Confirmar abierta={Boolean(quitar)} titulo="¿Quitar esta foto?" texto="Los vecinos ya no la van a ver." textoOk="Quitar" onCancelar={() => setQuitar(null)} onOk={() => { const f = quitar; setQuitar(null); guardar(fotos.filter((x) => x !== f), 'Foto quitada') }} />
    </div>
  )
}
