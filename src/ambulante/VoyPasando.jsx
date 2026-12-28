/** El ambulante dice qué lleva, cuánto y por dónde pasa; ve lo apartado por zona (migración 036). */
import { useState } from 'react'
import { ArrowRight, MapPin, Plus, Truck } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { avisarPush } from '../lib/push.js'
import { sonarTimbre } from '../lib/alertas.js'
import { usd } from '../lib/formato.js'
import { Boton, Campo, Confirmar, ErrorCaja, Hoja, inputClase, cx } from '../components/ui.jsx'

export default function VoyPasando({ ruta, onCambio }) {
  const { coloniaPorId, avisar } = useApp()
  const ahora = useReloj(60000)
  const [nuevo, setNuevo] = useState(false)
  const [preguntar, setPreguntar] = useState(null) // 'fin' | id de zona
  const [ocupado, setOcupado] = useState(false)
  const an = useConsulta(() => q(supabase.from('anuncios').select('*').eq('ruta_id', ruta.id).eq('estado', 'activo').order('created_at')), [ruta.id], { tablas: [{ tabla: 'anuncios', filtro: `ruta_id=eq.${ruta.id}` }] })
  const ap = useConsulta(() => q(supabase.from('apartados').select('*').eq('ruta_id', ruta.id).eq('estado', 'apartado').order('created_at')), [ruta.id],
    { tablas: [{ tabla: 'apartados', filtro: `ruta_id=eq.${ruta.id}` }], onCambio: (p) => { if (p.eventType === 'INSERT') sonarTimbre(1) } })
  const llevo = an.data ?? [], apartados = ap.data ?? []
  const corto = (z) => coloniaPorId[z]?.corto ?? 'Zona'
  const hacer = async (fn) => { setOcupado(true); try { await fn(); an.recargar(); ap.recargar(); onCambio() } catch (e) { avisar(e.message, 'error') } finally { setOcupado(false) } }
  const mover = (z) => hacer(async () => { await rpc('mover_ruta', { p_ruta: ruta.id, p_zona: z }); llevo.forEach((a) => avisarPush('anuncio', a.id)) })
  const noLlego = (z) => { setPreguntar(null); hacer(async () => { const ids = await rpc('no_llego', { p_ruta: ruta.id, p_zona: z }); ids.forEach((id) => avisarPush('apartado', id)) }) }

  if (!llevo.length) {
    return (
      <>
        <ErrorCaja error={an.error} onReintentar={an.recargar} />
        <button type="button" onClick={() => setNuevo(true)} className="flex min-h-[72px] w-full items-center justify-center gap-3 rounded-2xl bg-comal-500 text-xl font-black text-white active:scale-[.99]"><Truck className="h-7 w-7" /> Voy pasando</button>
        {nuevo && <Llevo ruta={ruta} onCerrar={() => setNuevo(false)} onListo={() => { setNuevo(false); an.recargar(); onCambio() }} />}
      </>
    )
  }
  const { zonas, zona } = llevo[0]
  const i = zonas.indexOf(zona), siguiente = zonas[i + 1]
  const vencido = llevo.some((a) => new Date(a.termina_at) <= ahora)
  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-vecinal-700 p-4 text-white">
        <p className="text-sm font-semibold text-vecinal-100">Ahora estás en</p>
        <p className="flex items-center gap-2 text-2xl font-black"><MapPin className="h-6 w-6" /> {corto(zona)}</p>
        {vencido && <button type="button" onClick={() => mover(zona)} className="mt-3 min-h-[52px] w-full rounded-xl bg-amber-400 px-3 font-black text-stone-900">Pasó 1 hora y ya no te ven. Seguir aquí</button>}
        {siguiente && <button type="button" disabled={ocupado} onClick={() => mover(siguiente)} className="mt-3 flex min-h-[60px] w-full items-center justify-center gap-2 rounded-xl bg-white text-lg font-black text-vecinal-800">Ya estoy en {corto(siguiente)} <ArrowRight className="h-5 w-5" /></button>}
      </div>
      {llevo.map((a) => {
        const apart = apartados.filter((x) => x.anuncio_id === a.id).reduce((s, x) => s + x.cantidad, 0)
        return (
          <article key={a.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
            <p className="text-lg font-black text-stone-900">{a.producto}{a.precio != null && ` · ${usd(a.precio)}`}</p>
            <p className="text-base text-stone-700"><b className="text-2xl text-stone-900">{a.cantidad}</b> para vender · <b>{apart}</b> apartados</p>
            <p className="mt-2 text-xs font-semibold text-stone-500">Vendí en la calle:</p>
            <div className="mt-1 grid grid-cols-4 gap-2">
              {[-1, -5].map((n) => <button key={n} type="button" disabled={a.cantidad === 0} onClick={() => hacer(() => rpc('ajustar_anuncio', { p_id: a.id, p_delta: n }))} className="min-h-[60px] rounded-xl bg-vecinal-700 text-xl font-black text-white disabled:opacity-30">{n}</button>)}
              {[1, 10].map((n) => <button key={n} type="button" onClick={() => hacer(() => rpc('ajustar_anuncio', { p_id: a.id, p_delta: n }))} className="min-h-[60px] rounded-xl bg-stone-100 text-lg font-bold text-stone-700">+{n}</button>)}
            </div>
          </article>
        )
      })}
      {llevo.length < 6 && <Boton variante="contorno" className="w-full" onClick={() => setNuevo(true)}><Plus className="h-4 w-4" /> Agregar otra cosa que llevo</Boton>}
      {zonas.map((z, k) => {
        const l = apartados.filter((x) => x.colonia_id === z)
        if (!l.length && k <= i) return null
        return (
          <section key={z} className={cx('rounded-2xl bg-white p-4 ring-1', z === zona ? 'ring-2 ring-vecinal-500' : 'ring-stone-200')}>
            <p className="font-black text-stone-900">{corto(z)} <span className="font-normal text-stone-500">· {l.length ? `${l.length} ${l.length === 1 ? 'persona te espera' : 'personas te esperan'}` : 'nadie ha apartado'}</span></p>
            {l.map((x) => (
              <div key={x.id} className="mt-3 border-t border-stone-100 pt-3">
                <p className="text-base"><b>{x.cantidad} {x.producto}</b>{x.precio != null && ` · cobrás ${usd(x.precio * x.cantidad)}`}</p>
                <p className="text-sm text-stone-600">{x.cliente_nombre || 'Vecino/a'}{x.pasaje !== 'Ubicación marcada en el mapa' && ` · ${x.pasaje}`}{x.casa && `, casa ${x.casa}`}{x.referencia && ` · ${x.referencia}`}</p>
                <div className="mt-2 flex gap-2"><Boton className="flex-1" onClick={() => hacer(() => rpc('resolver_apartado', { p_id: x.id, p_estado: 'entregado' }))}>Entregado</Boton>{z === zona && <Boton variante="contorno" onClick={() => hacer(() => rpc('resolver_apartado', { p_id: x.id, p_estado: 'no_salio' }))}>No salió</Boton>}</div>
              </div>
            ))}
            {k > i && <button type="button" onClick={() => setPreguntar(z)} className="mt-3 min-h-[44px] text-sm font-bold text-red-700 underline">Hoy no llego aquí</button>}
          </section>
        )
      })}
      <Boton variante="oscuro" tamano="lg" className="w-full" onClick={() => setPreguntar('fin')}>Terminé por hoy</Boton>
      <Confirmar abierta={Boolean(preguntar)} titulo={preguntar === 'fin' ? '¿Terminar por hoy?' : `¿No vas a llegar a ${corto(preguntar)}?`}
        texto={(preguntar === 'fin' ? apartados.length : apartados.filter((x) => x.colonia_id === preguntar).length) > 0 ? 'Les avisamos a quienes te apartaron para que no esperen.' : 'Los vecinos ya no te verán ahí.'}
        textoOk="Sí" onOk={() => noLlego(preguntar === 'fin' ? null : preguntar)} onCancelar={() => setPreguntar(null)} />
      {nuevo && <Llevo ruta={ruta} zonas={zonas} onCerrar={() => setNuevo(false)} onListo={() => { setNuevo(false); an.recargar() }} />}
    </div>
  )
}

