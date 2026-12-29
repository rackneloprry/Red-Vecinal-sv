/** El oficio ve lo que piden los vecinos cerca, da precio o pide ir a ver, y sigue lo pactado (migración 040). */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Camera, Hammer, MapPin } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { PARA_CUANDO, cuandoVisita, nombreOficio, useAbrirChat } from '../lib/trabajos.js'
import { direccionTexto, haceCuanto, hoyLocal, usd } from '../lib/formato.js'
import MePiden, { sinLeer } from './MePiden.jsx'
import { esAlquiler } from '../lib/negocio.js'
import { hoySV } from '../lib/agendaDias.js'
import { Preguntas, sinLeerDe, usePreguntas } from '../components/Preguntas.jsx'
import Reportar from '../components/Reportar.jsx'
import ChatTrabajo, { BotonEscribir, PorContestar, textoContactar } from '../components/ChatTrabajo.jsx'
import { Boton, Campo, Cargando, ErrorCaja, Hoja, Segmentado, Vacio, inputClase, cx } from '../components/ui.jsx'

const num = (t) => Number(String(t ?? '').replace(',', '.')) || 0

export default function Trabajos({ comercio }) {
  const { sesion, avisar, taxonomia } = useApp()
  const uid = sesion?.user?.id
  const [elegida, setVista] = useState(null)
  const [proponer, setProponer] = useState(null) // { t, tipo, p }
  const d = useConsulta(async () => {
    const [subs, trabajos] = await Promise.all([
      q(supabase.from('comercio_subcategorias').select('subcategorias(slug)').eq('comercio_id', comercio.id)),
      q(supabase.from('trabajos').select('*, colonias(corto), trabajos_contacto(nombre, pasaje, casa, referencia), propuestas(*), mensajes_trabajo(id, comercio_id, rol, texto, audio_path, leido_at, created_at)').neq('cliente_id', uid).order('created_at', { ascending: false }).limit(100)),
    ])
    const hago = subs.map((s) => s.subcategorias?.slug)
    return trabajos.map((t) => ({ ...t, mia: t.propuestas.find((p) => p.comercio_id === comercio.id) ?? null, chat: t.mensajes_trabajo.filter((m) => m.comercio_id === comercio.id), nuevos: t.mensajes_trabajo.filter((m) => m.comercio_id === comercio.id && m.rol === 'cliente' && !m.leido_at).length, contacto: [t.trabajos_contacto].flat()[0] ?? null, hago: t.oficio === 'otro' || hago.includes(t.oficio) || hago.includes('manitas') }))
  }, [comercio.id, uid], { tablas: [{ tabla: 'trabajos' }, { tabla: 'propuestas', filtro: `comercio_id=eq.${comercio.id}` }, { tabla: 'mensajes_trabajo', filtro: `comercio_id=eq.${comercio.id}` }] })
  const dias = useConsulta(async () => (await q(supabase.from('solicitudes_dias').select('*, colonias(corto), solicitudes_dias_contacto(nombre, pasaje, casa, referencia), mensajes_dias(id, rol, texto, audio_path, leido_at, created_at)').eq('comercio_id', comercio.id).neq('estado', 'cancelada').order('desde').limit(200)))
    .filter((s) => s.estado !== 'aprobada' || s.hasta >= hoySV()), [comercio.id], { tablas: [{ tabla: 'solicitudes_dias', filtro: `comercio_id=eq.${comercio.id}` }, { tabla: 'mensajes_dias' }] })
  const preguntas = usePreguntas('comercio', comercio.id)
  const pregunta = useSearchParams()[0].get('hablarpregunta') // viene de un aviso
  const piden = dias.data ?? []
  const porAprobar = piden.filter((s) => s.estado === 'pendiente' || sinLeer(s)).length + (preguntas.data ?? []).filter((c) => sinLeerDe(c, 'comercio')).length
  const todos = d.data ?? []
  const cerca = todos.filter((t) => t.estado === 'abierto' && t.hago && (!t.mia || t.mia.estado === 'retirada'))
  const mios = todos.filter((t) => t.mia && (t.mia.estado === 'aceptada' || (t.mia.estado === 'enviada' && t.estado === 'abierto')))
  const [chat, setChat] = useState(null)
  useAbrirChat(Boolean(d.data), (tid) => setChat(todos.find((t) => t.id === tid) ?? null))
  const [chatDias, setChatDias] = useState(null)
  useAbrirChat(Boolean(dias.data), (id) => { setVista('piden'); setChatDias(piden.find((s) => s.id === id) ?? null) }, 'hablardias')
  useEffect(() => { if (pregunta) setVista('piden') }, [pregunta])
  const vista = elegida ?? (porAprobar || esAlquiler(taxonomia, comercio) ? 'piden' : 'cerca')
  const lista = vista === 'piden' ? [] : vista === 'cerca' ? cerca : mios
  const retirar = async (p) => { try { await rpc('responder_propuesta_trabajo', { p_id: p.id, p_accion: 'retirar' }); avisar('Propuesta retirada'); d.recargar() } catch (e) { avisar(e.message, 'error') } }
  return (
    <section className="space-y-3">
      <Segmentado valor={vista} onChange={setVista} opciones={[{ id: 'cerca', nombre: 'Cerca', cuenta: cerca.length }, { id: 'piden', nombre: 'Me piden', cuenta: porAprobar }, { id: 'mios', nombre: 'Mis trabajos', cuenta: mios.length }]} />
      <ErrorCaja error={d.error} onReintentar={d.recargar} />
      {vista === 'piden' && <ErrorCaja error={dias.error} onReintentar={dias.recargar} />}
      {vista === 'piden' ? (dias.cargando && !dias.data ? <Cargando /> : <><Preguntas rol="comercio" d={preguntas} />{(piden.length > 0 || !preguntas.data?.length) && <MePiden comercio={comercio} solicitudes={piden} onCambio={dias.recargar} onChat={setChatDias} />}</>) : d.cargando && !d.data ? <Cargando /> : !lista.length && <Vacio icono={Hammer} titulo={vista === 'cerca' ? 'No hay trabajos nuevos cerca' : 'Todavía no tenés trabajos'} texto={vista === 'cerca' ? 'Te avisamos cuando un vecino pida algo que vos hacés.' : 'Aquí quedan tus propuestas y lo que te acepten.'} />}
      {lista.map((t) => <Tarjeta key={t.id} t={t} onProponer={(tipo) => setProponer({ t, tipo, p: t.mia })} onRetirar={() => retirar(t.mia)} onChat={() => setChat(t)} />)}
      {chat && <ChatTrabajo trabajo={chat} comercioId={comercio.id} rol="comercio" titulo={chat.contacto?.nombre ?? 'Chat con el vecino'} onCerrar={() => { setChat(null); d.recargar() }} />}
      {chatDias && <ChatTrabajo trabajo={chatDias} rol="comercio" titulo={chatDias.alias} onCerrar={() => { setChatDias(null); dias.recargar() }} />}
      {proponer && <Proponer comercio={comercio} {...proponer} onCerrar={() => setProponer(null)} onListo={() => { setProponer(null); setVista('mios'); d.recargar() }} />}
    </section>
  )
}

