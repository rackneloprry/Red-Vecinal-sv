/**
 * Pestaña 4: Vendedores ambulantes. Ambulantes verificados con horario, paradas, aval y
 * "Solicitar parada en mi pasaje" (el ambulante lo recibe en vivo).
 */
import Reportar from '../components/Reportar.jsx'
import { useMemo, useState } from 'react'
import { ShieldCheck, Clock, MapPin, BellRing, CalendarDays, Radio, CheckCircle2 } from 'lucide-react'
import { Carreton } from '../components/IconosPropios.jsx'
import { useApp } from '../context/AppContext.jsx'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { FormUbicacion } from './Ubicacion.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { useProximidad } from './useProximidad.js'
import { AvisoRespaldo } from './VecinoApp.jsx'
import AvisosColonia from './AvisosColonia.jsx'
import { horaTexto, DIAS_CORTOS, diaSemanaLocal, minutosAhoraLocal, haceCuanto, direccionTexto, direccionCompleta } from '../lib/formato.js'
import { Vacio, Boton, Hoja, EtiquetaProximidad, Cargando, ErrorCaja, inputClase, cx } from '../components/ui.jsx'

const aMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }

function estadoRuta(r) {
  if (r.en_ruta) return 'ahora'
  if (!r.dias.includes(diaSemanaLocal())) return 'otro_dia'
  const m = minutosAhoraLocal()
  if (m < aMin(r.hora_inicio)) return 'mas_tarde'
  if (m <= aMin(r.hora_fin)) return 'horario'
  return 'ya_paso'
}
const ESTADOS = {
  ahora: { texto: 'En ruta ahorita', clase: 'bg-vecinal-600 text-white', orden: 0 },
  horario: { texto: 'En su horario', clase: 'bg-vecinal-100 text-vecinal-800', orden: 1 },
  mas_tarde: { texto: 'Pasa más tarde', clase: 'bg-sky-100 text-sky-800', orden: 2 },
  ya_paso: { texto: 'Ya pasó hoy', clase: 'bg-stone-200 text-stone-600', orden: 3 },
  otro_dia: { texto: 'Otro día', clase: 'bg-stone-100 text-stone-500', orden: 4 },
}
const ESTADO_SOLICITUD = { pendiente: 'Enviada, esperando respuesta', aceptada: '¡Aceptada! Va para tu pasaje', atendida: 'Atendida', rechazada: 'No puede pasar esta vez', cancelada: 'Cancelada' }

