/** El dueño decide si los vecinos ven su teléfono (migración 046). Apagado: no se muestra ni se puede leer. */
import { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { soloTel } from '../lib/trabajos.js'
import { flujoDe } from '../lib/negocio.js'
import { Boton, Interruptor, inputClase } from './ui.jsx'

export default function TelefonoPublico({ comercio, onActualizar }) {
  const { avisar, taxonomia } = useApp()
  const oficio = flujoDe(taxonomia, comercio) === 'cotizacion_servicio' // sin botones en la ficha: se llama desde el chat
  const publico = comercio.telefono_contacto ?? ''
  const [abierto, setAbierto] = useState(Boolean(publico))
  const [tel, setTel] = useState(null)
  const [guardando, setGuardando] = useState(false)
  // El de registro, para no escribirlo otra vez. Solo lo puede leer el dueño.
  const registro = useConsulta(async () => (await q(supabase.from('comercios_privado').select('telefono').eq('comercio_id', comercio.id).maybeSingle()))?.telefono ?? '', [comercio.id])
  const valor = tel ?? (publico || registro.data || '')
  const guardar = async (numero) => {
    setGuardando(true)
    const ok = await onActualizar({ telefono_contacto: numero })
    setGuardando(false)
    if (ok) avisar(numero ? 'Los vecinos ya ven tu teléfono' : 'Tu teléfono ya no se muestra')
    return ok
  }
  const cambiar = async (si) => { setAbierto(si); if (!si && publico && !(await guardar(null))) setAbierto(true) }
  return (
    <div className="space-y-2 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
      <Interruptor id={`tel-publico-${comercio.id}`} activo={abierto} onChange={cambiar} disabled={guardando} etiqueta="Mostrar mi teléfono a los vecinos" />
      {abierto && (
        <div className="flex gap-2">
          <input className={inputClase} inputMode="tel" maxLength={20} aria-label="Teléfono que ven los vecinos" placeholder="7000-0000" value={valor} onChange={(e) => setTel(e.target.value)} />
          {valor.trim() !== publico && <Boton className="shrink-0" cargando={guardando} onClick={() => (soloTel(valor).length < 8 ? avisar('Escribí el teléfono completo', 'error') : guardar(valor.trim()))}>Mostrar</Boton>}
        </div>
      )}
      <p className="text-sm text-stone-600">{publico ? (oficio ? 'Pueden llamarte desde el chat, cuando ya te pidieron un día.' : 'Pueden llamarte y escribirte por WhatsApp.') : abierto ? 'Tocá “Mostrar” para que lo vean.' : 'Los vecinos no lo ven. Te contactan por la app.'}</p>
    </div>
  )
}
