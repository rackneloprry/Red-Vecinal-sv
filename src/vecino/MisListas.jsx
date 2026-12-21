/**
 * Mis listas de compra: el espacio personal del vecino.
 *   · Armar listas escribiendo o dictando ("huevos, 2 cocas, arroz").
 *   · Compararlas entre las tiendas cercanas: cuánto sale en cada una, qué falta en
 *     "mi tienda de siempre" y dónde conseguirlo, y cómo repartir la compra para ahorrar.
 *   · Pedir en una tienda con un toque, o preguntar por lo que nadie tiene publicado.
 * La comparación se calcula en el teléfono con el catálogo público.
 */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Plus, Minus, Trash2, ListChecks, Star, ShoppingBag, PiggyBank, MessageCircleQuestion, Pencil, Check, Store } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, mensajeError } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { renglonesDeFrase, buscarEn, raiz, paquetesPara } from '../lib/entender.js'
import { usd } from '../lib/formato.js'
import { Boton, Hoja, Vacio, Cargando, ErrorCaja, Confirmar, cx, inputClase } from '../components/ui.jsx'
import { CajaFrase, PreguntarHoja, useTiendasCercanas } from './Pedir.jsx'
import { useCatalogo } from '../hooks/useCatalogo.js'

/** Mejor producto de una tienda para un renglón de la lista (con existencia). */
function mejorEn(renglon, productos) {
  const op = buscarEn(renglon.texto, productos, 0.75).filter((p) => p.stock == null || p.stock > 0)
  return op[0] ?? null
}

/** Compara una lista contra varias tiendas. */
export function comparar(items, tiendas, porComercio) {
  const porTienda = tiendas.map((c) => {
    const lineas = items.map((it) => {
      const p = mejorEn(it, porComercio[c.id] ?? [])
      // "6 huevos" en una tienda que solo vende cartón de 30 → 1 cartón
      const cant = p ? paquetesPara(p, it.cantidad || 1) : 0
      return { it, p, cant, costo: p ? Number(p.precio) * cant : 0 }
    })
    const tiene = lineas.filter((l) => l.p)
    return { comercio: c, lineas, tiene: tiene.length, total: tiene.reduce((s, l) => s + l.costo, 0) }
  }).sort((a, b) => b.tiene - a.tiene || a.total - b.total)

  // Lo más barato de cada renglón, en cualquier tienda
  const porRenglon = items.map((it, i) => {
    const opciones = porTienda.map((t) => ({ comercio: t.comercio, ...t.lineas[i] })).filter((x) => x.p).sort((a, b) => a.costo - b.costo)
    return { it, opciones }
  })
  const nadie = porRenglon.filter((r) => !r.opciones.length).map((r) => r.it)
  const plan = {}
  for (const r of porRenglon) {
    const mejor = r.opciones[0]
    if (!mejor) continue
    const k = mejor.comercio.id;
    (plan[k] ??= { comercio: mejor.comercio, lineas: [], total: 0 }).lineas.push(mejor)
    plan[k].total += mejor.costo
  }
  const grupos = Object.values(plan).sort((a, b) => b.lineas.length - a.lineas.length)
  return { porTienda, porRenglon, nadie, plan: { grupos, total: grupos.reduce((s, g) => s + g.total, 0) } }
}


function useMiTienda(cercanas) {
  const { perfil, sesion } = useApp()
  const [id, setId] = useState(() => perfil?.tienda_favorita ?? leerPref('tienda_favorita', null))
  useEffect(() => { if (perfil?.tienda_favorita) setId(perfil.tienda_favorita) }, [perfil?.tienda_favorita])
  const elegir = (nuevo) => {
    setId(nuevo)
    guardarPref('tienda_favorita', nuevo)
    if (sesion?.user?.id) supabase.from('perfiles').update({ tienda_favorita: nuevo }).eq('id', sesion.user.id).then(() => {})
  }
  return [cercanas.find((c) => c.id === id) ?? null, elegir]
}

