/**
 * "¿Falta tu negocio favorito?": el vecino recomienda una tortillería, barbería, etc.
 * Le llega a los censistas de esa colonia como "Por visitar".
 */
import { useState } from 'react'
import { Lightbulb, Send } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { Hoja, Boton, Campo, inputClase, cx } from '../components/ui.jsx'
import { HojaInvitar } from '../components/InvitarVecinos.jsx'

export default function RecomendarNegocio() {
  const { sesion, zona: ubicacion, colonias, coloniaPorId, avisar } = useApp()
  const [abierta, setAbierta] = useState(false)
  const [f, setF] = useState({ nombre: '', colonia_id: ubicacion?.colonia_id ?? '', referencia: '', telefono: '' })
  const [enviando, setEnviando] = useState(false)
  const [invitar, setInvitar] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const enviar = async () => {
    setEnviando(true)
    try {
      await q(supabase.from('recomendaciones_negocio').insert({ recomendado_por: sesion.user.id, nombre: f.nombre.trim(), colonia_id: f.colonia_id, referencia: f.referencia.trim() || null, telefono: f.telefono.trim() || null }))
      avisar('¡Gracias! Alguien de la Red lo va a visitar.')
      setAbierta(false); setF((x) => ({ ...x, nombre: '', referencia: '', telefono: '' }))
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }
  if (!sesion) return null
  return (
    <>
      <button type="button" onClick={() => setAbierta(true)} className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-stone-300 bg-white/70 p-4 text-left">
        <Lightbulb className="h-6 w-6 shrink-0 text-maiz-500" />
        <span className="flex-1"><span className="block text-sm font-bold text-stone-800">¿Falta tu negocio favorito?</span><span className="block text-xs text-stone-500">Recomendalo y alguien de la Red lo visita para sumarlo.</span></span>
      </button>
      <Hoja abierta={abierta} onCerrar={() => setAbierta(false)} titulo="Recomendá un negocio"
        pie={<Boton tamano="lg" className="w-full" disabled={f.nombre.trim().length < 2 || !f.colonia_id} cargando={enviando} onClick={enviar}><Send className="h-5 w-5" /> Enviar recomendación</Boton>}>
        <div className="space-y-3">
          <button type="button" onClick={() => setInvitar(true)} className="w-full rounded-xl bg-[#25D366]/10 p-3 text-left text-base text-emerald-900 ring-1 ring-[#25D366]/40">
            <b>¿Tenés su WhatsApp?</b> Mandale tu enlace y se registra solo, más rápido. <span className="font-bold underline">Enviar enlace</span>
          </button>
          <Campo etiqueta="Nombre del negocio"><input className={inputClase} value={f.nombre} onChange={set('nombre')} maxLength={80} placeholder="Ej. Tortillería de la Niña Rosa" /></Campo>
          <div>
            <span className="mb-1 block text-sm font-semibold text-stone-700">Colonia</span>
            <div className="grid grid-cols-2 gap-2">{[...colonias, ...(ubicacion?.colonia_id && !colonias.some((c) => c.id === ubicacion.colonia_id) && coloniaPorId[ubicacion.colonia_id] ? [coloniaPorId[ubicacion.colonia_id]] : [])].map((c) => <button key={c.id} type="button" onClick={() => setF((x) => ({ ...x, colonia_id: c.id }))} className={cx('rounded-xl border-2 px-2 py-2 text-xs font-semibold', f.colonia_id === c.id ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200')}>{c.nombre}</button>)}</div>
          </div>
          <Campo etiqueta="¿Dónde queda? (opcional)"><input className={inputClase} value={f.referencia} onChange={set('referencia')} maxLength={200} placeholder="Senda 4, frente a la cancha" /></Campo>
          <Campo etiqueta="Teléfono del negocio (opcional)"><input className={inputClase} inputMode="tel" value={f.telefono} onChange={set('telefono')} maxLength={20} /></Campo>
        </div>
      </Hoja>
      {invitar && <HojaInvitar paraInicial="comercio" encima onCerrar={() => setInvitar(false)} />}
    </>
  )
}
