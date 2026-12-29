/**
 * Buscador del inicio: mientras se escribe salen productos que hay cerca; al tocarlos quedan en la barra
 * (con ✕) y se puede sumar otro. Después se buscan todos juntos, se piden, o se guardan como lista
 * ("Cena", "Pupusas") para repetirlos otro día. Las listas son las mismas de "Mis listas".
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ListChecks, ListPlus, MessageCircleQuestion, Minus, Plus, Search, ShoppingBag, Store, X } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, mensajeError } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { comoPregunta, comparar, esPregunta, juntar, productosCerca, sugerir } from '../lib/compras.js'
import { ordenarParaAhora, renglonesDeFrase } from '../lib/entender.js'
import { normalizar, usd } from '../lib/formato.js'
import { Boton, EstadoTienda, Hoja, Vacio, cx, inputClase } from '../components/ui.jsx'
import { PreguntarHoja, useTiendasCercanas } from './Pedir.jsx'

function useListas(activo) {
  const { sesion } = useApp()
  const uid = sesion?.user?.id
  return useConsulta(() => q(supabase.from('listas_compra').select('id, nombre, items').eq('owner_id', uid).order('updated_at', { ascending: false })), [uid], { activo: Boolean(uid && activo) })
}
const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1)
const cuantos = (n) => `${n} ${n === 1 ? 'producto' : 'productos'}`

/** La barra blanca con lo elegido, el texto y las sugerencias debajo. children: el micrófono. */
export function BarraVarios({ campo, texto, onTexto, elegidos, onElegidos, onBuscar, buscado, abierto, setAbierto, catalogo, ranking, onNegocio, children }) {
  const caja = useRef(null)
  const cercanas = useTiendasCercanas(catalogo)
  const listas = useListas(abierto)
  const productos = useMemo(() => (catalogo ? productosCerca(cercanas, catalogo.porComercio) : []), [cercanas, catalogo])
  const sin = useMemo(() => { const ya = new Set(elegidos.map((e) => normalizar(e.texto))); return productos.filter((p) => !ya.has(p.clave)) }, [productos, elegidos])
  const t = texto.trim()
  // Sin escribir nada: lo que pide siempre o lo típico de esta hora
  const opciones = useMemo(() => {
    if (t) return sugerir(t, sin)
    const uno = ordenarParaAhora(sin.map((p) => ({ id: p.ids[0], nombre: p.texto, stock: null, p })), { mios: ranking?.mios ?? {}, red: ranking?.red ?? {} })
    return uno.slice(0, 6).map((x) => x.p.p)
  }, [t, sin, ranking])
  const negocios = useMemo(() => {
    const n = normalizar(t)
    return n.length < 2 ? [] : (catalogo?.comercios ?? []).filter((c) => c.estado_aprobacion === 'activo' && normalizar(c.nombre).split(/\s+/).some((w) => w.startsWith(n))).slice(0, 3)
  }, [t, catalogo])
  const misListas = (listas.data ?? []).filter((l) => l.items.length && (!t || normalizar(l.nombre).startsWith(normalizar(t)))).slice(0, 4)
  const [preguntar, setPreguntar] = useState(null)
  // "Alguien tiene pollo?" → se puede preguntar tal cual, o agregar solo "pollo"
  const pregunta = esPregunta(t)
  const nuevos = t ? renglonesDeFrase(t.replace(/[¿?]/g, ' ')) : []
  const agregable = pregunta ? (!/^(alguien|quien|quienes|tienen|tenes|tiene|tendran|tendra|venden|vende|hay|habra)\s/.test(normalizar(t.replace(/[¿?]/g, '').trim())) ? '' : nuevos.map((x) => x.texto).join(', ')) : t
  const exacto = opciones.some((o) => o.clave === normalizar(agregable))

  useEffect(() => {
    if (!abierto) return undefined
    const fuera = (e) => { if (!caja.current?.contains(e.target)) setAbierto(false) }
    document.addEventListener('pointerdown', fuera)
    return () => document.removeEventListener('pointerdown', fuera)
  }, [abierto, setAbierto])
  const abrir = () => { setAbierto(true); caja.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }
  const sumar = (nuevos) => { onElegidos(juntar(elegidos, nuevos.map((n) => ({ ...n, texto: mayuscula(n.texto) })))); onTexto(''); campo.current?.focus({ preventScroll: true }) }
  const buscar = (items = elegidos) => { setAbierto(false); campo.current?.blur(); onBuscar(items) }
  const entrar = (e) => {
    e.preventDefault()
    if (elegidos.length) { const items = t ? juntar(elegidos, renglonesDeFrase(t)) : elegidos; onElegidos(items); onTexto(''); buscar(items) } else { setAbierto(false); campo.current?.blur() }
  }
  const quedarse = (e) => e.preventDefault() // el teclado sigue abierto al tocar una sugerencia
  const fila = 'flex min-h-[52px] w-full items-center gap-3 px-4 text-left active:bg-stone-100'
  return (
    <div ref={caja} className="relative mt-3 scroll-mt-[calc(env(safe-area-inset-top)+4.25rem)]">
      <form onSubmit={entrar} role="search" className="rounded-[18px] bg-white py-1.5">
          {/* Ya buscado, lo elegido se ve abajo con su cantidad */}
          {!buscado && elegidos.length > 0 && <div className="flex max-h-[132px] flex-wrap gap-1.5 overflow-y-auto px-2 pb-1 pt-2">{elegidos.map((e) => (
            <span key={e.texto} className="inline-flex max-w-full items-center rounded-full bg-vecinal-100 pl-3 text-[15px] font-bold text-vecinal-900">
              <span className="truncate">{e.cantidad > 1 && `${e.cantidad} `}{e.texto}</span>
              <button type="button" onMouseDown={quedarse} onClick={() => onElegidos(elegidos.filter((x) => x !== e))} aria-label={`Quitar ${e.texto}`} className="flex h-9 w-9 shrink-0 items-center justify-center"><X className="h-4 w-4" /></button>
            </span>
          ))}</div>}
        <div className="flex items-center gap-2 pl-4 pr-1.5">
          <Search className="h-[22px] w-[22px] shrink-0 text-stone-500" />
          <input ref={campo} type="text" enterKeyHint="search" autoComplete="off" role="combobox" aria-expanded={abierto} aria-controls="sugerencias" aria-label="Buscar" value={texto}
            onFocus={abrir} onClick={() => setAbierto(true)} onChange={(e) => { onTexto(e.target.value); setAbierto(true) }}
            onKeyDown={(e) => { if (e.key === 'Backspace' && !texto && elegidos.length) onElegidos(elegidos.slice(0, -1)); if (e.key === 'Escape') setAbierto(false) }}
            placeholder={elegidos.length ? 'Otro producto…' : 'Ej. tortillas, huevos, barbero'} className="h-11 min-w-0 flex-1 border-0 bg-transparent text-[17px] text-stone-900 outline-none placeholder:text-stone-400" />
        {texto && <button type="button" onMouseDown={quedarse} onClick={() => onTexto('')} aria-label="Borrar lo escrito" className="flex h-12 w-8 shrink-0 items-center justify-center text-stone-500"><X className="h-5 w-5" /></button>}
        {children}
        </div>
      </form>
      {elegidos.length > 0 && !buscado && <button type="button" onMouseDown={quedarse} onClick={() => buscar()} className="mt-2 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-maiz-400 text-lg font-black text-stone-900 active:scale-[.99]"><Search className="h-5 w-5" /> Buscar {cuantos(elegidos.length)}</button>}
      {abierto && (opciones.length > 0 || t || misListas.length > 0 || cercanas.length > 0) && (
        <div id="sugerencias" className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-2xl bg-white text-stone-900 shadow-2xl ring-1 ring-stone-200">
         <div className="max-h-[38dvh] overflow-y-auto overscroll-contain py-1.5">
          {misListas.map((l) => (
            <button key={l.id} type="button" onMouseDown={quedarse} onClick={() => { const items = juntar(elegidos, l.items); onElegidos(items); onTexto(''); buscar(items) }} className={fila}>
              <ListChecks className="h-5 w-5 shrink-0 text-maiz-700" /><span className="min-w-0 flex-1"><span className="block truncate text-base font-bold">{l.nombre}</span><span className="block truncate text-sm text-stone-500">{l.items.map((x) => x.texto).join(', ')}</span></span><span className="shrink-0 text-sm font-bold text-vecinal-700">Usar lista</span>
            </button>
          ))}
          {opciones.map((o) => (
            <button key={o.clave} type="button" onMouseDown={quedarse} onClick={() => sumar([{ texto: o.texto, cantidad: 1 }])} className={fila}>
              <Plus className="h-5 w-5 shrink-0 text-vecinal-700" /><span className="min-w-0 flex-1 truncate text-base font-bold">{o.texto}</span><span className="shrink-0 text-sm text-stone-500">desde {usd(o.desde)}</span>
            </button>
          ))}
          {negocios.map((c) => (
            <button key={c.id} type="button" onClick={() => { setAbierto(false); onNegocio(c) }} className={fila}><Store className="h-5 w-5 shrink-0 text-sky-700" /><span className="min-w-0 flex-1 truncate text-base font-bold">{c.nombre}</span><span className="shrink-0 text-sm text-stone-500">Negocio</span></button>
          ))}
          {agregable && !exacto && <button type="button" onMouseDown={quedarse} onClick={() => sumar(nuevos.length ? nuevos : [{ texto: t, cantidad: 1 }])} className={fila}><Plus className="h-5 w-5 shrink-0 text-stone-500" /><span className="min-w-0 flex-1 truncate text-base">Agregar “{agregable}”</span></button>}
         </div>
          {/* Siempre a la vista, aunque haya muchas sugerencias */}
          {cercanas.length > 0 && <button type="button" onClick={() => { setAbierto(false); campo.current?.blur(); setPreguntar(comoPregunta(t)) }} className={cx(fila, 'border-t border-stone-200 text-vecinal-700')}>
            <MessageCircleQuestion className="h-5 w-5 shrink-0" /><span className="min-w-0 flex-1 truncate text-base font-bold">{t ? `Preguntar “${comoPregunta(t)}”` : 'Preguntar a las tiendas'}</span>
          </button>}
        </div>
      )}
      {preguntar != null && <PreguntarHoja textoInicial={preguntar} cercanas={cercanas} catalogo={catalogo} onCerrar={() => setPreguntar(null)} onEnviada={() => { setPreguntar(null); onTexto('') }} />}
    </div>
  )
}

