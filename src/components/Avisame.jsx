/** "Avisame": aviso en el teléfono cuando este negocio anuncie algo. */
import { useState } from 'react'
import { Bell, BellRing } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { activarAvisos, estadoAvisos } from '../lib/push.js'
import { cx } from './ui.jsx'

export default function Avisame({ negocioId, nombre, siguiendo, onCambio }) {
  const { sesion, avisar } = useApp()
  const [ocupado, setOcupado] = useState(false)
  const uid = sesion?.user?.id
  const tocar = async () => {
    if (!uid) return
    setOcupado(true)
    try {
      if (siguiendo) {
        await q(supabase.from('seguidores').delete().eq('perfil_id', uid).eq('negocio_id', negocioId)); avisar('Ya no te avisamos')
      } else {
        if ((await estadoAvisos()) !== 'activo') await activarAvisos()
        await q(supabase.from('seguidores').upsert({ perfil_id: uid, negocio_id: negocioId }, { onConflict: 'perfil_id,negocio_id', ignoreDuplicates: true }))
        avisar(`Te avisamos cuando ${nombre} anuncie algo`)
      }
      onCambio()
    } catch (e) { avisar(e.message, 'error') } finally { setOcupado(false) }
  }
  return (
    <button type="button" onClick={tocar} disabled={ocupado} aria-pressed={siguiendo}
      className={cx('inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-bold ring-1', siguiendo ? 'bg-vecinal-50 text-vecinal-800 ring-vecinal-300' : 'bg-white text-stone-700 ring-stone-300')}>
      {siguiendo ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}{siguiendo ? 'Te avisamos' : 'Avisame'}
    </button>
  )
}
