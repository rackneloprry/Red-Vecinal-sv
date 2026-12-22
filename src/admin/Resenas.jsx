/**
 * Reseñas (solo coordinadores). Las estrellas siempre son públicas; los comentarios no,
 * hasta que se habiliten aquí: para todos los vecinos, para cada negocio (ve y responde
 * los suyos) o solo para un negocio en particular. También se ocultan reseñas reportadas.
 */
import { useState } from 'react'
import { Star, EyeOff, Eye, Flag, BadgeCheck, Store } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { useConfigRed } from '../hooks/useConfigRed.js'
import { haceCuanto } from '../lib/formato.js'
import { Cargando, ErrorCaja, Vacio, Segmentado, Interruptor, cx } from '../components/ui.jsx'
import { EstrellasFijas } from '../components/Valoracion.jsx'

function Visibilidad() {
  const { avisar } = useApp()
  const { resenasActivas, resenasPublicas, resenasParaComercios, recargar } = useConfigRed()
  const cambiar = async (clave, v) => {
    try { await rpc('admin_config', { p_clave: clave, p_valor: v }); avisar('Guardado'); recargar() } catch (e) { avisar(e.message, 'error') }
  }
  return (
    <>
    <div className={cx('space-y-2 rounded-2xl p-4 ring-2', resenasActivas ? 'bg-vecinal-50 ring-vecinal-300' : 'bg-stone-200 ring-stone-400')}>
      <Interruptor id="res-act" activo={resenasActivas} onChange={(v) => cambiar('resenas_activas', v)}
        etiqueta={<span><span className="block text-base font-black">Reseñas y estrellas {resenasActivas ? 'encendidas' : 'apagadas'}</span>
          <span className="block text-sm text-stone-600">{resenasActivas ? 'Los vecinos ven estrellas y pueden calificar.' : 'Nadie ve estrellas ni puede calificar. Las reseñas que ya existen se guardan.'}</span></span>} />
    </div>
    <div className={cx('space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200', !resenasActivas && 'opacity-60')}>
      <p className="font-bold">¿Quién ve los comentarios?</p>
      <p className="text-sm text-stone-600">Las <b>estrellas</b> (promedio y cuántas) siempre se ven. Los <b>comentarios escritos</b> solo los ven los coordinadores, salvo que los habilités.</p>
      <Interruptor id="res-com" activo={resenasParaComercios} onChange={(v) => cambiar('resenas_para_comercios', v)}
        etiqueta={<span><span className="block font-semibold">Cada negocio ve los suyos</span><span className="block text-xs text-stone-500">Y puede responderlos. Los vecinos todavía no.</span></span>} />
      <Interruptor id="res-pub" activo={resenasPublicas} onChange={(v) => cambiar('resenas_publicas', v)}
        etiqueta={<span><span className="block font-semibold">Todos los vecinos ven los comentarios</span><span className="block text-xs text-stone-500">En el perfil de cada negocio.</span></span>} />
    </div>
    </>
  )
}

export default function Resenas() {
  const { avisar } = useApp()
  const [filtro, setFiltro] = useState('todas')
  const lista = useConsulta(() => rpc('admin_resenas', { p_filtro: filtro, p_limite: 200 }), [filtro])
  const ocultar = async (r) => { try { await rpc('admin_ocultar_resena', { p_resena: r.id, p_oculta: !r.oculta }); avisar(r.oculta ? 'Reseña visible otra vez' : 'Reseña oculta: ya no cuenta en las estrellas'); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  const porNegocio = async (r) => { try { await rpc('admin_resenas_negocio', { p_comercio: r.comercio_id, p_visibles: !r.resenas_visibles }); avisar(r.resenas_visibles ? `Comentarios de ${r.comercio} privados otra vez` : `Comentarios de ${r.comercio} visibles para todos`); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  const datos = lista.data ?? []
  return (
    <div className="space-y-3">
      <Visibilidad />
      <Segmentado valor={filtro} onChange={setFiltro} opciones={[{ id: 'todas', nombre: 'Todas' }, { id: 'con_texto', nombre: 'Con comentario' }, { id: 'reportadas', nombre: 'Reportadas' }, { id: 'ocultas', nombre: 'Ocultas' }]} />
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {lista.cargando && !lista.data ? <Cargando /> : datos.length === 0 ? <Vacio icono={Star} titulo="Sin reseñas aquí" /> : datos.map((r) => (
        <article key={r.id} className={cx('rounded-2xl bg-white p-4 ring-1', r.oculta ? 'opacity-70 ring-stone-300' : r.reportes > 0 ? 'ring-red-300' : 'ring-stone-200')}>
          <p className="flex items-center gap-1.5 text-sm font-bold text-stone-700"><Store className="h-4 w-4" /> {r.comercio}{r.resenas_visibles && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] text-sky-800">comentarios públicos</span>}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2"><b>{r.autor}</b><EstrellasFijas n={r.estrellas} /><span className="text-xs text-stone-500">{haceCuanto(r.created_at)}</span></div>
          <div className="mt-0.5 flex flex-wrap gap-2 text-xs font-semibold">
            {r.verificada && <span className="flex items-center gap-1 text-vecinal-700"><BadgeCheck className="h-3.5 w-3.5" /> Compró por la app</span>}
            {r.reportes > 0 && <span className="flex items-center gap-1 text-red-700"><Flag className="h-3.5 w-3.5" /> Reportada {r.reportes} {r.reportes === 1 ? 'vez' : 'veces'}</span>}
            {r.oculta && <span className="text-stone-500">Oculta (no cuenta en las estrellas)</span>}
          </div>
          {r.texto ? <p className="mt-2 text-base">{r.texto}</p> : <p className="mt-2 text-sm text-stone-500">Solo estrellas, sin comentario.</p>}
          {r.respuesta && <p className="mt-1 rounded-xl bg-stone-50 p-2 text-sm"><b>Respuesta del negocio:</b> {r.respuesta}</p>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => ocultar(r)} className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-sm font-bold ring-1 ring-stone-300">
              {r.oculta ? <><Eye className="h-4 w-4" /> Volver a mostrar</> : <><EyeOff className="h-4 w-4" /> Ocultar</>}</button>
            <button type="button" onClick={() => porNegocio(r)} className="min-h-[44px] rounded-xl px-2 text-sm font-bold ring-1 ring-stone-300">
              {r.resenas_visibles ? 'Volver a privados los de este negocio' : 'Mostrar comentarios de este negocio'}</button>
          </div>
        </article>
      ))}
    </div>
  )
}