export default function MisListas() {
  const { sesion, zona: ubicacion, avisar, agregarVarios } = useApp()
  const navigate = useNavigate()
  const uid = sesion?.user?.id
  const catalogo = useCatalogo()
  const cercanas = useTiendasCercanas(catalogo.data)
  const [miTienda, elegirMiTienda] = useMiTienda(cercanas)
  const listas = useConsulta(() => q(supabase.from('listas_compra').select('*').eq('owner_id', uid).order('updated_at', { ascending: false })), [uid],
    { activo: Boolean(uid), tablas: uid ? [{ tabla: 'listas_compra', filtro: `owner_id=eq.${uid}` }] : [] })
  const [abiertaId, setAbiertaId] = useState(null)
  const [nueva, setNueva] = useState(false)
  const [preguntar, setPreguntar] = useState(null)
  const [borrar, setBorrar] = useState(null)
  const [otroCarrito, setOtroCarrito] = useState(null)

  useEffect(() => { if (!ubicacion) navigate('/', { replace: true }) }, [ubicacion, navigate])
  const lista = (listas.data ?? []).find((l) => l.id === abiertaId) ?? null

  const guardarItems = async (l, items) => {
    listas.setData((xs) => xs.map((x) => (x.id === l.id ? { ...x, items } : x)))
    try { await q(supabase.from('listas_compra').update({ items }).eq('id', l.id)) } catch (e) { avisar(mensajeError(e), 'error'); listas.recargar() }
  }

  const pedirEn = (comercio, lineas, reemplazar = false) => {
    const ok = agregarVarios(comercio, lineas.filter((l) => l.p).map((l) => ({ producto: l.p, cantidad: l.cant })), { reemplazar })
    if (!ok) { setOtroCarrito({ comercio, lineas }); return }
    avisar(`Listo: tu pedido en ${comercio.nombre}`)
    navigate('/')
  }

  if (!ubicacion) return null
  return (
    <div className="mx-auto min-h-dvh max-w-md bg-stone-100 pb-16">
      <header className="sticky top-0 z-30 bg-vecinal-800 pt-[env(safe-area-inset-top)] text-white shadow-md">
        <div className="flex items-center gap-2 px-3 py-3">
          <button type="button" onClick={() => (lista ? setAbiertaId(null) : navigate('/'))} className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-extrabold">{lista ? lista.nombre : 'Mis listas de compra'}</h1>
        </div>
      </header>
      <main className="space-y-4 px-4 pt-4">
        {catalogo.error && <ErrorCaja error={catalogo.error} onReintentar={catalogo.recargar} />}
        {listas.error && <ErrorCaja error={listas.error} onReintentar={listas.recargar} />}
        {(listas.cargando && !listas.data) || (catalogo.cargando && !catalogo.data) ? <Cargando /> : lista ? (
          <DetalleLista lista={lista} catalogo={catalogo.data} cercanas={cercanas} miTienda={miTienda} elegirMiTienda={elegirMiTienda}
            onItems={(items) => guardarItems(lista, items)} onPedir={pedirEn} onPreguntar={setPreguntar}
            onRenombrar={async (nombre) => { try { await q(supabase.from('listas_compra').update({ nombre }).eq('id', lista.id)); listas.recargar() } catch (e) { avisar(mensajeError(e), 'error') } }}
            onBorrar={() => setBorrar(lista)} />
        ) : (
          <>
            <p className="text-sm text-stone-600">Armá tu lista una vez y la app te dice <b>cuánto te sale en cada tienda</b>, qué le falta a tu tienda de siempre y dónde conseguirlo.</p>
            <Boton tamano="lg" className="w-full" onClick={() => setNueva(true)}><Plus className="h-5 w-5" /> Nueva lista</Boton>
            {(listas.data ?? []).length === 0 ? (
              <Vacio icono={ListChecks} titulo="Todavía no tenés listas" texto="Por ejemplo: “Lo del desayuno”, “La compra del sábado”." />
            ) : (listas.data ?? []).map((l) => {
              const c = catalogo.data && comparar(l.items, cercanas, catalogo.data.porComercio)
              const mejor = c?.porTienda[0]
              return (
                <button key={l.id} type="button" onClick={() => setAbiertaId(l.id)} className="block w-full rounded-2xl bg-white p-4 text-left shadow-card ring-1 ring-stone-200 active:scale-[.99]">
                  <p className="font-bold text-stone-900">{l.nombre}</p>
                  <p className="mt-0.5 line-clamp-2 text-sm text-stone-500">{l.items.map((i) => (i.cantidad > 1 ? `${i.cantidad} ${i.texto}` : i.texto)).join(', ') || 'Vacía'}</p>
                  {mejor && mejor.tiene > 0 && <p className="mt-2 text-xs font-semibold text-vecinal-700">Más completa: {mejor.comercio.nombre} · {mejor.tiene} de {l.items.length} · {usd(mejor.total)}</p>}
                </button>
              )
            })}
          </>
        )}
      </main>

      {nueva && <NuevaLista onCerrar={() => setNueva(false)} onCreada={(l) => { setNueva(false); listas.recargar(); setAbiertaId(l.id) }} />}
      {preguntar && <PreguntarHoja textoInicial={preguntar} cercanas={cercanas} onCerrar={() => setPreguntar(null)} onEnviada={() => setPreguntar(null)} />}
      <Confirmar abierta={Boolean(borrar)} titulo="¿Borrar esta lista?" texto={`Se borra “${borrar?.nombre}”.`} textoOk="Borrar" peligro
        onCancelar={() => setBorrar(null)} onOk={async () => { try { await q(supabase.from('listas_compra').delete().eq('id', borrar.id)); setAbiertaId(null); setBorrar(null); listas.recargar() } catch (e) { avisar(mensajeError(e), 'error') } }} />
      <Hoja abierta={Boolean(otroCarrito)} onCerrar={() => setOtroCarrito(null)} titulo="¿Empezar otro pedido?"
        pie={<div className="grid grid-cols-2 gap-2"><Boton variante="contorno" onClick={() => setOtroCarrito(null)}>Mantener</Boton><Boton onClick={() => { const o = otroCarrito; setOtroCarrito(null); pedirEn(o.comercio, o.lineas, true) }}>Vaciar y pedir</Boton></div>}>
        <p className="text-sm text-stone-600">Tu carrito tiene productos de otra tienda. ¿Lo vaciamos para pedirle a <b>{otroCarrito?.comercio.nombre}</b>?</p>
      </Hoja>
      {!uid && <p className="px-4 text-center text-xs text-stone-500">Cargando tu sesión…</p>}
    </div>
  )
}

