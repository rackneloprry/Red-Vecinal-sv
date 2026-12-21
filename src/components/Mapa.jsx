/**
 * Mapa con un pin que el vecino puede arrastrar o mover tocando el mapa.
 * OpenStreetMap (gratis, sin cuenta). Se carga aparte para no pesar en el resto de la app.
 */
import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { CENTRO_ZONA } from '../lib/geo.js'

const pin = L.divIcon({
  className: '',
  html: '<div style="transform:translate(-50%,-100%);filter:drop-shadow(0 3px 4px rgba(0,0,0,.35))"><svg width="38" height="48" viewBox="0 0 38 48"><path d="M19 47s17-17.5 17-28.5C36 8.8 28.4 1 19 1S2 8.8 2 18.5C2 29.5 19 47 19 47z" fill="#c2410c" stroke="#fff" stroke-width="2.5"/><circle cx="19" cy="18.5" r="6.5" fill="#fff"/></svg></div>',
  iconSize: [0, 0],
})

export default function Mapa({ punto, onMover, alto = 220, soloVer = false, centro = null }) {
  const div = useRef(null)
  const mapa = useRef(null)
  const marca = useRef(null)
  const onMoverRef = useRef(onMover)
  onMoverRef.current = onMover

  useEffect(() => {
    const m = L.map(div.current, { zoomControl: true, attributionControl: true, dragging: true, tap: true })
      .setView(punto ? [punto.lat, punto.lng] : centro?.lat != null ? [Number(centro.lat), Number(centro.lng)] : [CENTRO_ZONA.lat, CENTRO_ZONA.lng], punto ? 18 : centro?.lat != null ? 16 : 15)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m)
    if (!soloVer) m.on('click', (e) => onMoverRef.current?.({ lat: e.latlng.lat, lng: e.latlng.lng }))
    mapa.current = m
    return () => { m.remove(); mapa.current = null; marca.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const m = mapa.current
    if (!m) return
    if (!punto) { marca.current?.remove(); marca.current = null; return }
    if (!marca.current) {
      marca.current = L.marker([punto.lat, punto.lng], { icon: pin, draggable: !soloVer, keyboard: false }).addTo(m)
      marca.current.on('dragend', (e) => { const p = e.target.getLatLng(); onMoverRef.current?.({ lat: p.lat, lng: p.lng }) })
    } else {
      marca.current.setLatLng([punto.lat, punto.lng])
    }
    if (!m.getBounds().pad(-0.2).contains([punto.lat, punto.lng])) m.setView([punto.lat, punto.lng], Math.max(m.getZoom(), 17))
  }, [punto, soloVer])

  return <div ref={div} style={{ height: alto }} className="z-0 w-full overflow-hidden rounded-2xl ring-1 ring-stone-200" role="application" aria-label="Mapa: tocá tu casa o arrastrá el pin" />
}