export default function RutasTab({ busqueda }) {
  const { sesion, ubicacion, setUbicacion, zona, avisar } = useApp()
  const uid = sesion?.user?.id
  useReloj(60000)
  const [solicitar, setSolicitar] = useState(null)
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)

  const rutas = useConsulta(() => q(supabase.from('rutas_ambulantes').select('*').eq('estado_aprobacion', 'activo')), [], { tablas: [{ tabla: 'rutas_ambulantes' }] })
  const mias = useConsulta(
    () => (uid ? q(supabase.from('solicitudes_parada').select('*').eq('cliente_id', uid).gte('created_at', new Date(Date.now() - 86400000).toISOString()).order('created_at', { ascending: false })) : []),
    [uid], { tablas: uid ? [{ tabla: 'solicitudes_parada', filtro: `cliente_id=eq.${uid}` }] : [] },
  )
  const { items, respaldo } = useProximidad(rutas.data ?? [], {
    busqueda, textoDe: (r) => `${r.nombre} ${r.oficio} ${r.descripcion ?? ''} ${r.paradas.join(' ')}`, coloniasDe: (r) => r.colonias,
  })
  const lista = useMemo(() => items.map((r) => ({ r, e: estadoRuta(r) })).sort((a, b) => ESTADOS[a.e].orden - ESTADOS[b.e].orden || a.r.hora_inicio.localeCompare(b.r.hora_inicio)), [items])
  const hoy = lista.filter((x) => x.e !== 'otro_dia')
  const otros = lista.filter((x) => x.e === 'otro_dia')

  const enviar = async () => {
    if (!(await pedirAutorizacion())) return
    setEnviando(true)
    try {
      await q(supabase.from('solicitudes_parada').insert({
        ruta_id: solicitar.id, cliente_id: uid, cliente_nombre: ubicacion.nombre || null,
        colonia_id: ubicacion.colonia_id, pasaje: ubicacion.pasaje, casa: ubicacion.casa || null, lat: ubicacion.lat ?? null, lng: ubicacion.lng ?? null, nota: nota.trim() || null,
      }))
      avisar(`Le avisamos a ${solicitar.nombre}`)
      setSolicitar(null); setNota('')
      mias.recargar()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }

  const Tarjeta = ({ r, e }) => {
    const sol = (mias.data ?? []).find((s) => s.ruta_id === r.id && ['pendiente', 'aceptada'].includes(s.estado))
    const ultima = (mias.data ?? []).find((s) => s.ruta_id === r.id)
    return (
      <article className={cx('rounded-2xl bg-white p-4 shadow-card ring-1', e === 'ahora' ? 'ring-2 ring-vecinal-500' : 'ring-stone-200/70')}>
        <div className="flex gap-3">
          {r.foto_url ? <img src={r.foto_url} alt="" className="h-12 w-12 rounded-2xl object-cover" /> : <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-50 ring-1 ring-sky-100"><Carreton className="h-7 w-7 text-sky-700" /></div>}
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div><h3 className="font-bold leading-tight text-stone-900">{r.nombre}</h3><p className="text-sm text-stone-600">{r.oficio}</p></div>
              <span className={cx('flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold', ESTADOS[e].clase)}>{e === 'ahora' && <Radio className="h-3 w-3 animate-pulse" />}{ESTADOS[e].texto}</span>
            </div>
          </div>
        </div>
        {e === 'ahora' && r.parada_actual && <p className="mt-2 rounded-xl bg-vecinal-50 px-3 py-2 text-sm font-semibold text-vecinal-900">📍 Ahora en: {r.parada_actual}</p>}
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-vecinal-50 px-3 py-2 text-sm text-vecinal-900 ring-1 ring-inset ring-vecinal-200">
          <ShieldCheck className="h-5 w-5 shrink-0 text-vecinal-600" /><span>Avalado por <b>{r.avalado_por}</b></span>
        </div>
        {r.descripcion && <p className="mt-2 text-sm text-stone-600">{r.descripcion}</p>}
        <div className="mt-2 space-y-1 text-sm text-stone-700">
          <p className="flex items-center gap-2"><Clock className="h-4 w-4 text-stone-400" />{horaTexto(r.hora_inicio)} - {horaTexto(r.hora_fin)}</p>
          <p className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-stone-400" />{r.dias.length === 7 ? 'Todos los días' : r.dias.map((d) => DIAS_CORTOS[d]).join(', ')}</p>
        </div>
        {r.paradas.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {r.paradas.map((p, i) => <span key={p} className="flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700"><MapPin className="h-3 w-3" />{i + 1}. {p}</span>)}
          </div>
        )}
        <div className="mt-2"><EtiquetaProximidad anillo={r.anillo} coloniaId={r.colonia_anillo} conEnvio={false} /></div>
        {ultima && (
          <p className={cx('mt-3 flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold', ultima.estado === 'aceptada' ? 'bg-vecinal-600 text-white' : 'bg-stone-100 text-stone-700')}>
            <CheckCircle2 className="h-4 w-4" /> Tu solicitud: {ESTADO_SOLICITUD[ultima.estado]} · {haceCuanto(ultima.created_at)}
          </p>
        )}
        <Boton variante={e === 'ahora' || e === 'horario' ? 'primario' : 'contorno'} className="mt-3 w-full" disabled={Boolean(sol)} onClick={() => setSolicitar(r)}>
          <BellRing className="h-4 w-4" /> {sol ? 'Solicitud enviada' : 'Solicitar parada en mi pasaje'}
        </Boton>
        {r.owner_id !== uid && <Reportar tabla="rutas_ambulantes" refId={r.id} className="-mb-2 mt-1" />}
      </article>
    )
  }

  return (
    <section className="space-y-3">
      <div>
        <h1 className="text-xl font-extrabold text-stone-900">Los que pasan</h1>
        <p className="text-sm text-stone-500">Vendedores ambulantes y oficios que pasan por tu vecindario, avalados por vecinos de confianza.</p>
      </div>
      <AvisosColonia />
      <AvisoRespaldo visible={respaldo} que="rutas registradas" />
      <ErrorCaja error={rutas.error} onReintentar={rutas.recargar} />
      {rutas.cargando && !rutas.data ? <Cargando /> : lista.length === 0 ? <Vacio icono={Carreton} titulo="Todavía no hay rutas registradas" texto="¿Conocés un zapatero o vendedor de confianza? Invitalo a registrarse desde “Mi cuenta”." /> : (
        <>
          {hoy.length > 0 && <div className="space-y-3"><h2 className="text-sm font-bold uppercase tracking-wide text-stone-500">Pasan hoy ({hoy.length})</h2>{hoy.map((x) => <Tarjeta key={x.r.id} {...x} />)}</div>}
          {otros.length > 0 && <div className="space-y-3 pt-2"><h2 className="text-sm font-bold uppercase tracking-wide text-stone-500">Otros días</h2>{otros.map((x) => <Tarjeta key={x.r.id} {...x} />)}</div>}
        </>
      )}
      <Hoja abierta={Boolean(solicitar)} onCerrar={() => setSolicitar(null)} titulo={`Avisar a ${solicitar?.nombre ?? ''}`}
        pie={direccionCompleta(ubicacion) && <Boton tamano="lg" className="w-full" cargando={enviando} onClick={enviar}><BellRing className="h-5 w-5" /> Enviar solicitud</Boton>}>
        {direccionCompleta(ubicacion)
          ? <p className="text-base text-stone-600">Le llegará al instante que lo esperás en <b>{direccionTexto(ubicacion)}</b>.</p>
          : <div><p className="mb-2 text-base font-bold">¿Dónde lo esperás?</p><FormUbicacion inicial={ubicacion ?? { colonia_id: zona?.colonia_id }} textoBoton="Usar esta dirección" onGuardar={(u) => { setUbicacion({ ...ubicacion, ...u }); avisar('Dirección guardada') }} /></div>}
        <textarea className={cx(inputClase, 'mt-3 min-h-[70px] text-sm')} placeholder="¿Qué necesitás? Ej. pegar suela de 2 pares de zapatos" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} />
      </Hoja>
    </section>
  )
}
