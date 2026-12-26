/**
 * Eliminar mi cuenta (Google Play y App Store lo exigen): dentro de la app (Mi cuenta) y en
 * una página pública /eliminar-cuenta para quien ya no tiene la app instalada.
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Trash2, AlertTriangle } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase } from '../lib/supabase.js'
import { Boton, Hoja, inputClase } from '../components/ui.jsx'
import { Pagina } from '../legal/Legal.jsx'
import { CONTACTO } from '../legal/datos.js'

const SE_BORRA = [
  'Tu perfil: nombre, teléfono, correo y tus direcciones guardadas',
  'Tus listas, favoritos, avisos al teléfono y mensajes de chat',
  'Tus negocios que no tienen ventas',
]
const SE_QUEDA = [
  'Los pedidos y turnos que ya terminaron quedan como registro del negocio, sin tu nombre, teléfono ni dirección',
  'Tus negocios con ventas quedan pausados y sin dueño, como historial',
]
const IDENTIDAD = 'Si verificaste tu identidad, las imágenes, tu nombre y tu DUI se conservan por los plazos de la Política de Privacidad.'

export function HojaEliminarCuenta({ onCerrar }) {
  const { avisar, cerrarSesion } = useApp()
  const navigate = useNavigate()
  const [motivo, setMotivo] = useState(undefined) // undefined = revisando, null = se puede
  const [texto, setTexto] = useState('')
  const [borrando, setBorrando] = useState(false)
  useEffect(() => {
    supabase.rpc('puedo_eliminar_mi_cuenta').then(({ data, error }) => setMotivo(error ? error.message : data ?? null))
  }, [])
  const eliminar = async () => {
    setBorrando(true)
    try {
      const { data, error } = await supabase.functions.invoke('eliminar-cuenta', { body: { confirmo: 'ELIMINAR' } })
      if (error || !data?.ok) {
        let msg = data?.error
        try { msg = msg || (await error?.context?.json())?.error } catch { /* sin detalle */ }
        throw new Error(msg || 'No se pudo eliminar la cuenta. Probá de nuevo.')
      }
      try { localStorage.clear(); sessionStorage.clear() } catch { /* sin almacenamiento */ }
      await cerrarSesion()
      avisar('Tu cuenta fue eliminada')
      navigate('/')
    } catch (e) {
      avisar(e.message, 'error')
      setBorrando(false)
    }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Eliminar mi cuenta"
      pie={motivo === null && (
        <Boton tamano="lg" variante="peligro" className="w-full" disabled={texto.trim().toUpperCase() !== 'ELIMINAR'} cargando={borrando} onClick={eliminar}>
          <Trash2 className="h-5 w-5" /> Eliminar para siempre
        </Boton>
      )}>
      <div className="space-y-3 text-sm text-stone-700">
        {motivo === undefined && <p>Revisando tu cuenta…</p>}
        {motivo && (
          <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 font-semibold text-amber-900 ring-1 ring-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Todavía no se puede: {motivo}
          </p>
        )}
        <div>
          <p className="font-bold text-stone-900">Se borra para siempre</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{SE_BORRA.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
        <div>
          <p className="font-bold text-stone-900">Queda, sin tus datos</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{SE_QUEDA.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
        <p>{IDENTIDAD}</p>
        {motivo === null && (
          <label className="block">
            <span className="font-semibold text-stone-900">Para confirmar, escribí ELIMINAR</span>
            <input className={inputClase} value={texto} onChange={(e) => setTexto(e.target.value)} autoCapitalize="characters" placeholder="ELIMINAR" />
          </label>
        )}
        <p className="text-xs text-stone-500">No se puede deshacer. Si después querés volver, podés crear una cuenta nueva.</p>
      </div>
    </Hoja>
  )
}

export function TarjetaEliminarCuenta() {
  const [abierta, setAbierta] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setAbierta(true)} className="mx-auto flex items-center gap-1.5 py-2 text-sm font-semibold text-red-700">
        <Trash2 className="h-4 w-4" /> Eliminar mi cuenta
      </button>
      {abierta && <HojaEliminarCuenta onCerrar={() => setAbierta(false)} />}
    </>
  )
}

/** Página pública: red-vecinal.online/eliminar-cuenta */
export default function PaginaEliminarCuenta() {
  const { sesion } = useApp()
  const [abierta, setAbierta] = useState(false)
  return (
    <Pagina titulo="Eliminar tu cuenta de Red Vecinal">
      <p>Podés borrar tu cuenta y tus datos personales cuando quieras, sin costo.</p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Abrí Red Vecinal (en la app o en <b>www.red-vecinal.online</b>) con tu cuenta.</li>
        <li>Entrá a <b>Mi cuenta</b> y tocá <b>Eliminar mi cuenta</b>, al final.</li>
        <li>Escribí ELIMINAR para confirmar.</li>
      </ol>
      {sesion && <Boton variante="peligro" onClick={() => setAbierta(true)}><Trash2 className="h-4 w-4" /> Eliminar mi cuenta ahora</Boton>}
      {!sesion && <p><Link className="font-semibold text-vecinal-700 underline" to="/cuenta">Entrar a mi cuenta</Link></p>}
      <p className="font-bold">Qué se borra</p>
      <ul className="list-disc space-y-0.5 pl-5">{SE_BORRA.map((x) => <li key={x}>{x}</li>)}</ul>
      <p className="font-bold">Qué se conserva, sin tus datos</p>
      <ul className="list-disc space-y-0.5 pl-5">{SE_QUEDA.map((x) => <li key={x}>{x}</li>)}</ul>
      <p>{IDENTIDAD}</p>
      <p>Si no podés entrar a tu cuenta, escribinos a <a className="font-semibold text-vecinal-700 underline" href={`mailto:${CONTACTO}?subject=Eliminar%20mi%20cuenta`}>{CONTACTO}</a> desde el correo con el que te registraste y la borramos en un máximo de 20 días hábiles.</p>
      {abierta && <HojaEliminarCuenta onCerrar={() => setAbierta(false)} />}
    </Pagina>
  )
}
