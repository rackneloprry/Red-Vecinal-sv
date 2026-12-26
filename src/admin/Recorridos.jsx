/** Recorridos por usuario (código mensual) y fiado en totales. Uso interno (migración 035). */
import { useState } from 'react'
import { Lock } from 'lucide-react'
import { rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd } from '../lib/formato.js'
import { Boton, Cargando, ErrorCaja, Vacio } from '../components/ui.jsx'

const FINALIDADES = [{ id: 'mejora', nombre: 'Mejorar el servicio' }, { id: 'recomendacion', nombre: 'Recomendar productos' }, { id: 'fraude', nombre: 'Prevenir fraude' }]
const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)} %`)

export function Recorridos({ dias }) {
  const [fin, setFin] = useState(null)
  const r = useConsulta(() => rpc('admin_recorridos', { p_dias: dias, p_finalidad: fin }), [dias, fin], { activo: Boolean(fin) })
  if (!fin) {
    return (
      <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <p className="flex items-start gap-2 text-sm text-stone-700"><Lock className="mt-0.5 h-4 w-4 shrink-0" />Uso interno. Son datos personales aunque no lleven nombre: no los compartas ni los vendas. Cada consulta queda registrada.</p>
        <p className="font-bold text-stone-900">¿Para qué los vas a usar?</p>
        {FINALIDADES.map((f) => <Boton key={f.id} variante="contorno" className="w-full" onClick={() => setFin(f.id)}>{f.nombre}</Boton>)}
      </section>
    )
  }
  const l = r.data?.recorridos
  return (
    <>
      <ErrorCaja error={r.error} onReintentar={r.recargar} />
      {!l ? r.cargando && <Cargando /> : l.length === 0 ? <Vacio icono={Lock} titulo="Todavía no hay recorridos" texto="Aparecen las compras hechas después de aceptar la política nueva." /> : l.map((u) => (
        <article key={u.codigo} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <div className="flex justify-between gap-2"><p className="font-mono font-bold text-stone-900">{u.codigo}</p><p className="text-xs text-stone-500">{u.compras} {u.compras === 1 ? 'compra' : 'compras'}{u.zona && ` · ${u.zona}`}</p></div>
          {u.vende.length > 0 && <p className="mt-1 text-xs font-semibold text-vecinal-700">Tiene negocio: {u.vende.join(', ')}</p>}
          <p className="mt-2 text-sm leading-relaxed text-stone-800">{u.pasos.map((p) => `${p.rubro}${p.veces > 1 ? ` ×${p.veces}` : ''}`).join('  →  ')}</p>
        </article>
      ))}
    </>
  )
}

export function FiadoTotales({ demo }) {
  const r = useConsulta(() => rpc('admin_fiado_totales', { p_demo: demo }), [demo])
  const d = r.data
  if (!d) return r.error ? <ErrorCaja error={r.error} onReintentar={r.recargar} /> : <Cargando />
  const Dato = ({ n, v }) => <div className="rounded-xl bg-stone-50 p-3"><p className="text-xs text-stone-500">{n}</p><p className="text-xl font-black text-stone-900">{v}</p></div>
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <h3 className="font-bold text-stone-900">Cómo se paga el fiado</h3>
      <p className="mt-0.5 text-xs text-stone-500">Totales entre los usuarios de la Red que usan fiado, no de toda la población.</p>
      {!d.suficiente ? <p className="mt-3 text-sm text-stone-500">Hacen falta {d.minimo} personas con fiado para mostrar resultados.</p> : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Dato n="Cuentas al día" v={pct(d.al_dia)} /><Dato n="De lo fiado, ya pagado" v={pct(d.pagado)} />
            <Dato n="Saldo típico" v={usd(d.saldo_tipico)} /><Dato n="Primer abono" v={d.dias_primer_abono == null ? '—' : `${d.dias_primer_abono} días`} />
          </div>
          {d.zonas.filas.length > 0 && <ul className="mt-3 divide-y divide-stone-100 text-sm text-stone-800">{d.zonas.filas.map((z) => <li key={z.nombre} className="flex justify-between py-1.5"><span>{z.nombre}</span><b>{pct(z.pagado)} pagado</b></li>)}</ul>}
        </>
      )}
    </section>
  )
}