function Llevo({ ruta, zonas: fijas, onCerrar, onListo }) {
  const { coloniaPorId, avisar } = useApp()
  const [f, setF] = useState({ producto: '', cantidad: '', precio: '', max_persona: 5 })
  const [zonas, setZonas] = useState(fijas ?? (ruta.colonias.length === 1 ? ruta.colonias : []))
  const [enviando, setEnviando] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const publicar = async () => {
    setEnviando(true)
    try {
      const a = await rpc('publicar_anuncio', { p: { ruta_id: ruta.id, producto: f.producto.trim(), cantidad: parseInt(f.cantidad, 10), precio: f.precio.replace(',', '.') || null, max_persona: parseInt(f.max_persona, 10) || 5, zonas } })
      avisarPush('anuncio', a.id); avisar('Listo: los vecinos ya te ven'); onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="¿Qué llevás hoy?" pie={<Boton tamano="lg" className="w-full" cargando={enviando} disabled={f.producto.trim().length < 2 || !(parseInt(f.cantidad, 10) > 0) || !zonas.length} onClick={publicar}>Salir a vender</Boton>}>
      <div className="space-y-4">
        <Campo etiqueta="Producto"><input className={cx(inputClase, 'text-lg')} value={f.producto} onChange={set('producto')} maxLength={80} placeholder="Ej. tamales de elote" /></Campo>
        <div className="grid grid-cols-3 gap-2">
          <Campo etiqueta="¿Cuántos?"><input className={cx(inputClase, 'text-lg')} inputMode="numeric" value={f.cantidad} onChange={set('cantidad')} placeholder="40" /></Campo>
          <Campo etiqueta="Precio $"><input className={cx(inputClase, 'text-lg')} inputMode="decimal" value={f.precio} onChange={set('precio')} placeholder="0.50" /></Campo>
          <Campo etiqueta="Máx. c/u"><input className={cx(inputClase, 'text-lg')} inputMode="numeric" value={f.max_persona} onChange={set('max_persona')} /></Campo>
        </div>
        {!fijas && ruta.colonias.length > 1 && (
          <div><p className="mb-2 text-sm font-semibold text-stone-700">Tocá las zonas en el orden en que vas a pasar</p>
            <div className="space-y-2">{ruta.colonias.map((c) => { const n = zonas.indexOf(c); return (
              <button key={c} type="button" onClick={() => setZonas(n >= 0 ? zonas.filter((x) => x !== c) : [...zonas, c])} className={cx('flex min-h-[52px] w-full items-center gap-3 rounded-xl border-2 px-3 text-left font-bold', n >= 0 ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200 bg-white')}>
                <span className={cx('flex h-8 w-8 items-center justify-center rounded-full', n >= 0 ? 'bg-vecinal-700 text-white' : 'bg-stone-100 text-stone-400')}>{n >= 0 ? n + 1 : '–'}</span>{coloniaPorId[c]?.nombre ?? c}
              </button>) })}</div></div>
        )}
      </div>
    </Hoja>
  )
}