function Tarjeta({ t, onProponer, onRetirar, onChat }) {
  const { taxonomia } = useApp()
  const { mia: p, contacto: c } = t
  const mandada = p && p.estado !== 'retirada'
  return (
    <article className={cx('rounded-2xl bg-white p-4 ring-1', t.estado === 'pactado' ? 'ring-2 ring-vecinal-500' : 'ring-stone-200')}>
      <p className="flex flex-wrap items-center gap-x-2 text-sm font-bold text-vecinal-700">{nombreOficio(taxonomia, t.oficio)}<span className={cx('rounded-full px-2 py-0.5 text-xs', t.para_cuando === 'urgente' ? 'bg-red-100 text-red-800' : 'bg-stone-100 text-stone-700')}>{PARA_CUANDO[t.para_cuando]}</span></p>
      <p className="mt-1 whitespace-pre-line text-lg font-bold leading-snug text-stone-900">{t.descripcion}</p>
      <p className="mt-1 text-[15px] text-stone-700">{[t.medidas && `Mide ${t.medidas}`, t.presupuesto && `Ofrece ${usd(t.presupuesto)}`, t.pide === 'visita' ? 'Pide que vayan a ver' : 'Quiere precio'].filter(Boolean).join(' · ')}</p>
      <p className="mt-1 flex items-center gap-1 text-sm text-stone-500"><MapPin className="h-4 w-4" /> {t.colonias?.corto} · {haceCuanto(t.created_at)}</p>
      {t.fotos.length > 0 ? <div className="mt-2 flex gap-2 overflow-x-auto">{t.fotos.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="Foto del trabajo" className="h-28 w-28 shrink-0 rounded-xl object-cover" /></a>)}</div>
        : <p className="mt-1 flex items-center gap-1 text-sm text-stone-500"><Camera className="h-4 w-4" /> Sin fotos</p>}
      {mandada && (
        <div className="mt-3 rounded-xl bg-stone-50 p-3 text-[15px] ring-1 ring-stone-200">
          <p className="font-bold text-stone-900">{p.estado === 'aceptada' ? `${t.estado === 'terminado' ? 'Terminado' : 'Trato hecho'}: ${usd(p.total)}` : p.tipo === 'precio' ? `Mandaste ${usd(p.total)}. Falta que responda` : p.visita_ok ? `Te esperan el ${cuandoVisita(p.visita_at)}` : `Propusiste ir el ${cuandoVisita(p.visita_at)}. Falta que responda`}</p>
          {p.adelanto > 0 && p.estado === 'aceptada' && <p className="text-stone-600">Adelanto acordado: {usd(p.adelanto)}</p>}
          {c && <><p className="mt-2 text-stone-800"><b>{c.nombre}</b> · {direccionTexto(c)}{c.referencia ? ` · ${c.referencia}` : ''}</p></>}
        </div>
      )}
      {(t.estado === 'abierto' || p?.estado === 'aceptada') && <><PorContestar mensajes={t.chat} rol="comercio" /><BotonEscribir className="mt-2 min-h-[48px] w-full text-base" texto={textoContactar(t.chat, 'comercio', t.descripcion)} sinLeer={t.nuevos} onClick={onChat} /></>}
      {t.estado === 'abierto' && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Boton onClick={() => onProponer('precio')}>{mandada && p.tipo === 'precio' ? 'Cambiar precio' : 'Dar precio'}</Boton>
          {mandada ? <Boton variante="contorno" onClick={onRetirar}>Ya no puedo</Boton> : <Boton variante="contorno" onClick={() => onProponer('visita')}>Ir a ver</Boton>}
        </div>
      )}
      {t.estado === 'abierto' && <Reportar tabla="trabajos" refId={t.id} className="-mb-2" />}
    </article>
  )
}

