/**
 * Elegir un día o un rango en la agenda de un oficio (migración 041).
 *   · Sin solicitud: el vecino pide los días.   · Con solicitud: el vecino elige otros (rol cliente)
 *     o el oficio propone otros (rol negocio).
 */
import { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { DIAS_CORTOS, MESES, diaSemana, diasDeAgenda, textoRango } from '../lib/agendaDias.js'
import { direccionCompleta } from '../lib/formato.js'
import { soloTel } from '../lib/trabajos.js'
import { Boton, Campo, Cargando, ErrorCaja, Hoja, inputClase, cx } from './ui.jsx'
import { FormUbicacion } from '../vecino/Ubicacion.jsx'

const DIAS = 60

export function CalendarioDias({ dias, pedidos, valor, onChange }) {
  const { avisar } = useApp()
  const tocar = (d) => {
    if (d.estado !== 'libre') return
    const solo = { desde: d.fecha, hasta: d.fecha }
    if (!valor || valor.desde !== valor.hasta || d.fecha <= valor.desde) return onChange(solo)
    if (dias.some((x) => x.fecha > valor.desde && x.fecha < d.fecha && x.estado === 'ocupado')) { avisar('Hay un día ocupado en medio. Elegí días seguidos', 'error'); return onChange(solo) }
    onChange({ desde: valor.desde, hasta: d.fecha })
  }
  return (
    <div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold text-stone-500">{DIAS_CORTOS.map((d) => <span key={d}>{d}</span>)}</div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {Array.from({ length: diaSemana(dias[0].fecha) }, (_, i) => <span key={`v${i}`} />)}
        {dias.map((d, i) => {
          const n = Number(d.fecha.slice(8)), dentro = valor && d.fecha >= valor.desde && d.fecha <= valor.hasta && d.estado === 'libre'
          return (
            <button key={d.fecha} type="button" disabled={d.estado !== 'libre'} aria-pressed={Boolean(dentro)} onClick={() => tocar(d)}
              aria-label={`${textoRango(d.fecha)}, ${d.estado === 'libre' ? (pedidos.has(d.fecha) ? 'libre, ya lo pidió alguien' : 'libre') : d.estado === 'ocupado' ? 'ocupado' : 'no trabaja'}`}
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
  const [rango, setRango] = useState(null)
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
  const suyo = (f) => s && ((s.prop_desde && f >= s.prop_desde && f <= s.prop_hasta) || (s.aprobada_at && f >= s.desde && f <= s.hasta))
  const dias = diasDeAgenda(comercio, (d.data?.marcas ?? []).filter((m) => !(m.estado === 'ocupado' && suyo(m.fecha))), DIAS)
  const nuevo = !s
  const listo = rango && (!nuevo || (texto.trim().length >= 5 && soloTel(tel).length >= 8))
  const enviar = async (u = ubicacion) => {
    if (nuevo) {
      if (!(await pedirAutorizacion())) return
      if (!direccionCompleta(u)) { setPaso('direccion'); return }
    }
    setEnviando(true)
    try {
      if (nuevo) await rpc('solicitar_dias', { p: { comercio_id: comercio.id, ...rango, descripcion: texto, contacto: { ...u, nombre: u.nombre || perfil?.nombre, telefono: tel } } })
      else await rpc(rol === 'negocio' ? 'proponer_dias' : 'cambiar_dias', { p_id: s.id, p_desde: rango.desde, p_hasta: rango.hasta })
      avisar(rol === 'negocio' ? 'Listo. Te avisamos si acepta' : 'Pedido. Te avisamos cuando te responda')
      onListo?.(); onCerrar()
    } catch (e) { avisar(e.message, 'error'); setPaso('dias'); d.recargar() } finally { setEnviando(false) }
  }
  if (paso === 'direccion') return <Hoja abierta encima onCerrar={() => setPaso('dias')} titulo="¿Dónde es el trabajo?"><FormUbicacion inicial={ubicacion ?? { colonia_id: zona?.colonia_id }} textoBoton="Pedir los días" onGuardar={(u) => { const x = { ...ubicacion, ...u }; setUbicacion(x); enviar(x) }} /></Hoja>
  return (
    <Hoja abierta encima onCerrar={onCerrar} titulo={rol === 'negocio' ? `Otros días para ${s.alias}` : nuevo ? 'Elegí los días' : 'Elegí otros días'}
      pie={<div className="space-y-2"><p className="text-center text-[15px] font-bold text-stone-800">{rango ? textoRango(rango.desde, rango.hasta) : 'Tocá el primer día y después el último'}</p>
        <Boton tamano="lg" className="w-full" disabled={!listo} cargando={enviando} onClick={() => enviar()}>{rol === 'negocio' ? 'Proponer estos días' : 'Pedir estos días'}</Boton></div>}>
      <div className="space-y-4">
        <ErrorCaja error={d.error} onReintentar={d.recargar} />
        {d.cargando && !d.data ? <Cargando /> : <CalendarioDias dias={dias} pedidos={d.data?.pedidos ?? new Set()} valor={rango} onChange={setRango} />}
        {nuevo && <>
          <Campo etiqueta="¿Qué necesitás?"><textarea rows={2} maxLength={500} className={inputClase} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Ej. repellar una pared" /></Campo>
          <Campo etiqueta="Tu teléfono"><input className={inputClase} inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="7000-0000" /></Campo>
          <p className="text-sm text-stone-600">Todavía no es seguro: {comercio.nombre.split(' —')[0]} tiene que aprobarlo. Tu teléfono y tu dirección los ve cuando te aprueba.</p>
        </>}
      </div>
    </Hoja>
  )
}
