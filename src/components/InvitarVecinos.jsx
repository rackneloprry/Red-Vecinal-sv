/**
 * Los vecinos también invitan: a otro vecino (para que pida por la app) o a un negocio
 * que conocen (para que se registre). Cada persona tiene su propio enlace y ve cuántos
 * llegaron por él.
 */
import { useEffect, useMemo, useState } from 'react'
import { Users, Send, Copy, Share2, Store, UserRound } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { enlaceVecino, mensajeVecino } from '../lib/invitacion.js'
import { Hoja, Boton, Segmentado, inputClase, cx } from './ui.jsx'

export function HojaInvitar({ paraInicial = 'cliente', onCerrar, encima = false }) {
  const { avisar } = useApp()
  const [para, setPara] = useState(paraInicial)
  const [codigo, setCodigo] = useState(null)
  const [error, setError] = useState(null)
  const [cuenta, setCuenta] = useState(null)
  const [editado, setEditado] = useState({})
  useEffect(() => {
    rpc('mi_codigo_invitacion').then(setCodigo).catch((e) => setError(e.message))
    rpc('mis_invitados_vecino').then((r) => setCuenta(Object.fromEntries((r ?? []).map((x) => [x.tipo, x])))).catch(() => {})
  }, [])
  const enlace = codigo ? enlaceVecino(codigo, para) : ''
  const base = useMemo(() => (enlace ? mensajeVecino(para, enlace) : ''), [para, enlace])
  const mensaje = editado[para] ?? base
  const copiar = async () => { try { await navigator.clipboard.writeText(mensaje); avisar('Mensaje copiado') } catch { avisar('No se pudo copiar', 'error') } }
  const compartir = async () => { try { await navigator.share({ text: mensaje }) } catch { /* canceló */ } }
  const vecinos = cuenta?.cliente?.total ?? 0
  const negocios = cuenta?.comercio?.total ?? 0

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Invitar a alguien" encima={encima}>
      <div className="space-y-4">
        <Segmentado valor={para} onChange={setPara} opciones={[{ id: 'cliente', nombre: 'A un vecino' }, { id: 'comercio', nombre: 'A un negocio' }]} />
        <p className="text-base text-stone-700">
          {para === 'cliente'
            ? 'Mandale tu enlace a un familiar o vecino para que vea las tiendas y negocios de por aquí y pida desde su teléfono.'
            : '¿Conocés una tienda, pupusería, barbería o a alguien que hace trabajos? Mandale tu enlace para que se registre gratis.'}
        </p>
        {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : !codigo ? <p className="text-sm text-stone-500">Preparando tu enlace…</p> : (
          <>
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-stone-700">Mensaje (lo podés cambiar)</span>
              <textarea className={cx(inputClase, 'min-h-[120px] text-base')} value={mensaje} onChange={(e) => setEditado((x) => ({ ...x, [para]: e.target.value }))} maxLength={600} />
            </label>
            <a href={`https://wa.me/?text=${encodeURIComponent(mensaje)}`} target="_blank" rel="noreferrer"
              className="flex min-h-[56px] items-center justify-center gap-2 rounded-xl bg-[#25D366] text-lg font-black text-white"><Send className="h-5 w-5" /> Enviar por WhatsApp</a>
            <div className="grid grid-cols-2 gap-2">
              <Boton variante="contorno" onClick={copiar}><Copy className="h-4 w-4" /> Copiar</Boton>
              {typeof navigator !== 'undefined' && navigator.share
                ? <Boton variante="contorno" onClick={compartir}><Share2 className="h-4 w-4" /> Otras apps</Boton>
                : <span />}
            </div>
          </>
        )}
        {(vecinos > 0 || negocios > 0) && (
          <div className="flex gap-2">
            <p className="flex flex-1 items-center gap-2 rounded-xl bg-vecinal-50 p-3 text-sm text-vecinal-900 ring-1 ring-vecinal-200"><UserRound className="h-5 w-5" /><span><b className="text-lg">{vecinos}</b> {vecinos === 1 ? 'vecino llegó' : 'vecinos llegaron'}</span></p>
            <p className="flex flex-1 items-center gap-2 rounded-xl bg-sky-50 p-3 text-sm text-sky-900 ring-1 ring-sky-200"><Store className="h-5 w-5" /><span><b className="text-lg">{negocios}</b> {negocios === 1 ? 'negocio se registró' : 'negocios se registraron'}</span></p>
          </div>
        )}
      </div>
    </Hoja>
  )
}

/** Tarjeta para abrir la invitación (inicio y Mi cuenta). */
export function TarjetaInvitar({ className = '' }) {
  const { sesion } = useApp()
  const [abierta, setAbierta] = useState(false)
  if (!sesion) return null
  return (
    <>
      <button type="button" onClick={() => setAbierta(true)} className={cx('flex w-full items-center gap-3 rounded-2xl bg-white p-4 text-left ring-1 ring-stone-200', className)}>
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-vecinal-100 text-vecinal-800"><Users className="h-6 w-6" /></span>
        <span className="flex-1"><span className="block text-base font-bold text-stone-900">Invitá a tus vecinos</span>
          <span className="block text-sm text-stone-600">O a un negocio que conocés, para que se registre</span></span>
        <Send className="h-5 w-5 text-vecinal-700" />
      </button>
      {abierta && <HojaInvitar onCerrar={() => setAbierta(false)} />}
    </>
  )
}
