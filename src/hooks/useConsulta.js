/**
 * Carga datos de Supabase y los vuelve a cargar en vivo cuando cambian las
 * tablas indicadas (Supabase Realtime + postgres_changes, respetando RLS).
 *
 * const { data, cargando, error, recargar } = useConsulta(
 *   () => q(supabase.from('pedidos').select('*').eq('comercio_id', id)),
 *   [id],
 *   { tablas: [{ tabla: 'pedidos', filtro: `comercio_id=eq.${id}` }], onCambio }
 * )
 *
 * importa(payload, data): false = ese cambio no afecta lo que se ve y no se vuelve a descargar.
 *
 * guardarComo: 'catalogo' → lo último que llegó se guarda en el teléfono y se muestra al
 * instante en la próxima visita, mientras llega lo nuevo (la app abre rápido con datos móviles).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.js'

const leerGuardado = (clave) => { try { return clave ? JSON.parse(localStorage.getItem(`rv:cache-${clave}`) ?? 'null') : null } catch { return null } }
function guardar(clave, data) {
  if (!clave) return
  try {
    const txt = JSON.stringify(data)
    if (txt.length < 1_500_000) localStorage.setItem(`rv:cache-${clave}`, txt) // no llenar el teléfono
  } catch { /* sin espacio: se sigue sin guardar */ }
}

let contadorCanales = 0

export function useConsulta(fn, deps, { tablas = [], activo = true, onCambio, importa, guardarComo = null } = {}) {
  const [data, setData] = useState(() => leerGuardado(guardarComo))
  const [cargando, setCargando] = useState(() => leerGuardado(guardarComo) == null)
  const guardarRef = useRef(guardarComo)
  guardarRef.current = guardarComo
  const hayDatos = useRef(false)
  hayDatos.current = data != null
  const dataRef = useRef(data)
  dataRef.current = data
  const importaRef = useRef(importa)
  importaRef.current = importa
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
      if (turno === vigente.current) { setData(r); setError(null); guardar(guardarRef.current, r) }
    } catch (e) {
      if (turno === vigente.current) setError(e.message)
    } finally {
      if (turno === vigente.current) setCargando(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  useEffect(() => {
    if (!activo) return
    if (!guardarRef.current || !hayDatos.current) setCargando(true) // con lo guardado no se muestra "cargando"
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
        if (importaRef.current && !importaRef.current(payload, dataRef.current)) return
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
