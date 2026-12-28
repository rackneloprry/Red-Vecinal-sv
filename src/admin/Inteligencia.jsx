/**
 * Inteligencia de la Red (solo coordinadores, migración 031).
 *  - Panorama: toda la Red en un período, contra el período anterior.
 *  - Ficha: la operación de un negocio, contra la mediana de su rubro.
 *  - Cortes: informes fijos con huella SHA-256.
 * Todo llega ya agregado del servidor: nunca nombres, teléfonos ni direcciones de clientes.
 */
import { useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, ChevronRight, Copy, Download, FileCheck, Lightbulb, Lock, Minus } from 'lucide-react'
import MapaRed from './MapaRed.jsx'
import { Recorridos } from './Recorridos.jsx'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, fechaHora, horaTexto, hoyLocal } from '../lib/formato.js'
import { copiarTexto } from '../lib/alertas.js'
import { Boton, Cargando, ErrorCaja, Hoja, Interruptor, Segmentado, Vacio, cx } from '../components/ui.jsx'

const PERIODOS = [{ id: 7, nombre: '7 días' }, { id: 30, nombre: '30 días' }, { id: 90, nombre: '90 días' }, { id: 365, nombre: '1 año' }]
const QUIEN_CANCELA = { cliente: 'El vecino', comercio: 'El negocio', repartidor: 'El repartidor', admin: 'Coordinación', sin_dato: 'Sin registrar' }
const pct = (x) => `${Math.round(x * 100)} %`
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`

/** Intervalo de Wilson al 95 %: entre qué valores está el porcentaje real, según cuántos casos hay. */
function rango(k, n) {
  if (!n) return null
  const z = 1.96, p = k / n, d = 1 + (z * z) / n
  const c = (p + (z * z) / (2 * n)) / d, m = (z / d) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  return [Math.max(0, c - m), Math.min(1, c + m)]
}
const cerrados = (r) => r.entregados + r.cancelados

function Seccion({ titulo, nota, children }) {
  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <h3 className="font-bold text-stone-900">{titulo}</h3>
      {nota && <p className="mt-0.5 text-xs text-stone-500">{nota}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Dato({ nombre, valor, detalle, ahora, antes }) {
  const hay = antes > 0 && ahora != null
  const cambio = hay ? (ahora - antes) / antes : 0
  const Icono = cambio > 0 ? ArrowUpRight : cambio < 0 ? ArrowDownRight : Minus
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <p className="text-xs text-stone-500">{nombre}</p>
      <p className="text-2xl font-black text-stone-900">{valor}</p>
      {detalle && <p className="text-xs text-stone-500">{detalle}</p>}
      {hay && <p className="mt-0.5 flex items-center gap-0.5 text-xs font-semibold text-stone-600"><Icono className="h-3.5 w-3.5" />{pct(Math.abs(cambio))} contra el período anterior</p>}
    </div>
  )
}

function Resumen({ r, previo, minimo }) {
  const n = cerrados(r), ic = rango(r.entregados, n)
  return (
    <>
      {n < 30 && (
        <p className="flex gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span><b>Muestra pequeña ({plural(n, 'pedido terminado', 'pedidos terminados')}).</b> Sirve para mirar casos, no para sacar conclusiones ni presentarla como tendencia. Desde 30 empieza a orientar.</span>
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Dato nombre="Ventas entregadas" valor={usd(r.ventas)} detalle="Incluye envío" ahora={Number(r.ventas)} antes={Number(previo.ventas)} />
        <Dato nombre="Pedidos" valor={r.pedidos} detalle={`${r.entregados} entregados · ${r.cancelados} cancelados`} ahora={r.pedidos} antes={previo.pedidos} />
        <Dato nombre="Cumplimiento" valor={n ? pct(r.entregados / n) : '—'} detalle={ic ? `Real entre ${pct(ic[0])} y ${pct(ic[1])} (95 %)` : 'Sin pedidos terminados'} />
        <Dato nombre="Venta que se cayó" valor={usd(r.perdido)} detalle={`${r.tarde} ya en preparación`} />
        <Dato nombre="Pedido promedio" valor={r.ticket == null ? '—' : usd(r.ticket)} ahora={r.ticket} antes={previo.ticket} />
        <Dato nombre="Entrega típica" valor={r.minutos == null ? '—' : `${r.minutos} min`} detalle="La mitad tarda menos" />
        <Dato nombre="Clientes distintos" valor={r.clientes ?? `Menos de ${minimo}`} ahora={r.clientes} antes={previo.clientes} />
        <Dato nombre="Volvieron a comprar" valor={r.clientes ? pct(r.recurrentes / r.clientes) : '—'} detalle={r.clientes ? `${r.recurrentes} con 2 entregas o más` : null} />
      </div>
    </>
  )
}

/** Barras verticales. Se toca o se enfoca una para leer su valor. */
function Columnas({ datos, etiqueta, unidad, inicio, fin }) {
  const [sel, setSel] = useState(null)
  const max = Math.max(1, ...datos.map((d) => d.v))
  const activo = sel != null ? datos[sel] : null
  return (
    <div>
      <p className="mb-2 min-h-[1.25rem] text-xs font-semibold text-stone-700" aria-live="polite">
        {activo ? `${activo.nombre}: ${activo.texto ?? activo.v} ${unidad}` : `Máximo: ${max} ${unidad}. Tocá una barra para ver su valor.`}
      </p>
      <div className="flex h-28 items-end gap-[2px] border-b border-stone-300" role="group" aria-label={etiqueta}>
        {datos.map((d, i) => (
          <button key={d.nombre} type="button" aria-label={`${d.nombre}: ${d.v} ${unidad}`} onClick={() => setSel(i)} onFocus={() => setSel(i)} onMouseEnter={() => setSel(i)}
            className="flex h-full min-w-0 flex-1 items-end outline-none">
            <span className={cx('block w-full rounded-t', sel === i ? 'bg-vecinal-800' : 'bg-vecinal-600')} style={{ height: d.v ? `${Math.max(3, (d.v / max) * 100)}%` : 0 }} />
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-stone-500"><span>{inicio}</span><span>{fin}</span></div>
    </div>
  )
}

function Lista({ grupo, valor, texto, detalle, minimo }) {
  const filas = Array.isArray(grupo) ? grupo : grupo.filas
  const ocultos = grupo.ocultos ?? 0
  const max = Math.max(1, ...filas.map(valor))
  return (
    <>
      {filas.length > 0 && (
        <ul className="space-y-2.5">
          {filas.slice(0, 15).map((f) => (
            <li key={f.nombre} className="text-sm">
              <div className="flex justify-between gap-3"><span className="min-w-0 truncate text-stone-800">{f.nombre ?? 'Sin dato'}</span><b className="shrink-0 text-stone-900">{texto(f)}</b></div>
              <div className="mt-1 h-1.5 rounded bg-stone-200"><div className="h-full rounded bg-vecinal-600" style={{ width: `${(valor(f) / max) * 100}%` }} /></div>
              {detalle && <p className="mt-0.5 text-xs text-stone-500">{detalle(f)}</p>}
            </li>
          ))}
        </ul>
      )}
      {ocultos > 0 && <p className={cx('flex items-center gap-1.5 text-xs text-stone-500', filas.length > 0 && 'mt-3')}><Lock className="h-3.5 w-3.5 shrink-0" />{plural(ocultos, 'grupo oculto', 'grupos ocultos')} para no identificar a nadie (hacen falta {minimo} clientes distintos).</p>}
      {!filas.length && !ocultos && <p className="text-sm text-stone-500">Sin datos en este período.</p>}
    </>
  )
}

/** Completa los días sin pedidos y agrupa por semana cuando el período es largo. */
function serieCompleta(serie, dias) {
  const porDia = Object.fromEntries(serie.map((s) => [s.dia, s.pedidos]))
  const paso = dias > 31 ? 7 : 1
  const salida = []
  for (let i = dias; i >= 0; i -= paso) {
    let v = 0
    for (let j = 0; j < paso && i - j >= 0; j++) v += porDia[hoyLocal(-(i - j))] ?? 0
    const [, m, d] = hoyLocal(-i).split('-')
    salida.push({ nombre: `${paso === 7 ? 'Semana del ' : ''}${Number(d)}/${Number(m)}`, v })
  }
  return salida
}
const horasCompletas = (horas) => { const m = Object.fromEntries(horas.map((h) => [h.hora, h.pedidos])); return Array.from({ length: 24 }, (_, h) => ({ nombre: horaTexto(`${h}:00`), v: m[h] ?? 0 })) }

function Ritmo({ d, dias }) {
  const serie = serieCompleta(d.serie, dias)
  return (
    <>
      <Seccion titulo="Pedidos en el tiempo" nota={dias > 31 ? 'Por semana' : 'Por día'}><Columnas datos={serie} etiqueta="Pedidos en el tiempo" unidad="pedidos" inicio={serie[0].nombre} fin="Hoy" /></Seccion>
      <Seccion titulo="A qué hora piden" nota="Para decidir horarios, preparación y repartidores"><Columnas datos={horasCompletas(d.horas)} etiqueta="Pedidos por hora" unidad="pedidos" inicio="12 AM" fin="11 PM" /></Seccion>
    </>
  )
}

function Cancelaciones({ d }) {
  const filas = Object.entries(d.cancelado_por).map(([k, n]) => ({ nombre: QUIEN_CANCELA[k] ?? k, n })).sort((a, b) => b.n - a.n)
  return (
    <Seccion titulo="Por qué se caen los pedidos">
      <Lista grupo={filas} valor={(f) => f.n} texto={(f) => f.n} />
      <p className="mb-2 mt-4 text-xs font-bold uppercase tracking-wide text-stone-500">Motivos</p>
      <Lista grupo={d.motivos} minimo={d.minimo} valor={(f) => f.pedidos} texto={(f) => f.pedidos} detalle={(f) => `${usd(f.monto)} sin vender`} />
    </Seccion>
  )
}

const TEXTO_SENAL = {
  cancela: (s) => `Cancelados ${s.valor} de ${s.total} pedidos`,
  sin_productos: () => 'Activo, pero sin productos publicados',
  agotados: (s) => `${s.valor} de ${s.total} productos agotados`,
  sin_pedidos: () => 'Sin pedidos en este período',
}

function oportunidades(d) {
  const o = []
  for (const z of d.zonas.filas) {
    if (z.negocios === 0) o.push(`${z.nombre}: ${z.pedidos} pedidos y ningún negocio activo ahí. Buen lugar para afiliar.`)
    else if (z.fuera / z.pedidos >= 0.5) o.push(`${z.nombre}: ${pct(z.fuera / z.pedidos)} de sus pedidos va a negocios de otro vecindario. Falta oferta local.`)
  }
  for (const p of d.productos.filas) if (p.negocios === 1 && p.clientes >= 10) o.push(`“${p.nombre}”: ${p.clientes} clientes y un solo negocio lo vende.`)
  if (d.demanda.nadie_tiene > 0) o.push(`${plural(d.demanda.nadie_tiene, 'pregunta', 'preguntas')} de vecinos por algo que ninguna tienda tenía.`)
  if (d.demanda.sin_respuesta > 0) o.push(`${plural(d.demanda.sin_respuesta, 'pregunta quedó', 'preguntas quedaron')} sin respuesta de las tiendas: ventas posibles perdidas.`)
  return o
}

const ORIGEN = { whatsapp: 'WhatsApp', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', google: 'Google', otro_sitio: 'Otro sitio', invitacion: 'Enlace de invitación', app_instalada: 'App instalada', directo: 'Directo o sin dato' }
let nombresPais = null
const pais = (c) => { try { nombresPais ??= new Intl.DisplayNames(['es'], { type: 'region' }); return /^[A-Z]{2}$/.test(c) ? nombresPais.of(c) : c } catch { return c } }

function Accesos({ dias }) {
  const a = useConsulta(() => rpc('admin_accesos', { p_dias: dias }), [dias])
  const d = a.data
  if (!d) return a.error ? <ErrorCaja error={a.error} onReintentar={a.recargar} /> : <Cargando />
  const l = d.llegada, nuevas = d.tipo.nueva ?? 0, vuelven = d.tipo.recurrente ?? 0
  const lista = (filas, nombre = (x) => x) => <Lista grupo={filas.map((f) => ({ ...f, nombre: nombre(f.nombre) }))} valor={(f) => f.visitas} texto={(f) => f.visitas} />
  const sub = 'mb-2 mt-4 text-xs font-bold uppercase tracking-wide text-stone-500'
  const serie = serieCompleta(d.serie.map((s) => ({ dia: s.dia, pedidos: s.nuevas + s.recurrentes })), dias)
  return (
    <>
      <Seccion titulo="De entrar a comprar" nota="Accesos nuevos en el período, sin robots conocidos. Una persona con dos teléfonos cuenta dos veces.">
        <p className="text-sm text-stone-700"><b className="text-lg text-stone-900">{l.nuevos}</b> entraron por primera vez ({l.telefonos} desde teléfono) · <b className="text-lg text-stone-900">{l.pidieron}</b> hicieron un pedido{l.nuevos > 0 && ` (${(100 * l.pidieron / l.nuevos).toFixed(1)} %)`}</p>
        {l.robots > 0 && <p className="mt-1 text-xs text-stone-500">{plural(l.robots, 'robot descartado', 'robots descartados')}.</p>}
      </Seccion>
      <Seccion titulo="Desde dónde entran" nota={d.cuenta_desde ? `Visitas contadas desde el ${d.cuenta_desde.split('-').reverse().join('/')}, una por cuenta y día` : null}>
        {!d.cuenta_desde ? <p className="text-sm text-stone-500">Empieza a contar con la próxima visita. Las tuyas como coordinador no cuentan.</p> : (
          <>
            <p className="mb-3 text-sm text-stone-700"><b className="text-lg text-stone-900">{nuevas}</b> nuevas · <b className="text-lg text-stone-900">{vuelven}</b> de gente que vuelve{nuevas + vuelven > 0 && ` (${pct(vuelven / (nuevas + vuelven))})`}</p>
            <Columnas datos={serie} etiqueta="Visitas en el tiempo" unidad="visitas" inicio={serie[0].nombre} fin="Hoy" />
            <p className={sub}>Ciudad aproximada</p>{lista(d.ciudades, (c) => c.replace(/, SV$/, ''))}
            <p className="mt-2 text-xs text-stone-500">Con datos móviles suele salir la ciudad grande más cercana. “Otras” junta lugares con menos de 5 visitantes.</p>
            <p className={sub}>País</p>{lista(d.paises, pais)}
            <p className={sub}>De dónde llegan</p>{lista(d.origen, (o) => ORIGEN[o] ?? o)}
            <p className={sub}>Aparato</p>{lista(d.aparato)}
          </>
        )}
      </Seccion>
    </>
  )
}

function OtrasVentas({ dias, demo = false, comercio = null }) {
  const o = useConsulta(() => rpc('admin_otras_ventas', { p_dias: dias, p_demo: demo, p_comercio: comercio }), [dias, demo, comercio])
  const d = o.data
  if (!d || (!d.turnos.total && !d.apartados?.total)) return null
  return (
    <Seccion titulo="Ventas fuera de pedidos" nota="Se suman aparte de las ventas entregadas">
      {d.turnos.total > 0 && <p className="text-sm text-stone-700"><b className="text-lg text-stone-900">{usd(d.turnos.ventas)}</b> en turnos · {d.turnos.completados} completados de {d.turnos.total} · {d.turnos.cancelados} cancelados</p>}
      {d.apartados?.total > 0 && <p className="mt-1 text-sm text-stone-700"><b className="text-lg text-stone-900">{usd(d.apartados.ventas)}</b> de ambulantes por apartado · {d.apartados.entregados} entregados de {d.apartados.total} · {d.apartados.no_salio} no salieron · {d.apartados.no_llego} sin llegar</p>}
    </Seccion>
  )
}

function Panorama({ d, dias, onNegocio }) {
  const [todas, setTodas] = useState(false)
  const ops = oportunidades(d)
  const c = d.conflictos
  const conflictos = [[c.reportes_abiertos, 'reporte de vecinos sin resolver', 'reportes de vecinos sin resolver'], [c.anticipos_en_reclamo, 'anticipo en reclamo', 'anticipos en reclamo'], [c.devoluciones_vencidas, 'devolución de anticipo vencida', 'devoluciones de anticipo vencidas'], [c.multas_pendientes, 'multa pendiente', 'multas pendientes']].filter(([n]) => n > 0)
  return (
    <>
      <Resumen r={d.resumen} previo={d.previo} minimo={d.minimo} />
      <OtrasVentas dias={dias} demo={d.demo} />
      <Accesos dias={dias} />
      <Seccion titulo="Oportunidades">
        {ops.length ? <ul className="space-y-2">{ops.map((t) => <li key={t} className="flex gap-2 text-sm text-stone-800"><Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />{t}</li>)}</ul>
          : <p className="text-sm text-stone-500">Todavía no hay datos suficientes para señalar una.</p>}
      </Seccion>
      <Seccion titulo="Para atender antes de que crezca">
        {conflictos.map(([n, uno, varios]) => <p key={uno} className="mb-2 flex gap-2 text-sm text-stone-800"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />{plural(n, uno, varios)}</p>)}
        {!d.senales.length && !conflictos.length && <p className="text-sm text-stone-500">Nada pendiente.</p>}
        <ul className="divide-y divide-stone-100">
          {(todas ? d.senales : d.senales.slice(0, 6)).map((s) => (
            <li key={`${s.id}${s.tipo}`}><button type="button" onClick={() => onNegocio(s.id)} className="flex w-full items-center gap-2 py-2.5 text-left">
              <span className="min-w-0 flex-1"><b className="block truncate text-sm text-stone-900">{s.nombre}</b><span className="text-xs text-stone-500">{TEXTO_SENAL[s.tipo](s)}</span></span><ChevronRight className="h-4 w-4 text-stone-400" />
            </button></li>
          ))}
        </ul>
        {d.senales.length > 6 && <Boton tamano="sm" variante="suave" className="mt-2" onClick={() => setTodas(!todas)}>{todas ? 'Ver menos' : `Ver las ${d.senales.length}`}</Boton>}
      </Seccion>
      <Ritmo d={d} dias={dias} />
      <Seccion titulo="Dónde se pide" nota="Vecindario de quien compra"><Lista grupo={d.zonas} minimo={d.minimo} valor={(f) => f.pedidos} texto={(f) => `${f.pedidos} pedidos`} detalle={(f) => `${usd(f.ventas)} · ${plural(f.negocios, 'negocio activo', 'negocios activos')} · ${f.fuera} atendidos desde otro vecindario`} /></Seccion>
      <Seccion titulo="Qué rubros se mueven"><Lista grupo={d.rubros} minimo={d.minimo} valor={(f) => Number(f.ventas)} texto={(f) => usd(f.ventas)} detalle={(f) => `${f.pedidos} pedidos · ${plural(f.negocios, 'negocio', 'negocios')} · ${f.cancelados} cancelados`} /></Seccion>
      <Seccion titulo="Qué se vende"><Lista grupo={d.productos} minimo={d.minimo} valor={(f) => f.unidades} texto={(f) => `${f.unidades} u.`} detalle={(f) => `${usd(f.ventas)} · ${f.clientes} clientes · ${plural(f.negocios, 'negocio', 'negocios')}`} /></Seccion>
      <Cancelaciones d={d} />
      <Seccion titulo="Oferta de la Red">
        <p className="text-sm text-stone-700"><b>{d.oferta.negocios_activos}</b> negocios activos · <b>{d.oferta.productos}</b> productos publicados · <b>{d.oferta.agotados}</b> agotados</p>
        <p className="mt-1 text-sm text-stone-700"><b>{d.demanda.preguntas}</b> preguntas de vecinos a las tiendas</p>
      </Seccion>
    </>
  )
}

export function FichaNegocio({ id, onCerrar }) {
  const [dias, setDias] = useState(30)
  const f = useConsulta(() => rpc('admin_ficha_negocio', { p_comercio: id, p_dias: dias }), [id, dias])
  const d = f.data
  const n = d ? cerrados(d.resumen) : 0
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={d?.nombre ?? 'Negocio'} ancho="max-w-xl">
      <div className="space-y-3">
        <Segmentado valor={dias} onChange={setDias} opciones={PERIODOS} />
        <ErrorCaja error={f.error} onReintentar={f.recargar} />
        {!d ? f.cargando && <Cargando /> : (
          <>
            <p className="text-sm text-stone-600">{d.rubro} · {d.zona} · {d.estado}{d.es_demo ? ' · DEMO' : ''}</p>
            <Resumen r={d.resumen} previo={d.previo} minimo={d.minimo} />
            <OtrasVentas dias={dias} demo comercio={id} />
            <Seccion titulo="Contra su rubro">
              {d.rubro_mediana ? (
                <table className="w-full text-sm text-stone-800"><thead><tr className="text-left text-xs text-stone-500"><th /><th>Este</th><th>Mediana de {d.rubro_mediana.negocios}</th></tr></thead><tbody>
                  <tr><td>Cumplimiento</td><td>{n ? pct(d.resumen.entregados / n) : '—'}</td><td>{d.rubro_mediana.cumplimiento == null ? '—' : pct(d.rubro_mediana.cumplimiento)}</td></tr>
                  <tr><td>Pedido promedio</td><td>{d.resumen.ticket == null ? '—' : usd(d.resumen.ticket)}</td><td>{d.rubro_mediana.ticket == null ? '—' : usd(d.rubro_mediana.ticket)}</td></tr>
                  <tr><td>Entrega típica</td><td>{d.resumen.minutos ?? '—'} min</td><td>{d.rubro_mediana.minutos ?? '—'} min</td></tr>
                </tbody></table>
              ) : <p className="text-sm text-stone-500">Hacen falta 3 negocios más del mismo rubro con 5 pedidos cada uno.</p>}
            </Seccion>
            <Ritmo d={d} dias={dias} />
            <Seccion titulo="Lo que más vende"><Lista grupo={d.productos} valor={(x) => x.unidades} texto={(x) => `${x.unidades} u.`} detalle={(x) => usd(x.ventas)} /></Seccion>
            <Cancelaciones d={d} />
            <Seccion titulo="Operación">
              <ul className="space-y-1 text-sm text-stone-700">
                <li><b>{d.inventario.activos}</b> productos publicados · {d.inventario.agotados} agotados · {d.inventario.sin_foto} sin foto</li>
                <li><b>{d.citas.total}</b> turnos · {d.citas.completadas} completados · {d.citas.canceladas} cancelados</li>
                <li><b>{d.equipo}</b> empleados con acceso</li>
                <li>{d.num_resenas ? `${Number(d.valoracion).toFixed(1)} estrellas en ${plural(d.num_resenas, 'reseña', 'reseñas')}` : 'Sin reseñas'}</li>
              </ul>
            </Seccion>
          </>
        )}
      </div>
    </Hoja>
  )
}

function descargar(nombre, contenido, tipo) {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }))
  const a = document.createElement('a')
  a.href = url; a.download = nombre; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Cortes({ dias }) {
  const { avisar } = useApp()
  const [guardando, setGuardando] = useState(false)
  const l = useConsulta(() => q(supabase.from('cortes_estadisticos').select('*').order('created_at', { ascending: false }).limit(24)), [])
  const crear = async () => {
    setGuardando(true)
    try { await rpc('admin_guardar_corte', { p_dias: dias }); avisar('Corte guardado'); l.recargar() } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }
  return (
    <Seccion titulo="Cortes con huella" nota="Una foto fija del panorama, sin datos demo ni nombres de negocios. No se puede editar. La huella SHA-256 permite comprobar que el archivo no cambió.">
      <Boton className="w-full" cargando={guardando} onClick={crear}><FileCheck className="h-4 w-4" /> Guardar corte de {PERIODOS.find((p) => p.id === dias)?.nombre}</Boton>
      <div className="mt-2"><ErrorCaja error={l.error} onReintentar={l.recargar} /></div>
      <ul className="mt-2 divide-y divide-stone-100">
        {(l.data ?? []).map((c) => (
          <li key={c.id} className="py-3 text-sm">
            <p className="font-semibold text-stone-900">{fechaHora(c.desde)} a {fechaHora(c.hasta)}</p>
            <p className="break-all font-mono text-[11px] text-stone-500">{c.huella}</p>
            <div className="mt-2 flex gap-2">
              <Boton tamano="sm" variante="contorno" onClick={() => descargar(`corte-red-vecinal-${c.hasta.slice(0, 10)}-${c.huella.slice(0, 8)}.json`, c.contenido, 'application/json')}><Download className="h-4 w-4" /> Descargar</Boton>
              <Boton tamano="sm" variante="contorno" onClick={async () => avisar((await copiarTexto(c.huella)) ? 'Huella copiada' : 'No se pudo copiar')}><Copy className="h-4 w-4" /> Copiar huella</Boton>
            </div>
          </li>
        ))}
      </ul>
    </Seccion>
  )
}

export default function Inteligencia() {
  const [dias, setDias] = useState(30)
  const [demo, setDemo] = useState(false)
  const [vista, setVista] = useState('panorama')
  const [negocio, setNegocio] = useState(null)
  const p = useConsulta(() => rpc('admin_panorama', { p_dias: dias, p_demo: demo }), [dias, demo])
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmentado valor={dias} onChange={setDias} opciones={PERIODOS} />
        <Interruptor id="inteligencia-demo" activo={demo} onChange={setDemo} etiqueta="Incluir demo" />
      </div>
      <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'panorama', nombre: 'Panorama' }, { id: 'red', nombre: 'Mapa de la Red' }, { id: 'recorridos', nombre: 'Recorridos' }]} />
      {vista === 'red' && <MapaRed dias={dias} demo={demo} />}
      {vista === 'recorridos' && <Recorridos dias={dias} />}
      {vista === 'panorama' && <>
      <ErrorCaja error={p.error} onReintentar={p.recargar} />
      {!p.data ? (p.cargando ? <Cargando /> : <Vacio icono={BarChart3} titulo="Sin datos" />) : <Panorama d={p.data} dias={dias} onNegocio={setNegocio} />}
      <Cortes dias={dias} />
      </>}
      {negocio && <FichaNegocio id={negocio} onCerrar={() => setNegocio(null)} />}
    </div>
  )
}
