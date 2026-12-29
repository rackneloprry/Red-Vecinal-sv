/**
 * Contenido prohibido (migración 054): lo publicado con palabras dudosas, las fotos que el filtro
 * no pudo revisar y la lista de palabras. Los chats privados no salen aquí.
 */
import { useState } from 'react'
import { ShieldCheck, Trash2, Plus } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { haceCuanto } from '../lib/formato.js'
import { Boton, Cargando, Confirmar, ErrorCaja, Segmentado, Vacio, inputClase, cx } from '../components/ui.jsx'

const DONDE = { comercios: 'Negocio', productos_servicios: 'Producto o servicio', venta_garaje: 'Venta de garaje', trabajos: 'Trabajo que piden', anuncios: 'Anuncio de hoy', rutas_ambulantes: 'Vendedor ambulante', proveedores: 'Proveedor', avisos: 'Aviso', foto: 'Foto sin revisar' }
const ALQUITAR = { comercios: 'El negocio queda pausado.', rutas_ambulantes: 'El vendedor queda pausado.', proveedores: 'El proveedor queda pausado.', foto: 'La foto se borra para siempre.', avisos: 'El aviso se borra.' }

function PorRevisar() {
  const { avisar } = useApp()
  const d = useConsulta(() => rpc('admin_contenido', {}), [])
  const [quitar, setQuitar] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const resolver = async (x, queda) => {
    setEnviando(true)
    try {
      if (!queda && x.tabla === 'foto') {
        const { data, error } = await supabase.storage.from('imagenes-red').remove([x.ref.split('/imagenes-red/')[1]])
        if (error || !data?.length) throw new Error('No se pudo borrar la foto')
      }
      await rpc('admin_resolver_contenido', { p_id: x.id, p_queda: queda })
      avisar(queda ? 'Se queda' : 'Se quitó'); setQuitar(null)
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false); d.recargar() }
  }
  const l = d.data ?? []
  return (
    <div className="space-y-3">
      <ErrorCaja error={d.error} onReintentar={d.recargar} />
      {d.cargando && !d.data ? <Cargando /> : !l.length ? !d.error && <Vacio icono={ShieldCheck} titulo="Nada por revisar" /> : l.map((x) => (
        <article key={x.id} className="rounded-2xl bg-white p-4 ring-2 ring-amber-300">
          <p className="text-sm font-bold text-stone-600">{DONDE[x.tabla] ?? x.tabla} · {x.autor} · {haceCuanto(x.created_at)}</p>
          {x.tabla === 'foto' ? <img src={x.ref} alt="Foto por revisar" loading="lazy" className="mt-2 max-h-64 rounded-xl" /> : <p className="mt-1 whitespace-pre-line text-base text-stone-900">{x.texto.trim()}</p>}
          {x.palabra && <p className="mt-2 inline-block rounded-full bg-amber-100 px-2.5 py-1 text-sm font-bold text-amber-900">Dice “{x.palabra}”</p>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Boton variante="contorno" disabled={enviando} onClick={() => resolver(x, true)}>Está bien</Boton>
            <Boton variante="peligro" disabled={enviando} onClick={() => setQuitar(x)}>Quitar</Boton>
          </div>
        </article>
      ))}
      <Confirmar abierta={Boolean(quitar)} titulo="¿Quitarlo?" texto={`${ALQUITAR[quitar?.tabla] ?? 'Deja de verse.'} ${quitar?.tabla === 'foto' ? '' : 'La persona no lo puede volver a poner.'}`} textoOk="Quitar" peligro cargando={enviando} onOk={() => resolver(quitar, false)} onCancelar={() => setQuitar(null)} />
    </div>
  )
}

function Palabras() {
  const { avisar } = useApp()
  const d = useConsulta(() => rpc('admin_palabras', {}), [])
  const [nueva, setNueva] = useState('')
  const cambiar = async (p, accion) => { try { await rpc('admin_palabra', { p_palabra: p, p_accion: accion }); avisar(accion ? 'Guardada' : 'Quitada de la lista'); setNueva('') } catch (e) { avisar(e.message, 'error') } finally { d.recargar() } }
  const Lista = ({ accion, titulo, texto }) => (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <h3 className="text-base font-bold">{titulo}</h3><p className="mb-2 text-sm text-stone-600">{texto}</p>
      <div className="flex flex-wrap gap-2">{(d.data ?? []).filter((x) => x.accion === accion).map((x) => (
        <span key={x.palabra} className={cx('inline-flex items-center gap-1 rounded-full pl-3 text-sm font-semibold', accion === 'bloquea' ? 'bg-red-50 text-red-900' : 'bg-amber-50 text-amber-900')}>{x.palabra}
          <button type="button" onClick={() => cambiar(x.palabra, null)} aria-label={`Quitar ${x.palabra}`} className="flex h-9 w-9 items-center justify-center"><Trash2 className="h-4 w-4" /></button></span>
      ))}</div>
    </section>
  )
  return (
    <div className="space-y-3">
      <section className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <label className="block text-base font-bold" htmlFor="palabra-nueva">Agregar palabra o frase</label>
        <input id="palabra-nueva" className={cx(inputClase, 'mt-2')} value={nueva} onChange={(e) => setNueva(e.target.value)} maxLength={40} autoCapitalize="none" />
        <div className="mt-2 grid grid-cols-2 gap-2"><Boton disabled={nueva.trim().length < 3} onClick={() => cambiar(nueva, 'bloquea')}><Plus className="h-4 w-4" /> Bloquear</Boton><Boton variante="contorno" disabled={nueva.trim().length < 3} onClick={() => cambiar(nueva, 'revisa')}><Plus className="h-4 w-4" /> Solo revisar</Boton></div>
      </section>
      <ErrorCaja error={d.error} onReintentar={d.recargar} />
      <Lista accion="bloquea" titulo="Bloqueadas" texto="No se pueden publicar ni mandar por chat." />
      <Lista accion="revisa" titulo="Dudosas" texto="Se publican y te quedan para revisar. En los chats no se revisan." />
    </div>
  )
}

export default function Contenido() {
  const [ver, setVer] = useState('revisar')
  return (
    <div className="space-y-3">
      <Segmentado valor={ver} onChange={setVer} opciones={[{ id: 'revisar', nombre: 'Por revisar' }, { id: 'palabras', nombre: 'Palabras' }]} />
      {ver === 'revisar' ? <PorRevisar /> : <Palabras />}
    </div>
  )
}
