/**
 * Cuando una persona tiene varios negocios abiertos a la vez (el local de licuados y la
 * papelería, por ejemplo), el Mostrador muestra uno solo, pero los pedidos de los otros
 * también tienen que sonar. Este aviso escucha los demás negocios abiertos, suena y dice
 * de cuál es el pedido, y deja pasar a ese negocio con un toque.
 */
import { useRef } from 'react'
import { BellRing, ChevronRight } from 'lucide-react'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { sonarTimbre, hablar } from '../lib/alertas.js'

export default function OtrosNegocios({ otros, turnoAbierto, voz, onIr }) {
  const ids = otros.map((c) => c.id)
  const turnoRef = useRef(turnoAbierto); turnoRef.current = turnoAbierto
  const vozRef = useRef(voz); vozRef.current = voz
  const nombre = (id) => otros.find((c) => c.id === id)?.nombre ?? 'otro negocio'
  const nuevos = useConsulta(
    () => (ids.length ? q(supabase.from('pedidos').select('id, comercio_id').in('comercio_id', ids).eq('estado', 'recibido')) : []),
    [ids.join(',')],
    {
      activo: ids.length > 0,
      tablas: ids.length ? [{ tabla: 'pedidos', filtro: `comercio_id=in.(${ids.join(',')})` }] : [],
      onCambio: (payload) => {
        if (payload.eventType !== 'INSERT' || !turnoRef.current) return
        sonarTimbre(3)
        if (vozRef.current) hablar(`Pedido nuevo para ${nombre(payload.new.comercio_id)}`)
      },
    },
  )
  const porNegocio = otros.map((c) => ({ ...c, n: (nuevos.data ?? []).filter((p) => p.comercio_id === c.id).length })).filter((c) => c.n > 0)
  if (!porNegocio.length) return null
  return (
    <div className="mb-3 space-y-2">
      {porNegocio.map((c) => (
        <button key={c.id} type="button" onClick={() => onIr(c.id)}
          className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl bg-comal-500 px-4 py-3 text-left text-white shadow-md active:bg-comal-600">
          <BellRing className="h-6 w-6 shrink-0 animate-pulse" />
          <span className="min-w-0 flex-1"><span className="block truncate text-base font-black">{c.nombre}</span>
            <span className="text-sm font-semibold">{c.n === 1 ? '1 pedido nuevo' : `${c.n} pedidos nuevos`} · tocá para atender</span></span>
          <ChevronRight className="h-6 w-6 shrink-0" />
        </button>
      ))}
    </div>
  )
}
