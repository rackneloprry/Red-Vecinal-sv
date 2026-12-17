/**
 * Pedidos que otra tienda no pudo atender y se ofrecen a esta. Suena el timbre;
 * la tienda dice "Lo puedo hacer por $X" o "No puedo". Si el vecino la elige,
 * le llega el pedido completo (con dirección) a "Nuevos" como cualquier otro.
 */
import { useRef, useState } from 'react'
import { Repeat2, Check, X, Bike, Footprints } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { sonarTimbre, hablar } from '../lib/alertas.js'
import { usd, haceCuanto, minutosHasta } from '../lib/formato.js'
import { Boton, cx, inputClase } from '../components/ui.jsx'

export default function TraspasosMostrador({ comercio, turnoAbierto, voz, visible }) {
  const { coloniaPorId } = useApp()
  const turnoRef = useRef(turnoAbierto)
  turnoRef.current = turnoAbierto
  const vozRef = useRef(voz)
  vozRef.current = voz

  const datos = useConsulta(() => q(supabase.rpc('traspasos_para_mi', { p_comercio: comercio.id })), [comercio.id], {
    tablas: [{ tabla: 'ofertas_traspaso', filtro: `comercio_id=eq.${comercio.id}` }],
    onCambio: (payload) => {
      if (payload.eventType !== 'INSERT' || !turnoRef.current) return
      sonarTimbre(2)
      if (vozRef.current) hablar('Otra tienda no pudo atender un pedido. ¿Lo podés hacer vos?')
    },
  })
  const lista = datos.data ?? []
  if (!visible || !lista.length) return null
  return (
    <section className="mb-4 space-y-2 rounded-2xl bg-violet-50 p-3 ring-2 ring-violet-300">
      <p className="flex items-center gap-2 text-sm font-extrabold text-violet-900"><Repeat2 className="h-5 w-5" /> Pedidos de otras tiendas ({lista.length})</p>
      <p className="text-xs text-violet-900">Otra tienda no los pudo atender. Si los podés hacer, decí a cuánto: el vecino elige.</p>
      {lista.map((o) => <Oferta key={o.oferta_id} o={o} colonia={coloniaPorId[o.colonia_id]?.corto} onListo={datos.recargar} />)}
    </section>
  )
}

function Oferta({ o, colonia, onListo }) {
  const { avisar } = useApp()
  const [modo, setModo] = useState(null)
  const [total, setTotal] = useState(() => Number(o.subtotal_original).toFixed(2))
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const quedan = minutosHasta(o.expira_at)

  const responder = async (acepta) => {
    setEnviando(true)
    try {
      await rpc('responder_traspaso', { p_oferta: o.oferta_id, p_acepta: acepta, p_total: acepta ? Number(String(total).replace(',', '.')) : null, p_nota: nota.trim() || null })
      avisar(acepta ? 'Listo: si el vecino te elige, te llega a "Nuevos"' : 'Respondido')
      onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }

  return (
    <div className="rounded-xl bg-white p-3 ring-1 ring-violet-100">
      <div className="flex items-start justify-between gap-2">
        <ul className="flex-1 space-y-0.5">
          {o.items.map((i, k) => <li key={k} className="text-base"><b className="text-violet-700">{i.cantidad}×</b> <span className="font-semibold text-stone-900">{i.nombre}</span></li>)}
        </ul>
        <span className={cx('flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold', o.tipo_entrega === 'domicilio' ? 'bg-violet-600 text-white' : 'bg-maiz-400 text-stone-900')}>
          {o.tipo_entrega === 'domicilio' ? <><Bike className="h-3 w-3" /> Domicilio</> : <><Footprints className="h-3 w-3" /> Recoger</>}
        </span>
      </div>
      <p className="mt-1 text-xs text-stone-500">{colonia ?? o.colonia_id} · {haceCuanto(o.created_at)} · {quedan > 0 ? `quedan ${quedan} min para responder` : 'por vencer'}</p>
      {o.estado === 'acepta' ? (
        <p className="mt-2 rounded-lg bg-vecinal-50 px-2.5 py-2 text-sm font-semibold text-vecinal-900">Dijiste que lo hacés por {usd(o.total)}. Esperando que el vecino elija…</p>
      ) : modo === 'si' ? (
        <div className="mt-2 space-y-2">
          <label className="block">
            <span className="text-xs font-semibold text-stone-600">¿Cuánto le cobrás por todo? (sin envío)</span>
            <div className="relative"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">$</span>
              <input autoFocus inputMode="decimal" className={cx(inputClase, 'pl-7 text-lg font-bold')} value={total} onChange={(e) => setTotal(e.target.value)} /></div>
            <span className="text-[11px] text-stone-500">La otra tienda lo tenía en {usd(o.subtotal_original)}.</span>
          </label>
          <input className={inputClase} maxLength={120} placeholder="Nota (ej. tengo de otra marca)" value={nota} onChange={(e) => setNota(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <Boton variante="contorno" onClick={() => setModo(null)}>Volver</Boton>
            <Boton cargando={enviando} disabled={!(Number(String(total).replace(',', '.')) > 0)} onClick={() => responder(true)}>Ofrecerlo</Boton>
          </div>
        </div>
      ) : (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Boton onClick={() => setModo('si')}><Check className="h-5 w-5" /> Lo puedo hacer</Boton>
          <Boton variante="contorno" cargando={enviando} onClick={() => responder(false)}><X className="h-5 w-5" /> No puedo</Boton>
        </div>
      )}
    </div>
  )
}
