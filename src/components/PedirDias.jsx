/**
 * Marcar uno o varios días (seguidos o salteados) en la agenda de un oficio (migración 041).
 *   · Sin solicitud: el vecino pide los días.   · Con solicitud: el vecino elige otros (rol cliente)
 *     o el oficio propone otros (rol negocio).
 */
import { useRef, useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { DIAS_CORTOS, MESES, diaSemana, diasDeAgenda, textoDias } from '../lib/agendaDias.js'
import { direccionCompleta } from '../lib/formato.js'
import { soloTel } from '../lib/trabajos.js'
import { Boton, Campo, Cargando, ErrorCaja, Hoja, inputClase, cx } from './ui.jsx'
import { FormUbicacion } from '../vecino/Ubicacion.jsx'

const DIAS = 60

/**
 * Tocar un día lo marca o lo desmarca. Deslizar de lado marca (o desmarca) solo los días por donde
 * pasa el dedo: lo decide el primer día tocado. Deslizar hacia arriba o abajo mueve la pantalla.
 */
export function CalendarioDias({ dias, pedidos, valor, onChange }) {
  const gesto = useRef(null)
  const recien = useRef(false) // tras deslizar, el "clic" que manda el teléfono no cuenta
  const libres = new Set(dias.filter((d) => d.estado === 'libre').map((d) => d.fecha))
  const diaEn = (x, y) => document.elementFromPoint(x, y)?.closest('[data-dia]')?.dataset.dia
  const poner = (f, marcar) => { if (libres.has(f)) onChange((v) => { if (v.has(f) === marcar) return v; const n = new Set(v); if (marcar) n.add(f); else n.delete(f); return n }) }
  const bajar = (e) => { const f = e.target.closest('[data-dia]')?.dataset.dia; recien.current = false; gesto.current = f ? { f, marcar: libres.has(f) ? !valor.has(f) : null, x: e.clientX, y: e.clientY, desliza: false } : null }
  const mover = (e) => {
    const g = gesto.current
    if (!g || (e.pointerType === 'mouse' && !e.buttons)) return
    const pasos = Math.max(1, Math.ceil(Math.hypot(e.clientX - g.x, e.clientY - g.y) / 8))
    for (let i = 1; i <= pasos; i++) {
      const f = diaEn(g.x + ((e.clientX - g.x) * i) / pasos, g.y + ((e.clientY - g.y) * i) / pasos)
      if (!f || (!g.desliza && f === g.f)) continue
      if (!g.desliza) { g.desliza = true; recien.current = true; if (g.marcar !== null) poner(g.f, g.marcar) }
      if (g.marcar === null && libres.has(f)) g.marcar = !valor.has(f)
      if (g.marcar !== null) poner(f, g.marcar)
    }
    g.x = e.clientX; g.y = e.clientY
  }
  const soltar = () => { gesto.current = null; if (recien.current) setTimeout(() => { recien.current = false }, 350) }
  return (
    <div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold text-stone-500">{DIAS_CORTOS.map((d) => <span key={d}>{d}</span>)}</div>
      <div className="mt-1 grid touch-pan-y select-none grid-cols-7 gap-1" onPointerDown={bajar} onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar}>
        {Array.from({ length: diaSemana(dias[0].fecha) }, (_, i) => <span key={`v${i}`} />)}
        {dias.map((d, i) => {
          const n = Number(d.fecha.slice(8)), dentro = d.estado === 'libre' && valor.has(d.fecha)
          return (
            <button key={d.fecha} type="button" data-dia={d.fecha} aria-disabled={d.estado !== 'libre'} aria-pressed={dentro} onClick={() => { if (!recien.current) poner(d.fecha, !valor.has(d.fecha)) }}
              aria-label={`${textoDias([d.fecha])}, ${d.estado === 'libre' ? (pedidos.has(d.fecha) ? 'libre, ya lo pidió alguien' : 'libre') : d.estado === 'ocupado' ? 'ocupado' : 'no trabaja'}`}
              className={cx('relative flex aspect-square flex-col items-center justify-center rounded-lg text-base font-bold leading-none',
                dentro ? 'bg-vecinal-700 text-white' : d.estado === 'libre' ? 'bg-vecinal-100 text-vecinal-900' : d.estado === 'ocupado' ? 'bg-red-50 text-red-700 line-through' : 'bg-stone-100 text-stone-400')}>
              {(n === 1 || i === 0) && <span className="mb-0.5 text-[10px] font-semibold">{MESES[Number(d.fecha.slice(5, 7)) - 1].slice(0, 3)}</span>}{n}
              {pedidos.has(d.fecha) && d.estado === 'libre' && <span className={cx('absolute bottom-1 h-1.5 w-1.5 rounded-full', dentro ? 'bg-white' : 'bg-comal-500')} />}
            </button>
          )
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-600">
        <span className="flex items-center gap-1"><i className="h-3 w-3 rounded bg-vecinal-100" /> Libre</span>
        <span className="flex items-center gap-1"><i className="h-3 w-3 rounded bg-red-50 ring-1 ring-red-200" /> Ocupado</span>
        {dias.some((d) => d.estado === 'libre' && pedidos.has(d.fecha)) && <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-comal-500" /> Ya lo pidió alguien</span>}
      </div>
    </div>
  )
}

export default function PedirDias({ comercio, solicitud, rol = 'cliente', descripcion = '', onCerrar, onListo }) {
  const { avisar, perfil, ubicacion, setUbicacion, zona } = useApp()
  const [marcados, setMarcados] = useState(() => new Set(solicitud?.prop_dias ?? solicitud?.dias ?? []))
  const [texto, setTexto] = useState(descripcion)
  const [tel, setTel] = useState(perfil?.telefono ?? '')
  const [paso, setPaso] = useState('dias') // dias → direccion
  const [enviando, setEnviando] = useState(false)
  const d = useConsulta(async () => {
    const [marcas, pedidos] = await Promise.all([supabase.rpc('agenda_publica', { p_comercios: [comercio.id], p_dias: DIAS }), supabase.rpc('dias_pedidos', { p_comercio: comercio.id })])
    if (marcas.error) throw new Error('No se pudieron cargar los días')
    return { marcas: marcas.data ?? [], pedidos: new Set(pedidos.data ?? []) }
  }, [comercio.id])
  // Los días que ya tiene esta misma solicitud no la estorban
  const s = solicitud
  const suyo = (f) => s && (s.prop_dias?.includes(f) || (s.aprobada_at && s.dias.includes(f)))
  const dias = diasDeAgenda(comercio, (d.data?.marcas ?? []).filter((m) => !(m.estado === 'ocupado' && suyo(m.fecha))), DIAS)
  const nuevo = !s
  const elegidos = dias.filter((x) => x.estado === 'libre' && marcados.has(x.fecha)).map((x) => x.fecha)
  const listo = elegidos.length > 0 && elegidos.length <= 30 && (!nuevo || (texto.trim().length >= 5 && soloTel(tel).length >= 8))
  const enviar = async (u = ubicacion) => {
    if (nuevo) {
      if (!(await pedirAutorizacion())) return
      if (!direccionCompleta(u)) { setPaso('direccion'); return }
    }
    setEnviando(true)
    try {
      if (nuevo) await rpc('solicitar_dias', { p: { comercio_id: comercio.id, dias: elegidos, descripcion: texto, contacto: { ...u, nombre: u.nombre || perfil?.nombre, telefono: tel } } })
      else await rpc(rol === 'negocio' ? 'proponer_dias' : 'cambiar_dias', { p_id: s.id, p_dias: elegidos })
      avisar(rol === 'negocio' ? 'Listo. Te avisamos si acepta' : 'Pedido. Te avisamos cuando te responda')
      onListo?.(); onCerrar()
    } catch (e) { avisar(e.message, 'error'); setPaso('dias'); d.recargar() } finally { setEnviando(false) }
  }
  if (paso === 'direccion') return <Hoja abierta encima onCerrar={() => setPaso('dias')} titulo="¿Dónde es el trabajo?"><FormUbicacion inicial={ubicacion ?? { colonia_id: zona?.colonia_id }} textoBoton="Pedir los días" onGuardar={(u) => { const x = { ...ubicacion, ...u }; setUbicacion(x); enviar(x) }} /></Hoja>
  return (
    <Hoja abierta encima onCerrar={onCerrar} titulo={rol === 'negocio' ? `Otros días para ${s.alias}` : nuevo ? 'Elegí los días' : 'Elegí otros días'}
      pie={<div className="space-y-2"><p className="text-center text-[15px] font-bold text-stone-800">{elegidos.length ? `${elegidos.length} ${elegidos.length === 1 ? 'día' : 'días'}: ${textoDias(elegidos)}` : 'Tocá cada día que querés'}</p>
        <Boton tamano="lg" className="w-full" disabled={!listo} cargando={enviando} onClick={() => enviar()}>{`${rol === 'negocio' ? 'Proponer' : 'Pedir'} ${elegidos.length === 1 ? 'este día' : 'estos días'}`}</Boton></div>}>
      <div className="space-y-4">
        <div className="flex min-h-[44px] items-center justify-between gap-3"><p className="text-[15px] text-stone-600">Tocá cada día, o deslizá el dedo de lado para marcar varios.</p>
          {elegidos.length > 1 && <button type="button" onClick={() => setMarcados(new Set())} className="min-h-[44px] shrink-0 text-sm font-bold text-stone-700 underline">Quitar todos</button>}</div>
        <ErrorCaja error={d.error} onReintentar={d.recargar} />
        {d.cargando && !d.data ? <Cargando /> : <CalendarioDias dias={dias} pedidos={d.data?.pedidos ?? new Set()} valor={marcados} onChange={setMarcados} />}
        {nuevo && <>
          <Campo etiqueta="¿Qué necesitás?"><textarea rows={2} maxLength={500} className={inputClase} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Ej. repellar una pared" /></Campo>
          <Campo etiqueta="Tu teléfono"><input className={inputClase} inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="7000-0000" /></Campo>
          <p className="text-sm text-stone-600">Todavía no es seguro: {comercio.nombre.split(' —')[0]} tiene que aprobarlo. Tu teléfono y tu dirección los ve cuando te aprueba.</p>
        </>}
      </div>
    </Hoja>
  )
}
