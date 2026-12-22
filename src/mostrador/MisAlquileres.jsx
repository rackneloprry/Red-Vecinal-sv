/**
 * "Mis alquileres" (Mostrador de un negocio de alquiler de casas, cuartos, locales o
 * cocheras): cada unidad con foto, precio y periodo, y un botón grande para marcar si
 * está disponible o ya se alquiló (lo alquilado no lo ven los vecinos).
 */
import { useState } from 'react'
import { Plus, Pencil, Trash2, KeyRound, CheckCircle2, Lock } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { PERIODOS } from '../lib/negocio.js'
import { precioAlquiler } from '../vecino/Alquileres.jsx'
import { Boton, Hoja, Campo, Confirmar, Cargando, ErrorCaja, Vacio, SubirFoto, inputClase, cx } from '../components/ui.jsx'

const EJEMPLO = { 'alquiler-casas': 'Casa de 2 cuartos', 'alquiler-cuartos': 'Cuarto con baño propio', 'alquiler-locales': 'Local de 4 x 6 metros', 'alquiler-cocheras': 'Cochera techada' }

function FormUnidad({ comercio, unidad, onCerrar, onListo }) {
  const { avisar } = useApp()
  const nueva = !unidad
  const [f, setF] = useState(() => ({ nombre: unidad?.nombre ?? '', precio: unidad?.precio ?? '', periodo: unidad?.periodo ?? 'mes', descripcion: unidad?.descripcion ?? '', imagen_url: unidad?.imagen_url ?? null }))
  const [guardando, setGuardando] = useState(false)
  const [borrar, setBorrar] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }))
  const valido = f.nombre.trim().length >= 2 && Number(f.precio) > 0
  const guardar = async () => {
    setGuardando(true)
    const datos = { nombre: f.nombre.trim(), precio: Math.round(Number(f.precio) * 100) / 100, periodo: f.periodo, descripcion: f.descripcion.trim() || null, imagen_url: f.imagen_url, tipo: 'producto' }
    try {
      if (nueva) await q(supabase.from('productos_servicios').insert({ ...datos, comercio_id: comercio.id, stock: null }))
      else await q(supabase.from('productos_servicios').update(datos).eq('id', unidad.id))
      avisar(nueva ? 'Listo: ya lo ven los vecinos' : 'Cambios guardados'); onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }
  const eliminar = async () => { try { await q(supabase.from('productos_servicios').delete().eq('id', unidad.id)); avisar('Eliminado'); onListo() } catch (e) { avisar(e.message, 'error') } }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={nueva ? 'Agregar lo que alquilás' : 'Cambiar'}
      pie={<Boton tamano="lg" className="w-full" disabled={!valido} cargando={guardando} onClick={guardar}>{nueva ? 'Publicar' : 'Guardar cambios'}</Boton>}>
      <div className="space-y-4">
        <Campo etiqueta="¿Qué alquilás?"><input className={inputClase} value={f.nombre} onChange={set('nombre')} maxLength={100} placeholder={`Ej. ${EJEMPLO[comercio.subcategoria] ?? 'Cuarto con baño propio'}`} /></Campo>
        <div>
          <span className="mb-1 block text-sm font-semibold text-stone-700">Precio</span>
          <div className="relative"><span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-stone-500">$</span>
            <input className={cx(inputClase, 'pl-7 text-lg font-bold')} inputMode="decimal" value={f.precio} onChange={set('precio')} placeholder="0.00" /></div>
          <div className="mt-2 grid grid-cols-4 gap-1.5">
            {Object.entries(PERIODOS).map(([id, t]) => (
              <button key={id} type="button" onClick={() => set('periodo')(id)} aria-pressed={f.periodo === id}
                className={cx('min-h-[44px] rounded-xl text-sm font-bold ring-1', f.periodo === id ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-stone-700 ring-stone-300')}>{t}</button>
            ))}
          </div>
        </div>
        <Campo etiqueta="Detalles (opcional)" ayuda="Qué incluye, para cuántas personas, si pide depósito…">
          <textarea className={cx(inputClase, 'min-h-[80px]')} value={f.descripcion} onChange={set('descripcion')} maxLength={200} placeholder="Incluye agua y luz. Para 1 o 2 personas. Depósito de un mes." />
        </Campo>
        <div><span className="mb-1 block text-sm font-semibold text-stone-700">Foto (recomendada)</span><SubirFoto valor={f.imagen_url} onChange={set('imagen_url')} carpeta="productos" /></div>
        {!nueva && <button type="button" onClick={() => setBorrar(true)} className="flex w-full items-center justify-center gap-2 py-2 text-base font-bold text-red-700"><Trash2 className="h-5 w-5" /> Eliminar</button>}
      </div>
      <Confirmar abierta={borrar} titulo="¿Eliminar?" texto="Deja de aparecer para los vecinos." textoOk="Eliminar" peligro onOk={eliminar} onCancelar={() => setBorrar(false)} />
    </Hoja>
  )
}

export default function MisAlquileres({ comercio }) {
  const { avisar } = useApp()
  const unidades = useConsulta(() => q(supabase.from('productos_servicios').select('*').eq('comercio_id', comercio.id).order('orden').order('created_at')), [comercio.id],
    { tablas: [{ tabla: 'productos_servicios', filtro: `comercio_id=eq.${comercio.id}` }] })
  const [editar, setEditar] = useState(null)
  const cambiar = async (u) => {
    const libre = u.stock !== 0
    try { await rpc('ajustar_stock', { p_producto: u.id, p_modo: libre ? 'agotado' : 'ilimitado' }); avisar(libre ? 'Marcado como alquilado: ya no lo ven los vecinos' : 'Disponible otra vez'); unidades.recargar() } catch (e) { avisar(e.message, 'error') }
  }
  const lista = unidades.data ?? []
  return (
    <div className="space-y-3">
      <p className="text-base text-stone-700">Los vecinos ven lo que está <b>disponible</b> y te escriben por WhatsApp o te llaman. Cuando lo alquilés, marcalo para que no te sigan preguntando.</p>
      <Boton tamano="lg" className="w-full" onClick={() => setEditar('nueva')}><Plus className="h-5 w-5" /> Agregar lo que alquilás</Boton>
      <ErrorCaja error={unidades.error} onReintentar={unidades.recargar} />
      {unidades.cargando && !unidades.data ? <Cargando /> : lista.length === 0 ? <Vacio icono={KeyRound} titulo="Todavía no publicaste nada" texto="Agregá cada casa, cuarto, local o cochera con su precio y una foto." /> : lista.map((u) => {
        const libre = u.stock !== 0
        return (
          <article key={u.id} className={cx('overflow-hidden rounded-2xl bg-white ring-1', libre ? 'ring-stone-200' : 'ring-stone-300 opacity-80')}>
            <div className="flex gap-3 p-3">
              {u.imagen_url ? <img src={u.imagen_url} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover" /> : <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-stone-100 text-stone-400"><KeyRound className="h-8 w-8" /></span>}
              <div className="min-w-0 flex-1">
                <p className="text-base font-bold leading-tight">{u.nombre}</p>
                <p className="text-base font-black text-vecinal-800">{precioAlquiler(u)}</p>
                {u.descripcion && <p className="line-clamp-2 text-sm text-stone-600">{u.descripcion}</p>}
              </div>
              <button type="button" onClick={() => setEditar(u)} className="self-start rounded-lg p-2.5 text-stone-600 hover:bg-stone-100" aria-label={`Cambiar ${u.nombre}`}><Pencil className="h-5 w-5" /></button>
            </div>
            <button type="button" onClick={() => cambiar(u)}
              className={cx('flex min-h-[52px] w-full items-center justify-center gap-2 text-base font-black', libre ? 'bg-vecinal-50 text-vecinal-800' : 'bg-stone-800 text-white')}>
              {libre ? <><CheckCircle2 className="h-5 w-5" /> Disponible · tocá si ya se alquiló</> : <><Lock className="h-5 w-5" /> Alquilado · tocá si se desocupó</>}
            </button>
          </article>
        )
      })}
      {editar && <FormUnidad comercio={comercio} unidad={editar === 'nueva' ? null : editar} onCerrar={() => setEditar(null)} onListo={() => { setEditar(null); unidades.recargar() }} />}
    </div>
  )
}