function NuevaLista({ onCerrar, onCreada }) {
  const { avisar } = useApp()
  const [nombre, setNombre] = useState('')
  const [frase, setFrase] = useState('')
  const [guardando, setGuardando] = useState(false)
  const crear = async (texto = frase) => {
    setGuardando(true)
    try {
      const items = renglonesDeFrase(texto).slice(0, 60)
      const l = await q(supabase.from('listas_compra').insert({ nombre: nombre.trim() || 'Mi lista', items }).select().single())
      onCreada(l)
    } catch (e) { avisar(mensajeError(e), 'error') } finally { setGuardando(false) }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Nueva lista" pie={<Boton tamano="lg" className="w-full" cargando={guardando} onClick={() => crear()}><Check className="h-5 w-5" /> Crear lista</Boton>}>
      <div className="space-y-3">
        <input className={inputClase} placeholder="Nombre (ej. Lo del desayuno)" maxLength={40} value={nombre} onChange={(e) => setNombre(e.target.value)} />
        <p className="text-sm text-stone-600">Escribí o decí lo que comprás, separado con comas:</p>
        <CajaFrase valor={frase} onCambio={setFrase} onEnviar={(t) => setFrase(t)} boton="Listo" placeholder="huevos, 2 cocas, arroz, café…" />
        {frase.trim() && <p className="text-xs text-stone-500">Se van a guardar: {renglonesDeFrase(frase).map((r) => (r.cantidad > 1 ? `${r.cantidad} ${r.texto}` : r.texto)).join(' · ') || '—'}</p>}
      </div>
    </Hoja>
  )
}

