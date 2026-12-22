/**
 * Registro de anunciante (marcas, telefónicas, campañas). Solo disponible
 * cuando el coordinador activó el módulo de anunciantes.
 */
import { useState } from 'react'
import { Megaphone } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { Hoja, Boton, Campo, inputClase, SubirFoto, ErrorCaja } from '../components/ui.jsx'
import AvisoBorrador from '../components/AvisoBorrador.jsx'
import { useBorrador, useEstadoBorrador } from '../hooks/useBorrador.js'

export default function RegistrarAnunciante({ inicial, onCerrar, onListo }) {
  const { sesion, perfil, avisar } = useApp()
  const editando = Boolean(inicial?.id)
  const borrador = useEstadoBorrador('anunciante', { activo: !editando }) // si se sale sin querer, lo llenado no se pierde
  const [f, setF] = useBorrador('anunciante', 'f', { marca: inicial?.marca ?? '', contacto: inicial?.contacto ?? perfil?.nombre ?? '', telefono: inicial?.telefono ?? perfil?.telefono ?? '', rubro: inicial?.rubro ?? '' }, { activo: !editando })
  const [logo, setLogo] = useBorrador('anunciante', 'logo', inicial?.logo_url ?? null, { activo: !editando })
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const valido = f.marca.trim().length >= 2 && f.telefono.trim().length >= 7

  const guardar = async () => {
    setGuardando(true); setError(null)
    const datos = { marca: f.marca.trim(), contacto: f.contacto.trim() || null, telefono: f.telefono.trim(), rubro: f.rubro.trim() || null, logo_url: logo }
    try {
      if (editando) await q(supabase.from('anunciantes').update(datos).eq('id', inicial.id))
      else await q(supabase.from('anunciantes').insert({ ...datos, owner_id: sesion.user.id }))
      avisar(editando ? 'Datos actualizados' : 'Enviado. El coordinador revisará tu registro.')
      borrador.borrar()
      onListo()
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo={editando ? 'Datos del anunciante' : 'Quiero anunciar'}
      pie={<Boton tamano="lg" className="w-full" disabled={!valido} cargando={guardando} onClick={guardar}><Megaphone className="h-5 w-5" /> {editando ? 'Guardar cambios' : 'Enviar a revisión'}</Boton>}>
      <div className="space-y-4">
        <AvisoBorrador estado={borrador} />
        {!editando && <p className="rounded-2xl bg-fuchsia-50 p-3 text-sm text-fuchsia-900 ring-1 ring-fuchsia-200">Publicá avisos para los vecinos: cuándo pasás perifoneando, promociones o eventos. Cada aviso lo revisa el coordinador antes de salir y vence solo.</p>}
        <Campo etiqueta="Marca o campaña"><input className={inputClase} value={f.marca} onChange={set('marca')} maxLength={60} placeholder="Ej. Claro, Digicel, Unidad de Salud" /></Campo>
        <Campo etiqueta="Rubro (opcional)"><input className={inputClase} value={f.rubro} onChange={set('rubro')} maxLength={60} placeholder="Telefonía, salud, alimentos…" /></Campo>
        <div className="grid grid-cols-2 gap-2">
          <Campo etiqueta="Persona de contacto"><input className={inputClase} value={f.contacto} onChange={set('contacto')} maxLength={60} /></Campo>
          <Campo etiqueta="Teléfono" ayuda="Solo lo ve el coordinador."><input className={inputClase} inputMode="tel" value={f.telefono} onChange={set('telefono')} maxLength={20} /></Campo>
        </div>
        <div><span className="mb-1 block text-sm font-semibold text-stone-700">Logo (opcional)</span><SubirFoto compacto valor={logo} onChange={setLogo} carpeta="anunciantes" /></div>
        <ErrorCaja error={error} />
      </div>
    </Hoja>
  )
}
