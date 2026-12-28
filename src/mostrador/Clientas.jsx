/** Quién reserva turnos: cuántas veces vino, cuándo y qué se hizo. */
import { useMemo } from 'react'
import { Phone, Users } from 'lucide-react'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hoyLocal, usd } from '../lib/formato.js'
import { diaLargo } from '../lib/disponible.js'
import { Cargando, ErrorCaja, Vacio } from '../components/ui.jsx'

export default function Clientas({ comercio }) {
  const c = useConsulta(() => q(supabase.from('citas').select('cliente_id, cliente_nombre, cliente_telefono, fecha, servicio_nombre, precio, estado').eq('comercio_id', comercio.id).neq('estado', 'cancelada').order('fecha', { ascending: false }).limit(500)), [comercio.id])
  const lista = useMemo(() => {
    const m = new Map(), hoy = hoyLocal()
    for (const x of c.data ?? []) {
      const k = x.cliente_id ?? x.cliente_telefono ?? x.cliente_nombre
      const p = m.get(k) ?? { k, nombre: x.cliente_nombre, tel: x.cliente_telefono, veces: 0, gastado: 0, ultima: null, proxima: null }
      if (x.estado === 'completada') { p.veces++; p.gastado += Number(x.precio ?? 0); p.ultima ??= x } else if (x.fecha >= hoy) p.proxima = x
      m.set(k, p)
    }
    return [...m.values()].sort((a, b) => b.veces - a.veces)
  }, [c.data])
  if (c.cargando && !c.data) return <Cargando />
  return (
    <div className="space-y-2">
      <ErrorCaja error={c.error} onReintentar={c.recargar} />
      {!lista.length && <Vacio icono={Users} titulo="Todavía no hay clientes" texto="Aquí aparece quien reserve un turno con vos." />}
      {lista.map((p) => (
        <article key={p.k} className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <div className="flex-1">
            <p className="font-bold text-stone-900">{p.nombre || 'Vecino/a'}</p>
            <p className="text-sm text-stone-600">{p.veces} {p.veces === 1 ? 'visita' : 'visitas'}{p.gastado > 0 && ` · ${usd(p.gastado)}`}</p>
            {p.ultima && <p className="text-xs text-stone-500">Última: {p.ultima.servicio_nombre}, {diaLargo(p.ultima.fecha)}</p>}
            {p.proxima && <p className="text-xs font-bold text-vecinal-700">Próxima: {diaLargo(p.proxima.fecha)}</p>}
          </div>
          {p.tel && <a href={`tel:${p.tel}`} aria-label={`Llamar a ${p.nombre || 'cliente'}`} className="flex h-12 w-12 items-center justify-center rounded-xl bg-vecinal-50 text-vecinal-700"><Phone className="h-5 w-5" /></a>}
        </article>
      ))}
    </div>
  )
}
