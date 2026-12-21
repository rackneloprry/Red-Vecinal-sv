/**
 * Dirección escrita + pin en el mapa, para negocios (registro y censo).
 * "Estoy aquí" usa el GPS; "Buscar" ubica el texto dentro de San Marcos.
 */
import { lazy, Suspense, useEffect, useState } from 'react'
import { Search, LocateFixed, Loader2, MapPin } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { buscarDireccion, miUbicacion, dentroDeElSalvador } from '../lib/geo.js'
import { Boton, inputClase, cx } from './ui.jsx'

const Mapa = lazy(() => import('./Mapa.jsx'))

export default function DireccionConMapa({ etiqueta = 'Dirección', texto, onTexto, punto, onPunto, coloniaId, gpsAlAbrir = false, textoGps = 'Estoy aquí', placeholder }) {
  const { coloniaPorId } = useApp()
  const [buscando, setBuscando] = useState(null)
  const [mensaje, setMensaje] = useState(null)

  const gps = async () => {
    setBuscando('gps'); setMensaje(null)
    try {
      const p = await miUbicacion()
      if (!dentroDeElSalvador(p.lat, p.lng)) setMensaje({ ok: false, t: 'Esa ubicación aparece fuera de El Salvador. Tocá el lugar correcto en el mapa.' })
      else { onPunto({ lat: p.lat, lng: p.lng }); setMensaje({ ok: true, t: p.precision > 60 ? `Ubicado con poca precisión (~${p.precision} m). Ajustá el pin.` : 'Ubicado. Ajustá el pin si hace falta.' }) }
    } catch (e) { setMensaje({ ok: false, t: e.message }) } finally { setBuscando(null) }
  }
  const buscar = async () => {
    setBuscando('texto'); setMensaje(null)
    try {
      const r = await buscarDireccion(texto, coloniaPorId[coloniaId])
      if (!r) setMensaje({ ok: false, t: 'No la encontramos. Tocá el lugar en el mapa.' })
      else { onPunto({ lat: r.lat, lng: r.lng }); setMensaje({ ok: r.exacta, t: r.exacta ? 'Encontrada. Ajustá el pin si hace falta.' : 'Solo encontramos el vecindario: acercá el pin al lugar exacto.' }) }
    } catch (e) { setMensaje({ ok: false, t: e.message }) } finally { setBuscando(null) }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (gpsAlAbrir && !punto) gps() }, [])

  return (
    <div className="space-y-2">
      <label className="block">
        <span className="mb-1 block text-sm font-semibold text-stone-700">{etiqueta}</span>
        <textarea rows={2} className={cx(inputClase, 'leading-snug')} value={texto} onChange={(e) => onTexto(e.target.value)} maxLength={200}
          placeholder={placeholder ?? 'Ej. Polígono 5, Block C, Senda 4, casa 12'} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <Boton variante="contorno" tamano="sm" disabled={Boolean(buscando)} onClick={gps}>{buscando === 'gps' ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />} {textoGps}</Boton>
        <Boton variante="contorno" tamano="sm" disabled={Boolean(buscando) || (texto ?? '').trim().length < 3} onClick={buscar}>{buscando === 'texto' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Buscar</Boton>
      </div>
      {mensaje && <p className={cx('rounded-xl p-2 text-xs', mensaje.ok ? 'bg-vecinal-50 text-vecinal-900' : 'bg-amber-50 text-amber-900')}>{mensaje.t}</p>}
      <Suspense fallback={<div className="flex h-[180px] items-center justify-center rounded-2xl bg-stone-100 text-sm text-stone-500"><Loader2 className="mr-2 h-5 w-5 animate-spin" /> Cargando mapa…</div>}>
        <Mapa centro={coloniaPorId[coloniaId]} punto={punto} onMover={onPunto} alto={180} />
      </Suspense>
      <p className="flex items-center gap-1 text-xs text-stone-500"><MapPin className="h-3.5 w-3.5" />{punto ? 'Pin marcado. Arrastralo para ajustar.' : 'Tocá el mapa para marcar el lugar.'}</p>
    </div>
  )
}
