/**
 * Reportes de problemas que mandan las personas (botón "Reportar un problema"), con sus
 * datos técnicos y captura, y el número de WhatsApp de ayuda que ve la gente.
 */
import { useState } from 'react'
import { LifeBuoy, MessageCircle, Check, Eye, ChevronDown, ChevronRight, Image as Imagen } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { useConfigRed } from '../hooks/useConfigRed.js'
import { haceCuanto } from '../lib/formato.js'
import { Boton, Cargando, Vacio, inputClase, cx } from '../components/ui.jsx'

const TIPO = { se_cerro: 'Se cerró o recargó', camara: 'Cámara o fotos', no_encuentro: 'No encuentra algo', pedido: 'Pedido o tienda', otro: 'Otra cosa' }
const ESTADO = { nuevo: 'bg-red-100 text-red-800', visto: 'bg-amber-100 text-amber-800', resuelto: 'bg-vecinal-100 text-vecinal-800' }

function NumeroAyuda() {
  const { avisar } = useApp()
  const { soporteWhatsapp, recargar } = useConfigRed()
  const [num, setNum] = useState(null)
  const valor = num ?? soporteWhatsapp ?? ''
  const guardar = async () => {
    const limpio = valor.replace(/\D/g, '')
    try { await rpc('admin_config', { p_clave: 'soporte_whatsapp', p_valor: limpio ? limpio : null }); avisar(limpio ? 'Número de ayuda guardado' : 'Número de ayuda quitado'); setNum(null); recargar() } catch (e) { avisar(e.message, 'error') }
  }
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <p className="flex items-center gap-2 text-sm font-bold"><MessageCircle className="h-4 w-4 text-[#128C7E]" /> WhatsApp de ayuda</p>
      <p className="mt-0.5 text-xs text-stone-500">La gente lo ve al reportar un problema. Con código de país, solo números (ej. 503 y los 8 dígitos). Vacío = no se muestra.</p>
      <div className="mt-2 flex gap-2">
        <input className={cx(inputClase, 'flex-1')} inputMode="tel" value={valor} onChange={(e) => setNum(e.target.value)} placeholder="503XXXXXXXX" />
        <Boton tamano="sm" onClick={guardar} disabled={num === null}>Guardar</Boton>
      </div>
    </div>
  )
}

function TiempoCambio() {
  const { avisar } = useApp()
  const { minutosCambio, recargar } = useConfigRed()
  const [min, setMin] = useState(null)
  const valor = min ?? String(minutosCambio)
  const guardar = async () => {
    try { await rpc('admin_config', { p_clave: 'minutos_cambio_cliente', p_valor: Number(valor) }); avisar('Tiempo guardado'); setMin(null); recargar() } catch (e) { avisar(e.message, 'error') }
  }
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <p className="text-sm font-bold">⏱️ Tiempo para que el vecino cambie su pedido</p>
      <p className="mt-0.5 text-xs text-stone-500">Minutos desde que pide, mientras el negocio no lo empiece. Después solo con permiso del negocio. El negocio nunca cambia un pedido sin que el vecino acepte (de 0 a 60).</p>
      <div className="mt-2 flex items-center gap-2">
        <input className={cx(inputClase, 'w-24')} inputMode="numeric" value={valor} onChange={(e) => setMin(e.target.value.replace(/\D/g, '').slice(0, 2))} />
        <span className="flex-1 text-sm text-stone-600">minutos</span>
        <Boton tamano="sm" onClick={guardar} disabled={min === null || min === ''}>Guardar</Boton>
      </div>
    </div>
  )
}