/** Todo lo elegido, comparado entre las tiendas de cerca. */
export function ResultadoVarios({ elegidos, onElegidos, catalogo, abrirCarrito, onOtro }) {
  const { agregarVarios, avisar } = useApp()
  const cercanas = useTiendasCercanas(catalogo)
  const c = useMemo(() => comparar(elegidos, cercanas, catalogo.porComercio), [elegidos, cercanas, catalogo])
  const [guardar, setGuardar] = useState(false)
  const [otra, setOtra] = useState(null)
  const [preguntar, setPreguntar] = useState(false)
  const pedir = (x, reemplazar = false) => {
    if (!agregarVarios(x.comercio, x.lineas.filter((l) => l.p).map((l) => ({ producto: l.p, cantidad: l.cant })), { reemplazar })) { setOtra(x); return }
    setOtra(null); avisar(`Tu pedido en ${x.comercio.nombre}`); abrirCarrito()
  }
  const cantidad = (e, d) => onElegidos(d < 0 && e.cantidad <= 1 ? elegidos.filter((x) => x !== e) : elegidos.map((x) => (x === e ? { ...x, cantidad: Math.min(99, x.cantidad + d) } : x)))
  const tiendas = c.porTienda.filter((x) => x.tiene > 0).slice(0, 8)
  const redondo = 'flex h-11 w-11 items-center justify-center rounded-full bg-stone-100 text-stone-800'
  return (
    <section className="space-y-4">
      <div className="rounded-[20px] bg-white p-4 ring-1 ring-stone-200">
        <ul>{elegidos.map((e) => (
          <li key={e.texto} className="flex items-center gap-1.5 py-0.5"><span className="min-w-0 flex-1 truncate text-lg font-bold text-stone-900">{e.texto}</span>
            <button type="button" onClick={() => cantidad(e, -1)} aria-label={e.cantidad <= 1 ? `Quitar ${e.texto}` : `Menos ${e.texto}`} className={redondo}>{e.cantidad <= 1 ? <X className="h-5 w-5" /> : <Minus className="h-5 w-5" />}</button>
            <span className="w-7 text-center text-lg font-black">{e.cantidad}</span>
            <button type="button" onClick={() => cantidad(e, 1)} aria-label={`Más ${e.texto}`} className={redondo}><Plus className="h-5 w-5" /></button></li>
        ))}</ul>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Boton variante="contorno" onClick={onOtro}><Plus className="h-5 w-5" /> Otro producto</Boton>
          <Boton variante="contorno" onClick={() => setGuardar(true)}><ListPlus className="h-5 w-5" /> Guardar lista</Boton>
        </div>
      </div>
      {tiendas.length === 0 && <Vacio icono={Store} titulo="Ninguna tienda cercana lo tiene publicado" texto="Preguntales: a veces lo tienen y no lo han subido." />}
      {tiendas.map((x) => {
        const faltan = x.lineas.map((l, i) => ({ l, otro: c.porRenglon[i].opciones.find((o) => o.comercio.id !== x.comercio.id) })).filter((f) => !f.l.p)
        return (
          <article key={x.comercio.id} className="rounded-[20px] bg-white p-4 ring-1 ring-stone-200">
            <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><p className="text-lg font-black leading-tight text-stone-900">{x.comercio.nombre}</p>
              <p className={cx('text-base font-bold', faltan.length ? 'text-stone-600' : 'text-vecinal-700')}>{faltan.length ? `Tiene ${x.tiene} de ${elegidos.length}` : elegidos.length === 1 ? 'Lo tiene' : 'Tiene todo'}</p></div>
              <EstadoTienda comercio={x.comercio} /></div>
            <ul className="mt-2 space-y-1 text-base text-stone-800">
              {x.lineas.filter((l) => l.p).map((l) => <li key={l.it.texto} className="flex gap-2"><span className="min-w-0 flex-1">{l.cant > 1 && `${l.cant} × `}{l.p.nombre}</span><b>{usd(l.costo)}</b></li>)}
              {faltan.map(({ l, otro }) => <li key={l.it.texto} className="text-[15px] text-stone-500">No tiene {l.it.texto}{otro ? `. Sí lo tiene ${otro.comercio.nombre}` : ''}</li>)}
            </ul>
            <Boton tamano="lg" className="mt-3 w-full" onClick={() => pedir(x)}><ShoppingBag className="h-5 w-5" /> Pedir aquí · {usd(x.total)}</Boton>
          </article>
        )
      })}
      {c.nadie.length > 0 && cercanas.length > 0 && <button type="button" onClick={() => setPreguntar(true)} className="min-h-[52px] w-full rounded-2xl bg-maiz-100 px-4 py-3 text-left text-base text-amber-950">Nadie tiene publicado <b>{c.nadie.map((x) => x.texto).join(', ')}</b>. <span className="font-bold underline">Preguntar a las tiendas</span></button>}
      {c.nadie.length === 0 && cercanas.length > 0 && <Boton variante="contorno" className="w-full" onClick={() => setPreguntar(true)}><MessageCircleQuestion className="h-5 w-5" /> Preguntar algo a las tiendas</Boton>}
      {preguntar && <PreguntarHoja textoInicial={c.nadie.length ? `¿Tenés ${c.nadie.map((x) => x.texto).join(', ')}?` : ''} cercanas={cercanas} catalogo={catalogo} onCerrar={() => setPreguntar(false)} onEnviada={() => setPreguntar(false)} />}
      {guardar && <GuardarLista items={elegidos} onCerrar={() => setGuardar(false)} />}
      {otra && (
        <Hoja abierta onCerrar={() => setOtra(null)} titulo="¿Empezar otro pedido?" pie={<div className="grid grid-cols-2 gap-2"><Boton variante="contorno" onClick={() => setOtra(null)}>Mantener</Boton><Boton onClick={() => pedir(otra, true)}>Vaciar y pedir</Boton></div>}>
          <p className="text-base text-stone-600">Tu carrito tiene productos de otra tienda. ¿Lo vaciamos para pedirle a <b>{otra.comercio.nombre}</b>?</p>
        </Hoja>
      )}
    </section>
  )
}

