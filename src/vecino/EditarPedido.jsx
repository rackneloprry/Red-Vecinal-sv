/**
 * Cambiar un pedido mientras está "Recibido": sumar lo que faltó, quitar o cambiar
 * cantidades. El servidor revisa stock, recalcula el envío gratis y ajusta el fiado.
 */
import { useMemo, useState } from 'react'
import { Plus, Minus, Trash2, Save, Search } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { buscarEn } from '../lib/entender.js'
import { usd } from '../lib/formato.js'
import { Boton, Hoja, Cargando, cx, inputClase } from '../components/ui.jsx'

export default function EditarPedido({ pedido, onCerrar, onListo }) {
  const { avisar } = useApp()
  const productos = useConsulta(() => q(supabase.from('productos_servicios').select('*').eq('comercio_id', pedido.comercio_id).eq('activo', true).eq('tipo', 'producto').order('orden').order('nombre')), [pedido.comercio_id])
  // cantidades: producto_id → cantidad
  const [cant, setCant] = useState(() => Object.fromEntries((pedido.pedido_items ?? []).filter((i) => i.producto_id).map((i) => [i.producto_id, i.cantidad])))
  const [buscar, setBuscar] = useState('')
  const [guardando, setGuardando] = useState(false)

  const porId = useMemo(() => Object.fromEntries((productos.data ?? []).map((p) => [p.id, p])), [productos.data])
  // Lo que ya tenía el pedido reserva su propio stock: se puede volver a pedir hasta stock + lo reservado
  const reservado = useMemo(() => Object.fromEntries((pedido.pedido_items ?? []).filter((i) => i.producto_id).map((i) => [i.producto_id, i.cantidad])), [pedido])
  const tope = (p) => (p.stock == null ? 99 : p.stock + (reservado[p.id] ?? 0))
  const cambiar = (p, d) => setCant((c) => {
    const n = Math.max(0, Math.min(tope(p), (c[p.id] ?? 0) + d))
    const x = { ...c }
    if (n) x[p.id] = n; else delete x[p.id]
    return x
  })

  const enPedido = Object.entries(cant).map(([id, n]) => ({ p: porId[id], n })).filter((x) => x.p)
  const subtotal = enPedido.reduce((s, x) => s + Number(x.p.precio) * x.n, 0)
  const sugeridos = (buscar.trim() ? buscarEn(buscar, productos.data ?? [], 0.7) : (productos.data ?? [])).filter((p) => !cant[p.id]).slice(0, 12)

  const guardar = async () => {
    setGuardando(true)
    try {
      await rpc('modificar_pedido', { p_pedido: pedido.id, p_items: enPedido.map((x) => ({ producto_id: x.p.id, cantidad: x.n })) })
      avisar('Pedido cambiado. El negocio ya lo ve.')
      onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`Cambiar mi pedido · ${pedido.comercios?.nombre ?? ''}`}
      pie={<Boton tamano="lg" className="w-full" disabled={!enPedido.length} cargando={guardando} onClick={guardar}><Save className="h-5 w-5" /> Guardar cambios · {usd(subtotal)}</Boton>}>
      {productos.cargando && !productos.data ? <Cargando /> : (
        <div className="space-y-4">
          <section>
            <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Tu pedido</p>
            {!enPedido.length && <p className="mt-1 text-sm text-stone-500">Quitaste todo. Agregá algo o, si ya no lo querés, cancelá el pedido.</p>}
            <ul className="mt-1 divide-y divide-stone-100">
              {enPedido.map(({ p, n }) => (
                <li key={p.id} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-stone-900">{p.nombre}</p><p className="text-xs text-stone-500">{usd(p.precio)} c/u</p></div>
                  <button type="button" onClick={() => cambiar(p, -1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-stone-100" aria-label={`Menos ${p.nombre}`}>{n === 1 ? <Trash2 className="h-4 w-4 text-red-600" /> : <Minus className="h-4 w-4" />}</button>
                  <span className="w-6 text-center font-bold">{n}</span>
                  <button type="button" onClick={() => cambiar(p, 1)} disabled={n >= tope(p)} className="flex h-9 w-9 items-center justify-center rounded-full bg-stone-100 disabled:opacity-40" aria-label={`Más ${p.nombre}`}><Plus className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Agregar lo que te faltó</p>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input className={cx(inputClase, 'pl-9')} placeholder="Buscar en la tienda…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
            </div>
            <ul className="mt-1 divide-y divide-stone-100">
              {sugeridos.map((p) => (
                <li key={p.id} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1"><p className="text-sm text-stone-800">{p.nombre}</p>{p.stock === 0 && <p className="text-[11px] font-semibold text-stone-500">Agotado</p>}</div>
                  <span className="text-sm font-bold">{usd(p.precio)}</span>
                  <button type="button" disabled={tope(p) === 0} onClick={() => cambiar(p, 1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-vecinal-700 text-white disabled:bg-stone-300" aria-label={`Agregar ${p.nombre}`}><Plus className="h-4 w-4" /></button>
                </li>
              ))}
              {!sugeridos.length && <li className="py-2 text-sm text-stone-500">No encontramos eso en esta tienda.</li>}
            </ul>
          </section>
          <p className="text-xs text-stone-500">El envío y el total final se recalculan al guardar. Si pagás con fiado, se ajusta tu libreta.</p>
        </div>
      )}
    </Hoja>
  )
}
