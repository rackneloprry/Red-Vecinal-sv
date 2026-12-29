/** Campana con los avisos sin leer: lleva a la bandeja. */
import { useEffect } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Bell } from 'lucide-react'
import { rpc } from '../lib/supabase.js'
import { useSinLeer } from '../hooks/useNotificaciones.js'
import { cx } from './ui.jsx'

export function BotonCampana({ total, className }) {
  return (
    <Link to="/notificaciones" aria-label={total ? `Notificaciones: ${total} sin leer` : 'Notificaciones'} className={cx('relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', className)}>
      <Bell className="h-6 w-6" />
      {total > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-comal-500 px-1 text-[11px] font-black text-white">{total > 99 ? '99+' : total}</span>}
    </Link>
  )
}

export default function Campana({ className }) {
  const { total } = useSinLeer()
  return <BotonCampana total={total} className={className} />
}

/** Al entrar desde un aviso del teléfono (?aviso=…) se marca como leído. */
export function LeerAviso() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    const p = new URLSearchParams(search)
    const etiqueta = p.get('aviso')
    const deDias = pathname === '/' && (p.has('hablardias') || /^dias-/.test(etiqueta ?? '')) // los días con un oficio están en "Mis citas"
    if (!etiqueta && !deDias) return
    if (etiqueta) rpc('leer_notificaciones', { p_etiqueta: etiqueta }).catch(() => {})
    p.delete('aviso')
    if (deDias || (pathname === '/mis-pedidos' && /^turno-/.test(etiqueta ?? ''))) { p.delete('ver'); p.set('vista', 'citas') }
    if (pathname === '/' && /^propuesta-/.test(etiqueta ?? '')) p.set('mias', '1') // abre "Mis publicaciones"
    navigate({ pathname: deDias ? '/mis-pedidos' : pathname, search: p.toString() }, { replace: true })
  }, [pathname, search, navigate])
  return null
}