function Reporte({ r, persona, onEstado }) {
  const [abierto, setAbierto] = useState(false)
  const [foto, setFoto] = useState(null)
  const verFoto = async () => {
    const { data } = await supabase.storage.from('identidad').createSignedUrl(r.captura, 600)
    setFoto(data?.signedUrl ?? null)
  }
  const c = r.contexto ?? {}
  const tel = (persona?.telefono ?? '').replace(/\D/g, '')
  return (
    <article className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-bold">{TIPO[r.tipo] ?? r.tipo} <span className="font-normal text-stone-500">· {haceCuanto(r.created_at)} · {r.id.slice(0, 6).toUpperCase()}</span></p>
          <p className="text-xs text-stone-500">{persona?.nombre || 'Sin nombre'}{persona?.telefono ? ` · Tel. ${persona.telefono}` : ''} · {c.pagina ?? '—'}</p>
        </div>
        <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADO[r.estado])}>{r.estado}</span>
      </div>
      {r.mensaje && <p className="mt-2 whitespace-pre-wrap rounded-xl bg-stone-50 p-2 text-sm">{r.mensaje}</p>}
      {r.captura && (foto
        ? <a href={foto} target="_blank" rel="noreferrer"><img src={foto} alt="Captura" className="mt-2 max-h-80 rounded-xl ring-1 ring-stone-200" /></a>
        : <Boton tamano="sm" variante="contorno" className="mt-2" onClick={verFoto}><Imagen className="h-4 w-4" /> Ver captura</Boton>)}
      <button type="button" onClick={() => setAbierto((x) => !x)} className="mt-2 flex items-center gap-1 text-xs font-bold text-stone-600">
        {abierto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />} Datos técnicos {c.errores?.length ? `(${c.errores.length} errores)` : ''}
      </button>
      {abierto && (
        <div className="mt-1 space-y-1 rounded-xl bg-stone-900 p-2 font-mono text-[11px] leading-snug text-stone-100">
          <p>versión {c.version} · pantalla {c.pantalla} · memoria {c.memoria_gb ?? '?'} GB · red {c.conexion ?? '?'} · {c.instalada ? 'app instalada' : 'navegador'}</p>
          <p className="break-all text-stone-400">{c.navegador}</p>
          {(c.errores ?? []).map((e, i) => <p key={i} className="break-all text-amber-200">{e.t?.slice(11, 19)} [{e.origen}] {e.detalle}</p>)}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {r.estado === 'nuevo' && <Boton tamano="sm" variante="contorno" onClick={() => onEstado(r, 'visto')}><Eye className="h-4 w-4" /> Visto</Boton>}
        {r.estado !== 'resuelto' && <Boton tamano="sm" onClick={() => onEstado(r, 'resuelto')}><Check className="h-4 w-4" /> Resuelto</Boton>}
        {tel.length >= 8 && <a className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-sm font-bold text-[#128C7E] ring-1 ring-[#25D366]" target="_blank" rel="noreferrer"
          href={`https://wa.me/${tel.length === 8 ? `503${tel}` : tel}?text=${encodeURIComponent(`Hola${persona?.nombre ? ` ${persona.nombre}` : ''}, te escribimos de Red Vecinal por el problema que nos reportaste.`)}`}><MessageCircle className="h-4 w-4" /> Escribirle</a>}
      </div>
    </article>
  )
}

export default function Reportes() {
  const { avisar } = useApp()
  const [filtro, setFiltro] = useState('abiertos')
  const lista = useConsulta(async () => {
    const rs = await q(supabase.from('reportes').select('*').order('created_at', { ascending: false }).limit(200))
    const ids = [...new Set(rs.map((r) => r.perfil_id))]
    const ps = ids.length ? await q(supabase.from('perfiles').select('id, nombre, telefono').in('id', ids)) : []
    return { rs, personas: Object.fromEntries(ps.map((p) => [p.id, p])) }
  }, [], { tablas: [{ tabla: 'reportes' }] })
  const estado = async (r, e) => { try { await q(supabase.from('reportes').update({ estado: e }).eq('id', r.id)); lista.recargar() } catch (err) { avisar(err.message, 'error') } }
  const rs = (lista.data?.rs ?? []).filter((r) => (filtro === 'abiertos' ? r.estado !== 'resuelto' : r.estado === 'resuelto'))
  return (
    <div className="space-y-3">
      <NumeroAyuda />
      <TiempoCambio />
      <div className="flex gap-2">
        {[['abiertos', 'Por revisar'], ['resueltos', 'Resueltos']].map(([id, n]) => (
          <button key={id} type="button" onClick={() => setFiltro(id)} className={cx('rounded-full px-3 py-1.5 text-sm font-bold ring-1', filtro === id ? 'bg-stone-900 text-white ring-stone-900' : 'bg-white text-stone-700 ring-stone-300')}>{n}</button>
        ))}
      </div>
      {lista.cargando && !lista.data ? <Cargando /> : rs.length === 0 ? <Vacio icono={LifeBuoy} titulo={filtro === 'abiertos' ? 'No hay reportes por revisar' : 'Sin reportes resueltos'} />
        : rs.map((r) => <Reporte key={r.id} r={r} persona={lista.data.personas[r.perfil_id]} onEstado={estado} />)}
    </div>
  )
}
