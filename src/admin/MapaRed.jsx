/** Mapa de la Red (migración 034): zonas, comercios, productos e invitaciones, sin personas. */
import { Fragment, useState } from 'react'
import { Lock } from 'lucide-react'
import { FiadoTotales } from './Recorridos.jsx'
import { rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { Cargando, ErrorCaja, cx } from '../components/ui.jsx'

const pct = (x) => `${Math.round(x * 100)} %`
const corto = (t) => (t.length > 18 ? `${t.slice(0, 17)}…` : t)
const primeros = (filas, campo) => {
  const t = {}
  for (const f of filas) t[f[campo]] = (t[f[campo]] ?? 0) + f.pedidos
  return Object.entries(t).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([n]) => n)
}

/** Líneas de cada zona a los comercios donde compra; el grosor es la cantidad de pedidos. */
function Conexiones({ filas }) {
  const [sel, setSel] = useState(null)
  const zonas = primeros(filas, 'zona'), comercios = primeros(filas, 'comercio')
  const alto = Math.max(zonas.length, comercios.length) * 46 + 10
  const y = (lista, n) => 28 + lista.indexOf(n) * 46 + ((alto - 10 - lista.length * 46) / 2)
  const vis = filas.filter((f) => zonas.includes(f.zona) && comercios.includes(f.comercio))
  const max = Math.max(...vis.map((f) => f.pedidos))
  const toca = (f) => !sel || sel === `z${f.zona}` || sel === `c${f.comercio}`
  const elegidas = sel ? vis.filter(toca) : []
  const Nodo = ({ n, lado, lista }) => {
    const id = `${lado}${n}`, x = lado === 'z' ? 2 : 218
    return (
      <g role="button" tabIndex={0} aria-label={n} onClick={() => setSel(sel === id ? null : id)} onKeyDown={(e) => e.key === 'Enter' && setSel(sel === id ? null : id)} className="cursor-pointer">
        <rect x={x} y={y(lista, n) - 17} width="120" height="34" rx="9" className={sel === id ? 'fill-vecinal-800' : 'fill-stone-200'} />
        <text x={x + 60} y={y(lista, n) + 4} textAnchor="middle" fontSize="11" fontWeight="600" className={sel === id ? 'fill-white' : 'fill-stone-900'}>{corto(n)}</text>
      </g>
    )
  }
  return (
    <>
      <div className="flex justify-between text-xs font-bold text-stone-500"><span>Zonas que compran</span><span>Comercios</span></div>
      <svg viewBox={`0 0 340 ${alto}`} className="mt-1 w-full rounded-xl bg-stone-50" role="group" aria-label="Conexiones entre zonas y comercios">
        {vis.map((f) => { const a = y(zonas, f.zona), b = y(comercios, f.comercio); return <path key={`${f.zona}|${f.comercio}`} d={`M122 ${a} C170 ${a} 170 ${b} 218 ${b}`} fill="none" stroke="#059669" strokeWidth={2 + (f.pedidos / max) * 10} opacity={toca(f) ? 0.6 : 0.1} /> })}
        {zonas.map((n) => <Nodo key={n} n={n} lado="z" lista={zonas} />)}
        {comercios.map((n) => <Nodo key={n} n={n} lado="c" lista={comercios} />)}
      </svg>
      <div className="mt-2 text-xs text-stone-600" aria-live="polite">
        {sel ? elegidas.map((f) => <p key={`${f.zona}${f.comercio}`}>{f.zona} → {f.comercio}: <b>{f.pedidos} pedidos</b>, {f.clientes} clientes</p>) : 'Tocá una zona o un comercio para ver sus conexiones.'}
      </div>
    </>
  )
}

function Bloque({ titulo, nota, grupo, minimo, children }) {
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <h3 className="font-bold text-stone-900">{titulo}</h3>
      {nota && <p className="mt-0.5 text-xs text-stone-500">{nota}</p>}
      <div className="mt-3 text-sm text-stone-800">
        {grupo.filas.length > 0 && children}
        {!grupo.filas.length && !grupo.ocultos && <p className="text-stone-500">Todavía no hay relaciones de este tipo.</p>}
        {grupo.ocultos > 0 && <p className={cx('flex items-center gap-1.5 text-xs text-stone-500', grupo.filas.length && 'mt-3')}><Lock className="h-3.5 w-3.5 shrink-0" />{grupo.ocultos} sin mostrar: hacen falta {minimo} clientes distintos.</p>}
      </div>
    </section>
  )
}
const Fila = ({ a, b }) => <li className="flex justify-between gap-3 py-1.5"><span>{a}</span><b className="shrink-0">{b}</b></li>

