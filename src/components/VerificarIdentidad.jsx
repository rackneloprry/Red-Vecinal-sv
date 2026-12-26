/**
 * Verificación de identidad con DUI: número (con dígito verificador), foto del
 * frente, del reverso y una selfie sosteniéndolo. Las fotos van a un bucket privado
 * que solo ve el coordinador; se conservan según la Política de Privacidad (migración 033).
 *
 * También exporta useMiVerificacion() y EstadoIdentidad para mostrar el estado.
 */
import { useEffect, useRef, useState } from 'react'
import { ShieldCheck, Camera, CheckCircle2, IdCard, User, Clock, Eye, Ban, RotateCcw } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { guardarAutorizacion } from '../lib/autorizacion.js'
import { CasillaIdentidad } from './Autorizacion.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { useBotonAtras } from '../hooks/useBotonAtras.js'
import CamaraEnPagina, { camaraEnPaginaDisponible } from './CamaraEnPagina.jsx'
import { subirFotoPrivada } from '../lib/imagen.js'
import { duiValido, formatoDui } from '../lib/negocio.js'
import { Hoja, Boton, Campo, ErrorCaja, inputClase, cx } from './ui.jsx'
import { BotonAyuda } from './ReportarProblema.jsx'

// Progreso del paso del DUI en esta pestaña: si el teléfono recarga la página (poca memoria),
// no se pierden las fotos ya subidas. Solo las rutas privadas y el nombre; el número de DUI
// no se guarda. Se borra al enviar y al cerrar la pestaña.
const claveProgreso = (uid) => `rv:dui2:${uid}`
const leerProgreso = (uid) => { try { return JSON.parse(sessionStorage.getItem(claveProgreso(uid)) ?? 'null') ?? {} } catch { return {} } }

/** Verificaciones de la persona (la más reciente primero) y si ya está verificada. */
export function useMiVerificacion() {
  const { sesion, cuentaReal } = useApp()
  const uid = sesion?.user?.id
  const r = useConsulta(() => (uid && cuentaReal ? q(supabase.from('verificaciones_identidad').select('id, motivo, estado, motivo_rechazo, dui_mascara, created_at').eq('perfil_id', uid).order('created_at', { ascending: false })) : []),
    [uid, cuentaReal], { tablas: uid ? [{ tabla: 'verificaciones_identidad', filtro: `perfil_id=eq.${uid}` }] : [] })
  const lista = (r.data ?? []).filter((v) => v.motivo !== 'reclamo')
  return {
    cargando: r.cargando,
    recargar: r.recargar,
    verificada: lista.some((v) => v.estado === 'aprobada'),
    pendiente: lista.some((v) => v.estado === 'pendiente'),
    ultima: lista[0] ?? null,
  }
}

export function EstadoIdentidad({ v, onVerificar }) {
  const { sesion } = useApp()
  const p = leerProgreso(sesion?.user?.id ?? 'anon')
  const avanzado = Boolean(p.frente || p.reverso || p.selfie)
  if (v.cargando) return null
  if (v.verificada) return <p className="flex items-center gap-2 rounded-2xl bg-vecinal-50 p-3 text-sm font-semibold text-vecinal-900 ring-1 ring-vecinal-200"><ShieldCheck className="h-5 w-5" /> Identidad verificada {v.ultima?.dui_mascara && <span className="font-normal text-vecinal-700">· DUI {v.ultima.dui_mascara}</span>}</p>
  if (v.pendiente) return <p className="flex items-center gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200"><ShieldCheck className="h-5 w-5" /> Tu DUI está en revisión. Te avisamos al aprobarlo.</p>
  return (
    <div className="rounded-2xl bg-white p-3 ring-2 ring-amber-400">
      <p className="flex items-center gap-2 text-base font-bold text-stone-900"><ShieldCheck className="h-5 w-5 text-amber-600" /> Te falta un paso: confirmar que sos vos</p>
      {v.ultima?.estado === 'rechazada' && <p className="mt-1 text-xs text-red-700">La anterior fue rechazada{v.ultima.motivo_rechazo ? `: ${v.ultima.motivo_rechazo}` : ''}.</p>}
      <p className="mt-1 text-sm text-stone-600">Lo que llenaste ya está guardado. Para aprobarlo solo falta tu DUI (3 fotos, unos 3 minutos).</p>
      <Boton className="mt-2 w-full" onClick={onVerificar}><IdCard className="h-4 w-4" /> {avanzado ? 'Seguir donde me quedé' : 'Terminar con mi DUI'}</Boton>
    </div>
  )
}