function Proponer({ comercio, t, tipo, p, onCerrar, onListo }) {
  const { avisar } = useApp()
  const [f, setF] = useState({ mano_obra: p?.mano_obra ?? '', materiales: p?.materiales ?? '', dias: p?.dias ?? '', adelanto: p?.adelanto ?? '', nota: p?.nota ?? '', fecha: hoyLocal(1), hora: '08:00' })
  const [pongo, setPongo] = useState(p?.materiales != null)
  const [gastos, setGastos] = useState('')
  const [enviando, setEnviando] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const total = num(f.mano_obra) + (pongo ? num(f.materiales) : 0)
  const enviar = async () => {
    setEnviando(true)
    try {
      await rpc('proponer_trabajo', { p: { trabajo_id: t.id, comercio_id: comercio.id, tipo, nota: f.nota, ...(tipo === 'visita' ? { visita_at: `${f.fecha}T${f.hora}:00-06:00` }
        : { mano_obra: num(f.mano_obra), materiales: pongo ? num(f.materiales) : '', dias: parseInt(f.dias, 10) || '', adelanto: num(f.adelanto) || '' }) } })
      avisar('Enviado. Te avisamos cuando responda'); onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }
  const lado = (a) => cx('min-h-[48px] rounded-xl border-2 px-2 text-[15px] font-bold', a ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-800' : 'border-stone-200 bg-white text-stone-700')
  const grande = cx(inputClase, 'text-xl font-bold')
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={tipo === 'visita' ? '¿Cuándo podés ir?' : 'Tu precio'} pie={<Boton tamano="lg" className="w-full" cargando={enviando} disabled={tipo === 'precio' && num(f.mano_obra) <= 0} onClick={enviar}>{tipo === 'visita' ? 'Proponer visita' : `Mandar precio · ${usd(total)}`}</Boton>}>
      <div className="space-y-4">
        {tipo === 'visita' ? (
          <div className="grid grid-cols-2 gap-3"><Campo etiqueta="Día"><input type="date" min={hoyLocal(0)} className={inputClase} value={f.fecha} onChange={set('fecha')} /></Campo><Campo etiqueta="Hora"><input type="time" className={inputClase} value={f.hora} onChange={set('hora')} /></Campo></div>
        ) : (
          <>
            <Campo etiqueta="Tu trabajo (mano de obra) $"><input className={grande} inputMode="decimal" value={f.mano_obra} onChange={set('mano_obra')} placeholder="0.00" /></Campo>
            <div><p className="mb-2 text-sm font-semibold text-stone-700">¿Quién pone los materiales?</p><div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => setPongo(false)} className={lado(!pongo)}>El vecino</button><button type="button" onClick={() => setPongo(true)} className={lado(pongo)}>Yo los pongo</button></div></div>
            {pongo && <Campo etiqueta="Materiales $"><input className={grande} inputMode="decimal" value={f.materiales} onChange={set('materiales')} placeholder="0.00" /></Campo>}
            <div className="grid grid-cols-2 gap-3"><Campo etiqueta="Días de trabajo"><input className={inputClase} inputMode="numeric" value={f.dias} onChange={set('dias')} placeholder="3" /></Campo><Campo etiqueta="Adelanto $"><input className={inputClase} inputMode="decimal" value={f.adelanto} onChange={set('adelanto')} placeholder="Opcional" /></Campo></div>
            <div className="rounded-xl bg-maiz-50 p-3 ring-1 ring-maiz-200">
              <Campo etiqueta="¿Cuánto gastás vos? Ayudante, pasajes… $"><input className={inputClase} inputMode="decimal" value={gastos} onChange={(e) => setGastos(e.target.value)} placeholder="0.00" /></Campo>
              <p className="mt-2 text-base text-stone-800">Te quedan <b className={num(f.mano_obra) - num(gastos) < 0 ? 'text-red-700' : 'text-vecinal-700'}>{usd(num(f.mano_obra) - num(gastos))}</b>{num(f.dias) >= 1 && ` · ${usd((num(f.mano_obra) - num(gastos)) / Math.floor(num(f.dias)))} por día`}</p>
              <p className="text-xs text-stone-500">Esta cuenta solo la ves vos. No se manda ni se guarda.</p>
            </div>
          </>
        )}
        <Campo etiqueta={tipo === 'visita' ? 'Mensaje o pregunta' : 'Qué incluye'}><textarea rows={3} maxLength={600} className={inputClase} value={f.nota} onChange={set('nota')} placeholder={tipo === 'visita' ? 'Ej. ¿la pared ya tiene cimiento?' : 'Ej. pegar bloque, repellar y dejar limpio'} /></Campo>
      </div>
    </Hoja>
  )
}
