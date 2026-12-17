/**
 * Verificación de identidad con DUI: número (con dígito verificador), foto del
 * frente, del reverso y una selfie sosteniéndolo. Las fotos van a un bucket privado
 * que solo ve el coordinador y se borran cuando decide.
 *
 * También exporta useMiVerificacion() y EstadoIdentidad para mostrar el estado.
 */
import { useRef, useState } from 'react'
import { ShieldCheck, Camera, Loader2, CheckCircle2, IdCard, User } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { subirFotoPrivada } from '../lib/imagen.js'
import { duiValido, formatoDui } from '../lib/negocio.js'
import { Hoja, Boton, Campo, ErrorCaja, inputClase, cx } from './ui.jsx'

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
  if (v.cargando) return null
  if (v.verificada) return <p className="flex items-center gap-2 rounded-2xl bg-vecinal-50 p-3 text-sm font-semibold text-vecinal-900 ring-1 ring-vecinal-200"><ShieldCheck className="h-5 w-5" /> Identidad verificada {v.ultima?.dui_mascara && <span className="font-normal text-vecinal-700">· DUI {v.ultima.dui_mascara}</span>}</p>
  if (v.pendiente) return <p className="flex items-center gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200"><ShieldCheck className="h-5 w-5" /> Tu DUI está en revisión. Te avisamos al aprobarlo.</p>
  return (
    <div className="rounded-2xl bg-white p-3 ring-2 ring-amber-400">
      <p className="flex items-center gap-2 text-sm font-bold text-stone-900"><ShieldCheck className="h-5 w-5 text-amber-600" /> Falta verificar tu identidad</p>
      {v.ultima?.estado === 'rechazada' && <p className="mt-1 text-xs text-red-700">La anterior fue rechazada{v.ultima.motivo_rechazo ? `: ${v.ultima.motivo_rechazo}` : ''}.</p>}
      <p className="mt-1 text-xs text-stone-600">Para aprobar negocios, proveedores y repartidores pedimos el DUI. Así nadie se hace pasar por otra persona.</p>
      <Boton className="mt-2 w-full" onClick={onVerificar}><IdCard className="h-4 w-4" /> Verificar con mi DUI</Boton>
    </div>
  )
}

function FotoDui({ etiqueta, ayuda, icono: Icono, valor, onChange, camara }) {
  const { avisar } = useApp()
  const ref = useRef(null)
  const [subiendo, setSubiendo] = useState(false)
  const elegir = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setSubiendo(true)
    try { onChange({ ruta: await subirFotoPrivada(f), vista: URL.createObjectURL(f) }) } catch (err) { avisar(err.message, 'error') } finally { setSubiendo(false) }
  }
  return (
    <button type="button" onClick={() => ref.current?.click()} disabled={subiendo}
      className={cx('flex w-full items-center gap-3 rounded-2xl border-2 p-3 text-left', valor ? 'border-vecinal-500 bg-vecinal-50' : 'border-dashed border-stone-300 bg-stone-50')}>
      <input ref={ref} type="file" accept="image/*" capture={camara} className="hidden" onChange={elegir} />
      {valor ? <img src={valor.vista} alt="" className="h-14 w-20 rounded-lg object-cover" /> : <span className="flex h-14 w-20 items-center justify-center rounded-lg bg-white ring-1 ring-stone-200"><Icono className="h-7 w-7 text-stone-400" /></span>}
      <span className="flex-1">
        <span className="block text-sm font-bold text-stone-800">{etiqueta}</span>
        <span className="block text-xs text-stone-500">{subiendo ? 'Subiendo…' : valor ? 'Lista. Tocá para cambiarla.' : ayuda}</span>
      </span>
      {subiendo ? <Loader2 className="h-5 w-5 animate-spin text-stone-400" /> : valor ? <CheckCircle2 className="h-5 w-5 text-vecinal-600" /> : <Camera className="h-5 w-5 text-stone-400" />}
    </button>
  )
}

export default function VerificarIdentidad({ motivo, referencia = null, onCerrar, onListo }) {
  const { perfil, avisar } = useApp()
  const [nombre, setNombre] = useState(perfil?.nombre ?? '')
  const [dui, setDui] = useState('')
  const [frente, setFrente] = useState(null)
  const [reverso, setReverso] = useState(null)
  const [selfie, setSelfie] = useState(null)
  const [acepto, setAcepto] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const duiCompleto = dui.replace(/\D/g, '').length === 9
  const duiOk = duiValido(dui)
  const valido = nombre.trim().length >= 3 && duiOk && frente && reverso && selfie && acepto

  const enviar = async () => {
    setEnviando(true); setError(null)
    try {
      await rpc('enviar_verificacion', { p_motivo: motivo, p_referencia: referencia, p_nombre: nombre.trim(), p_dui: dui, p_frente: frente.ruta, p_reverso: reverso.ruta, p_selfie: selfie.ruta })
      avisar('Listo. El coordinador revisará tu DUI.')
      onListo?.()
    } catch (e) { setError(e.message) } finally { setEnviando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Verificar mi identidad"
      pie={<Boton tamano="lg" className="w-full" disabled={!valido} cargando={enviando} onClick={enviar}><ShieldCheck className="h-5 w-5" /> Enviar para verificar</Boton>}>
      <div className="space-y-4">
        <p className="rounded-2xl bg-sky-50 p-3 text-sm text-sky-900 ring-1 ring-sky-200">Para evitar que alguien se haga pasar por otra persona, pedimos tu DUI. <b>Las fotos solo las ve el coordinador y se borran apenas te aprueba o rechaza.</b></p>
        <Campo etiqueta="Nombre completo (como aparece en el DUI)"><input className={inputClase} value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={100} autoComplete="name" /></Campo>
        <Campo etiqueta="Número de DUI">
          <input className={cx(inputClase, 'text-lg tracking-wider', duiCompleto && !duiOk && 'border-red-400 focus:border-red-500 focus:ring-red-200')} inputMode="numeric" placeholder="00000000-0"
            value={formatoDui(dui)} onChange={(e) => setDui(e.target.value)} autoComplete="off" />
          {duiCompleto && !duiOk && <span className="mt-1 block text-xs font-semibold text-red-700">Ese número no es válido. Revisá cada dígito.</span>}
          {duiOk && <span className="mt-1 block text-xs font-semibold text-vecinal-700">✓ Número válido</span>}
        </Campo>
        <div className="space-y-2">
          <FotoDui etiqueta="Frente del DUI" ayuda="Que se lea tu nombre y tu foto" icono={IdCard} valor={frente} onChange={setFrente} camara="environment" />
          <FotoDui etiqueta="Reverso del DUI" ayuda="El lado de atrás, completo" icono={IdCard} valor={reverso} onChange={setReverso} camara="environment" />
          <FotoDui etiqueta="Selfie sosteniendo tu DUI" ayuda="Tu cara y el DUI junto a ella" icono={User} valor={selfie} onChange={setSelfie} camara="user" />
        </div>
        <label className="flex items-start gap-2 text-sm text-stone-700">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} />
          <span>Acepto que Red Vecinal use mi DUI <b>solo para verificar mi identidad</b>. Se guarda únicamente el número enmascarado (por ejemplo 0123••••-5); el número completo y las fotos se borran al terminar la revisión.</span>
        </label>
        <ErrorCaja error={error} />
      </div>
    </Hoja>
  )
}
