/**
 * Contenido por revisar (054 y 055): lo que reportan las personas, lo publicado con palabras dudosas,
 * las fotos que el filtro no pudo revisar y la lista de palabras. Un chat solo sale aquí si lo reportan.
 */
import { useState } from 'react'
import { EyeOff, Flag, ShieldCheck, Trash2, Plus } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { verFotosSolicitud } from '../lib/imagen.js'
import { MOTIVOS_REPORTE } from '../components/Reportar.jsx'
import { haceCuanto } from '../lib/formato.js'
import { Boton, Cargando, Confirmar, ErrorCaja, Segmentado, Vacio, inputClase, cx } from '../components/ui.jsx'

const DONDE = { comercios: 'Negocio', productos_servicios: 'Producto o servicio', venta_garaje: 'Venta de garaje', trabajos: 'Trabajo que piden', anuncios: 'Anuncio de hoy', rutas_ambulantes: 'Vendedor ambulante', proveedores: 'Proveedor', avisos: 'Aviso', foto: 'Foto sin revisar', chat_pedido: 'Chat de un pedido', chat_dias: 'Chat con un oficio', chat_trabajo: 'Chat de un trabajo', chat_consulta: 'Preguntas a un negocio', chat_garaje: 'Chat de garaje' }
const ROL = { cliente: 'Vecino', comercio: 'Negocio', repartidor: 'Repartidor', vendedor: 'Vendedor', coordinador: 'Coordinador' }
const ALQUITAR = { comercios: 'El negocio queda pausado.', rutas_ambulantes: 'El vendedor queda pausado.', proveedores: 'El proveedor queda pausado.', foto: 'La foto se borra para siempre.', avisos: 'El aviso se borra.' }

function FotoReportada({ ruta }) {
  const [ver, setVer] = useState(false)
  const d = useConsulta(() => verFotosSolicitud([ruta]), [ruta], { activo: ver })
  if (!ver) return <Boton variante="contorno" className="mt-3 w-full" onClick={() => setVer(true)}>Ver la foto reportada</Boton>
  return d.data?.[0] ? <img src={d.data[0]} alt="Foto reportada" className="mt-3 max-h-80 rounded-xl" /> : d.data || d.error ? <p className="mt-3 text-sm text-red-700">No se pudo abrir la foto</p> : <Cargando />
}

function Conversacion({ mensajes }) {
  const [ver, setVer] = useState(false)
  if (!mensajes?.length) return null
  if (!ver) return <Boton variante="contorno" className="mt-2 w-full" onClick={() => setVer(true)}>Leer la conversación ({mensajes.length})</Boton>
  return <ul className="mt-2 max-h-72 space-y-1.5 overflow-y-auto rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">{mensajes.map((m, i) => <li key={i} className="text-base text-stone-800"><b>{ROL[m.rol] ?? m.rol}:</b> {m.texto}</li>)}</ul>
}

function Motivos({ reportes }) {
  if (!reportes?.length) return null
  const cuantos = MOTIVOS_REPORTE.map((m) => [m, reportes.filter((r) => r.motivo === m.id).length]).filter(([, n]) => n)
  const detalles = reportes.filter((r) => r.detalle)
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex flex-wrap gap-1.5">{cuantos.map(([m, n]) => <span key={m.id} className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-sm font-bold text-red-900"><Flag className="h-3.5 w-3.5" /> {n}: {m.n}</span>)}</div>
      {detalles.map((r, i) => <p key={i} className="text-base text-stone-700">“{r.detalle}”</p>)}
    </div>
  )
}

function PorRevisar() {
  const { avisar } = useApp()
  const d = useConsulta(() => rpc('admin_contenido', {}), [])
  const [quitar, setQuitar] = useState(null)
  const [suspender, setSuspender] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const suspenderlo = async () => {
    setEnviando(true)
    try { await rpc('admin_suspender', { p_perfil: suspender.autor_id }); avisar('Cuenta suspendida'); setSuspender(null) } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false); d.recargar() }
  }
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
        <article key={x.id} className={cx('rounded-2xl bg-white p-4 ring-2', x.reportes ? 'ring-red-300' : 'ring-amber-300')}>
          <p className="text-sm font-bold text-stone-600">{DONDE[x.tabla] ?? x.tabla} · {x.autor} · {haceCuanto(x.created_at)}</p>
          {x.tabla === 'foto' ? <img src={x.ref} alt="Foto por revisar" loading="lazy" className="mt-2 max-h-64 rounded-xl" /> : x.texto && <p className="mt-1 whitespace-pre-line text-base text-stone-900">{x.texto.trim()}</p>}
          <Motivos reportes={x.reportes} />
          {x.oculto && <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-sm font-bold text-amber-900"><EyeOff className="h-4 w-4" /> Oculto hasta que decidás</p>}
          {x.foto && <FotoReportada ruta={x.foto} />}
          <Conversacion mensajes={x.mensajes} />
          {x.palabra && <p className="mt-2 inline-block rounded-full bg-amber-100 px-2.5 py-1 text-sm font-bold text-amber-900">Dice “{x.palabra}”</p>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Boton variante="contorno" disabled={enviando} onClick={() => resolver(x, true)}>Está bien</Boton>
            {(!x.tabla.startsWith('chat_') || x.foto) && <Boton variante="peligro" disabled={enviando} onClick={() => setQuitar(x)}>{x.foto ? 'Quitarle fotos' : 'Quitar'}</Boton>}
            {x.reportes && x.autor_id && <Boton variante="contorno" className={cx('text-red-700', (!x.tabla.startsWith('chat_') || x.foto) && 'col-span-2')} disabled={enviando} onClick={() => setSuspender(x)}>Suspender la cuenta</Boton>}
          </div>
        </article>
      ))}
      <Confirmar abierta={Boolean(quitar)} titulo={quitar?.foto ? `¿Quitarle las fotos a ${quitar.autor}?` : '¿Quitarlo?'} texto={quitar?.foto ? 'La foto se borra esta madrugada y esta cuenta ya no manda fotos a nadie. Si muestra un delito, denuncialo antes a la PNC o a la Fiscalía.' : `${ALQUITAR[quitar?.tabla] ?? 'Deja de verse.'} ${quitar?.tabla === 'foto' ? '' : 'La persona no lo puede volver a poner.'}`} textoOk="Quitar" peligro cargando={enviando} onOk={() => resolver(quitar, false)} onCancelar={() => setQuitar(null)} />
      <Confirmar abierta={Boolean(suspender)} titulo={`¿Suspender a ${suspender?.autor ?? ''}?`} texto="No podrá publicar, pedir ni escribir, y lo suyo deja de verse. Sus negocios quedan pausados. Se reactiva en Personas." textoOk="Suspender" peligro cargando={enviando} onOk={suspenderlo} onCancelar={() => setSuspender(null)} />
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
