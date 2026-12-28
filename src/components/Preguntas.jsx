/** Preguntas de los vecinos a un oficio (migración 048): una pregunta, y el chat se abre cuando responde. */
import { useState } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { hoySV } from '../lib/agendaDias.js'
import { haceCuanto } from '../lib/formato.js'
import { useAbrirChat } from '../lib/trabajos.js'
import ChatTrabajo, { BotonEscribir } from './ChatTrabajo.jsx'
import { BotonLlamar } from './Llamada.jsx'
import { Boton, Cargando, ErrorCaja, Hoja, inputClase } from './ui.jsx'

const CAMPOS = '*, comercios(id, nombre, telefono_contacto, recibe_llamadas), mensajes_consulta(id, rol, texto, audio_path, es_llamada, leido_at, created_at)'
const hace30 = () => new Date(Date.now() - 30 * 864e5).toISOString()
const corto = (n) => n?.split(' —')[0] ?? 'el oficio'
export const chatAbierto = (c) => Boolean(c?.respondida_at && c.ultimo_at > hace30())
export const sinLeerDe = (c, rol) => c.mensajes_consulta.filter((m) => m.rol !== rol && !m.leido_at).length

/** rol 'cliente': las mías. rol 'comercio': las que le hacen a ese negocio. */
export function usePreguntas(rol, id) {
  const col = rol === 'cliente' ? 'cliente_id' : 'comercio_id'
  return useConsulta(async () => (await q(supabase.from('consultas').select(CAMPOS).eq(col, id).gt('ultimo_at', hace30()).order('ultimo_at', { ascending: false }).limit(50))).filter((c) => c.mensajes_consulta.length), [rol, id],
    { activo: Boolean(id), tablas: id ? [{ tabla: 'consultas', filtro: `${col}=eq.${id}` }, { tabla: 'mensajes_consulta' }] : [] })
}

export function Preguntas({ rol, d }) {
  const [chat, setChat] = useState(null)
  useAbrirChat(Boolean(d.data), (id) => setChat(id), 'hablarpregunta')
  const lista = d.data ?? []
  const abierta = lista.find((c) => c.id === chat)
  return (
    <>
      <ErrorCaja error={d.error} onReintentar={d.recargar} />
      {lista.map((c) => {
        const ultimo = [...c.mensajes_consulta].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0]
        const nuevos = sinLeerDe(c, rol)
        const quien = rol === 'comercio' ? c.alias : corto(c.comercios?.nombre)
        const titulo = ultimo.es_llamada ? (ultimo.rol === rol ? `Llamaste a ${quien}` : `${quien} te llamó`) : ultimo.rol !== rol ? (rol === 'comercio' && !c.respondida_at ? `${quien} pregunta` : `${quien} te respondió`) : rol === 'cliente' && !chatAbierto(c) ? `Le preguntaste a ${quien}` : `Le escribiste a ${quien}`
        return (
          <article key={c.id} className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
            <p className="flex items-center gap-2 text-[15px] font-bold text-vecinal-700"><MessageCircleQuestion className="h-5 w-5 shrink-0" /><span className="min-w-0 flex-1 truncate">{titulo}</span><span className="shrink-0 text-sm font-normal text-stone-500">{haceCuanto(ultimo.created_at)}</span></p>
            <p className="mt-1 line-clamp-3 text-base text-stone-900">{ultimo.audio_path ? '🎤 Nota de voz' : ultimo.texto}</p>
            <BotonEscribir className="mt-3 min-h-[48px] w-full text-base" sinLeer={nuevos} texto={rol === 'comercio' && ultimo.rol === 'cliente' ? 'Responder' : 'Ver chat'} onClick={() => setChat(c.id)} />
          </article>
        )
      })}
      {abierta && <ChatConsulta c={abierta} rol={rol} onCerrar={() => { setChat(null); d.recargar() }} />}
    </>
  )
}

function ChatConsulta({ c, rol, onCerrar }) {
  return <ChatTrabajo tipo="consulta" trabajo={c} rol={rol} titulo={rol === 'comercio' ? c.alias : corto(c.comercios?.nombre)} telefono={c.comercios?.telefono_contacto} llamadas={rol === 'comercio' || c.comercios?.recibe_llamadas !== false}
    espera={rol === 'cliente' && !chatAbierto(c) ? `Te avisamos cuando ${corto(c.comercios?.nombre)} te responda.` : null} onCerrar={onCerrar} />
}

/** Desde el perfil: pregunta la primera vez; después muestra la conversación. */
export function Contactar({ comercio, onCerrar }) {
  const { sesion, avisar } = useApp()
  const uid = sesion?.user?.id
  const quien = corto(comercio.nombre)
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const d = useConsulta(async () => {
    if (!uid) return {}
    const [consulta, dias] = await Promise.all([
      q(supabase.from('consultas').select(CAMPOS).eq('cliente_id', uid).eq('comercio_id', comercio.id).maybeSingle()),
      q(supabase.from('solicitudes_dias').select('*').eq('cliente_id', uid).eq('comercio_id', comercio.id).neq('estado', 'cancelada').gte('hasta', hoySV()).order('created_at', { ascending: false }).limit(1)),
    ])
    return { consulta, solicitud: dias[0] }
  }, [uid, comercio.id], { tablas: uid ? [{ tabla: 'consultas', filtro: `cliente_id=eq.${uid}` }] : [] })
  const c = d.data?.consulta
  const s = d.data?.solicitud
  const hace7 = new Date(Date.now() - 7 * 864e5).toISOString()
  const pregunto = c?.mensajes_consulta.some((m) => m.rol === 'cliente' && !m.es_llamada && m.created_at > hace7)
  const enviar = async () => {
    if (texto.trim().length < 3) { avisar('Escribí tu pregunta', 'error'); return }
    if (!(await pedirAutorizacion())) return
    setEnviando(true)
    try { await rpc('preguntar', { p_comercio: comercio.id, p_texto: texto.trim() }); setTexto(''); avisar('Enviada. Te avisamos cuando te responda'); await d.recargar() } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }
  if (s) return <ChatTrabajo trabajo={s} rol="cliente" titulo={quien} telefono={comercio.telefono_contacto} llamadas={comercio.recibe_llamadas !== false} onCerrar={onCerrar} />
  if (c?.mensajes_consulta.length && (chatAbierto(c) || pregunto)) return <ChatConsulta c={{ ...c, comercios: c.comercios ?? comercio }} rol="cliente" onCerrar={onCerrar} />
  return (
    <Hoja abierta encima onCerrar={onCerrar} titulo={`Contactar a ${quien}`} pie={d.cargando ? null : <Boton tamano="lg" className="w-full" cargando={enviando} onClick={enviar}>Enviar pregunta</Boton>}>
      {d.cargando ? <Cargando /> : (
        <div className="space-y-4">
          <ErrorCaja error={d.error} onReintentar={d.recargar} />
          <label className="block"><span className="mb-1 block text-base font-bold text-stone-900">¿Qué querés preguntarle?</span>
            <textarea rows={3} maxLength={500} className={inputClase} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Ej. ¿puede venir a ver una fuga?" /></label>
          <p className="text-sm text-stone-600">Cuando te responda se abre el chat. No ve tu número.</p>
          {comercio.recibe_llamadas !== false && (
            <div className="space-y-2 border-t border-stone-100 pt-4"><p className="text-base font-bold text-stone-900">¿Es urgente?</p><BotonLlamar contorno tipo="consulta" refId={c?.id ?? null} comercioId={comercio.id} nombre={quien} /></div>
          )}
        </div>
      )}
    </Hoja>
  )
}
