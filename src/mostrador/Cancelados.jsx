/**
 * Cancelaron un pedido o un turno: suena y queda en pantalla hasta tocar "Entendido".
 * La voz dice qué era solo si ya estaba en preparación, para venderlo a otra persona sin ver el teléfono.
 * Escucha todos los negocios de quien atiende, en cualquier pantalla del mostrador.
 */
import { useEffect, useRef, useState } from 'react'
import { XCircle } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { flujoDe } from '../lib/negocio.js'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { sonarTimbre, hablar } from '../lib/alertas.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { haceCuanto, horaTexto, hoyLocal } from '../lib/formato.js'
import { diaLargo } from '../lib/disponible.js'

const haceHoras = (h) => new Date(Date.now() - h * 3600e3).toISOString()

export default function Cancelados({ negocios, turnoAbierto, voz }) {
  const { taxonomia } = useApp()
  const ids = negocios.map((c) => c.id), clave = ids.join(',')
  const nombre = (id) => negocios.find((c) => c.id === id)?.nombre ?? 'Tu negocio'
  // Encargo, solicitud o pedido: como le dice cada negocio
  const titulo = (x) => {
    if (x.turno) return 'Turno cancelado'
    const f = flujoDe(taxonomia, negocios.find((c) => c.id === x.negocio))
    return f === 'encargo' ? 'Encargo cancelado' : f === 'cotizacion_servicio' ? 'Solicitud cancelada' : 'Pedido cancelado'
  }
  const [vistos, setVistos] = useState(() => leerPref('mostrador:cancelados', []))
  const dichos = useRef(new Set())
  const filtro = `comercio_id=in.(${clave})`
  const c = useConsulta(async () => {
    const [pedidos, citas] = await Promise.all([
      q(supabase.from('pedidos').select('id, comercio_id, cliente_nombre, preparando_at, cancelado_at, pedido_items(nombre, cantidad)').in('comercio_id', ids).eq('estado', 'cancelado').eq('cancelado_por', 'cliente').gte('cancelado_at', haceHoras(2)).order('cancelado_at', { ascending: false }).limit(20)),
      q(supabase.from('citas').select('id, comercio_id, cliente_nombre, servicio_nombre, fecha, hora_inicio, updated_at').in('comercio_id', ids).eq('estado', 'cancelada').eq('cancelada_por', 'cliente').gte('fecha', hoyLocal()).gte('updated_at', haceHoras(12)).order('updated_at', { ascending: false }).limit(20)),
    ])
    return [
      ...pedidos.map((p) => ({ id: p.id, negocio: p.comercio_id, cuando: p.cancelado_at, quien: p.cliente_nombre || 'Un vecino', hecho: Boolean(p.preparando_at),
        que: (p.pedido_items ?? []).map((i) => `${i.cantidad} ${i.nombre}`).join(', ') || 'un pedido' })),
      ...citas.map((t) => ({ id: t.id, negocio: t.comercio_id, cuando: t.updated_at, quien: t.cliente_nombre || 'Un vecino', turno: true,
        que: `${t.servicio_nombre}, ${t.fecha === hoyLocal() ? 'hoy' : diaLargo(t.fecha)} a las ${horaTexto(t.hora_inicio)}` })),
    ]
  }, [clave], { activo: ids.length > 0, tablas: ids.length ? [{ tabla: 'pedidos', filtro }, { tabla: 'citas', filtro }] : [] })

  useEffect(() => {
    for (const x of c.data ?? []) {
      if (dichos.current.has(x.id)) continue
      dichos.current.add(x.id)
      if (!turnoAbierto || Date.now() - new Date(x.cuando).getTime() > 60000) continue
      sonarTimbre(3)
      if (voz) hablar(`${titulo(x)}${x.hecho ? `: ${x.que}` : ''}.`)
    }
  }, [c.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const quitar = (id) => { const v = [...vistos, id].slice(-100); setVistos(v); guardarPref('mostrador:cancelados', v) }
  const lista = (c.data ?? []).filter((x) => !vistos.includes(x.id))
  if (!lista.length) return null
  return (
    <div className="mb-3 space-y-2">
      {lista.map((x) => (
        <article key={x.id} role="status" className="rounded-2xl bg-red-50 p-3.5 ring-2 ring-red-300">
          <div className="flex items-start gap-3">
            <XCircle className="mt-0.5 h-6 w-6 shrink-0 text-red-600" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-red-800">{titulo(x)}{negocios.length > 1 && ` · ${nombre(x.negocio)}`}</p>
              <p className="text-lg font-black leading-tight text-stone-900">{x.que}</p>
              <p className="text-sm text-stone-600">{x.quien} · {haceCuanto(x.cuando)}</p>
              {x.turno && <p className="mt-1 text-[15px] font-bold text-red-800">Esa hora quedó libre.</p>}
            </div>
            <button type="button" onClick={() => quitar(x.id)} className="min-h-[44px] shrink-0 rounded-xl bg-white px-3 text-sm font-bold text-stone-800 ring-1 ring-stone-300">Entendido</button>
          </div>
        </article>
      ))}
    </div>
  )
}
