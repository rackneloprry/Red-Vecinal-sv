/**
 * "Mis negocios": los que el vecino marcó con el corazón, su tienda de siempre (Mis listas)
 * y los que ya le vendieron algo (pedidos de los últimos 6 meses). Sirve para ponerlos
 * primero en todas las listas y en la búsqueda de productos, y luego por cercanía real.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { metrosEntre } from '../lib/distancia.js'

const ORDEN_ANILLO = { local: 0, inter: 1 }
const ORDEN_ESTADO = { preventa: 0, abierto: 0, tanda: 0, agotado: 2, cerrado: 3 }

export function useMisNegociosEstado({ uid, perfil, ubicacion }) {
  const [favoritos, setFavoritos] = useState(() => leerPref('favoritos', []))
  const [compras, setCompras] = useState({})

  useEffect(() => {
    if (!uid) { setCompras({}); return }
    let vivo = true
    const desde = new Date(Date.now() - 180 * 864e5).toISOString()
    supabase.from('pedidos').select('comercio_id').eq('cliente_id', uid).neq('estado', 'cancelado').gte('created_at', desde).limit(500)
      .then(({ data }) => {
        if (!vivo || !data) return
        const m = {}
        for (const p of data) m[p.comercio_id] = (m[p.comercio_id] ?? 0) + 1
        setCompras(m)
      })
    return () => { vivo = false }
  }, [uid])

  // Con cuenta: los del teléfono y los de la cuenta se juntan y quedan iguales en los dos lados
  const enCuenta = perfil?.favoritos
  useEffect(() => {
    if (!uid || !Array.isArray(enCuenta)) return
    setFavoritos((local) => {
      const juntos = [...new Set([...enCuenta, ...local])].slice(-100)
      guardarPref('favoritos', juntos)
      if (juntos.length !== enCuenta.length) supabase.from('perfiles').update({ favoritos: juntos }).eq('id', uid).then(() => {})
      return juntos
    })
  }, [uid, enCuenta])

  const alternarFavorito = useCallback((id) => {
    setFavoritos((f) => {
      const n = f.includes(id) ? f.filter((x) => x !== id) : [...f, id].slice(-100)
      guardarPref('favoritos', n)
      if (uid) supabase.from('perfiles').update({ favoritos: n }).eq('id', uid).then(() => {})
      return n
    })
  }, [uid])

  const tiendaSiempre = perfil?.tienda_favorita ?? leerPref('tienda_favorita', null)
  const esFavorito = useCallback((id) => favoritos.includes(id) || id === tiendaSiempre, [favoritos, tiendaSiempre])

  /** Datos para mostrar y ordenar un negocio: favorito, veces que le compró, metros. */
  const infoNegocio = useCallback((c) => ({
    favorito: esFavorito(c.id),
    veces: compras[c.id] ?? 0,
    metros: metrosEntre(ubicacion, c),
  }), [esFavorito, compras, ubicacion])

  /**
   * Orden de las listas: 1) cerrados/agotados al final; 2) favoritos; 3) donde ya compró
   * (más veces primero); 4) misma zona antes que otro vecindario; 5) más cerca en metros.
   */
  const compararNegocios = useCallback((a, b, anilloDe = (x) => x.anillo) => {
    const ia = infoNegocio(a)
    const ib = infoNegocio(b)
    const rango = (c, i) => (i.favorito ? 0 : i.veces > 0 ? 1 : 2)
    return ((ORDEN_ESTADO[a.estado_tienda] ?? 0) >= 2) - ((ORDEN_ESTADO[b.estado_tienda] ?? 0) >= 2)
      || rango(a, ia) - rango(b, ib)
      || ib.veces - ia.veces
      || (ORDEN_ANILLO[anilloDe(a)] ?? 2) - (ORDEN_ANILLO[anilloDe(b)] ?? 2)
      || (ORDEN_ESTADO[a.estado_tienda] ?? 0) - (ORDEN_ESTADO[b.estado_tienda] ?? 0)
      || (ia.metros ?? 1e9) - (ib.metros ?? 1e9)
  }, [infoNegocio])

  return useMemo(() => ({ favoritos, alternarFavorito, esFavorito, infoNegocio, compararNegocios }),
    [favoritos, alternarFavorito, esFavorito, infoNegocio, compararNegocios])
}
