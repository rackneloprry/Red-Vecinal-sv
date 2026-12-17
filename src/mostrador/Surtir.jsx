/**
 * Surtir: directorio de proveedores aprobados de la zona, ofertas por volumen
 * (resaltando las que coinciden con lo que la tienda anotó en compras en grupo)
 * y solicitudes de visita / cotización con su respuesta en vivo.
 */
import { useMemo, useState } from 'react'
import { Truck, Phone, CalendarDays, Send, Tag, Inbox, Sparkles, X } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, haceCuanto, normalizar, hoyLocal, DIAS_CORTOS } from '../lib/formato.js'
import { CATEGORIAS_PROVEEDOR, ESTADO_SOLICITUD_PROVEEDOR, diasTexto } from '../lib/negocio.js'
import { Boton, Cargando, ErrorCaja, Vacio, Chips, Segmentado, Hoja, Campo, Interruptor, inputClase, cx } from '../components/ui.jsx'

function PedirVisita({ comercio, proveedor, onCerrar, onListo }) {
  const { avisar } = useApp()
  const [tipo, setTipo] = useState(proveedor.mensajeInicial ? 'cotizacion' : 'visita')
  const [mensaje, setMensaje] = useState(proveedor.mensajeInicial ?? '')
  const [enviando, setEnviando] = useState(false)
  const enviar = async () => {
    setEnviando(true)
    try {
      await rpc('pedir_visita_proveedor', { p_proveedor: proveedor.id, p_comercio: comercio.id, p_tipo: tipo, p_mensaje: mensaje })
      avisar(`Le avisamos a ${proveedor.nombre}`); onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={proveedor.nombre}
      pie={<Boton tamano="lg" className="w-full" disabled={mensaje.trim().length < 2} cargando={enviando} onClick={enviar}><Send className="h-5 w-5" /> Enviar solicitud</Boton>}>
      <div className="space-y-3">
        <Segmentado valor={tipo} onChange={setTipo} opciones={[{ id: 'visita', nombre: 'Pedir visita' }, { id: 'cotizacion', nombre: 'Pedir cotización' }]} />
        <Campo etiqueta={tipo === 'visita' ? '¿Qué necesitás que te traiga?' : '¿Qué querés cotizar?'}>
          <textarea className={cx(inputClase, 'min-h-[90px]')} value={mensaje} onChange={(e) => setMensaje(e.target.value)} maxLength={500} autoFocus
            placeholder={tipo === 'visita' ? 'Ej. 10 fardos de agua y 5 de gaseosa 2.5 L. Estoy de 7 am a 6 pm.' : 'Ej. Precio de 20 fardos de agua al mes'} />
        </Campo>
        <p className="text-xs text-stone-500">El proveedor ve el nombre, la dirección y el teléfono de tu negocio para poder llegar o llamarte.</p>
      </div>
    </Hoja>
  )
}

export default function Surtir({ comercio }) {
  const { coloniaPorId, avisar } = useApp()
  const [vista, setVista] = useState('proveedores')
  const [cat, setCat] = useState('todos')
  const [todaZona, setTodaZona] = useState(false)
  const [pedir, setPedir] = useState(null)

  const provs = useConsulta(() => q(supabase.from('proveedores').select('*').eq('estado_aprobacion', 'activo').order('nombre')), [], { tablas: [{ tabla: 'proveedores' }] })
  const ofertas = useConsulta(() => q(supabase.from('ofertas_proveedor').select('*, proveedores(id, nombre, telefono, colonias, estado_aprobacion)').eq('activa', true).order('created_at', { ascending: false })), [],
    { tablas: [{ tabla: 'ofertas_proveedor' }] })
  const sols = useConsulta(() => q(supabase.from('solicitudes_proveedor').select('*, proveedores(nombre, telefono)').eq('comercio_id', comercio.id).order('created_at', { ascending: false }).limit(40)), [comercio.id],
    { tablas: [{ tabla: 'solicitudes_proveedor', filtro: `comercio_id=eq.${comercio.id}` }] })
  const misCompras = useConsulta(() => q(supabase.from('compras_consolidadas').select('insumo').eq('comercio_id', comercio.id).eq('estado', 'pendiente')), [comercio.id])

  const enZona = (cols) => todaZona || cols?.includes(comercio.colonia_id)
  const lista = (provs.data ?? []).filter((p) => enZona(p.colonias) && (cat === 'todos' || p.categoria === cat))
  const cats = [{ id: 'todos', nombre: 'Todos' }, ...Object.entries(CATEGORIAS_PROVEEDOR).filter(([id]) => (provs.data ?? []).some((p) => p.categoria === id)).map(([id, c]) => ({ id, nombre: c.nombre, emoji: c.emoji }))]
  const hoy = hoyLocal()
  const palabras = useMemo(() => (misCompras.data ?? []).flatMap((c) => normalizar(c.insumo).split(/\W+/).filter((w) => w.length > 3)), [misCompras.data])
  const coincide = (o) => palabras.some((w) => normalizar(o.insumo).includes(w))
  const listaOfertas = (ofertas.data ?? []).filter((o) => o.proveedores && enZona(o.proveedores.colonias) && (!o.vigente_hasta || o.vigente_hasta >= hoy))
    .sort((a, b) => Number(coincide(b)) - Number(coincide(a)))
  const abiertas = (sols.data ?? []).filter((s) => ['pendiente', 'aceptada'].includes(s.estado)).length
  const pendienteCon = (pid) => (sols.data ?? []).some((s) => s.proveedor_id === pid && s.estado === 'pendiente')
  const cancelar = async (s) => { try { await rpc('responder_solicitud_proveedor', { p_solicitud: s.id, p_estado: 'cancelada' }); sols.recargar() } catch (e) { avisar(e.message, 'error') } }

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-extrabold text-stone-900">Surtir mi negocio</h1>
        <p className="text-sm text-stone-500">Proveedores aprobados por la Red. Solo los ven los comercios.</p>
      </div>
      <Segmentado className="w-full" valor={vista} onChange={setVista} opciones={[
        { id: 'proveedores', nombre: 'Proveedores', icono: Truck },
        { id: 'ofertas', nombre: 'Ofertas', icono: Tag, cuenta: listaOfertas.filter(coincide).length },
        { id: 'solicitudes', nombre: 'Enviadas', icono: Inbox, cuenta: abiertas },
      ]} />
      {vista !== 'solicitudes' && <Interruptor id="todazona" activo={todaZona} onChange={setTodaZona} etiqueta={`Ver también los que no pasan por ${coloniaPorId[comercio.colonia_id]?.corto ?? 'mi colonia'}`} />}

      {vista === 'proveedores' && (
        <>
          {cats.length > 2 && <Chips opciones={cats} valor={cat} onChange={setCat} />}
          <ErrorCaja error={provs.error} onReintentar={provs.recargar} />
          {provs.cargando && !provs.data ? <Cargando /> : lista.length === 0 ? (
            <Vacio icono={Truck} titulo="Todavía no hay proveedores en tu zona" texto="Si tu distribuidor te visita, decile que se registre en Red Vecinal → Mi cuenta → Soy proveedor." />
          ) : lista.map((p) => {
            const c = CATEGORIAS_PROVEEDOR[p.categoria]
            return (
              <article key={p.id} className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
                <div className="flex gap-3">
                  {p.logo_url ? <img src={p.logo_url} alt="" className="h-12 w-12 rounded-xl object-cover" /> : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-2xl">{c?.emoji}</span>}
                  <div className="min-w-0 flex-1">
                    <p className="font-bold leading-tight text-stone-900">{p.nombre}</p>
                    <p className="text-xs text-stone-500">{c?.nombre}{p.contacto ? ` · ${p.contacto}` : ''}</p>
                    {p.productos && <p className="mt-1 text-sm text-stone-700">{p.productos}</p>}
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-600">
                      <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{diasTexto(p.dias_visita, DIAS_CORTOS)}</span>
                      {p.pedido_minimo && <span>Mínimo: <b>{p.pedido_minimo}</b></span>}
                      {p.condiciones && <span>{p.condiciones}</span>}
                    </div>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <a href={`tel:${p.telefono}`} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white text-sm font-semibold text-stone-700"><Phone className="h-4 w-4" /> Llamar</a>
                  <Boton disabled={pendienteCon(p.id)} onClick={() => setPedir(p)}><Send className="h-4 w-4" /> {pendienteCon(p.id) ? 'Solicitud enviada' : 'Pedir visita'}</Boton>
                </div>
              </article>
            )
          })}
        </>
      )}

      {vista === 'ofertas' && (
        <>
          {palabras.length === 0 && <p className="rounded-2xl bg-stone-50 p-3 text-xs text-stone-600 ring-1 ring-stone-200">Tip: anotá lo que vas a comprar en <b>Números → Reabastecimiento</b> y aquí te resaltamos las ofertas que te sirven.</p>}
          <ErrorCaja error={ofertas.error} onReintentar={ofertas.recargar} />
          {ofertas.cargando && !ofertas.data ? <Cargando /> : listaOfertas.length === 0 ? <Vacio icono={Tag} titulo="Sin ofertas por ahora" texto="Los proveedores publican precios por volumen cuando ven que varias tiendas piden lo mismo." /> : listaOfertas.map((o) => (
            <article key={o.id} className={cx('rounded-2xl bg-white p-4 ring-1', coincide(o) ? 'ring-2 ring-maiz-400' : 'ring-stone-200')}>
              {coincide(o) && <p className="mb-1 flex items-center gap-1 text-[11px] font-bold uppercase text-maiz-700"><Sparkles className="h-3.5 w-3.5" /> Coincide con tu lista de compras</p>}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold first-letter:uppercase">{o.insumo}</p>
                  <p className="text-xs text-stone-500">{o.proveedores.nombre} · pedido mínimo: {o.minimo}{o.vigente_hasta ? ` · hasta ${o.vigente_hasta}` : ''}</p>
                  {o.nota && <p className="mt-1 text-xs text-stone-600">{o.nota}</p>}
                </div>
                <p className="shrink-0 text-right text-xl font-black text-vecinal-800">{usd(o.precio)}<span className="block text-[11px] font-semibold text-stone-500">por {o.unidad}</span></p>
              </div>
              <Boton className="mt-3 w-full" variante="suave" disabled={pendienteCon(o.proveedor_id)}
                onClick={() => setPedir({ ...o.proveedores, mensajeInicial: `Me interesa la oferta de ${o.insumo} a ${usd(o.precio)} por ${o.unidad}. Quiero ___ ${o.unidad}.` })}>
                <Send className="h-4 w-4" /> {pendienteCon(o.proveedor_id) ? 'Solicitud enviada' : 'Me interesa'}
              </Boton>
            </article>
          ))}
        </>
      )}

      {vista === 'solicitudes' && (
        <>
          <ErrorCaja error={sols.error} onReintentar={sols.recargar} />
          {sols.cargando && !sols.data ? <Cargando /> : sols.data?.length === 0 ? <Vacio icono={Inbox} titulo="No has pedido visitas todavía" /> : sols.data.map((s) => (
            <article key={s.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><p className="font-bold">{s.proveedores?.nombre}</p><p className="text-xs text-stone-500">{s.tipo === 'cotizacion' ? 'Cotización' : 'Visita'} · {haceCuanto(s.created_at)}</p></div>
                <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADO_SOLICITUD_PROVEEDOR[s.estado].clase)}>{ESTADO_SOLICITUD_PROVEEDOR[s.estado].texto}</span>
              </div>
              <p className="mt-2 text-sm text-stone-700">“{s.mensaje}”</p>
              {s.respuesta && <p className="mt-2 rounded-xl bg-vecinal-50 p-2.5 text-sm font-semibold text-vecinal-900">Respuesta: {s.respuesta}</p>}
              <div className="mt-2 flex items-center gap-3">
                {s.proveedores?.telefono && <a href={`tel:${s.proveedores.telefono}`} className="inline-flex items-center gap-1 text-sm font-semibold text-vecinal-700"><Phone className="h-4 w-4" />{s.proveedores.telefono}</a>}
                {['pendiente', 'aceptada'].includes(s.estado) && <button type="button" onClick={() => cancelar(s)} className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-stone-500"><X className="h-3.5 w-3.5" /> Cancelar</button>}
              </div>
            </article>
          ))}
        </>
      )}

      {pedir && <PedirVisita comercio={comercio} proveedor={pedir} onCerrar={() => setPedir(null)} onListo={() => { setPedir(null); sols.recargar(); setVista('solicitudes') }} />}
    </div>
  )
}

