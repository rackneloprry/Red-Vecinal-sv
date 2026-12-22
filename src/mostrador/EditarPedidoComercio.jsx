/**
 * La tienda PROPONE un cambio en vez de cancelar: quitar lo que no tiene o bajar
 * cantidades. El pedido no cambia hasta que el vecino lo acepta (regla 027).
 */
import { useState } from 'react'
import { Minus, Plus, Trash2, Send } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { usd } from '../lib/formato.js'
import { Boton, Hoja, cx, inputClase } from '../components/ui.jsx'

const MOTIVOS = ['Se agotó un producto', 'No tengo la cantidad completa', 'El cliente me lo pidió por el chat']

export default function EditarPedidoComercio({ pedido, onCerrar, onListo }) {
  const { avisar } = useApp()
  const items = pedido.pedido_items ?? []
  const [cant, setCant] = useState(() => Object.fromEntries(items.map((i) => [i.id, i.cantidad])))
  const [motivo, setMotivo] = useState(null)
  const [detalle, setDetalle] = useState('')
  const [guardando, setGuardando] = useState(false)

  const cambiar = (i, d) => setCant((c) => ({ ...c, [i.id]: Math.max(0, Math.min(i.cantidad, c[i.id] + d)) }))
  const cambios = items.filter((i) => cant[i.id] !== i.cantidad)
  const quedan = items.filter((i) => cant[i.id] > 0)
  const nuevoSubtotal = items.reduce((s, i) => s + Number(i.precio_unitario) * cant[i.id], 0)
  const nuevoTotal = nuevoSubtotal + Number(pedido.costo_envio_cliente)

  const guardar = async () => {
    setGuardando(true)
    try {
      await rpc('comercio_editar_pedido', {
        p_pedido: pedido.id,
        p_items: items.map((i) => ({ id: i.id, cantidad: cant[i.id] })),
        p_motivo: [motivo, detalle.trim()].filter(Boolean).join(': ') || null,
      })
      avisar('Propuesta enviada. El pedido cambia cuando el vecino la acepte.')
      onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`Proponer un cambio a ${pedido.cliente_nombre || 'el vecino'}`}
      pie={<Boton tamano="lg" className="w-full" disabled={!cambios.length || !quedan.length} cargando={guardando} onClick={guardar}>
        <Send className="h-5 w-5" /> Enviar al vecino · nuevo total {usd(nuevoTotal)}
      </Boton>}>
      <div className="space-y-4">
        <p className="text-sm text-stone-600">Marcá lo que no tenés o bajá cantidades. <b>El pedido no cambia hasta que el vecino acepte</b>; él también puede elegir cambiarlo él mismo. Mientras tanto no lo podés mandar ni entregar.</p>
        <ul className="divide-y divide-stone-100">
          {items.map((i) => (
            <li key={i.id} className={cx('flex items-center gap-2 py-2', cant[i.id] === 0 && 'opacity-50')}>
              <div className="min-w-0 flex-1">
                <p className={cx('text-base font-semibold text-stone-900', cant[i.id] === 0 && 'line-through')}>{i.nombre}</p>
                <p className="text-xs text-stone-500">{usd(i.precio_unitario)} c/u{cant[i.id] !== i.cantidad && ` · pidió ${i.cantidad}`}</p>
              </div>
              <button type="button" onClick={() => cambiar(i, -1)} disabled={cant[i.id] === 0} className="flex h-10 w-10 items-center justify-center rounded-full bg-stone-100 disabled:opacity-40" aria-label={`Menos ${i.nombre}`}><Minus className="h-4 w-4" /></button>
              <span className="w-6 text-center text-lg font-bold">{cant[i.id]}</span>
              <button type="button" onClick={() => cambiar(i, 1)} disabled={cant[i.id] >= i.cantidad} className="flex h-10 w-10 items-center justify-center rounded-full bg-stone-100 disabled:opacity-40" aria-label={`Más ${i.nombre}`}><Plus className="h-4 w-4" /></button>
              <button type="button" onClick={() => setCant((c) => ({ ...c, [i.id]: 0 }))} className="flex h-10 w-10 items-center justify-center rounded-full text-red-600" aria-label={`Quitar ${i.nombre}`}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
        {!quedan.length && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">Si no queda ningún producto, mejor cancelá el pedido (y lo podés ofrecer a otra tienda).</p>}
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-stone-500">¿Por qué? (lo ve el vecino)</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {MOTIVOS.map((m) => (
              <button key={m} type="button" onClick={() => setMotivo(motivo === m ? null : m)}
                className={cx('rounded-full px-3 py-1.5 text-sm font-semibold ring-1', motivo === m ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-stone-700 ring-stone-300')}>{m}</button>
            ))}
          </div>
          <input className={cx(inputClase, 'mt-2')} maxLength={120} placeholder="Ej. solo me quedaba 1 libra" value={detalle} onChange={(e) => setDetalle(e.target.value)} />
        </div>
        {pedido.metodo_pago === 'transferencia' && cambios.length > 0 && <p className="text-xs font-semibold text-amber-800">Pagó por transferencia: si acepta, devolvele {usd(Number(pedido.total) - nuevoTotal)}.</p>}
        {pedido.metodo_pago === 'fiado' && cambios.length > 0 && <p className="text-xs text-stone-500">Si acepta, la diferencia se descuenta sola de su libreta de fiado.</p>}
      </div>
    </Hoja>
  )
}
