/**
 * Marcar uno o varios días (seguidos o salteados) en la agenda de un oficio (migración 041).
 *   · Sin solicitud: el vecino pide los días.   · Con solicitud: el vecino elige otros (rol cliente)
 *     o el oficio propone otros (rol negocio).
 */
import { useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { DIAS_CORTOS, MESES, diaSemana, diasDeAgenda, hoySV, textoDias } from '../lib/agendaDias.js'
import { direccionCompleta } from '../lib/formato.js'
import { soloTel } from '../lib/trabajos.js'
import { Boton, Campo, Cargando, ErrorCaja, Hoja, inputClase, cx } from './ui.jsx'
import { SubirFotos } from './FotosPrivadas.jsx'
import { FormUbicacion } from '../vecino/Ubicacion.jsx'

const DIAS = 90 // tres meses, de 30 en 30

/** Pasa de 30 en 30 días: "‹ 28 dic – 26 ene  Siguiente mes ›" */
export function PasarMes({ dias, pagina, paginas, onChange }) {
  const dia = (f) => `${Number(f.slice(8))} ${MESES[Number(f.slice(5, 7)) - 1].slice(0, 3)}`
  const boton = 'flex min-h-[44px] items-center gap-0.5 rounded-xl px-2 text-[15px] font-bold text-vecinal-700 disabled:opacity-30'
  return (
    <div className="mb-1 flex items-center justify-between gap-1">
      <button type="button" className={cx(boton, 'w-11 justify-center')} disabled={pagina === 0} onClick={() => onChange(pagina - 1)} aria-label="Mes anterior"><ChevronLeft className="h-6 w-6" /></button>
      <p className="text-base font-bold text-stone-900" aria-live="polite">{dia(dias[0].fecha)} – {dia(dias[dias.length - 1].fecha)}</p>
      <button type="button" className={boton} disabled={pagina === paginas - 1} onClick={() => onChange(pagina + 1)} aria-label="Siguiente mes">Siguiente <ChevronRight className="h-6 w-6" /></button>
    </div>
  )
}

/**
 * Tocar un día lo marca o lo desmarca. Deslizar de lado marca (o desmarca, según el primer día) los
 * días de ESA fila por donde pasa el dedo, nunca los de otra. Hacia arriba o abajo solo mueve la pantalla.
 */
export function CalendarioDias({ dias: todos, pedidos, valor, onChange }) {
  const paginas = Math.ceil(todos.length / 30)
  // Abre en el mes del primer día marcado
  const [pagina, setPagina] = useState(() => Math.max(0, Math.floor(todos.findIndex((d) => valor.has(d.fecha)) / 30)))
  const dias = todos.slice(pagina * 30, pagina * 30 + 30)
  const gesto = useRef(null)
  const recien = useRef(false) // ya se marcó con el dedo: el "clic" que llega después no cuenta (teclado y lector de pantalla sí)
  const libres = new Set(dias.filter((d) => d.estado === 'libre').map((d) => d.fecha))
  const diaEn = (x, y) => document.elementFromPoint(x, y)?.closest('[data-dia]')?.dataset.dia
  const poner = (f, marcar) => { if (libres.has(f)) onChange((v) => { if (v.has(f) === marcar) return v; const n = new Set(v); if (marcar) n.add(f); else n.delete(f); return n }) }
  const bajar = (e) => {
    const c = e.target.closest('[data-dia]'); recien.current = false
    if (!c) { gesto.current = null; return }
    const f = c.dataset.dia, r = c.getBoundingClientRect()
    gesto.current = { f, marcar: libres.has(f) ? !valor.has(f) : null, x0: e.clientX, y0: e.clientY, x: e.clientX, fila: r.top + r.height / 2, desliza: false }
  }
  const mover = (e) => {
    const g = gesto.current
    if (!g || (e.pointerType === 'mouse' && !e.buttons)) return
    if (!g.desliza) {
      const dx = Math.abs(e.clientX - g.x0), dy = Math.abs(e.clientY - g.y0)
      if (Math.max(dx, dy) < 12) return
      if (dy >= dx) { gesto.current = null; return } // va para arriba o abajo: no marca nada
      g.desliza = true; recien.current = true
      if (g.marcar !== null) poner(g.f, g.marcar)
    }
    // Siempre sobre la fila donde empezó, aunque el dedo suba o baje
    const pasos = Math.max(1, Math.ceil(Math.abs(e.clientX - g.x) / 8))
    for (let i = 1; i <= pasos; i++) {
      const f = diaEn(g.x + ((e.clientX - g.x) * i) / pasos, g.fila)
      if (!f) continue
      if (g.marcar === null && libres.has(f)) g.marcar = !valor.has(f)
      if (g.marcar !== null) poner(f, g.marcar)
    }
    g.x = e.clientX
  }
  // Al levantar el dedo sin deslizar se marca ese día (tras deslizar, el teléfono puede no mandar el clic)
  const levantar = (e) => {
    const g = gesto.current
    if (g && !g.desliza && e.button === 0 && diaEn(e.clientX, e.clientY) === g.f) { recien.current = true; if (g.marcar !== null) poner(g.f, g.marcar) }
    soltar()
  }
  const soltar = () => { gesto.current = null; if (recien.current) setTimeout(() => { recien.current = false }, 350) }
  return (
    <div>
      <PasarMes dias={dias} pagina={pagina} paginas={paginas} onChange={setPagina} />
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold text-stone-500">{DIAS_CORTOS.map((d) => <span key={d}>{d}</span>)}</div>
      <div className="mt-1 grid touch-pan-y select-none grid-cols-7 gap-1" onPointerDown={bajar} onPointerMove={mover} onPointerUp={levantar} onPointerCancel={soltar}>
        {Array.from({ length: diaSemana(dias[0].fecha) }, (_, i) => <span key={`v${i}`} />)}
        {dias.map((d, i) => {
          const n = Number(d.fecha.slice(8)), dentro = d.estado === 'libre' && valor.has(d.fecha)
          return (
            <button key={d.fecha} type="button" data-dia={d.fecha} aria-disabled={d.estado !== 'libre'} aria-pressed={dentro} onClick={() => { if (!recien.current) poner(d.fecha, !valor.has(d.fecha)) }}
              aria-label={`${textoDias([d.fecha])}, ${d.estado === 'libre' ? (pedidos.has(d.fecha) ? 'libre, ya lo pidió alguien' : 'libre') : d.estado === 'ocupado' ? 'ocupado' : 'no trabaja'}`}
              className={cx('relative flex aspect-square flex-col items-center justify-center rounded-lg text-base font-bold leading-none',
                dentro ? 'dia-marcado bg-vecinal-700 text-white' : d.estado === 'libre' ? 'bg-vecinal-100 text-vecinal-900' : d.estado === 'ocupado' ? 'bg-red-50 text-red-700 line-through' : 'bg-stone-100 text-stone-400')}>
              {(n === 1 || i === 0) && <span className="mb-0.5 text-[10px] font-semibold">{MESES[Number(d.fecha.slice(5, 7)) - 1].slice(0, 3)}</span>}{n}
              {pedidos.has(d.fecha) && d.estado === 'libre' && <span className={cx('absolute bottom-1 h-1.5 w-1.5 rounded-full', dentro ? 'bg-current' : 'bg-comal-500')} />}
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

/** Agenda de un oficio: los próximos tres meses y cuáles ya pidió alguien */
export function useAgenda(comercio, suyo) {
  const d = useConsulta(async () => {
    const [marcas, pedidos] = await Promise.all([supabase.rpc('agenda_publica', { p_comercios: [comercio.id], p_desde: hoySV(), p_dias: DIAS }), supabase.rpc('dias_pedidos', { p_comercio: comercio.id })])
    if (marcas.error) throw new Error('No se pudieron cargar los días')
    return { marcas: marcas.data ?? [], pedidos: new Set(pedidos.data ?? []) }
  }, [comercio.id])
  // Los días que ya tiene esa misma solicitud no la estorban
  const dias = diasDeAgenda(comercio, (d.data?.marcas ?? []).filter((m) => !(m.estado === 'ocupado' && suyo?.(m.fecha))), DIAS)
  return { ...d, dias, pedidos: d.data?.pedidos ?? new Set() }
}

export default function PedirDias({ comercio, solicitud, rol = 'cliente', descripcion = '', inicial = [], onCerrar, onListo }) {
  const { avisar, perfil, ubicacion, setUbicacion, zona } = useApp()
  const [marcados, setMarcados] = useState(() => new Set(solicitud?.prop_dias ?? solicitud?.dias ?? inicial))
  const [fotos, setFotos] = useState([])
  const [texto, setTexto] = useState(descripcion)
  const [tel, setTel] = useState(perfil?.telefono ?? '')
  const [paso, setPaso] = useState(inicial.length ? 'confirmar' : 'dias') // dias → confirmar → datos → direccion (solo al pedir por primera vez)
  const [enviando, setEnviando] = useState(false)
  const s = solicitud
  const d = useAgenda(comercio, (f) => s && (s.prop_dias?.includes(f) || (s.aprobada_at && s.dias.includes(f))))
  const dias = d.dias
  const nuevo = !s
  const quien = comercio.nombre.split(' —')[0]
  const elegidos = dias.filter((x) => x.estado === 'libre' && marcados.has(x.fecha)).map((x) => x.fecha)
  const falta = texto.trim().length < 5 ? 'Escribí qué necesitás' : soloTel(tel).length < 8 ? 'Escribí tu teléfono' : null
  const seguir = () => {
    if (!elegidos.length) return avisar('Tocá al menos un día', 'error')
    if (elegidos.length > 30) return avisar('Se pueden pedir hasta 30 días', 'error')
    return nuevo ? setPaso('confirmar') : enviar()
  }
  const enviar = async (u = ubicacion) => {
    if (nuevo) {
      if (!(await pedirAutorizacion())) return
      if (!direccionCompleta(u)) { setPaso('direccion'); return }
    }
    setEnviando(true)
    try {
      if (nuevo) await rpc('solicitar_dias', { p: { comercio_id: comercio.id, dias: elegidos, descripcion: texto, fotos: fotos.map((f) => f.ruta), contacto: { ...u, nombre: u.nombre || perfil?.nombre, telefono: tel } } })
      else await rpc(rol === 'negocio' ? 'proponer_dias' : 'cambiar_dias', { p_id: s.id, p_dias: elegidos })
      avisar(rol === 'negocio' ? 'Listo. Te avisamos si acepta' : 'Enviado. Lo ves en Mis citas y te avisamos cuando responda')
      onListo?.(); onCerrar()
    } catch (e) { avisar(e.message, 'error'); setPaso(nuevo && !/ocupado|pasó|trabaja|próximos/.test(e.message) ? 'datos' : 'dias'); d.recargar() } finally { setEnviando(false) }
  }
  if (paso === 'direccion') return <Hoja abierta encima onCerrar={() => setPaso('datos')} titulo="¿Dónde es el trabajo?"><FormUbicacion inicial={ubicacion ?? { colonia_id: zona?.colonia_id }} textoBoton="Enviar solicitud" onGuardar={(u) => { const x = { ...ubicacion, ...u }; setUbicacion(x); enviar(x) }} /></Hoja>
  // Si los días vienen marcados del perfil, "Cambiar" regresa a ese calendario
  const cambiar = () => (inicial.length && !d.error ? onCerrar() : setPaso('dias'))
  if (paso === 'confirmar') return (
    <Hoja abierta encima onCerrar={onCerrar} titulo={elegidos.length === 1 ? '¿Agendar este día?' : '¿Agendar estos días?'}
      pie={<div className="space-y-2"><Boton tamano="lg" className="w-full" cargando={d.cargando && !d.data} onClick={() => (elegidos.length ? setPaso('datos') : cambiar())}>{elegidos.length ? 'Sí, seguir' : 'Elegir otros días'}</Boton>
        {elegidos.length > 0 && <Boton variante="contorno" className="w-full" onClick={cambiar}>Cambiar días</Boton>}</div>}>
      <div className="space-y-3">
        <p className="text-base text-stone-600">Con {quien}</p>
        <ErrorCaja error={d.error} onReintentar={d.recargar} />
        <ul className="space-y-2">{elegidos.map((f) => (
          <li key={f} className="flex min-h-[52px] items-center gap-3 rounded-xl bg-vecinal-50 px-4 text-lg font-bold text-vecinal-900 ring-1 ring-vecinal-200"><CalendarDays className="h-5 w-5 shrink-0" /><span className="first-letter:uppercase">{textoDias([f])}</span></li>
        ))}</ul>
        {d.data && elegidos.length < marcados.size && <p className="text-base font-semibold text-red-700">Algún día que marcaste ya se ocupó.</p>}
      </div>
    </Hoja>
  )
  if (paso === 'datos') return (
    <Hoja abierta encima onCerrar={onCerrar} titulo="Contale qué necesitás" pie={<Boton tamano="lg" className="w-full" cargando={enviando} onClick={() => (falta ? avisar(falta, 'error') : enviar())}>Enviar solicitud</Boton>}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200"><p className="text-[15px] font-bold text-stone-800 first-letter:uppercase">{textoDias(elegidos)}</p>
          <button type="button" onClick={cambiar} className="min-h-[44px] shrink-0 text-sm font-bold text-stone-700 underline">Cambiar</button></div>
        <Campo etiqueta="¿Qué necesitás?"><textarea rows={3} maxLength={500} className={inputClase} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Ej. repellar una pared" /></Campo>
        <div><p className="mb-1 text-sm font-semibold text-stone-700">Fotos (opcional)</p><SubirFotos valor={fotos} onChange={setFotos} />
          <p className="mt-1 text-xs text-stone-500">Solo las ve {quien}.</p></div>
        <Campo etiqueta="Tu teléfono" ayuda="No se publica ni se comparte. Si lo necesitan para llamarte, te piden permiso."><input className={inputClase} inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="7000-0000" /></Campo>
        <p className="text-sm text-stone-600">Todavía no es seguro: {quien} tiene que aprobarlo. Tu dirección la ve cuando te aprueba.</p>
      </div>
    </Hoja>
  )
  return (
    <Hoja abierta encima onCerrar={onCerrar} titulo={rol === 'negocio' ? `Otros días para ${s.alias}` : nuevo ? 'Elegí los días' : 'Elegí otros días'}
      pie={<div className="space-y-2"><p className="text-center text-[15px] font-bold text-stone-800">{elegidos.length ? `${elegidos.length} ${elegidos.length === 1 ? 'día' : 'días'}: ${textoDias(elegidos)}` : 'Tocá cada día que querés'}</p>
        <Boton tamano="lg" className="w-full" cargando={enviando} onClick={seguir}>{nuevo ? (elegidos.length === 0 ? 'Agendar' : elegidos.length === 1 ? 'Agendar este día' : 'Agendar estos días') : `${rol === 'negocio' ? 'Proponer' : 'Pedir'} ${elegidos.length === 1 ? 'este día' : 'estos días'}`}</Boton></div>}>
      <div className="space-y-4">
        <div className="flex min-h-[44px] items-center justify-between gap-3"><p className="text-[15px] text-stone-600">Tocá cada día, o deslizá el dedo de lado para marcar varios de una semana.</p>
          {elegidos.length > 1 && <button type="button" onClick={() => setMarcados(new Set())} className="min-h-[44px] shrink-0 text-sm font-bold text-stone-700 underline">Quitar todos</button>}</div>
        <ErrorCaja error={d.error} onReintentar={d.recargar} />
        {d.cargando && !d.data ? <Cargando /> : <CalendarioDias dias={dias} pedidos={d.pedidos} valor={marcados} onChange={setMarcados} />}
      </div>
    </Hoja>
  )
}
