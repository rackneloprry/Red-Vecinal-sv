/** Casillas de autorización y aviso de cambio de la política. Texto legal: español neutro. */
import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { TEXTO_IDENTIDAD_ANTES, VERSION, alPedir, comprobarCuenta, guardarAutorizacion } from '../lib/autorizacion.js'
import { Boton, Hoja } from './ui.jsx'

const Politica = () => <a href="/privacidad" target="_blank" rel="noreferrer" className="font-semibold text-vecinal-700 underline">Política de Privacidad</a>

export function Casilla({ marcada, onChange, children }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-white p-3 text-base leading-snug text-stone-800 ring-1 ring-stone-300">
      <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0 accent-vecinal-700" checked={marcada} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

export const CasillaIdentidad = (p) => <Casilla {...p}>{TEXTO_IDENTIDAD_ANTES}<Politica />.</Casilla>

/** Se monta una vez en App: muestra la casilla cuando pedirAutorizacion() la necesita. */
export function PedirAutorizacion() {
  const { avisar, cuentaReal, sesion, cerrarSesion } = useApp()
  const [resolver, setResolver] = useState(null)
  const [marcada, setMarcada] = useState(false)
  const [guardando, setGuardando] = useState(false)
  useEffect(() => alPedir((r) => { setMarcada(false); setResolver(() => r) }), [])
  // Volvió de Google con una cuenta que nunca aceptó: se le pregunta a ella; si no quiere, la sesión se cierra
  const cuenta = cuentaReal ? sesion.user.id : null
  useEffect(() => {
    if (cuenta) comprobarCuenta(cuenta).then((ok) => { if (!ok) cerrarSesion() }).catch(() => { /* sin conexión: se comprueba la próxima vez */ })
  }, [cuenta]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!resolver) return null
  const cerrar = (v) => { resolver(v); setResolver(null) }
  const aceptar = async () => {
    setGuardando(true)
    try { await guardarAutorizacion(); cerrar(true) } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }
  return (
    <Hoja abierta encima onCerrar={() => cerrar(false)} titulo="Antes de continuar"
      pie={<div className="grid grid-cols-2 gap-2">
        <Boton variante="contorno" onClick={() => cerrar(false)}>Ahora no</Boton>
        <Boton disabled={!marcada} cargando={guardando} onClick={aceptar}>Aceptar y continuar</Boton>
      </div>}>
      <p className="mb-4 text-base leading-snug text-stone-700">Red Vecinal necesita algunos datos, como tu nombre, teléfono y dirección, para que funcionen tus pedidos, citas y mensajes.</p>
      <Casilla marcada={marcada} onChange={setMarcada}>Acepto que Red Vecinal use mis datos y los guarde en servidores en Estados Unidos, como explica la <Politica />.</Casilla>
      <p className="mt-3 text-sm text-stone-600">Este permiso se puede retirar cuando quieras desde Mi cuenta. Al continuar, también aceptas las <a href="/terminos" target="_blank" rel="noreferrer" className="font-semibold text-vecinal-700 underline">Condiciones del Servicio</a>.</p>
    </Hoja>
  )
}

/** Quien ya estaba verificado antes de esta política la autoriza desde Mi cuenta. */
export function AutorizarIdentidad({ onListo }) {
  const { avisar } = useApp()
  const [marcada, setMarcada] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const aceptar = async () => {
    setGuardando(true)
    try { await guardarAutorizacion('identidad'); avisar('Consentimiento registrado'); onListo() } catch (e) { avisar(e.message, 'error'); setGuardando(false) }
  }
  return (
    <div className="space-y-3 rounded-2xl bg-white p-4 ring-2 ring-amber-400">
      <p className="flex items-center gap-2 font-bold text-stone-900"><ShieldCheck className="h-5 w-5 text-amber-600" /> Actualización de consentimiento</p>
      <CasillaIdentidad marcada={marcada} onChange={setMarcada} />
      <Boton className="w-full" disabled={!marcada} cargando={guardando} onClick={aceptar}>Aceptar</Boton>
    </div>
  )
}

/** Aviso único a quien ya usaba la app cuando cambió la política. */
export function AvisoPolitica({ desde }) {
  const { perfil } = useApp()
  const [visto, setVisto] = useState(() => { try { return localStorage.getItem('rv:politica') === VERSION } catch { return true } })
  if (visto || !perfil?.created_at || perfil.created_at >= desde) return null
  const cerrar = () => { setVisto(true); try { localStorage.setItem('rv:politica', VERSION) } catch { /* nada */ } }
  return (
    <div className="fixed inset-x-0 bottom-20 z-40 px-4">
      <div className="mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-stone-900 p-3 text-sm text-white shadow-2xl">
        <p className="flex-1">Se han actualizado la <a href="/privacidad" className="font-semibold underline">Política de Privacidad</a> y las <a href="/terminos" className="font-semibold underline">Condiciones del Servicio</a>.</p>
        <button type="button" onClick={cerrar} className="rounded-lg bg-white/15 px-3 py-2 font-bold">Entendido</button>
      </div>
    </div>
  )
}
