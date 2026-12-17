/** Distancia en línea recta entre dos puntos {lat,lng} (metros). null si falta alguno. */
export function metrosEntre(a, b) {
  if (a?.lat == null || a?.lng == null || b?.lat == null || b?.lng == null) return null
  const R = 6371000
  const rad = (x) => (Number(x) * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * R * Math.asin(Math.sqrt(h)))
}

/** "a 250 m" / "a 1.2 km" (redondeado para no aparentar más precisión de la que hay). */
export function textoDistancia(m) {
  if (m == null) return null
  if (m < 1000) return `a ${Math.max(50, Math.round(m / 50) * 50)} m`
  return `a ${(m / 1000).toFixed(1)} km`
}
