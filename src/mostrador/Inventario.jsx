/**
 * Inventario real: stock numérico (o ilimitado), botones +10 / +25 / Agotado
 * (atómicos vía RPC), combos y productos con envío gratis incluido.
 */
import { useState } from 'react'
import { Plus, Pencil, Package, Infinity as Infinito, Gift, Trash2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd } from '../lib/formato.js'
import { SUBS_PREPARA, flujoDe } from '../lib/negocio.js'
import { plantillaDe } from '../lib/plantillas.js'
import ListaInicial from './ListaInicial.jsx'
import { Boton, Hoja, Campo, inputClase, SubirFoto, ErrorCaja, Cargando, Vacio, Interruptor, Segmentado, Confirmar, cx } from '../components/ui.jsx'

function FormProducto({ comercio, producto, grupos = [], onCerrar }) {
  const { avisar, taxonomia } = useApp()
  const nuevo = !producto
  const oficio = flujoDe(taxonomia, comercio) === 'cotizacion_servicio' && producto?.tipo !== 'producto'
  const [f, setF] = useState({
    nombre: producto?.nombre ?? '', descripcion: producto?.descripcion ?? '', precio: producto?.precio ?? '',
    tipo: producto?.tipo ?? (['agenda_citas', 'cotizacion_servicio'].includes(flujoDe(taxonomia, comercio)) ? 'servicio' : 'producto'),
    duracion_min: producto?.duracion_min ?? 30, ilimitado: producto ? producto.stock == null : true, stock: producto?.stock ?? 20,
    es_combo: producto?.es_combo ?? false, incluye_envio_gratis: producto?.incluye_envio_gratis ?? false, activo: producto?.activo ?? true,
    orden: producto?.orden ?? 0, grupo: producto?.grupo ?? '',
    requiere_preparacion: producto?.requiere_preparacion ?? SUBS_PREPARA.includes(comercio.subcategoria),
  })
  const [imagen, setImagen] = useState(producto?.imagen_url ?? null)
  const [guardando, setGuardando] = useState(false)
  const [borrar, setBorrar] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }))
  const precio = Number(String(f.precio).replace(',', '.'))
  const valido = f.nombre.trim().length >= 2 && precio >= 0 && String(f.precio) !== ''

  const guardar = async () => {
    setGuardando(true); setError(null)
    const fila = {
      comercio_id: comercio.id, nombre: f.nombre.trim(), descripcion: f.descripcion.trim() || null, precio: +precio.toFixed(2), tipo: f.tipo,
      duracion_min: f.tipo === 'servicio' ? Number(f.duracion_min) : null,
      stock: f.tipo === 'servicio' || f.ilimitado ? null : Math.max(0, parseInt(f.stock, 10) || 0),
      es_combo: f.tipo === 'producto' && f.es_combo, incluye_envio_gratis: f.tipo === 'producto' && f.incluye_envio_gratis,
      activo: f.activo, imagen_url: imagen, orden: Number(f.orden) || 0,
      requiere_preparacion: f.tipo === 'producto' ? f.requiere_preparacion : null,
    }
    if (oficio) fila.grupo = f.grupo.trim().length >= 2 ? f.grupo.trim() : null
    try {
      if (nuevo) await q(supabase.from('productos_servicios').insert(fila))
      else await q(supabase.from('productos_servicios').update(fila).eq('id', producto.id))
      avisar(nuevo ? 'Producto creado' : 'Cambios guardados')
      onCerrar()
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }

  const eliminar = async () => {
    try { await q(supabase.from('productos_servicios').delete().eq('id', producto.id)); avisar('Eliminado'); onCerrar() } catch (e) { setError(e.message); setBorrar(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo={nuevo ? 'Nuevo producto o servicio' : 'Editar'}
      pie={<div className="flex gap-2">
        {!nuevo && <Boton variante="contorno" className="text-red-600" onClick={() => setBorrar(true)} aria-label="Eliminar"><Trash2 className="h-4 w-4" /></Boton>}
        <Boton className="flex-1" tamano="lg" disabled={!valido} cargando={guardando} onClick={guardar}>Guardar</Boton>
      </div>}>
      <div className="space-y-4">
        {!oficio && <Segmentado valor={f.tipo} onChange={set('tipo')} opciones={[{ id: 'producto', nombre: 'Producto (se pide)' }, { id: 'servicio', nombre: 'Servicio (se agenda)' }]} />}
        <div className="flex gap-3">
          <SubirFoto compacto valor={imagen} onChange={setImagen} carpeta="productos" />
          <div className="flex-1 space-y-2">
            <input className={inputClase} placeholder="Nombre" value={f.nombre} onChange={set('nombre')} maxLength={100} />
            <div className="relative"><span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-stone-500">$</span><input className={cx(inputClase, 'pl-7')} inputMode="decimal" placeholder={oficio ? 'Desde' : 'Precio'} value={f.precio} onChange={set('precio')} /></div>
          </div>
        </div>
        <Campo etiqueta="Descripción (opcional)"><input className={inputClase} value={f.descripcion} onChange={set('descripcion')} maxLength={200} /></Campo>
        {oficio && <Campo etiqueta="Grupo (opcional)" ayuda="Junta servicios parecidos. Ej.: Fontanería, Pisos, Techos."><input className={inputClase} list="grupos-servicio" value={f.grupo} onChange={set('grupo')} maxLength={40} /><datalist id="grupos-servicio">{grupos.map((g) => <option key={g} value={g} />)}</datalist></Campo>}
        {oficio && <p className="text-sm text-stone-600">Los vecinos ven “Desde” y tu precio. Si depende del trabajo, poné 0 y sale “A convenir”.</p>}
        {oficio ? null : f.tipo === 'servicio' ? (
          <Campo etiqueta="Duración">
            <select className={inputClase} value={f.duracion_min} onChange={set('duracion_min')}>{[15, 20, 30, 45, 60, 90, 120, 180].map((m) => <option key={m} value={m}>{m} minutos</option>)}</select>
          </Campo>
        ) : (
          <>
            <div className="space-y-2 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
              <Interruptor id="ilim" activo={f.ilimitado} onChange={set('ilimitado')} etiqueta="Sin control de stock (ilimitado)" />
              {!f.ilimitado && <Campo etiqueta="Unidades disponibles"><input className={inputClase} type="number" min="0" inputMode="numeric" value={f.stock} onChange={set('stock')} /></Campo>}
            </div>
            <Interruptor id="combo" activo={f.es_combo} onChange={set('es_combo')} etiqueta="Es un combo" />
            <Interruptor id="envgratis" activo={f.incluye_envio_gratis} onChange={set('incluye_envio_gratis')} etiqueta="Incluye envío gratis (vos lo asumís)" />
            <Interruptor id="prepara" activo={f.requiere_preparacion} onChange={set('requiere_preparacion')} etiqueta="Se prepara al momento o a la medida (si cancelan tarde, cobra multa)" />
          </>
        )}
        <Interruptor id="activo" activo={f.activo} onChange={set('activo')} etiqueta="Visible para los vecinos" />
        <Campo etiqueta="Orden en el menú" ayuda="Menor número aparece primero."><input className={inputClase} type="number" value={f.orden} onChange={set('orden')} /></Campo>
        <ErrorCaja error={error} />
      </div>
      <Confirmar abierta={borrar} titulo="¿Eliminar?" texto="Los pedidos anteriores conservan el nombre y precio." textoOk="Eliminar" peligro onOk={eliminar} onCancelar={() => setBorrar(false)} />
    </Hoja>
  )
}

export default function Inventario({ comercio }) {
  const { avisar, taxonomia } = useApp()
  const [editar, setEditar] = useState(null)
  const [lista, setLista] = useState(false)
  const prods = useConsulta(() => q(supabase.from('productos_servicios').select('*').eq('comercio_id', comercio.id).order('orden').order('nombre')), [comercio.id],
    { tablas: [{ tabla: 'productos_servicios', filtro: `comercio_id=eq.${comercio.id}` }] })

  const stock = async (p, modo, cantidad = 0) => {
    try { await rpc('ajustar_stock', { p_producto: p.id, p_modo: modo, p_cantidad: cantidad }); prods.recargar() } catch (e) { avisar(e.message, 'error') }
  }

  return (
    <div className="space-y-3">
      <Boton tamano="lg" className="w-full" onClick={() => setEditar('nuevo')}><Plus className="h-5 w-5" /> Agregar producto o servicio</Boton>
      {prods.data && prods.data.length < 5 && plantillaDe(comercio.subcategoria).length > 0 && (
        <button type="button" onClick={() => setLista(true)} className="w-full rounded-2xl bg-maiz-100 p-4 text-left text-amber-950"><span className="block text-lg font-black">Empezá con una lista ya hecha</span><span className="text-base">Lo típico de tu negocio: vos solo ponés los precios.</span></button>
      )}
      {lista && <ListaInicial comercio={comercio} yaTiene={(prods.data ?? []).map((p) => p.nombre.toLowerCase())} onCerrar={() => { setLista(false); prods.recargar() }} />}
      <ErrorCaja error={prods.error} onReintentar={prods.recargar} />
      {prods.cargando && !prods.data ? <Cargando /> : prods.data?.length === 0 ? <Vacio icono={Package} titulo="Todavía no tenés productos" texto="Agregá tu primer producto para que los vecinos te puedan pedir." /> : (
        <ul className="space-y-2">
          {prods.data.map((p) => (
            <li key={p.id} className={cx('rounded-2xl bg-white p-3 ring-1 ring-stone-200', !p.activo && 'opacity-60')}>
              <div className="flex items-center gap-3">
                {p.imagen_url ? <img src={p.imagen_url} alt="" className="h-12 w-12 rounded-xl object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-stone-100"><Package className="h-5 w-5 text-stone-300" /></span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-stone-900">{p.nombre}</p>
                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-stone-500">
                    {flujoDe(taxonomia, comercio) === 'cotizacion_servicio' && Number(p.precio) === 0 ? 'A convenir' : usd(p.precio)}{p.grupo && <span>· {p.grupo}</span>}
                    {p.tipo === 'servicio' && flujoDe(taxonomia, comercio) !== 'cotizacion_servicio' && <span>· {p.duracion_min} min</span>}
                    {p.es_combo && <span className="rounded bg-maiz-100 px-1 font-bold text-maiz-700">COMBO</span>}
                    {p.incluye_envio_gratis && <Gift className="h-3.5 w-3.5 text-fuchsia-600" />}
                    {!p.activo && <span>· oculto</span>}
                  </p>
                </div>
                {p.tipo === 'producto' && (
                  <span className={cx('rounded-xl px-2.5 py-1 text-sm font-black', p.stock == null ? 'bg-stone-100 text-stone-600' : p.stock === 0 ? 'bg-red-100 text-red-700' : p.stock <= 5 ? 'bg-amber-100 text-amber-800' : 'bg-vecinal-100 text-vecinal-800')}>
                    {p.stock == null ? '∞' : p.stock}
                  </span>
                )}
                <button type="button" onClick={() => setEditar(p)} className="rounded-xl p-2.5 text-stone-500 hover:bg-stone-100" aria-label="Editar"><Pencil className="h-4 w-4" /></button>
              </div>
              {p.tipo === 'producto' && (
                <div className="mt-2 grid grid-cols-4 gap-1.5">
                  <Boton tamano="sm" variante="suave" onClick={() => stock(p, 'sumar', 10)}>+10</Boton>
                  <Boton tamano="sm" variante="suave" onClick={() => stock(p, 'sumar', 25)}>+25</Boton>
                  <Boton tamano="sm" variante="contorno" className="text-red-600" onClick={() => stock(p, 'agotado')}>Agotado</Boton>
                  <Boton tamano="sm" variante="contorno" onClick={() => stock(p, 'ilimitado')}><Infinito className="h-4 w-4" /></Boton>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editar && <FormProducto comercio={comercio} producto={editar === 'nuevo' ? null : editar} grupos={[...new Set((prods.data ?? []).map((p) => p.grupo).filter(Boolean))]} onCerrar={() => { setEditar(null); prods.recargar() }} />}
    </div>
  )
}
