/**
 * Ubicación aproximada del vecino a partir de su conexión a internet, sin pedirle permiso.
 * Vercel la calcula en cada visita (encabezados x-vercel-ip-*). Es solo una sugerencia:
 * con datos móviles suele marcar la ciudad grande más cercana. No se guarda la IP.
 */
export default function handler(req, res) {
  const h = (k) => {
    const v = req.headers[k]
    if (!v) return null
    try { return decodeURIComponent(Array.isArray(v) ? v[0] : v) } catch { return null }
  }
  const lat = Number(h('x-vercel-ip-latitude'))
  const lng = Number(h('x-vercel-ip-longitude'))
  res.setHeader('Cache-Control', 'private, no-store')
  res.status(200).json({
    pais: h('x-vercel-ip-country'),
    ciudad: h('x-vercel-ip-city'),
    lat: Number.isFinite(lat) && lat !== 0 ? lat : null,
    lng: Number.isFinite(lng) && lng !== 0 ? lng : null,
  })
}
