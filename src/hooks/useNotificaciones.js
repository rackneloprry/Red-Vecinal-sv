/** Avisos sin leer: total y por negocio, en vivo (migración 038). */
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from './useConsulta.js'

export function useSinLeer() {
  const { sesion } = useApp()
  const uid = sesion?.user?.id
  const { data } = useConsulta(() => q(supabase.from('notificaciones').select('negocio_id').is('leida_at', null).limit(500)), [uid],
    { activo: Boolean(uid), tablas: uid ? [{ tabla: 'notificaciones', filtro: `perfil_id=eq.${uid}` }] : [] })
  const por = {}
  for (const n of data ?? []) if (n.negocio_id) por[n.negocio_id] = (por[n.negocio_id] ?? 0) + 1
  return { total: data?.length ?? 0, por }
}