/**
 * Una foto del DUI. Después de tomarla se muestra COMPLETA y grande para que la persona
 * confirme que se lee bien ("Sí, se ve bien" / "Tomar otra"); recién entonces se sube.
 * La miniatura no recorta la foto (antes parecía mal tomada aunque estaba bien).
 */
function FotoDui({ etiqueta, ayuda, icono: Icono, valor, onChange, camara, numero }) {
  const { avisar } = useApp()
  const ref = useRef(null)
  const [revisar, setRevisar] = useState(null) // { archivo, vista }
  const [enCamara, setEnCamara] = useState(false)
  // Cámara dentro de la página (no se cierra el navegador en teléfonos con poca memoria)
  const abrir = () => (camaraEnPaginaDisponible() ? setEnCamara(true) : ref.current?.click())
  const conFoto = (f) => { setEnCamara(false); setRevisar({ archivo: f, vista: URL.createObjectURL(f) }) }
  const [subiendo, setSubiendo] = useState(false)
  useBotonAtras(Boolean(revisar), () => setRevisar(null)) // "atrás" cierra la vista de la foto, no todo
  const elegir = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) setRevisar({ archivo: f, vista: URL.createObjectURL(f) })
  }
  const usar = async () => {
    setSubiendo(true)
    try { onChange({ ruta: await subirFotoPrivada(revisar.archivo), vista: revisar.vista }); setRevisar(null) } catch (err) { avisar(err.message, 'error') } finally { setSubiendo(false) }
  }
  return (
    <>
      <button type="button" onClick={abrir}
        className={cx('flex w-full items-center gap-3 rounded-2xl border-2 p-3 text-left', valor ? 'border-vecinal-500 bg-vecinal-50' : 'border-dashed border-stone-300 bg-white')}>
        <input ref={ref} type="file" accept="image/*" capture={camara} className="hidden" onChange={elegir} />
        {valor
          ? (valor.vista
            ? <img src={valor.vista} alt="" className="h-20 w-28 shrink-0 rounded-lg bg-stone-800 object-contain" />
            : <span className="flex h-20 w-28 shrink-0 flex-col items-center justify-center gap-1 rounded-lg bg-vecinal-100 text-vecinal-800"><CheckCircle2 className="h-7 w-7" /><span className="text-xs font-bold">Ya guardada</span></span>)
          : <span className="flex h-20 w-28 shrink-0 flex-col items-center justify-center gap-1 rounded-lg bg-stone-50 ring-1 ring-stone-200"><Icono className="h-7 w-7 text-stone-400" /><span className="text-xs font-bold text-stone-500">Foto {numero}</span></span>}
        <span className="min-w-0 flex-1">
          <span className="block text-base font-extrabold text-stone-900">{etiqueta}</span>
          <span className="block text-sm leading-snug text-stone-600">{valor ? 'Lista ✓ Tocá si la querés cambiar.' : ayuda}</span>
        </span>
        {valor ? <CheckCircle2 className="h-6 w-6 shrink-0 text-vecinal-600" /> : <Camera className="h-6 w-6 shrink-0 text-vecinal-700" />}
      </button>
      {enCamara && (
        <CamaraEnPagina titulo={etiqueta} frontal={camara === 'user'} marco={camara === 'user' ? 'cara' : 'tarjeta'}
          ayuda={camara === 'user' ? 'Tu cara y el DUI al lado, que se vean los dos.' : 'Poné el DUI dentro del cuadro.'}
          onFoto={conFoto} onCerrar={() => setEnCamara(false)} />
      )}
      {revisar && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-stone-950 text-white" role="dialog" aria-modal="true" aria-label={`Revisar ${etiqueta}`}>
          <p className="px-5 pb-2 pt-[calc(env(safe-area-inset-top)+1rem)] text-center text-lg font-black">{etiqueta}</p>
          <div className="flex min-h-0 flex-1 items-center justify-center px-3">
            <img src={revisar.vista} alt="Foto tomada" className="max-h-full max-w-full rounded-xl object-contain" />
          </div>
          <div className="space-y-2.5 px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
            <p className="text-center text-base leading-snug text-stone-200">¿Se leen bien los datos? Está bien si se ve un poco de mesa alrededor.</p>
            <Boton tamano="lg" className="w-full" cargando={subiendo} onClick={usar}><CheckCircle2 className="h-5 w-5" /> Sí, se ve bien</Boton>
            <button type="button" disabled={subiendo} onClick={() => { setRevisar(null); setTimeout(abrir, 50) }}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-white/10 text-lg font-extrabold"><RotateCcw className="h-5 w-5" /> Tomar otra</button>
          </div>
        </div>
      )}
    </>
  )
}