function DetalleLista({ lista, catalogo, cercanas, miTienda, elegirMiTienda, onItems, onPedir, onPreguntar, onRenombrar, onBorrar }) {
  const [frase, setFrase] = useState('')
  const [editNombre, setEditNombre] = useState(null)
  const [elegirTienda, setElegirTienda] = useState(false)
  const items = lista.items
  const c = useMemo(() => comparar(items, cercanas, catalogo.porComercio), [items, cercanas, catalogo])
  const fija = miTienda && c.porTienda.find((t) => t.comercio.id === miTienda.id)
  const completa = c.porTienda.find((t) => t.tiene === items.length)
  const ahorro = completa && c.plan.grupos.length > 1 ? completa.total - c.plan.total : 0

  const agregar = (texto) => {
    const nuevos = renglonesDeFrase(texto)
    if (!nuevos.length) return
    const res = [...items]
    for (const n of nuevos) {
      const i = res.findIndex((x) => raiz(x.texto) === raiz(n.texto))
      if (i >= 0) res[i] = { ...res[i], cantidad: (res[i].cantidad || 1) + (n.cantidad || 1) }
      else res.push(n)
    }
    onItems(res.slice(0, 60))
    setFrase('')
  }
  const cambiar = (i, delta) => onItems(items.map((x, j) => (j === i ? { ...x, cantidad: Math.max(1, (x.cantidad || 1) + delta) } : x)))
  const quitar = (i) => onItems(items.filter((_, j) => j !== i))

  return (
    <>
      {/* Renglones */}
      <section className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200">
        <div className="mb-2 flex items-center gap-2">
          {editNombre != null ? (
            <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); if (editNombre.trim()) onRenombrar(editNombre.trim()); setEditNombre(null) }}>
              <input autoFocus className={cx(inputClase, 'py-1.5')} maxLength={40} value={editNombre} onChange={(e) => setEditNombre(e.target.value)} />
              <Boton tamano="sm" type="submit">Guardar</Boton>
            </form>
          ) : (
            <>
              <p className="flex-1 text-sm font-bold text-stone-700">{items.length} producto{items.length === 1 ? '' : 's'}</p>
              <button type="button" onClick={() => setEditNombre(lista.nombre)} className="rounded-lg p-2 text-stone-500" aria-label="Cambiar nombre"><Pencil className="h-4 w-4" /></button>
              <button type="button" onClick={onBorrar} className="rounded-lg p-2 text-stone-500" aria-label="Borrar lista"><Trash2 className="h-4 w-4" /></button>
            </>
          )}
        </div>
        <ul className="divide-y divide-stone-100">
          {items.map((it, i) => (
            <li key={`${it.texto}-${i}`} className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 text-[15px] capitalize text-stone-800">{it.texto}</span>
              <button type="button" onClick={() => cambiar(i, -1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-stone-100" aria-label="Menos"><Minus className="h-4 w-4" /></button>
              <span className="w-6 text-center text-sm font-bold">{it.cantidad || 1}</span>
              <button type="button" onClick={() => cambiar(i, 1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-stone-100" aria-label="Más"><Plus className="h-4 w-4" /></button>
              <button type="button" onClick={() => quitar(i)} className="flex h-8 w-8 items-center justify-center rounded-full text-stone-400" aria-label={`Quitar ${it.texto}`}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
        <div className="mt-2"><CajaFrase compacto valor={frase} onCambio={setFrase} onEnviar={agregar} boton="Agregar" placeholder="Agregar: leche, 2 panes…" /></div>
      </section>

      {items.length > 0 && cercanas.length === 0 && <Vacio icono={Store} titulo="No hay tiendas cerca todavía" texto="Cuando se registren tiendas en tu vecindario, aquí vas a ver cuánto te sale tu lista en cada una." />}

      {items.length > 0 && cercanas.length > 0 && (
        <>
          {/* Mi tienda de siempre */}
          <section className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200">
            <div className="flex items-center gap-2">
              <Star className="h-5 w-5 text-maiz-500" />
              <p className="flex-1 text-sm font-bold text-stone-900">Mi tienda de siempre</p>
              <button type="button" onClick={() => setElegirTienda(true)} className="text-xs font-bold text-vecinal-700">{miTienda ? 'Cambiar' : 'Elegir'}</button>
            </div>
            {fija ? (
              <div className="mt-2">
                <p className="text-[15px] font-bold text-stone-900">{fija.comercio.nombre}</p>
                <p className="text-sm text-stone-600">Tiene <b>{fija.tiene} de {items.length}</b> · {usd(fija.total)}</p>
                {fija.tiene < items.length && (
                  <ul className="mt-2 space-y-1 rounded-xl bg-amber-50 p-2.5 text-[13px] text-amber-950 ring-1 ring-amber-200">
                    {fija.lineas.filter((l) => !l.p).map((l) => {
                      const otra = c.porRenglon.find((r) => r.it === l.it)?.opciones[0]
                      return <li key={l.it.texto}><b className="capitalize">{l.it.texto}</b>: {otra ? <>lo tiene {otra.comercio.nombre} ({usd(otra.p.precio)})</> : 'nadie cerca lo tiene publicado'}</li>
                    })}
                  </ul>
                )}
                {fija.tiene > 0 && <Boton className="mt-3 w-full" onClick={() => onPedir(fija.comercio, fija.lineas)}><ShoppingBag className="h-5 w-5" /> Pedir aquí lo que tiene · {usd(fija.total)}</Boton>}
              </div>
            ) : <p className="mt-1 text-sm text-stone-500">Elegí la tienda donde comprás siempre: la vas a ver primero y te decimos dónde conseguir lo que le falte.</p>}
          </section>

          {/* Para ahorrar */}
          {ahorro >= 0.05 && (
            <section className="rounded-2xl bg-vecinal-50 p-4 ring-1 ring-vecinal-200">
              <p className="flex items-center gap-2 text-sm font-bold text-vecinal-900"><PiggyBank className="h-5 w-5" /> Para ahorrar {usd(ahorro)}</p>
              <p className="mt-0.5 text-xs text-vecinal-800">Comprando cada cosa donde sale más barata ({c.plan.grupos.length} tiendas, sin contar el envío):</p>
              <div className="mt-2 space-y-2">
                {c.plan.grupos.map((g) => (
                  <div key={g.comercio.id} className="rounded-xl bg-white p-3 ring-1 ring-vecinal-100">
                    <div className="flex items-center gap-2">
                      <p className="flex-1 text-sm font-bold text-stone-900">{g.comercio.nombre}</p>
                      <span className="text-sm font-bold">{usd(g.total)}</span>
                    </div>
                    <p className="text-xs text-stone-500">{g.lineas.map((l) => l.it.texto).join(', ')}</p>
                    <button type="button" onClick={() => onPedir(g.comercio, g.lineas)} className="mt-1.5 text-xs font-bold text-vecinal-700">Pedir esto aquí →</button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Cada tienda */}
          <section className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Cuánto te sale en cada tienda</p>
            {c.porTienda.filter((t) => t.tiene > 0).map((t, i) => (
              <div key={t.comercio.id} className="rounded-2xl bg-white p-3 shadow-card ring-1 ring-stone-200">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-stone-900">{t.comercio.nombre}{miTienda?.id === t.comercio.id && <Star className="ml-1 inline h-3.5 w-3.5 fill-maiz-400 text-maiz-500" />}</p>
                    <p className="text-xs text-stone-500">Tiene {t.tiene} de {items.length}{i === 0 && t.tiene === items.length ? ' · la más completa' : ''}</p>
                  </div>
                  <span className="text-base font-extrabold text-stone-900">{usd(t.total)}</span>
                </div>
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs font-semibold text-vecinal-700">Ver detalle</summary>
                  <ul className="mt-1 space-y-0.5 text-xs text-stone-600">
                    {t.lineas.map((l) => <li key={l.it.texto} className={cx(!l.p && 'text-stone-400 line-through')}>{l.p ? `${l.cant > 1 ? `${l.cant} × ` : ''}${l.p.nombre} · ${usd(l.costo)}` : l.it.texto}</li>)}
                  </ul>
                </details>
                <button type="button" onClick={() => onPedir(t.comercio, t.lineas)} className="mt-2 flex items-center gap-1 text-xs font-bold text-vecinal-700"><ShoppingBag className="h-3.5 w-3.5" /> Pedir aquí</button>
              </div>
            ))}
          </section>

          {c.nadie.length > 0 && (
            <section className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200">
              <p className="text-sm text-amber-950">Ninguna tienda cercana tiene publicado: <b>{c.nadie.map((x) => x.texto).join(', ')}</b>. Puede que lo tengan y no lo hayan subido.</p>
              <Boton variante="contorno" className="mt-2 w-full" onClick={() => onPreguntar(`¿Tenés ${c.nadie.map((x) => x.texto).join(', ')}?`)}><MessageCircleQuestion className="h-5 w-5" /> Preguntar a las tiendas cercanas</Boton>
            </section>
          )}
        </>
      )}

      <Hoja abierta={elegirTienda} onCerrar={() => setElegirTienda(false)} titulo="Mi tienda de siempre">
        <div className="space-y-2">
          {cercanas.map((t) => (
            <button key={t.id} type="button" onClick={() => { elegirMiTienda(t.id); setElegirTienda(false) }}
              className={cx('flex w-full items-center gap-2 rounded-xl px-3 py-3 text-left ring-1', miTienda?.id === t.id ? 'bg-maiz-50 ring-maiz-300' : 'bg-white ring-stone-200')}>
              <Store className="h-4 w-4 text-stone-500" /><span className="flex-1 text-sm font-semibold">{t.nombre}</span>
              {miTienda?.id === t.id && <Check className="h-4 w-4 text-vecinal-700" />}
            </button>
          ))}
          {miTienda && <button type="button" onClick={() => { elegirMiTienda(null); setElegirTienda(false) }} className="w-full py-2 text-xs font-semibold text-stone-500">No tengo tienda de siempre</button>}
        </div>
      </Hoja>
    </>
  )
}

