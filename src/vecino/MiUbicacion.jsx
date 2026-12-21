/**
 * "Usar mi ubicación": el GPS dice dónde está el vecino y la app decide:
 *  - fuera de El Salvador → avisa que Red Vecinal todavía no llega ahí;
 *  - en el país: el vecindario más cercana (a menos de 700 m) o, si no está claro, que la elija de una lista;
 *  - sin casa guardada → pregunta una vez "¿Estás en tu casa?" (Sí = la guarda; No = solo mira);
 *  - con casa guardada y está en ella (o en su misma colonia) → no pregunta nada;
 *  - con casa guardada y está en otro vecindario → muestra lo que hay ahí sin cambiar su casa.
 */
import { useState } from 'react'
import { Home, Footprints, MapPin, MapPinOff, Loader2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { miUbicacion, dentroDeElSalvador } from '../lib/geo.js'
import { supabase } from '../lib/supabase.js'
import BuscadorColonia from '../components/BuscadorColonia.jsx'
import { Hoja, cx } from '../components/ui.jsx'
import RecomendarNegocio from './RecomendarNegocio.jsx'

const r6 = (n) => Math.round(n * 1e6) / 1e6

/** 'granted' si el teléfono ya nos dejó usar la ubicación; si no, 'prompt' o 'denied'. No pide nada. */
export async function permisoUbicacion() {
  try { return (await navigator.permissions?.query({ name: 'geolocation' }))?.state ?? 'prompt' } catch { return 'prompt' }
}

export function useUsarMiUbicacion() {
  const { coloniaPorId, ubicacion, setUbicacion, setVisita, cargarColonias, avisar } = useApp()
  const [cargando, setCargando] = useState(false)
  const [hoja, setHoja] = useState(null) // { tipo: 'pregunta'|'colonia'|'fuera', punto, colonia_id }

  // siEnCasa: qué hacer si resulta que está en su propio vecindario (por defecto, avisar)
  const ubicar = async ({ siEnCasa } = {}) => {
    setCargando(true)
    try {
      const p = await miUbicacion()
      const punto = { lat: r6(p.lat), lng: r6(p.lng) }
      if (!dentroDeElSalvador(punto.lat, punto.lng)) { setHoja({ tipo: 'fuera', punto }); return }
      const { data: cerca } = await supabase.rpc('colonias_cerca', { p_lat: punto.lat, p_lng: punto.lng, p_limite: 8 })
      const colonia = cerca?.[0] && Number(cerca[0].metros) <= 700 ? cerca[0].id : null
      if (colonia) await cargarColonias([colonia])
      if (!ubicacion) { setHoja({ tipo: colonia ? 'pregunta' : 'colonia', punto, colonia_id: colonia, opciones: cerca ?? [] }); return }
      // Con casa guardada: si no hay colonia a menos de 700 m, se usa la más cercana para mirar la zona
      const aqui = colonia ?? cerca?.[0]?.id ?? null
      if (aqui && aqui !== colonia) await cargarColonias([aqui])
      if (!aqui || aqui === ubicacion.colonia_id) {
        setVisita(null)
        if (siEnCasa) siEnCasa()
        else avisar(`Estás en tu vecindario: ${coloniaPorId[ubicacion.colonia_id]?.corto ?? ''}`)
        return
      }
      setVisita({ colonia_id: aqui, ...punto })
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
    <Hoja abierta={Boolean(hoja)} onCerrar={() => setHoja(null)} titulo={hoja?.tipo === 'fuera' ? 'Todavía no llegamos ahí' : hoja?.tipo === 'colonia' ? '¿En qué vecindario estás?' : '¿Estás en tu casa?'}>
      {hoja?.tipo === 'fuera' && (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-2xl bg-amber-50 p-4 text-amber-950">
            <MapPinOff className="mt-0.5 h-6 w-6 shrink-0" />
            <p className="text-base">Red Vecinal funciona en <b>El Salvador</b> y tu ubicación aparece fuera del país. Si estás en El Salvador, buscá tu vecindario por nombre.</p>
          </div>
          <p className="text-base text-stone-700">¿Conocés un negocio de ahí que debería estar? Recomendalo y lo visitamos.</p>
          <RecomendarNegocio />
        </div>
      )}
      {hoja?.tipo === 'colonia' && (
        <div className="space-y-3">
          <p className="text-base text-stone-600">Te ubicamos. ¿Cuál de estos es tu vecindario?</p>
          <div className="space-y-2">
            {(hoja.opciones ?? []).slice(0, 6).map((c) => (
              <button key={c.id} type="button" onClick={async () => { await cargarColonias([c.id]); setHoja((h) => ({ ...h, tipo: 'pregunta', colonia_id: c.id })) }}
                className="flex min-h-[56px] w-full flex-col justify-center rounded-2xl border-2 border-stone-200 bg-white px-3.5 py-2 text-left">
                <span className="text-base font-extrabold leading-tight text-stone-900">{c.nombre}</span>
                <span className="text-sm text-stone-600">{c.distrito} · a {Math.max(50, Math.round(Number(c.metros) / 50) * 50)} m</span>
              </button>
            ))}
          </div>
          <p className="pt-1 text-sm font-bold text-stone-600">¿No está? Buscala:</p>
          <BuscadorColonia punto={hoja.punto} conSugerencias={false} onElegir={async (c) => { await cargarColonias([c.id]); setHoja((h) => ({ ...h, tipo: 'pregunta', colonia_id: c.id })) }} />
        </div>
      )}
      {hoja?.tipo === 'pregunta' && (
        <div className="space-y-4">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-bold text-vecinal-700"><MapPin className="h-4 w-4" /> Te encontramos en</p>
            <p className="text-2xl font-black text-stone-900">{coloniaPorId[hoja.colonia_id]?.corto}</p>
            {coloniaPorId[hoja.colonia_id]?.distrito && <p className="text-base text-stone-600">{coloniaPorId[hoja.colonia_id].distrito.nombre}, {coloniaPorId[hoja.colonia_id].distrito.departamento}</p>}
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