/** Lo que se le explica ANTES de pedirle nada: qué va a necesitar, para qué y qué pasa con sus datos. */
function Antes({ paso, onEmpezar, onDespues }) {
  const [acepta, setAcepta] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)
  const empezar = async () => {
    setGuardando(true); setError(null)
    try { await guardarAutorizacion('identidad'); onEmpezar() } catch (e) { setError(e.message); setGuardando(false) }
  }
  return (
    <div className="space-y-4">
      {paso && <p className="text-sm font-bold uppercase tracking-wide text-vecinal-700">{paso}</p>}
      <div>
        <h3 className="text-2xl font-black leading-tight text-stone-900">Confirmá que sos vos</h3>
        <p className="mt-1 text-base leading-snug text-stone-700">Lo pedimos una sola vez, para que nadie pueda registrar un negocio a nombre de otra persona.</p>
      </div>
      <div className="rounded-2xl bg-maiz-50 p-4 ring-1 ring-maiz-200">
        <p className="text-base font-black text-amber-950">Vas a necesitar</p>
        <ul className="mt-2 space-y-2 text-base text-amber-950">
          <li className="flex gap-2.5"><IdCard className="mt-0.5 h-5 w-5 shrink-0" /> Tu DUI en la mano</li>
          <li className="flex gap-2.5"><Camera className="mt-0.5 h-5 w-5 shrink-0" /> 3 fotos: el frente, el reverso y una tuya sosteniéndolo</li>
          <li className="flex gap-2.5"><Clock className="mt-0.5 h-5 w-5 shrink-0" /> Unos 3 minutos, en un lugar con buena luz</li>
        </ul>
      </div>
      <div className="rounded-2xl bg-sky-50 p-4 ring-1 ring-sky-200">
        <p className="text-base font-black text-sky-950">Qué hacemos con tu DUI</p>
        <ul className="mt-2 space-y-2 text-base leading-snug text-sky-950">
          <li className="flex gap-2.5"><Eye className="mt-0.5 h-5 w-5 shrink-0" /> Solo lo ve una persona del equipo de Red Vecinal, para comparar tu cara con el DUI.</li>
          <li className="flex gap-2.5"><Ban className="mt-0.5 h-5 w-5 shrink-0" /> No lo ven los vecinos ni otros negocios.</li>
        </ul>
      </div>
      <div className="space-y-2.5 pt-1">
        <CasillaIdentidad marcada={acepta} onChange={setAcepta} />
        <ErrorCaja error={error} />
        <Boton tamano="lg" className="w-full" disabled={!acepta} cargando={guardando} onClick={empezar}><IdCard className="h-5 w-5" /> Tengo mi DUI, empezar</Boton>
        <button type="button" onClick={onDespues} className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-stone-300 text-lg font-extrabold text-stone-800"><Clock className="h-5 w-5" /> Lo hago más tarde</button>
        <p className="text-center text-sm leading-snug text-stone-500">Si lo dejás para después, lo que ya llenaste queda guardado. Lo terminás cuando quieras en <b>Mi cuenta</b>.</p>
      </div>
    </div>
  )
}

