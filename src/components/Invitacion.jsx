/**
 * Lo que ve quien llega por el enlace de un negocio ("Te invitó Tiendita Lidia").
 *  - Cliente: el negocio queda en sus tiendas favoritas (aparece primero) apenas entra.
 *  - Proveedor / repartidor: se registra la llegada cuando ya tiene cuenta (en Mi cuenta).
 */
import { useEffect, useState } from 'react'
import { X, Heart, Truck, Bike, Store, UserRound } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase } from '../lib/supabase.js'
import { leerInvitacion, olvidarInvitacion, aceptarInvitacion } from '../lib/invitacion.js'
import { LogoNegocio } from './Negocio.jsx'

const aceptadas = new Set() // una vez por visita

export function useInvitacion(paraEsperado = null) {
  const { sesion, cuentaReal, recargarPerfil, cargarColonias } = useApp()
  const [inv, setInv] = useState(() => leerInvitacion())
  const [negocio, setNegocio] = useState(null)
  const [aceptada, setAceptada] = useState(false)
  const vale = inv && (!paraEsperado || inv.para === paraEsperado)

  useEffect(() => {
    if (!vale) return
    let vivo = true
    const deVecino = inv.origen === 'vecino'
    supabase.rpc(deVecino ? 'info_invitacion_vecino' : 'info_invitacion', { p_codigo: inv.codigo }).then(({ data }) => {
      if (!vivo) return
      const n = data?.[0] ? { ...data[0], deVecino } : null
      if (!n) { olvidarInvitacion(); setInv(null); return }
      setNegocio(n)
      if (n.colonia_id) cargarColonias([n.colonia_id]).catch(() => {})
    })
    return () => { vivo = false }
  }, [vale, inv?.codigo, inv?.origen, cargarColonias])

  // Registrar la llegada: cliente con cualquier sesión; proveedor y repartidor con cuenta
  useEffect(() => {
    if (!vale || !negocio || !sesion) return
    if (inv.para !== 'cliente' && !cuentaReal) return
    const k = `${inv.codigo}:${inv.para}:${sesion.user.id}`
    if (aceptadas.has(k)) { setAceptada(true); return }
    aceptadas.add(k)
    aceptarInvitacion(supabase, inv).then(({ error }) => {
      if (error) { aceptadas.delete(k); return }
      setAceptada(true)
      if (inv.para === 'cliente' && !negocio.deVecino) recargarPerfil?.()
    })
  }, [vale, negocio, sesion, cuentaReal, inv, recargarPerfil])

  const cerrar = () => { olvidarInvitacion(); setInv(null); setNegocio(null) }
  return { inv: vale ? inv : null, negocio, aceptada, cerrar }
}

/** Tarjeta "Te invitó …" para clientes (inicio y bienvenida). */
export function AvisoInvitacion({ enBienvenida = false, className = '' }) {
  const { inv, negocio, cerrar } = useInvitacion('cliente')
  const { coloniaPorId } = useApp()
  if (!inv || !negocio) return null
  if (negocio.deVecino) {
    const vecindario = coloniaPorId[negocio.colonia_id]?.nombre
    return (
      <div className={`relative flex items-center gap-3 rounded-[20px] bg-white p-3.5 pr-10 ring-2 ring-vecinal-300 ${className}`}>
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-vecinal-100 text-vecinal-800"><UserRound className="h-7 w-7" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-vecinal-700">Te invitó</p>
          <p className="text-lg font-black leading-tight text-stone-900">{negocio.nombre}{vecindario ? <span className="font-semibold text-stone-600">, de {vecindario}</span> : ''}</p>
          <p className="mt-0.5 text-sm text-stone-600">{enBienvenida ? 'Elegí tu vecindario para ver qué tiendas y negocios tenés cerca.' : 'Mirá lo que hay cerca y pedí desde el teléfono.'}</p>
        </div>
        <button type="button" onClick={cerrar} aria-label="Cerrar aviso" className="absolute right-2 top-2 rounded-full p-1.5 text-stone-400 hover:bg-stone-100"><X className="h-5 w-5" /></button>
      </div>
    )
  }
  return (
    <div className={`relative flex items-center gap-3 rounded-[20px] bg-white p-3.5 pr-10 ring-2 ring-vecinal-300 ${className}`}>
      <LogoNegocio comercio={negocio} tamano="h-14 w-14" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-vecinal-700">Te invitó</p>
        <p className="text-lg font-black leading-tight text-stone-900">{negocio.nombre}</p>
        <p className="mt-0.5 flex items-center gap-1 text-sm text-stone-600">
          {enBienvenida ? 'Elegí tu vecindario para ver lo que tiene y pedirle.' : <><Heart className="h-4 w-4 fill-red-500 text-red-500" /> Ya está en tus tiendas favoritas.</>}
        </p>
      </div>
      <button type="button" onClick={cerrar} aria-label="Cerrar aviso" className="absolute right-2 top-2 rounded-full p-1.5 text-stone-400 hover:bg-stone-100"><X className="h-5 w-5" /></button>
    </div>
  )
}

/** Aviso en Mi cuenta para proveedores y repartidores invitados. */
export function AvisoInvitacionCuenta() {
  const inv = leerInvitacion()
  const proveedor = useInvitacion('proveedor')
  const repartidor = useInvitacion('repartidor')
  const comercio = useInvitacion('comercio')
  const { cuentaReal } = useApp()
  const x = { proveedor, repartidor, comercio }[inv?.para] ?? null
  if (!x?.inv || !x.negocio) return null
  const Icono = { proveedor: Truck, repartidor: Bike, comercio: Store }[x.inv.para]
  if (x.inv.para === 'comercio') {
    return (
      <div className="flex items-start gap-3 rounded-2xl bg-sky-50 p-3.5 text-sky-950 ring-1 ring-sky-200">
        <Icono className="mt-0.5 h-6 w-6 shrink-0" />
        <p className="text-base leading-snug">
          <b>{x.negocio.nombre}</b> te invitó a <b>ofrecer tu negocio o servicio</b> en Red Vecinal. Es gratis.
          {cuentaReal ? '' : ' Primero entrá con tu cuenta (o creá una) y te abrimos el registro.'}
        </p>
      </div>
    )
  }
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-sky-50 p-3.5 text-sky-950 ring-1 ring-sky-200">
      <Icono className="mt-0.5 h-6 w-6 shrink-0" />
      <p className="text-base leading-snug">
        <b>{x.negocio.nombre}</b> te invitó a sumarte como <b>{x.inv.para === 'proveedor' ? 'proveedor' : 'repartidor del barrio'}</b>.
        {x.inv.para === 'repartidor' ? ' Tocá "Quiero ser repartidor del barrio" abajo.' : ''}
      </p>
    </div>
  )
}
