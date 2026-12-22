/**
 * Activar "avisos con la app cerrada": tarjeta para Cuenta y un aviso corto para
 * Mis pedidos, el Mostrador y el Repartidor.
 */
import { useEffect, useState } from 'react'
import { BellRing, BellOff, X, Loader2 } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { estadoAvisos, activarAvisos, desactivarAvisos, alCambiarAvisos } from '../lib/push.js'
import { cx } from './ui.jsx'

export function useAvisos() {
  const [estado, setEstado] = useState(null)
  useEffect(() => {
    let vivo = true
    const leer = () => estadoAvisos().then((e) => vivo && setEstado(e))
    leer()
    const quitar = alCambiarAvisos(leer)
    return () => { vivo = false; quitar() }
  }, [])
  return estado
}

function useActivar() {
  const { avisar } = useApp()
  const [cargando, setCargando] = useState(false)
  const activar = async () => {
    setCargando(true)
    try { await activarAvisos(); avisar('¡Listo! Te vamos a avisar aunque tengas la app cerrada') } catch (e) { avisar(e.message, 'error') } finally { setCargando(false) }
  }
  const apagar = async () => {
    setCargando(true)
    try { await desactivarAvisos(); avisar('Avisos apagados en este teléfono') } catch (e) { avisar(e.message, 'error') } finally { setCargando(false) }
  }
  return { cargando, activar, apagar }
}

const TEXTOS = {
  vecino: 'Te avisamos cuando tu pedido salga, llegue o te escriban, aunque tengas la app cerrada.',
  comercio: 'Que suene el teléfono cuando entre un pedido o un vecino te escriba, aunque la app esté cerrada.',
  repartidor: 'Te avisamos cuando un pedido esté listo o te escriban, aunque la app esté cerrada.',
}

export function AvisoActivarAvisos({ para = 'vecino', className }) {
  const estado = useAvisos()
  const { cargando, activar } = useActivar()
  const clave = `rv:avisos-cerrado-${para}`
  const [cerrado, setCerrado] = useState(() => {
    try { return Number(localStorage.getItem(clave) || 0) > Date.now() } catch { return false }
  })
  if (cerrado || !['inactivo', 'instalar'].includes(estado)) return null
  const cerrar = () => {
    try { localStorage.setItem(clave, String(Date.now() + 3 * 864e5)) } catch { /* sin almacenamiento */ }
    setCerrado(true)
  }
  return (
    <div className={cx('flex items-start gap-3 rounded-2xl bg-sky-50 p-3 ring-1 ring-sky-200', className)}>
      <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
      <div className="flex-1">
        <p className="text-sm font-bold text-sky-950">Avisos al teléfono</p>
        <p className="text-xs text-sky-900">{estado === 'instalar' ? 'En iPhone, instalá la app (botón “Instalar” arriba) y activá los avisos desde ahí.' : TEXTOS[para]}</p>
        {estado === 'inactivo' && (
          <button type="button" onClick={activar} disabled={cargando} className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-60">
            {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />}Activar avisos
          </button>
        )}
      </div>
      <button type="button" onClick={cerrar} className="rounded-full p-1 text-sky-700" aria-label="Cerrar"><X className="h-4 w-4" /></button>
    </div>
  )
}

export function TarjetaAvisos() {
  const estado = useAvisos()
  const { cargando, activar, apagar } = useActivar()
  if (!estado) return null
  return (
    <section className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
      <div className="flex items-start gap-3">
        {estado === 'activo' ? <BellRing className="mt-0.5 h-5 w-5 text-vecinal-700" /> : <BellOff className="mt-0.5 h-5 w-5 text-stone-400" />}
        <div className="flex-1">
          <p className="font-bold text-stone-900">Avisos con la app cerrada</p>
          <p className="text-sm text-stone-600">
            {estado === 'activo' ? 'Activados en este teléfono: pedidos, cambios y mensajes del chat.'
              : estado === 'denegado' ? 'Las notificaciones están bloqueadas. Activalas en los ajustes del navegador para este sitio.'
              : estado === 'instalar' ? 'En iPhone los avisos funcionan cuando instalás la app en tu pantalla de inicio.'
              : estado === 'no' ? 'Este navegador no permite avisos. Probá con Chrome o instalando la app.'
              : 'Pedidos, cambios de estado y mensajes del chat, aunque no tengas la app abierta.'}
          </p>
        </div>
      </div>
      {['activo', 'inactivo'].includes(estado) && (
        <button type="button" onClick={estado === 'activo' ? apagar : activar} disabled={cargando}
          className={cx('mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-bold disabled:opacity-60',
            estado === 'activo' ? 'bg-stone-100 text-stone-700' : 'bg-sky-600 text-white')}>
          {cargando && <Loader2 className="h-4 w-4 animate-spin" />}{estado === 'activo' ? 'Apagar avisos en este teléfono' : 'Activar avisos'}
        </button>
      )}
    </section>
  )
}
