/**
 * Pedir como en la tienda: "hola, quiero frijoles, café, arroz y ¿cuánto cuesta un huevo?"
 *   · CajaFrase: cuadro de texto con micrófono.
 *   · QueNecesitas: la caja dentro de cada tienda; arma el pedido con lo que encuentra,
 *     responde precios y ofrece preguntarle a la tienda lo que no aparece.
 *   · PreguntarHoja: "¿Tenés Maseca?" a una tienda o a todas las cercanas (suena en su mostrador).
 *   · MisPreguntas: las respuestas de las tiendas, en vivo.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Mic, MicOff, Send, Search, Check, HelpCircle, MessageCircleQuestion, Plus, Minus, X, ShoppingBag } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { metrosColonias, MAX_METROS_CERCA } from '../lib/negocio.js'
import { supabase, q, mensajeError } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import EscuchandoVoz from '../components/EscuchandoVoz.jsx'
import { useVoz } from '../hooks/useVoz.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { interpretar, buscarEn, paquetesPara } from '../lib/entender.js'
import { usd, haceCuanto, normalizar } from '../lib/formato.js'
import { Boton, EstadoTienda, Hoja, cx, inputClase } from '../components/ui.jsx'

/** Cuadro de texto con micrófono. Al dictar, envía solo. */
export function CajaFrase({ placeholder = '¿Qué necesitás? Ej: frijoles, café y huevos', onEnviar, compacto = false, valor, onCambio, boton = 'Buscar' }) {
  const [interno, setInterno] = useState('')
  const texto = valor ?? interno
  const setTexto = onCambio ?? setInterno
  const voz = useVoz({ onTexto: (t) => { setTexto(t); onEnviar(t) } })
  const enviar = (e) => { e?.preventDefault(); if (texto.trim()) onEnviar(texto.trim()) }
  return (
    <form onSubmit={enviar} className="space-y-1">
      <div className={cx('flex items-center gap-1.5 rounded-xl bg-stone-50 ring-1 ring-stone-200 focus-within:ring-2 focus-within:ring-vecinal-300', compacto ? 'p-1' : 'p-1.5')}>
        <Search className="ml-1.5 h-4 w-4 shrink-0 text-stone-400" />
        <input value={voz.escuchando ? voz.parcial : texto} onChange={(e) => setTexto(e.target.value)} placeholder={voz.escuchando ? 'Te escucho…' : placeholder}
          className="min-w-0 flex-1 bg-transparent py-1.5 text-[15px] text-stone-900 outline-none placeholder:text-stone-400" enterKeyHint="search" />
        {voz.disponible && (
          <button type="button" onClick={voz.escuchando ? voz.parar : voz.empezar} aria-label={voz.escuchando ? 'Dejar de escuchar' : 'Decirlo con la voz'}
            className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', voz.escuchando ? 'animate-pulse bg-comal-500 text-white' : 'bg-white text-vecinal-700 ring-1 ring-stone-200')}>
            {voz.escuchando ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
        )}
        {texto.trim() && !voz.escuchando && (
          <button type="submit" className="flex h-9 shrink-0 items-center gap-1 rounded-lg bg-vecinal-700 px-3 text-xs font-bold text-white">{boton}</button>
        )}
      </div>
      {voz.error && <p className="px-1 text-sm font-semibold text-comal-700">{voz.error}</p>}
      <EscuchandoVoz voz={voz} ejemplo="Por ejemplo: “2 libras de arroz y una coca”" />
    </form>
  )
}

/** Tiendas de comida activas de mi vecindario y colindantes. */
export function useTiendasCercanas(catalogo) {
  const { anillo, coloniaPorId, zona: ubicacion } = useApp()
  return useMemo(() => {
    const mia = coloniaPorId[ubicacion?.colonia_id]
    return (catalogo?.comercios ?? []).filter((c) => {
      if (c.categoria !== 'comida' || c.estado_aprobacion !== 'activo' || !c.owner_id) return false
      const a = anillo(c.colonia_id)
      return a === 'local' || (a === 'inter' && (mia?.vecinas?.includes(c.colonia_id) || (metrosColonias(mia, coloniaPorId[c.colonia_id]) ?? Infinity) <= MAX_METROS_CERCA))
    })
  }, [catalogo, anillo, coloniaPorId, ubicacion?.colonia_id])
}

/** Caja "¿Qué necesitás?" dentro de la tarjeta de una tienda. */
export function QueNecesitas({ comercio, productos, cercanas = [] }) {
  const [frase, setFrase] = useState('')
  const [resultado, setResultado] = useState(null)
  return (
    <div className="mt-3">
      <CajaFrase compacto valor={frase} onCambio={setFrase} onEnviar={(t) => setResultado(interpretar(t, productos))}
        placeholder="Pedí como en la tienda: frijoles, café…" />
      {resultado && <ResultadoFrase comercio={comercio} cercanas={cercanas} resultado={resultado} onCerrar={() => setResultado(null)} onListo={() => { setResultado(null); setFrase('') }} />}
    </div>
  )
}

function ResultadoFrase({ comercio, cercanas, resultado, onCerrar, onListo }) {
  const { agregarVarios, avisar } = useApp()
  // Por cada cosa pedida: producto elegido, cantidad y si va al pedido
  const [lineas, setLineas] = useState(() => resultado.map((r) => ({
    ...r, elegido: r.opciones[0] ?? null, cant: r.opciones[0] ? paquetesPara(r.opciones[0], r.cantidad ?? 1) : 1,
    marcado: Boolean(r.opciones[0]) && r.opciones[0].stock !== 0 && !r.pregunta,
  })))
  const [preguntar, setPreguntar] = useState(null)
  const [otro, setOtro] = useState(null)

  const cambiar = (i, cambios) => setLineas((l) => l.map((x, j) => (j === i ? { ...x, ...cambios } : x)))
  const elegidas = lineas.filter((l) => l.marcado && l.elegido)
  const total = elegidas.reduce((s, l) => s + l.elegido.precio * l.cant, 0)
  const faltan = lineas.filter((l) => !l.elegido).map((l) => l.texto)

  const agregarTodo = (reemplazar = false) => {
    const ok = agregarVarios(comercio, elegidas.map((l) => ({ producto: l.elegido, cantidad: l.cant })), { reemplazar })
    if (!ok) { setOtro(true); return }
    avisar(`Agregado al pedido: ${elegidas.length} producto${elegidas.length === 1 ? '' : 's'}`)
    onListo()
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`En ${comercio.nombre}`}
      pie={elegidas.length > 0 && (
        <Boton tamano="lg" className="w-full" onClick={() => agregarTodo()}><ShoppingBag className="h-5 w-5" /> Agregar {elegidas.length} al pedido · {usd(total)}</Boton>
      )}>
      <div className="space-y-3">
        {lineas.length === 0 && <p className="text-sm text-stone-600">No entendí qué buscás. Probá escribir solo los productos, separados con comas.</p>}
        {lineas.map((l, i) => (
          <div key={i} className={cx('rounded-2xl p-3 ring-1', l.elegido ? 'bg-white ring-stone-200' : 'bg-amber-50 ring-amber-200')}>
            <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">{l.pregunta ? '¿Cuánto cuesta…?' : 'Pediste'} “{l.texto}”</p>
            {l.elegido ? (
              <>
                <div className="mt-1.5 flex items-center gap-2">
                  <button type="button" onClick={() => cambiar(i, { marcado: !l.marcado })} aria-label={l.marcado ? 'Quitar del pedido' : 'Agregar al pedido'}
                    className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1', l.marcado ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-transparent ring-stone-300')}>
                    <Check className="h-4 w-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold leading-tight text-stone-900">{l.elegido.nombre}</p>
                    <p className="text-xs text-stone-500">{l.pregunta ? <>Cuesta <b className="text-stone-900">{usd(l.elegido.precio)}</b></> : usd(l.elegido.precio)}
                      {l.elegido.stock === 0 && <span className="ml-1 font-semibold text-comal-700">· Agotado</span>}</p>
                  </div>
                  {l.marcado && (
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => cambiar(i, { cant: Math.max(1, l.cant - 1) })} className="flex h-8 w-8 items-center justify-center rounded-full bg-stone-100" aria-label="Menos"><Minus className="h-4 w-4" /></button>
                      <span className="w-6 text-center text-sm font-bold">{l.cant}</span>
                      <button type="button" onClick={() => cambiar(i, { cant: l.elegido.stock != null ? Math.min(l.elegido.stock, l.cant + 1) : l.cant + 1 })} className="flex h-8 w-8 items-center justify-center rounded-full bg-stone-100" aria-label="Más"><Plus className="h-4 w-4" /></button>
                    </div>
                  )}
                </div>
                {l.pregunta && !l.marcado && <button type="button" onClick={() => cambiar(i, { marcado: true })} className="mt-2 text-xs font-bold text-vecinal-700">+ Agregarlo al pedido</button>}
                {l.opciones.length > 1 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {l.opciones.slice(0, 4).map((p) => (
                      <button key={p.id} type="button" onClick={() => cambiar(i, { elegido: p, cant: paquetesPara(p, l.cantidad ?? 1) })}
                        className={cx('rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1', p.id === l.elegido.id ? 'bg-vecinal-50 text-vecinal-800 ring-vecinal-300' : 'bg-white text-stone-600 ring-stone-200')}>
                        {p.nombre} · {usd(p.precio)}
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="mt-1 text-sm text-amber-900">No aparece en su lista. Puede que lo tengan y no lo hayan publicado.</p>
            )}
          </div>
        ))}
        {faltan.length > 0 && (
          <Boton variante="contorno" className="w-full" onClick={() => setPreguntar(`¿Tenés ${faltan.join(', ')}?`)}>
            <MessageCircleQuestion className="h-5 w-5" /> Preguntarle a la tienda por {faltan.length === 1 ? `“${faltan[0]}”` : `${faltan.length} cosas`}
          </Boton>
        )}
      </div>
      {preguntar && <PreguntarHoja textoInicial={preguntar} soloComercio={comercio} cercanas={cercanas} onCerrar={() => setPreguntar(null)} onEnviada={() => setPreguntar(null)} />}
      <Hoja abierta={Boolean(otro)} onCerrar={() => setOtro(null)} titulo="¿Empezar otro pedido?"
        pie={<div className="grid grid-cols-2 gap-2"><Boton variante="contorno" onClick={() => setOtro(null)}>Mantener</Boton><Boton onClick={() => { setOtro(null); agregarTodo(true) }}>Vaciar y agregar</Boton></div>}>
        <p className="text-sm text-stone-600">Cada pedido va a un solo comercio. ¿Vaciamos tu carrito para pedirle a <b>{comercio.nombre}</b>?</p>
      </Hoja>
    </Hoja>
  )
}

const MAX_TIENDAS = 15 // por pregunta, igual que en la base

/** Hoja para preguntar: a todas las cercanas de una vez, o a las que el vecino elija (también de más lejos). */
export function PreguntarHoja({ textoInicial = '', soloComercio = null, cercanas = [], catalogo = null, onCerrar, onEnviada }) {
  const { zona: ubicacion, avisar, compararNegocios, coloniaPorId } = useApp()
  const [texto, setTexto] = useState(textoInicial)
  const [elegir, setElegir] = useState(Boolean(soloComercio))
  const [marcadas, setMarcadas] = useState(() => new Set(soloComercio ? [soloComercio.id] : []))
  const [filtro, setFiltro] = useState('')
  const [enviando, setEnviando] = useState(false)
  // Cada tienda decide si recibe preguntas (migración 049)
  const { cerca, lejos } = useMemo(() => {
    const recibe = (c) => c.recibe_preguntas !== false
    const ids = new Set(cercanas.map((c) => c.id))
    const orden = (a, b) => (b.id === soloComercio?.id) - (a.id === soloComercio?.id) || compararNegocios(a, b)
    const otras = (catalogo?.comercios ?? []).filter((c) => c.categoria === 'comida' && c.estado_aprobacion === 'activo' && c.owner_id && !ids.has(c.id))
    if (soloComercio && !ids.has(soloComercio.id) && !otras.some((c) => c.id === soloComercio.id)) otras.push(soloComercio)
    return { cerca: cercanas.filter(recibe).sort(orden), lejos: otras.filter(recibe).sort(orden) }
  }, [cercanas, catalogo, soloComercio, compararNegocios])
  const destinos = elegir ? [...cerca, ...lejos].filter((c) => marcadas.has(c.id)) : cerca.slice(0, MAX_TIENDAS)
  const lleno = marcadas.size >= MAX_TIENDAS
  const marcar = (id) => setMarcadas((m) => { const n = new Set(m); if (!n.delete(id)) n.add(id); return n })
  const grupos = [['Cerca de vos', cerca], ['Más lejos', lejos]].map(([t, l]) => [t, l.filter((c) => normalizar(c.nombre).includes(normalizar(filtro.trim())))]).filter(([, l]) => l.length)
  const voz = useVoz({ onTexto: (t) => setTexto(t) })

  const enviar = async () => {
    setEnviando(true)
    try {
      await q(supabase.rpc('preguntar_tiendas', { p_texto: texto.trim(), p_comercios: destinos.map((c) => c.id), p_colonia: ubicacion.colonia_id, p_nombre: ubicacion.nombre || null }))
      avisar(destinos.length === 1 ? `Le preguntamos a ${destinos[0].nombre}. Te avisamos cuando responda.` : `Les preguntamos a ${destinos.length} tiendas. Te avisamos cuando respondan.`)
      onEnviada?.()
    } catch (e) { avisar(mensajeError(e), 'error') } finally { setEnviando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Preguntar a las tiendas"
      pie={<Boton tamano="lg" className="w-full" disabled={texto.trim().length < 2 || !destinos.length} cargando={enviando} onClick={enviar}><Send className="h-5 w-5" /> {!destinos.length && elegir ? 'Elegí una tienda' : `Preguntar a ${destinos.length === 1 ? destinos[0].nombre : `${destinos.length} tiendas`}`}</Boton>}>
      <div className="space-y-3">
        <p className="text-sm text-stone-600">La pregunta <b>suena en el mostrador</b> de la tienda y te responden “sí, a tanto” o “no hay”.</p>
        <div className="relative">
          <textarea className={cx(inputClase, 'min-h-[84px] pr-12')} maxLength={200} value={voz.escuchando ? voz.parcial : texto} onChange={(e) => setTexto(e.target.value)} placeholder="¿Tenés Maseca?" />
          {voz.disponible && (
            <button type="button" onClick={voz.escuchando ? voz.parar : voz.empezar} aria-label="Decirlo con la voz"
              className={cx('absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-lg', voz.escuchando ? 'animate-pulse bg-comal-500 text-white' : 'bg-stone-100 text-vecinal-700')}>
              {voz.escuchando ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
          )}
        </div>
        {voz.error && <p className="text-sm font-semibold text-comal-700">{voz.error}</p>}
        <EscuchandoVoz voz={voz} ejemplo="Por ejemplo: “¿Tenés Maseca?”" />
        {cerca.length + lejos.length === 0 ? <p className="text-base text-stone-600">Por ahora ninguna tienda recibe preguntas.</p> : (
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="A quién preguntar">
            {[[false, cerca.length === 1 ? 'A la tienda cercana' : `A las ${Math.min(cerca.length, MAX_TIENDAS)} cercanas`], [true, 'Elegir tiendas']].map(([v, t]) => (
              <button key={t} type="button" disabled={!v && !cerca.length} aria-pressed={elegir === v} onClick={() => setElegir(v)} className={cx('min-h-[48px] rounded-xl px-3 text-base font-bold ring-1 disabled:opacity-50', elegir === v ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-stone-700 ring-stone-300')}>{t}</button>
            ))}
          </div>
        )}
        {elegir && (
          <div className="space-y-3">
            {lleno && <p className="text-base font-bold text-stone-700">Podés elegir hasta {MAX_TIENDAS} tiendas.</p>}
            {cerca.length + lejos.length > 8 && <input className={inputClase} value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar tienda" aria-label="Buscar tienda" />}
            {grupos.map(([t, l]) => (
              <div key={t}>
                <p className="mb-1 text-sm font-bold text-stone-500">{t}</p>
                <ul className="divide-y divide-stone-100">{l.map((c) => (
                  <li key={c.id}><label className="flex min-h-[52px] cursor-pointer items-center gap-3">
                    <input type="checkbox" className="h-6 w-6 shrink-0 accent-vecinal-700" checked={marcadas.has(c.id)} disabled={lleno && !marcadas.has(c.id)} onChange={() => marcar(c.id)} />
                    <span className="min-w-0 flex-1"><span className="block truncate text-base font-bold text-stone-900">{c.nombre}</span>{t === 'Más lejos' && <span className="block truncate text-sm text-stone-500">{coloniaPorId[c.colonia_id]?.corto ?? coloniaPorId[c.colonia_id]?.nombre}</span>}</span>
                    <EstadoTienda comercio={c} />
                  </label></li>
                ))}</ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </Hoja>
  )
}

/** Mis preguntas recientes con las respuestas en vivo. Solo aparece si hay alguna. */
export function MisPreguntas({ catalogo, abrirCarrito }) {
  const { sesion, agregarVarios, avisar } = useApp()
  const uid = sesion?.user?.id
  const datos = useConsulta(async () => {
    if (!uid) return []
    const preguntas = await q(supabase.from('preguntas_tienda').select('id, texto, comercios, created_at, expira_at').eq('cliente_id', uid)
      .gt('created_at', new Date(Date.now() - 24 * 3600e3).toISOString()).order('created_at', { ascending: false }).limit(5))
    if (!preguntas.length) return []
    const resp = await q(supabase.from('respuestas_pregunta').select('*').in('pregunta_id', preguntas.map((p) => p.id)))
    return preguntas.map((p) => ({ ...p, respuestas: resp.filter((r) => r.pregunta_id === p.id) }))
  }, [uid], { tablas: uid ? [{ tabla: 'preguntas_tienda', filtro: `cliente_id=eq.${uid}` }, { tabla: 'respuestas_pregunta' }] : [] })

  // Las que el vecino cierra con la X quedan ocultas también al refrescar (se guardan en el teléfono)
  const [ocultas, setOcultas] = useState(() => new Set(leerPref('preguntas:ocultas', [])))
  const ocultar = (id) => setOcultas((s) => {
    const n = new Set(s).add(id)
    guardarPref('preguntas:ocultas', [...n].slice(-100))
    return n
  })
  const [otroCarrito, setOtroCarrito] = useState(null)
  const lista = (datos.data ?? []).filter((p) => !ocultas.has(p.id))
  if (!lista.length) return null
  const nombre = (id) => catalogo?.comercios.find((c) => c.id === id)

  const pedir = async (comercio, productoId, reemplazar = false) => {
    // Puede que el catálogo todavía no tenga el producto recién agregado: se busca directo
    let producto = catalogo?.porComercio[comercio.id]?.find((p) => p.id === productoId)
    if (!producto) {
      const { data } = await supabase.from('productos_servicios').select('*').eq('id', productoId).maybeSingle()
      producto = data
    }
    if (!producto || producto.activo === false) { avisar('Ese producto ya no está disponible en la tienda', 'error'); return }
    if (!agregarVarios(comercio, [{ producto, cantidad: 1 }], { reemplazar })) { setOtroCarrito({ comercio, productoId }); return }
    avisar(`Agregado: ${producto.nombre}. Revisá y confirmá tu pedido.`)
    abrirCarrito?.()
  }

  return (
    <div className="space-y-2 rounded-2xl bg-sky-50 p-3 ring-1 ring-sky-200">
      <p className="flex items-center gap-1.5 text-sm font-bold text-sky-900"><MessageCircleQuestion className="h-4 w-4" /> Tus preguntas a las tiendas</p>
      {lista.map((p) => {
        const si = p.respuestas.filter((r) => r.tiene)
        const vencida = new Date(p.expira_at) < new Date()
        return (
          <div key={p.id} className="rounded-xl bg-white p-3 text-sm ring-1 ring-sky-100">
            <div className="flex items-start gap-2">
              <p className="flex-1 font-semibold text-stone-900">“{p.texto}”</p>
              <button type="button" onClick={() => ocultar(p.id)} className="text-stone-400" aria-label="Ocultar"><X className="h-4 w-4" /></button>
            </div>
            <p className="text-[11px] text-stone-500">{haceCuanto(p.created_at)} · {p.respuestas.length} de {p.comercios.length} respondieron</p>
            {si.map((r) => {
              const c = nombre(r.comercio_id)
              return (
                <div key={r.comercio_id} className="mt-2 flex items-center gap-2 rounded-lg bg-vecinal-50 px-2.5 py-2">
                  <Check className="h-4 w-4 shrink-0 text-vecinal-700" />
                  <p className="min-w-0 flex-1 text-[13px]"><b>{c?.nombre ?? 'Una tienda'}</b>: sí tiene{r.precio != null && <> · <b>{usd(r.precio)}</b></>}{r.nota && <span className="text-stone-500"> · {r.nota}</span>}</p>
                  {c && r.producto_id && <button type="button" onClick={() => pedir(c, r.producto_id)} className="rounded-lg bg-vecinal-700 px-2.5 py-1 text-xs font-bold text-white">Pedir</button>}
                </div>
              )
            })}
            {p.respuestas.filter((r) => !r.tiene).length > 0 && (
              <p className="mt-1.5 text-xs text-stone-500">No tienen: {p.respuestas.filter((r) => !r.tiene).map((r) => nombre(r.comercio_id)?.nombre ?? 'una tienda').join(', ')}</p>
            )}
            {!p.respuestas.length && <p className="mt-1.5 flex items-center gap-1 text-xs text-stone-500"><HelpCircle className="h-3.5 w-3.5" /> {vencida ? 'Nadie respondió a tiempo.' : 'Esperando respuesta…'}</p>}
          </div>
        )
      })}
      <Hoja abierta={Boolean(otroCarrito)} onCerrar={() => setOtroCarrito(null)} titulo="¿Empezar otro pedido?"
        pie={<div className="grid grid-cols-2 gap-2"><Boton variante="contorno" onClick={() => setOtroCarrito(null)}>Mantener</Boton>
          <Boton onClick={() => { const o = otroCarrito; setOtroCarrito(null); pedir(o.comercio, o.productoId, true) }}>Vaciar y pedir</Boton></div>}>
        <p className="text-sm text-stone-600">Tu carrito tiene productos de otra tienda y cada pedido va a un solo negocio. ¿Lo vaciamos para pedirle a <b>{otroCarrito?.comercio.nombre}</b>?</p>
      </Hoja>
    </div>
  )
}

/** Aviso en pantalla cuando una tienda responde (mientras la app está abierta). */
export function useAvisoRespuestas(catalogo) {
  const { sesion, avisar } = useApp()
  const uid = sesion?.user?.id
  const cat = useRef(catalogo)
  cat.current = catalogo
  useEffect(() => {
    if (!uid) return undefined
    const canal = supabase.channel(`respuestas-${uid}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'respuestas_pregunta' }, ({ new: r }) => {
        const c = cat.current?.comercios.find((x) => x.id === r.comercio_id)
        avisar(r.tiene ? `${c?.nombre ?? 'Una tienda'} respondió: sí tiene${r.precio != null ? ` (${usd(r.precio)})` : ''}` : `${c?.nombre ?? 'Una tienda'} respondió: no tiene`)
        navigator.vibrate?.(150)
      })
      // Otra tienda puede hacer un pedido que me cancelaron
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ofertas_traspaso' }, ({ new: o }) => {
        if (o.estado !== 'acepta') return
        const c = cat.current?.comercios.find((x) => x.id === o.comercio_id)
        avisar(`${c?.nombre ?? 'Otra tienda'} puede hacer tu pedido por ${usd(o.total)}. Elegila en Mis pedidos.`)
        navigator.vibrate?.([150, 80, 150])
      })
      // La tienda cambió mi pedido
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pedidos', filter: `cliente_id=eq.${uid}` }, ({ new: p }) => {
        if (p.ultimo_cambio?.startsWith('El negocio cambió tu pedido') && p.modificado_at && Date.now() - new Date(p.modificado_at).getTime() < 15000) {
          avisar(p.ultimo_cambio)
          navigator.vibrate?.(150)
        }
      })
      .subscribe()
    return () => { supabase.removeChannel(canal) }
  }, [uid, avisar])
}

/** Resultado del buscador de arriba: el producto en cada tienda cercana. */
export function ProductosEncontrados({ busqueda, catalogo, tiendas, onPreguntar, onAgregar }) {
  const { infoNegocio } = useApp()
  // Si lo tiene una tienda favorita o donde ya compra, sale primero; después el más barato
  const encontrados = useMemo(() => {
    const mio = (c) => { const i = infoNegocio(c); return i.favorito ? 0 : i.veces > 0 ? 1 : 2 }
    return tiendas
      .map((c) => ({ comercio: c, p: buscarEn(busqueda, catalogo.porComercio[c.id] ?? [], 0.75)[0] }))
      .filter((x) => x.p)
      .sort((a, b) => mio(a.comercio) - mio(b.comercio) || Number(a.p.precio) - Number(b.p.precio))
      .slice(0, 6)
  }, [busqueda, catalogo, tiendas, infoNegocio])
  const buscaUnaTienda = tiendas.some((c) => normalizar(c.nombre).includes(normalizar(busqueda.trim())))
  if (!encontrados.length && buscaUnaTienda) return null
  return (
    <div className="rounded-2xl bg-white p-3 shadow-card ring-1 ring-stone-200">
      <p className="text-xs font-bold uppercase tracking-wide text-stone-500">“{busqueda.trim()}” en tiendas cercanas</p>
      {encontrados.length ? (
        <ul className="mt-1 divide-y divide-stone-100">
          {encontrados.map(({ comercio, p }) => (
            <li key={comercio.id} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-tight text-stone-900">{p.nombre}</p>
                <p className="truncate text-xs text-stone-500">{comercio.nombre}</p>
              </div>
              <span className="text-sm font-bold">{usd(p.precio)}</span>
              {onAgregar && <button type="button" onClick={() => onAgregar(comercio, p)} className="flex h-9 w-9 items-center justify-center rounded-full bg-vecinal-700 text-white" aria-label={`Agregar ${p.nombre}`}><Plus className="h-4 w-4" /></button>}
            </li>
          ))}
        </ul>
      ) : <p className="mt-1 text-sm text-stone-600">Ninguna tienda cercana lo tiene publicado. Puede que lo tengan y no lo hayan subido.</p>}
      {tiendas.length > 0 && (
        <button type="button" onClick={onPreguntar} className="mt-3 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-3 text-base font-bold text-vecinal-700 ring-1 ring-vecinal-400">
          <MessageCircleQuestion className="h-5 w-5" /> Preguntar a las tiendas cercanas
        </button>
      )}
    </div>
  )
}