const NOMBRES = ['Desayuno', 'Almuerzo', 'Cena', 'Pupusas', 'Compra de la semana']

function GuardarLista({ items, onCerrar }) {
  const { avisar } = useApp()
  const listas = useListas(true)
  const [nombre, setNombre] = useState('')
  const [guardando, setGuardando] = useState(false)
  const ya = (listas.data ?? []).find((l) => normalizar(l.nombre) === normalizar(nombre.trim()))
  const guardar = async (l) => {
    if (!l && !nombre.trim()) { avisar('Ponele un nombre', 'error'); return }
    setGuardando(true)
    try {
      if (l) await q(supabase.from('listas_compra').update({ items: juntar(l.items, items) }).eq('id', l.id))
      else await q(supabase.from('listas_compra').insert({ nombre: nombre.trim(), items }))
      avisar(l ? `Agregado a “${l.nombre}”` : `Lista “${nombre.trim()}” guardada`); onCerrar()
    } catch (e) { avisar(mensajeError(e), 'error') } finally { setGuardando(false) }
  }
  return (
    <Hoja abierta encima onCerrar={onCerrar} titulo="Guardar lista" pie={<Boton tamano="lg" className="w-full" cargando={guardando} onClick={() => guardar(ya)}><Check className="h-5 w-5" /> {ya ? `Agregar a “${ya.nombre}”` : 'Guardar'}</Boton>}>
      <div className="space-y-4">
        <label className="block"><span className="mb-1 block text-base font-bold text-stone-900">¿Cómo se llama?</span><input className={inputClase} maxLength={40} value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. Cena" /></label>
        <div className="flex flex-wrap gap-2">{NOMBRES.map((n) => <button key={n} type="button" onClick={() => setNombre(n)} aria-pressed={nombre === n} className={cx('min-h-[44px] rounded-full px-4 text-[15px] font-bold ring-1', nombre === n ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-stone-700 ring-stone-300')}>{n}</button>)}</div>
        {listas.data?.length > 0 && (
          <div><p className="mb-2 text-base font-bold text-stone-900">O agregalo a una que ya tenés</p>
            <div className="space-y-2">{listas.data.map((l) => <button key={l.id} type="button" disabled={guardando} onClick={() => guardar(l)} className="flex min-h-[52px] w-full items-center gap-3 rounded-xl bg-white px-4 text-left ring-1 ring-stone-200"><ListChecks className="h-5 w-5 shrink-0 text-maiz-700" /><span className="min-w-0 flex-1 truncate text-base font-bold">{l.nombre}</span><span className="text-sm text-stone-500">{cuantos(l.items.length)}</span></button>)}</div></div>
        )}
      </div>
    </Hoja>
  )
}
