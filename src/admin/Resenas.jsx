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
import { MOTIVOS_APELAR } from '../lib/apelar.js'
import { Boton, Cargando, Confirmar, ErrorCaja, Vacio, Segmentado, Interruptor, cx } from '../components/ui.jsx'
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

/** Lo que los negocios apelaron (migración 052). El coordinador decide si la reseña se queda. */
function Apelaciones() {
  const { avisar } = useApp()
  const d = useConsulta(() => rpc('admin_apelaciones', {}), [])
  const [decidir, setDecidir] = useState(null) // { a, queda }
  const [enviando, setEnviando] = useState(false)
  const resolver = async () => {
    setEnviando(true)
    try { await rpc('admin_resolver_apelacion', { p_id: decidir.a.id, p_queda: decidir.queda }); avisar(decidir.queda ? 'La reseña se queda' : 'La reseña se quitó'); setDecidir(null) } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false); d.recargar() }
  }
  const l = d.data ?? []
  return (
    <div className="space-y-3">
      <ErrorCaja error={d.error} onReintentar={d.recargar} />
      {d.cargando && !d.data ? <Cargando /> : !l.length ? <Vacio icono={Flag} titulo="Ningún negocio ha apelado" /> : l.map((a) => {
        const abierta = ['pendiente', 'corregida'].includes(a.estado)
        return (
          <article key={a.id} className={cx('rounded-2xl bg-white p-4 ring-1', abierta ? 'ring-2 ring-comal-500' : 'opacity-80 ring-stone-200')}>
            <p className="flex items-center gap-1.5 text-base font-bold text-stone-900"><Store className="h-4 w-4 shrink-0" /> {a.comercio}</p>
            <p className="mt-1 text-base"><b>{MOTIVOS_APELAR[a.motivo]}</b>{a.detalle && `: ${a.detalle}`}</p>
            <div className="mt-3 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
              <div className="flex flex-wrap items-center gap-2"><b>{a.autor}</b><EstrellasFijas n={a.estrellas} /><span className="text-xs text-stone-500">{haceCuanto(a.resena_at)}</span></div>
              <p className="mt-1 text-base">{a.texto ?? 'Solo estrellas, sin comentario.'}</p>
              <p className={cx('mt-1 text-sm font-semibold', a.compras ? 'text-vecinal-700' : 'text-red-700')}>{a.compras ? `El negocio lo atendió ${a.compras} ${a.compras === 1 ? 'vez' : 'veces'} por la app` : 'No aparece ninguna compra por la app'}</p>
            </div>
            {a.estado === 'corregida' && <p className="mt-2 text-base font-bold text-comal-700">La persona la corrigió. ¿Vuelve a mostrarse?</p>}
            {abierta ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Boton variante="contorno" onClick={() => setDecidir({ a, queda: true })}>Se queda</Boton>
                <Boton variante="contorno" onClick={() => setDecidir({ a, queda: false })}>Se quita</Boton>
              </div>
            ) : <p className="mt-2 text-sm font-bold text-stone-600">{a.estado === 'se_queda' ? 'Decidiste que se queda' : 'Decidiste quitarla'}</p>}
          </article>
        )
      })}
      <Confirmar abierta={Boolean(decidir)} cargando={enviando} titulo={decidir?.queda ? '¿La reseña se queda?' : '¿Quitar la reseña?'}
        texto={decidir?.queda ? 'Sigue contando en las estrellas. Le avisamos al negocio.' : 'Deja de contar en las estrellas. Le avisamos al negocio y a quien la escribió, que puede corregirla.'}
        textoOk={decidir?.queda ? 'Se queda' : 'Quitar'} peligro={!decidir?.queda} onOk={resolver} onCancelar={() => setDecidir(null)} />
    </div>
  )
}

export default function Resenas() {
  const { avisar } = useApp()
  const [filtro, setFiltro] = useState(() => (new URLSearchParams(window.location.search).get('ver') === 'apeladas' ? 'apeladas' : 'todas'))
  const lista = useConsulta(() => rpc('admin_resenas', { p_filtro: filtro === 'apeladas' ? 'todas' : filtro, p_limite: 200 }), [filtro])
  const ocultar = async (r) => { try { await rpc('admin_ocultar_resena', { p_resena: r.id, p_oculta: !r.oculta }); avisar(r.oculta ? 'Reseña visible otra vez' : 'Reseña oculta: ya no cuenta en las estrellas'); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  const porNegocio = async (r) => { try { await rpc('admin_resenas_negocio', { p_comercio: r.comercio_id, p_visibles: !r.resenas_visibles }); avisar(r.resenas_visibles ? `Comentarios de ${r.comercio} privados otra vez` : `Comentarios de ${r.comercio} visibles para todos`); lista.recargar() } catch (e) { avisar(e.message, 'error') } }
  const datos = lista.data ?? []
  return (
    <div className="space-y-3">
      <Visibilidad />
      <Segmentado valor={filtro} onChange={setFiltro} className="no-scrollbar max-w-full overflow-x-auto" opciones={[{ id: 'todas', nombre: 'Todas' }, { id: 'apeladas', nombre: 'Apeladas' }, { id: 'con_texto', nombre: 'Con comentario' }, { id: 'reportadas', nombre: 'Reportadas' }, { id: 'ocultas', nombre: 'Ocultas' }]} />
      {filtro === 'apeladas' ? <Apelaciones /> : <>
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
      </>}
    </div>
  )
}