export default function VerificarIdentidad({ motivo, referencia = null, onCerrar, onListo, paso = null }) {
  const { perfil, avisar, sesion } = useApp()
  const uid = sesion?.user?.id ?? 'anon'
  const [inicial] = useState(() => leerProgreso(uid))
  const [empezo, setEmpezo] = useState(Boolean(inicial.empezo))
  const [nombre, setNombre] = useState(inicial.nombre ?? perfil?.nombre ?? '')
  const [dui, setDui] = useState('')
  const [frente, setFrente] = useState(inicial.frente ? { ruta: inicial.frente } : null)
  const [reverso, setReverso] = useState(inicial.reverso ? { ruta: inicial.reverso } : null)
  const [selfie, setSelfie] = useState(inicial.selfie ? { ruta: inicial.selfie } : null)
  const recuperado = Boolean(inicial.frente || inicial.reverso || inicial.selfie)
  useEffect(() => {
    try {
      sessionStorage.setItem(claveProgreso(uid), JSON.stringify({ empezo, nombre, frente: frente?.ruta, reverso: reverso?.ruta, selfie: selfie?.ruta }))
    } catch { /* sin almacenamiento */ }
  }, [uid, empezo, nombre, frente, reverso, selfie])
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const duiCompleto = dui.replace(/\D/g, '').length === 9
  const duiOk = duiValido(dui)
  const faltan = [nombre.trim().length < 3 && 'tu nombre', !duiOk && 'el número de DUI', !frente && 'la foto del frente', !reverso && 'la del reverso', !selfie && 'la tuya con el DUI'].filter(Boolean)
  const valido = faltan.length === 0

  const despues = () => {
    avisar('Listo, queda pendiente. Lo terminás en Mi cuenta cuando tengas tu DUI.')
    onCerrar?.()
  }
  const enviar = async () => {
    setEnviando(true); setError(null)
    try {
      await rpc('enviar_verificacion', { p_motivo: motivo, p_referencia: referencia, p_nombre: nombre.trim(), p_dui: dui, p_frente: frente.ruta, p_reverso: reverso.ruta, p_selfie: selfie.ruta })
      try { sessionStorage.removeItem(claveProgreso(uid)) } catch { /* nada */ }
      avisar('¡Gracias! Te avisamos cuando lo revisemos.')
      onListo?.()
    } catch (e) { setError(e.message) } finally { setEnviando(false) }
  }

  if (!empezo) {
    return (
      <Hoja abierta onCerrar={despues} titulo="Confirmar que sos vos">
        <Antes paso={paso} onEmpezar={() => setEmpezo(true)} onDespues={despues} />
      </Hoja>
    )
  }

  return (
    <Hoja abierta onCerrar={despues} titulo="Confirmar que sos vos"
      pie={(
        <div className="space-y-2">
          {!valido && <p className="text-center text-sm text-stone-600">Falta: {faltan.join(', ')}</p>}
          <Boton tamano="lg" className="w-full" disabled={!valido} cargando={enviando} onClick={enviar}><ShieldCheck className="h-5 w-5" /> Enviar</Boton>
          <button type="button" onClick={despues} className="w-full py-1 text-center text-base font-bold text-stone-600 underline underline-offset-2">Lo termino más tarde</button>
        </div>
      )}>
      <div className="space-y-4">
        {recuperado && (
          <div className="rounded-2xl bg-sky-50 p-3 text-sm leading-snug text-sky-950 ring-1 ring-sky-200">
            <p><b>Seguimos donde te quedaste.</b> Las fotos que ya habías tomado están guardadas. Solo volvé a escribir el número de DUI.</p>
            <BotonAyuda tipo="se_cerro" texto="¿Se te cerró la página? Avisanos" className="!min-h-[36px] text-sm text-sky-900" />
          </div>
        )}
        <Campo etiqueta="Tu nombre completo, como dice el DUI"><input className={cx(inputClase, 'text-lg')} value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={100} autoComplete="name" /></Campo>
        <Campo etiqueta="Número de DUI">
          <input className={cx(inputClase, 'text-lg tracking-wider', duiCompleto && !duiOk && 'border-red-400 focus:border-red-500 focus:ring-red-200')} inputMode="numeric" placeholder="00000000-0"
            value={formatoDui(dui)} onChange={(e) => setDui(e.target.value)} autoComplete="off" />
          {duiCompleto && !duiOk && <span className="mt-1 block text-sm font-semibold text-red-700">Ese número no cuadra. Revisá cada dígito.</span>}
          {duiOk && <span className="mt-1 block text-sm font-semibold text-vecinal-700">✓ Número correcto</span>}
        </Campo>
        <div className="space-y-2.5">
          <p className="text-base font-bold text-stone-800">Las 3 fotos</p>
          <p className="-mt-1.5 text-sm leading-snug text-stone-600">Poné el DUI sobre una mesa, con buena luz y sin reflejos. No tiene que salir perfecto: basta con que se lean los datos.</p>
          <FotoDui numero={1} etiqueta="Frente del DUI" ayuda="El lado de tu foto. Tocá para tomarla." icono={IdCard} valor={frente} onChange={setFrente} camara="environment" />
          <FotoDui numero={2} etiqueta="Reverso del DUI" ayuda="El lado de atrás. Tocá para tomarla." icono={IdCard} valor={reverso} onChange={setReverso} camara="environment" />
          <FotoDui numero={3} etiqueta="Vos sosteniendo tu DUI" ayuda="Tu cara y el DUI al lado. Tocá para tomarla." icono={User} valor={selfie} onChange={setSelfie} camara="user" />
        </div>
        <ErrorCaja error={error} />
        <div className="flex justify-center"><BotonAyuda tipo="camara" /></div>
      </div>
    </Hoja>
  )
}
