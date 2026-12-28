/** El vecino publica lo que necesita y los oficios le dan precio o piden ir a ver (migración 040). */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarCheck, ChevronDown, ChevronRight, ClipboardList, Hammer, Star } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { PARA_CUANDO, cuandoVisita, nombreOficio, oficiosDe, soloTel, useAbrirChat } from '../lib/trabajos.js'
import { direccionCompleta, haceCuanto, usd } from '../lib/formato.js'
import { Boton, Campo, Confirmar, Hoja, InsigniaDemo, SubirFoto, inputClase, cx } from '../components/ui.jsx'
import { FotoAmpliable } from '../components/VisorFoto.jsx'
import ChatTrabajo, { BotonEscribir, textoContactar } from '../components/ChatTrabajo.jsx'
import PedirDias from '../components/PedirDias.jsx'
import { Preguntas, sinLeerDe, usePreguntas } from '../components/Preguntas.jsx'
import MisDias, { diasNuevos, useMisDias } from './MisDias.jsx'
import { FormUbicacion } from './Ubicacion.jsx'

export default function Necesito() {
  const { sesion } = useApp()
  const uid = sesion?.user?.id
  const [nuevo, setNuevo] = useState(false)
  const mios = useConsulta(() => q(supabase.from('trabajos').select('*, propuestas(*, comercios(id, nombre, telefono_contacto, es_demo, dias_laborales)), mensajes_trabajo(id, comercio_id, rol, leido_at, created_at, comercios(nombre, telefono_contacto))').eq('cliente_id', uid).in('estado', ['abierto', 'pactado']).order('created_at', { ascending: false })), [uid],
    { activo: Boolean(uid), tablas: uid ? [{ tabla: 'trabajos', filtro: `cliente_id=eq.${uid}` }, { tabla: 'propuestas' }, { tabla: 'mensajes_trabajo' }] : [] })
  const preguntas = usePreguntas('cliente', uid)
  const dias = useMisDias(uid)
  // Lo mío va en su propio apartado: aquí solo se ve cuánto hay y si llegó algo nuevo
  const [abierto, setAbierto] = useState(false)
  const [params, setParams] = useSearchParams()
  const pide = ['mias', 'hablar', 'hablardias', 'hablarpregunta'].some((k) => params.has(k)) // desde un aviso o el menú
  useEffect(() => {
    if (!pide) return
    setAbierto(true)
    if (params.has('mias')) setParams((p) => { p.delete('mias'); return p }, { replace: true })
  }, [pide]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = (mios.data?.length ?? 0) + (dias.data?.length ?? 0) + (preguntas.data?.length ?? 0)
  const nuevas = (mios.data ?? []).filter((t) => t.mensajes_trabajo.some((m) => m.rol === 'comercio' && !m.leido_at) || (t.estado === 'abierto' && t.propuestas.some((p) => p.estado === 'enviada' && !p.visita_ok))).length
    + diasNuevos(dias.data) + (preguntas.data ?? []).filter((c) => sinLeerDe(c, 'cliente')).length
  const [chat, setChat] = useState(null) // { trabajo, comercioId, nombre }
  useAbrirChat(Boolean(mios.data), (tid, cid) => {
    const t = mios.data.find((x) => x.id === tid)
    if (t) setChat({ trabajo: t, comercioId: cid, nombre: (t.propuestas.find((p) => p.comercio_id === cid) ?? t.mensajes_trabajo.find((m) => m.comercio_id === cid))?.comercios?.nombre })
  })
  return (
    <div className="space-y-3">
      <button type="button" onClick={async () => { if (await pedirAutorizacion()) setNuevo(true) }} className="flex w-full items-center gap-3 rounded-2xl bg-comal-500 p-4 text-left text-white active:scale-[.99]">
        <Hammer className="h-8 w-8 shrink-0" />
        <span><span className="block text-lg font-black leading-tight">¿Necesitás algo específico?</span><span className="text-[15px]">Publicalo para recibir ofertas y cotizaciones</span></span>
      </button>
      {total > 0 && (
        <button type="button" onClick={() => setAbierto(true)} className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl bg-white px-4 text-left ring-1 ring-stone-200 active:scale-[.99]">
          <ClipboardList className="h-6 w-6 shrink-0 text-vecinal-700" />
          <span className="flex-1 text-base font-bold text-stone-900">Mis publicaciones</span>
          {nuevas > 0 && <span className="rounded-full bg-comal-500 px-2 py-0.5 text-sm font-black text-white">{nuevas} {nuevas === 1 ? 'nueva' : 'nuevas'}</span>}
          <ChevronRight className="h-5 w-5 shrink-0 text-stone-400" />
        </button>
      )}
      {abierto && (
        <Hoja abierta onCerrar={() => setAbierto(false)} titulo="Mis publicaciones">
          <div className="space-y-3">
            {mios.data && dias.data && preguntas.data && total === 0 && <p className="py-8 text-center text-base text-stone-600">No tenés publicaciones ni solicitudes.</p>}
            {(mios.data ?? []).map((t) => <MiTrabajo key={t.id} t={t} onCambio={mios.recargar} onChat={(comercioId, nombre) => setChat({ trabajo: t, comercioId, nombre })} />)}
            {(dias.data?.length > 0 || preguntas.data?.length > 0) && mios.data?.length > 0 && <h3 className="pt-2 text-lg font-black text-stone-900">Días y preguntas</h3>}
            <MisDias d={dias} />
            <Preguntas rol="cliente" d={preguntas} />
          </div>
        </Hoja>
      )}
      {chat && <ChatTrabajo trabajo={chat.trabajo} comercioId={chat.comercioId} telefono={telDe(chat)} rol="cliente" titulo={chat.nombre ?? 'Chat'} onCerrar={() => { setChat(null); mios.recargar() }} />}
      {nuevo && <Publicar onCerrar={() => setNuevo(false)} onListo={() => { setNuevo(false); mios.recargar(); setAbierto(true) }} />}
    </div>
  )
}

// Teléfono del oficio con el que se está hablando
function telDe({ trabajo: t, comercioId }) {
  const c = (t.propuestas.find((p) => p.comercio_id === comercioId) ?? t.mensajes_trabajo.find((m) => m.comercio_id === comercioId))?.comercios
  return c?.telefono_contacto
}

function Publicar({ onCerrar, onListo }) {
  const { taxonomia, perfil, ubicacion, setUbicacion, zona, avisar } = useApp()
  const [f, setF] = useState({ oficio: '', descripcion: '', medidas: '', presupuesto: '', pide: 'precio', para_cuando: 'sin_prisa', telefono: perfil?.telefono ?? '' })
  const [fotos, setFotos] = useState([])
  const [mas, setMas] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const poner = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const conDireccion = direccionCompleta(ubicacion)
  const listo = f.oficio && f.descripcion.trim().length >= 5 && soloTel(f.telefono).length >= 8
  const enviar = async () => {
    if (!(await pedirAutorizacion())) return
    setEnviando(true)
    try {
      await rpc('publicar_trabajo', { p: { ...f, telefono: undefined, presupuesto: f.presupuesto.replace(',', '.'), fotos, contacto: { ...ubicacion, nombre: ubicacion.nombre || perfil?.nombre, telefono: f.telefono } } })
      avisar('Publicado. Te avisamos cuando te respondan'); onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }
  const opcion = (activo) => cx('min-h-[48px] rounded-xl border-2 px-3 text-[15px] font-bold', activo ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-800' : 'border-stone-200 bg-white text-stone-700')
  if (!conDireccion) return <Hoja abierta onCerrar={onCerrar} titulo="¿Dónde es el trabajo?"><FormUbicacion inicial={ubicacion ?? { colonia_id: zona?.colonia_id }} textoBoton="Seguir" onGuardar={(u) => setUbicacion({ ...ubicacion, ...u })} /></Hoja>
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="¿Qué necesitás?" pie={<Boton tamano="lg" className="w-full" disabled={!listo} cargando={enviando} onClick={enviar}>Publicar</Boton>}>
      <div className="space-y-5">
        <div><p className="mb-2 text-sm font-semibold text-stone-700">Tipo de trabajo</p>
          <div className="flex flex-wrap gap-2">{[...oficiosDe(taxonomia), { slug: 'otro', nombre: 'Varios o no sé' }].map((o) => <button key={o.slug} type="button" aria-pressed={f.oficio === o.slug} onClick={() => poner('oficio', o.slug)} className={opcion(f.oficio === o.slug)}>{o.nombre}</button>)}</div></div>
        <Campo etiqueta="Contá qué necesitás"><textarea rows={3} maxLength={1000} className={inputClase} value={f.descripcion} onChange={(e) => poner('descripcion', e.target.value)} placeholder="Ej. terminar un muro que quedó a medias" /></Campo>
        <div><p className="mb-2 text-sm font-semibold text-stone-700">Fotos <span className="font-normal text-stone-500">(ayudan mucho)</span></p>
          <div className="grid grid-cols-3 gap-2">{[...fotos, ...(fotos.length < 3 ? [null] : [])].map((u, i) => <SubirFoto key={u ?? 'nueva'} compacto carpeta="trabajos" valor={u} onChange={(n) => setFotos((l) => (n ? [...l.filter((_, k) => k !== i), n] : l.filter((_, k) => k !== i)))} />)}</div>
          <p className="mt-1 text-xs text-stone-500">Que no se vea el número de tu casa ni personas.</p></div>
        <div><p className="mb-2 text-sm font-semibold text-stone-700">¿Qué preferís?</p>
          <div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => poner('pide', 'precio')} className={opcion(f.pide === 'precio')}>Que me den precio</button><button type="button" onClick={() => poner('pide', 'visita')} className={opcion(f.pide === 'visita')}>Que vengan a ver</button></div></div>
        <div><p className="mb-2 text-sm font-semibold text-stone-700">¿Para cuándo?</p>
          <div className="grid grid-cols-3 gap-2">{Object.entries(PARA_CUANDO).map(([k, n]) => <button key={k} type="button" onClick={() => poner('para_cuando', k)} className={opcion(f.para_cuando === k)}>{n}</button>)}</div></div>
        {!mas ? <button type="button" onClick={() => setMas(true)} className="flex min-h-[44px] items-center gap-1 text-[15px] font-bold text-vecinal-700"><ChevronDown className="h-5 w-5" /> Agregar medidas o lo que ofrezco pagar</button> : (
          <div className="grid grid-cols-2 gap-3">
            <Campo etiqueta="Medidas"><input className={inputClase} maxLength={120} value={f.medidas} onChange={(e) => poner('medidas', e.target.value)} placeholder="6 m x 2 m" /></Campo>
            <Campo etiqueta="Ofrezco $"><input className={inputClase} inputMode="decimal" value={f.presupuesto} onChange={(e) => poner('presupuesto', e.target.value)} placeholder="Opcional" /></Campo>
          </div>
        )}
        <Campo etiqueta="Tu teléfono" ayuda="No se publica ni se comparte. Si lo necesitan para llamarte, te piden permiso."><input className={inputClase} inputMode="tel" value={f.telefono} onChange={(e) => poner('telefono', e.target.value)} placeholder="7000-0000" /></Campo>
        <p className="text-sm text-stone-600">Tu dirección la ve solo la persona a la que le aceptés la visita o el precio.</p>
      </div>
    </Hoja>
  )
}

function MiTrabajo({ t, onCambio, onChat }) {
  const { taxonomia, avisar, abrirPerfil } = useApp()
  const [cerrar, setCerrar] = useState(false)
  const [aceptar, setAceptar] = useState(null)
  const [dias, setDias] = useState(null)
  const props = t.propuestas.filter((p) => p.estado === 'enviada' || p.estado === 'aceptada').sort((a, b) => (a.tipo === b.tipo ? a.total - b.total : a.tipo === 'precio' ? -1 : 1))
  const nuevos = (cid) => t.mensajes_trabajo.filter((m) => m.comercio_id === cid && m.rol === 'comercio' && !m.leido_at).length
  // Oficios que preguntaron algo y todavía no mandan precio
  const preguntan = t.estado !== 'abierto' ? [] : [...new Map(t.mensajes_trabajo.filter((m) => !t.propuestas.some((p) => p.comercio_id === m.comercio_id && p.estado !== 'retirada')).map((m) => [m.comercio_id, m.comercios?.nombre])).entries()]
  const hacer = async (fn, texto) => { try { await fn(); avisar(texto); onCambio() } catch (e) { avisar(e.message, 'error') } }
  const responder = (p, accion, texto) => hacer(() => rpc('responder_propuesta_trabajo', { p_id: p.id, p_accion: accion }), texto)
  return (
    <article className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-vecinal-700">{t.estado === 'pactado' && 'Trato hecho · '}{nombreOficio(taxonomia, t.oficio)}</p>
          <p className="line-clamp-2 text-base font-bold text-stone-900">{t.descripcion}</p>
        </div>
        {t.fotos?.[0] && <FotoAmpliable src={t.fotos[0]} titulo={t.descripcion} className="h-24 w-24 rounded-xl ring-1 ring-stone-200" />}
      </div>
      <ul className="mt-2 space-y-2">
        {props.map((p) => {
          return (
            <li key={p.id} className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
              <button type="button" onClick={() => abrirPerfil(p.comercio_id)} className="flex min-h-[32px] w-full items-center gap-1 text-left font-black text-stone-900 underline underline-offset-2">{p.comercios?.nombre} <InsigniaDemo visible={p.comercios?.es_demo} /><Star className="h-4 w-4 text-stone-400" /></button>
              {p.tipo === 'precio' ? <>
                <p className="text-2xl font-black text-stone-900">{usd(p.total)}</p>
                <p className="text-sm text-stone-600">Trabajo {usd(p.mano_obra)} · {p.materiales == null ? 'los materiales los ponés vos' : `materiales ${usd(p.materiales)}`}{p.dias ? ` · ${p.dias} ${p.dias === 1 ? 'día' : 'días'}` : ''}{p.adelanto > 0 ? ` · pide ${usd(p.adelanto)} de adelanto` : ''}</p>
              </> : <p className="flex items-center gap-1.5 text-[15px] font-bold text-sky-800"><CalendarCheck className="h-5 w-5 shrink-0" /> {p.visita_ok ? 'Llega' : 'Puede ir a ver'} el {cuandoVisita(p.visita_at)}</p>}
              {p.nota && <p className="mt-1 text-[15px] text-stone-700">{p.nota}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                {t.estado === 'abierto' && p.tipo === 'precio' && <Boton onClick={() => setAceptar(p)}>Acepto</Boton>}
                {t.estado === 'pactado' && <Boton onClick={() => setDias(p.comercios)}>Elegir los días</Boton>}
                {t.estado === 'abierto' && p.tipo === 'visita' && !p.visita_ok && <Boton onClick={() => responder(p, 'visita', 'Listo: ya puede ver tu dirección')}>Que venga</Boton>}
                <BotonEscribir texto={textoContactar(t.mensajes_trabajo.filter((m) => m.comercio_id === p.comercio_id), 'cliente')} sinLeer={nuevos(p.comercio_id)} onClick={() => onChat(p.comercio_id, p.comercios?.nombre)} />
                {t.estado === 'abierto' && <button type="button" onClick={() => responder(p, 'rechazar', 'Listo, ya no te aparece')} className="min-h-[44px] px-2 text-sm font-bold text-stone-600 underline">No, gracias</button>}
              </div>
            </li>
          )
        })}
        {preguntan.map(([cid, nombre]) => (
          <li key={cid} className="flex items-center justify-between gap-2 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
            <button type="button" onClick={() => abrirPerfil(cid)} className="min-h-[44px] text-left font-black text-stone-900 underline underline-offset-2">{nombre}</button>
            <BotonEscribir texto="Ver mensaje" sinLeer={nuevos(cid)} onClick={() => onChat(cid, nombre)} />
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-center justify-between"><span className="text-xs text-stone-500">{haceCuanto(t.created_at)}</span>
        <button type="button" onClick={() => setCerrar(true)} className={cx('min-h-[44px] text-sm', t.estado === 'pactado' ? 'font-bold text-stone-700 underline' : 'px-2 text-stone-500')}>{t.estado === 'pactado' ? 'Ya terminó el trabajo' : 'Quitar'}</button></div>
      {dias && <PedirDias comercio={dias} descripcion={t.descripcion.slice(0, 500)} onCerrar={() => setDias(null)} />}
      <Confirmar abierta={cerrar} titulo={t.estado === 'pactado' ? '¿Ya terminó el trabajo?' : '¿Quitar lo que publicaste?'} texto={t.estado === 'pactado' ? 'Queda como terminado.' : 'Los que te respondieron ya no lo van a ver.'} textoOk="Sí" onOk={() => { setCerrar(false); hacer(() => rpc('cerrar_trabajo', { p_id: t.id }), 'Listo') }} onCancelar={() => setCerrar(false)} />
      <Confirmar abierta={Boolean(aceptar)} titulo={`¿Aceptás ${usd(aceptar?.total ?? 0)}?`} texto={`${aceptar?.comercios?.nombre ?? ''} va a ver tu dirección. Tu número no, a menos que lo autoricés en el chat. El pago lo arreglan entre ustedes: la app no recibe dinero.`} textoOk="Acepto" onOk={() => { const p = aceptar; setAceptar(null); responder(p, 'aceptar', 'Trato hecho') }} onCancelar={() => setAceptar(null)} />
    </article>
  )
}
