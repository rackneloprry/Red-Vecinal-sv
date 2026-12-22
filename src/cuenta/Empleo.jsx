/**
 * Enlace de empleado (red-vecinal.online/equipo?e=CODIGO): el código se guarda y se manda
 * a Mi cuenta. Si la persona todavía no entró con Google, primero entra (Google la devuelve
 * a Mi cuenta) y ahí acepta. Al aceptar va directo al Mostrador de ese negocio.
 */
import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Store } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { Boton } from '../components/ui.jsx'

const CLAVE = 'empleo:codigo'

export function EnlaceEmpleo() {
  const [params] = useSearchParams()
  const c = (params.get('e') || '').trim().toUpperCase()
  if (/^[2-9A-Z]{8}$/.test(c)) guardarPref(CLAVE, c)
  return <Navigate to="/cuenta" replace />
}

export function AvisoEmpleo() {
  const { sesion, avisar } = useApp()
  const navigate = useNavigate()
  const [codigo, setCodigo] = useState(() => leerPref(CLAVE, null))
  const [info, setInfo] = useState(null)
  const [aceptando, setAceptando] = useState(false)
  const cuentaReal = Boolean(sesion?.user && !sesion.user.is_anonymous)
  const olvidar = () => { guardarPref(CLAVE, null); setCodigo(null) }

  useEffect(() => {
    if (!codigo) return
    rpc('info_empleo', { p_codigo: codigo }).then((r) => setInfo(r?.[0] ?? { vencido: true })).catch(() => setInfo({ vencido: true }))
  }, [codigo])

  if (!codigo || !info) return null
  if (info.vencido || !info.vigente) {
    return (
      <div className="space-y-2 rounded-2xl bg-amber-50 p-4 text-amber-950 ring-1 ring-amber-200">
        <p className="font-bold">Este enlace de empleado ya no sirve</p>
        <p className="text-sm">Ya se usó, venció o el dueño lo quitó. Pedile al dueño del negocio que te mande uno nuevo.</p>
        <Boton variante="contorno" onClick={olvidar}>Entendido</Boton>
      </div>
    )
  }
  const aceptar = async () => {
    setAceptando(true)
    try {
      const comercioId = await rpc('aceptar_empleo', { p_codigo: codigo })
      guardarPref('mostrador:comercio', comercioId)
      olvidar(); avisar(`Listo: ya podés atender ${info.negocio}`)
      navigate('/mostrador')
    } catch (e) { avisar(e.message, 'error'); setAceptando(false) }
  }
  return (
    <div className="space-y-3 rounded-2xl bg-vecinal-50 p-4 text-vecinal-950 ring-2 ring-vecinal-300">
      <p className="flex items-center gap-2 text-lg font-black"><Store className="h-6 w-6" /> {info.negocio} te agregó como empleado</p>
      <p className="text-base">Hola {info.para}. Vas a poder atender los pedidos, preguntas y turnos de {info.negocio} desde este teléfono.</p>
      {cuentaReal
        ? <Boton tamano="lg" className="w-full" cargando={aceptando} onClick={aceptar}>Empezar a atender</Boton>
        : <p className="rounded-xl bg-white p-3 text-base font-semibold ring-1 ring-vecinal-200">Primero entrá con tu cuenta de Google con el botón de abajo. Después volvés aquí y tocás «Empezar a atender».</p>}
      <button type="button" onClick={olvidar} className="w-full py-1 text-center text-sm text-stone-500 underline underline-offset-2">No soy yo / no me interesa</button>
    </div>
  )
}