export default function MapaRed({ dias, demo }) {
  const r = useConsulta(() => rpc('admin_red', { p_dias: dias, p_demo: demo }), [dias, demo])
  const d = r.data
  if (!d) return r.error ? <ErrorCaja error={r.error} onReintentar={r.recargar} /> : <Cargando />
  const porZona = {}
  for (const f of d.consumo.filas) (porZona[f.zona] ??= []).push(f)
  const clave = d.flujos.filas.filter((f) => f.parte >= 0.7)
  const m = d.minimo
  return (
    <>
      <p className="px-1 text-sm text-stone-600"><b>{d.compradores}</b> {d.compradores === 1 ? 'comprador' : 'compradores'} en el período. Vista interna: para informes a terceros usá los cortes.</p>
      <Bloque titulo="Quién le compra a quién" nota="Entre más gruesa la línea, más pedidos" grupo={d.flujos} minimo={m}><Conexiones filas={d.flujos.filas} /></Bloque>
      {clave.length > 0 && <Bloque titulo="Zonas que dependen de un solo comercio" nota="Un comercio recibe el 70 % o más de sus pedidos" grupo={{ filas: clave }} minimo={m}><ul className="divide-y divide-stone-100">{clave.map((f) => <Fila key={f.zona + f.comercio} a={`${f.zona}: ${f.comercio}`} b={pct(f.parte)} />)}</ul></Bloque>}
      <Bloque titulo="Lo que más consume cada zona" grupo={d.consumo} minimo={m}>
        {Object.entries(porZona).map(([z, fs]) => <Fragment key={z}><p className="mt-2 text-xs font-bold uppercase tracking-wide text-stone-500">{z}</p><ul className="divide-y divide-stone-100">{fs.slice(0, 5).map((f) => <Fila key={f.producto} a={f.producto} b={`${f.unidades} u.`} />)}</ul></Fragment>)}
      </Bloque>
      <Bloque titulo="Qué compran los dueños de negocios" nota="Según el tipo de negocio que tienen" grupo={d.perfiles} minimo={m}><ul className="divide-y divide-stone-100">{d.perfiles.filas.slice(0, 15).map((f) => <Fila key={f.perfil + f.compra} a={`${f.perfil} → ${f.compra}`} b={pct(f.parte)} />)}</ul></Bloque>
      <FiadoTotales demo={demo} />
      <Bloque titulo="Productos que compran las mismas personas" nota="Para combos y recomendaciones" grupo={d.juntos} minimo={m}><ul className="divide-y divide-stone-100">{d.juntos.filas.slice(0, 10).map((f) => <Fila key={f.a + f.b} a={`${f.a} + ${f.b}`} b={`${f.clientes} clientes`} />)}</ul></Bloque>
      <Bloque titulo="Comercios con clientela en común" nota="Para promociones conjuntas" grupo={d.compartida} minimo={m}><ul className="divide-y divide-stone-100">{d.compartida.filas.slice(0, 10).map((f) => <Fila key={f.a + f.b} a={`${f.a} y ${f.b}`} b={`${f.clientes} clientes`} />)}</ul></Bloque>
      <Bloque titulo="Dónde piden vendedores ambulantes" grupo={d.ambulantes} minimo={m}><ul className="divide-y divide-stone-100">{d.ambulantes.filas.slice(0, 10).map((f) => <Fila key={f.zona + f.oficio} a={`${f.zona}: ${f.oficio}`} b={`${f.solicitudes} solicitudes`} />)}</ul></Bloque>
      <Bloque titulo="Cadena de invitaciones" nota="Personas que llegaron, según a cuántos pasos están de quien empezó" grupo={{ filas: d.invitaciones }} minimo={m}><ul className="divide-y divide-stone-100">{d.invitaciones.map((f) => <Fila key={f.paso} a={f.paso === 1 ? 'A 1 paso' : `A ${f.paso} pasos`} b={f.personas} />)}</ul></Bloque>
    </>
  )
}
