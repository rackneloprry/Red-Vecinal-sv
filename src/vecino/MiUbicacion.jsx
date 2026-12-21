/**
 * "Usar mi ubicación": el GPS dice dónde está el vecino y la app decide:
 *  - fuera de San Marcos → avisa que Red Vecinal todavía no llega ahí;
 *  - sin casa guardada → pregunta una vez "¿Estás en tu casa?" (Sí = la guarda; No = solo mira);
 *  - con casa guardada y está en ella (o en su misma colonia) → no pregunta nada;
 *  - con casa guardada y está en otra colonia → muestra lo que hay ahí sin cambiar su casa.
 */
import { useState } from 'react'
import { Home, Footprints, MapPin, MapPinOff, Loader2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { miUbicacion, dentroDeZona, coloniaDelPunto, coloniaPorNegocios } from '../lib/geo.js'
import { Hoja, cx } from '../components/ui.jsx'
import RecomendarNegocio from './RecomendarNegocio.jsx'

const r6 = (n) => Math.round(n * 1e6) / 1e6

export function useUsarMiUbicacion(comercios) {
  const { colonias, coloniaPorId, ubicacion, setUbicacion, setVisita, avisar } = useApp()
  const [cargando, setCargando] = useState(false)
  const [hoja, setHoja] = useState(null) // { tipo: 'pregunta'|'colonia'|'fuera', punto, colonia_id }

  const ubicar = async () => {
    setCargando(true)
    try {
      const p = await miUbicacion()
      const punto = { lat: r6(p.lat), lng: r6(p.lng) }
      if (!dentroDeZona(punto.lat, punto.lng)) { setHoja({ tipo: 'fuera', punto }); return }
      const colonia = (await coloniaDelPunto(punto.lat, punto.lng, colonias)) || coloniaPorNegocios(punto, comercios)
      if (!ubicacion) { setHoja({ tipo: colonia ? 'pregunta' : 'colonia', punto, colonia_id: colonia }); return }
      if (!colonia || colonia === ubicacion.colonia_id) {
        setVisita(null)
        avisar(`Estás en tu colonia: ${coloniaPorId[ubicacion.colonia_id]?.corto ?? ''}`)
        return
      }
      setVisita({ colonia_id: colonia, ...punto })
      window.scrollTo({ top: 0 })
    } catch (e) {
      avisar(e.message, 'error')
    } finally {
      setCargando(false)
    }
  }

  const esMiCasa = () => {
    setUbicacion({ colonia_id: hoja.colonia_id, pasaje: '', casa: '', lat: hoja.punto.lat, lng: hoja.punto.lng })
    setVisita(null)
    setHoja(null)
  }
  const depaso = () => {
    setVisita({ colonia_id: hoja.colonia_id, ...hoja.punto })
    setHoja(null)
  }

  const vista = (
    <Hoja abierta={Boolean(hoja)} onCerrar={() => setHoja(null)} titulo={hoja?.tipo === 'fuera' ? 'Todavía no llegamos ahí' : hoja?.tipo === 'colonia' ? '¿En qué colonia estás?' : '¿Estás en tu casa?'}>
      {hoja?.tipo === 'fuera' && (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-2xl bg-amber-50 p-4 text-amber-950">
            <MapPinOff className="mt-0.5 h-6 w-6 shrink-0" />
            <p className="text-base">Red Vecinal todavía no llega a donde estás. Por ahora funciona en <b>San Marcos</b>: {colonias.map((c) => c.corto).join(', ')}.</p>
          </div>
          <p className="text-base text-stone-700">¿Conocés un negocio de ahí que debería estar? Recomendalo y lo visitamos.</p>
          <RecomendarNegocio />
        </div>
      )}
      {hoja?.tipo === 'colonia' && (
        <div className="space-y-3">
          <p className="text-base text-stone-600">Te ubicamos, pero no sabemos el nombre de la colonia. Tocala:</p>
          <div className="grid grid-cols-2 gap-2">
            {colonias.map((c) => (
              <button key={c.id} type="button" onClick={() => setHoja((h) => ({ ...h, tipo: 'pregunta', colonia_id: c.id }))}
                className="min-h-[64px] rounded-2xl border-2 border-stone-200 bg-white px-3 py-2 text-left text-base font-extrabold leading-tight text-stone-800">{c.corto}</button>
            ))}
          </div>
        </div>
      )}
      {hoja?.tipo === 'pregunta' && (
        <div className="space-y-4">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-bold text-vecinal-700"><MapPin className="h-4 w-4" /> Te encontramos en</p>
            <p className="text-2xl font-black text-stone-900">{coloniaPorId[hoja.colonia_id]?.corto}</p>
          </div>
          <button type="button" onClick={esMiCasa} className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl bg-vecinal-700 px-4 py-3 text-left text-white">
            <Home className="h-6 w-6 shrink-0" />
            <span><span className="block text-lg font-black">Sí, es mi casa</span><span className="block text-sm text-vecinal-100">La guardamos y no te volvemos a preguntar</span></span>
          </button>
          <button type="button" onClick={depaso} className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl border-2 border-stone-200 px-4 py-3 text-left text-stone-900">
            <Footprints className="h-6 w-6 shrink-0 text-maiz-700" />
            <span><span className="block text-lg font-black">No, ando de paso</span><span className="block text-sm text-stone-600">Te mostramos lo que hay aquí, sin cambiar tu casa</span></span>
          </button>
        </div>
      )}
    </Hoja>
  )
  return { ubicar, cargando, vista }
}

/** Botón grande "Usar mi ubicación" con una línea chica encima. */
export function BotonMiUbicacion({ onClick, cargando, arriba = 'En tu casa o fuera de ella', claro = false, className }) {
  return (
    <button type="button" onClick={onClick} disabled={cargando}
      className={cx('flex min-h-[60px] w-full items-center gap-3 rounded-2xl px-4 py-2 text-left',
        claro ? 'bg-white/15 text-white ring-1 ring-white/25' : 'border-2 border-vecinal-200 bg-vecinal-50 text-vecinal-800', className)}>
      {cargando ? <Loader2 className="h-6 w-6 shrink-0 animate-spin" /> : <LocateIcon />}
      <span>
        <span className={cx('block text-sm font-semibold', claro ? 'text-vecinal-100' : 'text-stone-600')}>{arriba}</span>
        <span className="block text-[17px] font-black">Usar mi ubicación</span>
      </span>
    </button>
  )
}

function LocateIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="7" />
    </svg>
  )
}

