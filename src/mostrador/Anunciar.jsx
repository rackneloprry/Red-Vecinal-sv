/** El negocio avisa qué tiene disponible: se quita solo a las 3 horas o en la fecha del encargo. */
import { useState } from 'react'
import { Megaphone } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { avisarPush } from '../lib/push.js'
import { hoyLocal, haceCuanto } from '../lib/formato.js'
import { flujoDe } from '../lib/negocio.js'
import { TIPOS_ANUNCIO, diaLargo, opcionesAnuncio } from '../lib/disponible.js'
import { Boton, Campo, Hoja, inputClase, cx } from '../components/ui.jsx'

export default function Anunciar({ comercio }) {
  const { taxonomia, avisar } = useApp()
  const ahora = useReloj(60000)
  const opciones = opcionesAnuncio(taxonomia, comercio)
  const [abierta, setAbierta] = useState(false)
  const [tipo, setTipo] = useState(opciones[0])
  const [producto, setProducto] = useState('')
  const [fecha, setFecha] = useState(hoyLocal(1))
  const [enviando, setEnviando] = useState(false)
  const mios = useConsulta(() => q(supabase.from('anuncios').select('*').eq('comercio_id', comercio.id).eq('estado', 'activo').order('created_at', { ascending: false })), [comercio.id], { tablas: [{ tabla: 'anuncios', filtro: `comercio_id=eq.${comercio.id}` }] })
  const prods = useConsulta(() => q(supabase.from('productos_servicios').select('id, nombre').eq('comercio_id', comercio.id).eq('activo', true).order('orden').order('nombre').limit(40)), [comercio.id], { activo: abierta })
  const vigentes = (mios.data ?? []).filter((a) => new Date(a.termina_at) > ahora)
  const publicar = async () => {
    setEnviando(true)
    try {
      const a = await rpc('publicar_anuncio', { p: { comercio_id: comercio.id, tipo, producto: producto.trim(), para_fecha: tipo === 'encargo' ? fecha : null } })
      avisarPush('anuncio', a.id); avisar('Anunciado: ya lo ven los vecinos'); setAbierta(false); setProducto(''); mios.recargar()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }
  const quitar = async (id) => { try { await rpc('terminar_anuncio', { p_id: id }); mios.recargar() } catch (e) { avisar(e.message, 'error') } }
  return (
    <div className="mt-3 space-y-2">
      <button type="button" onClick={() => setAbierta(true)} className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl bg-comal-500 text-base font-black text-white active:scale-[.99]"><Megaphone className="h-5 w-5" /> {opciones[0] === 'espacio_libre' ? (flujoDe(taxonomia, comercio) === 'cotizacion_servicio' ? 'Anunciar que tengo días libres' : 'Anunciar que tengo espacio') : 'Anunciar que ya hay'}</button>
      {vigentes.map((a) => (
        <div key={a.id} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-stone-200">
          <span className="flex-1"><b>{TIPOS_ANUNCIO[a.tipo].frase(a)}</b><span className="block text-xs text-stone-500">{a.tipo === 'encargo' ? `Para el ${diaLargo(a.para_fecha)}` : `Anunciado ${haceCuanto(a.created_at)}`}</span></span>
          <Boton tamano="sm" variante="contorno" onClick={() => quitar(a.id)}>{a.tipo === 'espacio_libre' ? 'Ya se ocupó' : 'Se terminó'}</Boton>
        </div>
      ))}
      <Hoja abierta={abierta} onCerrar={() => setAbierta(false)} titulo="¿Qué hay disponible?" pie={<Boton tamano="lg" className="w-full" disabled={producto.trim().length < 2} cargando={enviando} onClick={publicar}>Anunciar</Boton>}>
        <div className="space-y-4">
          {opciones.length > 1 && <div className="grid grid-cols-3 gap-2">{opciones.map((o) => <button key={o} type="button" aria-pressed={tipo === o} onClick={() => setTipo(o)} className={cx('min-h-[52px] rounded-xl border-2 px-1 text-sm font-bold', tipo === o ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-800' : 'border-stone-200 bg-white text-stone-700')}>{TIPOS_ANUNCIO[o].nombre}</button>)}</div>}
          {prods.data?.length > 0 && <div className="flex flex-wrap gap-2">{prods.data.map((p) => <button key={p.id} type="button" onClick={() => setProducto(p.nombre)} className={cx('min-h-[44px] rounded-full px-3.5 text-sm font-bold ring-1', producto === p.nombre ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-stone-700 ring-stone-300')}>{p.nombre}</button>)}</div>}
          <Campo etiqueta={prods.data?.length ? 'O escribilo' : tipo === 'espacio_libre' ? '¿Cuándo?' : '¿Qué es?'}><input className={inputClase} value={producto} maxLength={80} onChange={(e) => setProducto(e.target.value)} placeholder={tipo === 'espacio_libre' ? 'Ej. hoy a las 3 PM' : 'Ej. pan francés'} /></Campo>
          {tipo === 'encargo' && <Campo etiqueta="¿Para qué día?"><input type="date" className={inputClase} min={hoyLocal(1)} value={fecha} onChange={(e) => setFecha(e.target.value)} /></Campo>}
          {producto.trim().length > 1 && <p className="rounded-xl bg-stone-50 p-3 text-base ring-1 ring-stone-200">Los vecinos leerán: <b>{TIPOS_ANUNCIO[tipo].frase({ producto: producto.trim() })}</b></p>}
          <p className="text-xs text-stone-500">{tipo === 'encargo' ? 'Se quita solo al empezar ese día.' : 'Se quita solo en 3 horas.'}</p>
        </div>
      </Hoja>
    </div>
  )
}
