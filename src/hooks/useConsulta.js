/**
 * Carga datos de Supabase y los vuelve a cargar en vivo cuando cambian las
 * tablas indicadas (Supabase Realtime + postgres_changes, respetando RLS).
 *
 * const { data, cargando, error, recargar } = useConsulta(
 *   () => q(supabase.from('pedidos').select('*').eq('comercio_id', id)),
 *   [id],
 *   { tablas: [{ tabla: 'pedidos', filtro: `comercio_id=eq.${id}` }], onCambio }
 * )
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'

let contadorCanales = 0

export function useConsulta(fn, deps, { tablas = [], activo = true, onCambio } = {}) {
  const [data, setData] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState(null)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const onCambioRef = useRef(onCambio)
  onCambioRef.current = onCambio
  const vigente = useRef(0)

  const recargar = useCallback(async () => {
    const turno = ++vigente.current
    try {
      const r = await fnRef.current()
      if (turno === vigente.current) { setData(r); setError(null) }
    } catch (e) {
      if (turno === vigente.current) setError(e.message)
    } finally {
      if (turno === vigente.current) setCargando(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  useEffect(() => {
    if (!activo) return
    setCargando(true)
    recargar()
  }, [recargar, activo])

  const claveTablas = JSON.stringify(tablas)
  useEffect(() => {
    if (!activo || !tablas.length) return undefined
    let temporizador
    const canal = supabase.channel(`rv-${++contadorCanales}`)
    for (const t of tablas) {
      canal.on('postgres_changes', { event: '*', schema: 'public', table: t.tabla, ...(t.filtro ? { filter: t.filtro } : {}) }, (payload) => {
        onCambioRef.current?.(payload)
        clearTimeout(temporizador)
        temporizador = setTimeout(recargar, 250) // agrupa ráfagas de cambios
      })
    }
    canal.subscribe()
    // Al volver a la app (pantalla bloqueada, cambio de pestaña) se resincroniza
    const alVolver = () => document.visibilityState === 'visible' && recargar()
    document.addEventListener('visibilitychange', alVolver)
    return () => {
      clearTimeout(temporizador)
      document.removeEventListener('visibilitychange', alVolver)
      supabase.removeChannel(canal)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveTablas, recargar, activo])

  return { data, setData, cargando, error, recargar }
}

/** Re-render periódico para contadores de ETA en vivo. */
export function useReloj(ms = 30000) {
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return ahora
}
