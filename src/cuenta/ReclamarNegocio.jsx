/**
 * El dueño de un negocio censado lo reclama con el código que le dejó el censista,
 * su nombre y su DUI (los últimos 4 dígitos deben coincidir con lo que vio el censista).
 * Después el coordinador aprueba y el negocio aparece en la app.
 */
import { useState } from 'react'
import { KeyRound, CheckCircle2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { duiValido, formatoDui } from '../lib/negocio.js'
import { Hoja, Boton, Campo, ErrorCaja, inputClase, cx } from '../components/ui.jsx'

export default function ReclamarNegocio({ onCerrar, onListo }) {
  const { perfil } = useApp()
  const [codigo, setCodigo] = useState('')
  const [nombre, setNombre] = useState(perfil?.nombre ?? '')
  const [dui, setDui] = useState('')
  const [acepto, setAcepto] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState(null)
  const [listo, setListo] = useState(null)
  const duiOk = duiValido(dui)
  const valido = codigo.trim().length >= 6 && nombre.trim().length >= 3 && duiOk && acepto

  const enviar = async () => {
    setEnviando(true); setError(null)
    try {
      const r = await rpc('reclamar_negocio', { p_codigo: codigo.trim(), p_nombre: nombre.trim(), p_dui: dui })
      if (!r?.ok) setError(r?.error ?? 'No se pudo reclamar')
      else setListo(r.comercio)
    } catch (e) { setError(e.message) } finally { setEnviando(false) }
  }

  if (listo) {
    return (
      <Hoja abierta onCerrar={onListo} titulo="¡Reclamo enviado!" pie={<Boton tamano="lg" className="w-full" onClick={onListo}>Entendido</Boton>}>
        <div className="space-y-3 text-center">
          <CheckCircle2 className="mx-auto h-14 w-14 text-vecinal-600" />
          <p className="text-lg font-bold">{listo}</p>
          <p className="text-sm text-stone-600">El coordinador va a revisar que tus datos coincidan con el censo. Cuando lo apruebe, vas a ver el <b>Modo Mostrador</b> en Mi cuenta y tu negocio aparecerá en la app para recibir pedidos.</p>
        </div>
      </Hoja>
    )
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Tengo un código de mi negocio"
      pie={<Boton tamano="lg" className="w-full" disabled={!valido} cargando={enviando} onClick={enviar}><KeyRound className="h-5 w-5" /> Reclamar mi negocio</Boton>}>
      <div className="space-y-4">
        <p className="rounded-2xl bg-sky-50 p-3 text-sm text-sky-900 ring-1 ring-sky-200">Si una persona de la Red visitó tu negocio y te dejó un código, escribilo aquí junto con tus datos para que el negocio quede a tu nombre.</p>
        <Campo etiqueta="Código (ej. TORT-4821)"><input className={cx(inputClase, 'text-lg font-bold uppercase tracking-wider')} value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} maxLength={12} autoCapitalize="characters" autoComplete="off" /></Campo>
        <Campo etiqueta="Tu nombre completo (como en el DUI)"><input className={inputClase} value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={100} /></Campo>
        <Campo etiqueta="Tu número de DUI">
          <input className={cx(inputClase, 'text-lg tracking-wider')} inputMode="numeric" placeholder="00000000-0" value={formatoDui(dui)} onChange={(e) => setDui(e.target.value)} autoComplete="off" />
          {dui.replace(/\D/g, '').length === 9 && !duiOk && <span className="mt-1 block text-xs font-semibold text-red-700">Ese número no es válido. Revisá cada dígito.</span>}
        </Campo>
        <label className="flex items-start gap-2 text-sm text-stone-700">
          <input type="checkbox" className="mt-1 h-4 w-4" checked={acepto} onChange={(e) => setAcepto(e.target.checked)} />
          <span>Acepto que Red Vecinal use mi DUI <b>solo para confirmar que el negocio es mío</b>. Después de la revisión se guarda únicamente enmascarado.</span>
        </label>
        <ErrorCaja error={error} />
      </div>
    </Hoja>
  )
}
