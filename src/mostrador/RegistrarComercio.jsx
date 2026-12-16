/**
 * Registro de un negocio nuevo. Queda "pendiente" hasta que el coordinador lo aprueba.
 */
import { useState } from 'react'
import { Store } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { SUBCATEGORIAS } from '../lib/negocio.js'
import { Hoja, Boton, Campo, inputClase, SubirFoto, ErrorCaja, cx } from '../components/ui.jsx'

export default function RegistrarComercio({ onCerrar, onListo }) {
  const { sesion, colonias, ubicacion, avisar } = useApp()
  const [f, setF] = useState({ nombre: '', categoria: 'comida', subcategoria: 'tortillas', colonia_id: ubicacion?.colonia_id ?? '', pasaje: '', casa: '', telefono: '', descripcion: '', horario: '' })
  const [logo, setLogo] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const col = colonias.find((c) => c.id === f.colonia_id)
  const subs = Object.entries(SUBCATEGORIAS).filter(([, v]) => v.categoria === f.categoria)
  const valido = f.nombre.trim().length >= 3 && f.colonia_id && f.pasaje.trim() && f.telefono.trim().length >= 8

  const guardar = async () => {
    setGuardando(true); setError(null)
    try {
      await q(supabase.from('comercios').insert({
        owner_id: sesion.user.id, nombre: f.nombre.trim(), categoria: f.categoria, subcategoria: f.subcategoria,
        colonia_id: f.colonia_id, pasaje: f.pasaje.trim(), casa: f.casa.trim() || null, telefono: f.telefono.trim(),
        descripcion: f.descripcion.trim() || null, horario: f.horario.trim() || null, logo_url: logo,
        agenda_activa: false, estado_tienda: 'cerrado',
      }))
      avisar('¡Negocio registrado! El coordinador lo revisará pronto.')
      onListo()
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Registrar mi negocio"
      pie={<Boton tamano="lg" className="w-full" disabled={!valido} cargando={guardando} onClick={guardar}><Store className="h-5 w-5" /> Enviar a revisión</Boton>}>
      <div className="space-y-4">
        <Campo etiqueta="Nombre del negocio"><input className={inputClase} value={f.nombre} onChange={set('nombre')} maxLength={80} placeholder="Ej. Tortillería Doña Toña" /></Campo>
        <div className="grid grid-cols-2 gap-2">
          {[{ id: 'comida', n: 'Comida y diario' }, { id: 'servicios', n: 'Servicios' }].map((c) => (
            <button key={c.id} type="button" onClick={() => setF((x) => ({ ...x, categoria: c.id, subcategoria: Object.entries(SUBCATEGORIAS).find(([, v]) => v.categoria === c.id)[0] }))}
              className={cx('rounded-xl border-2 py-2.5 text-sm font-semibold', f.categoria === c.id ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200')}>{c.n}</button>
          ))}
        </div>
        <Campo etiqueta="Rubro"><select className={inputClase} value={f.subcategoria} onChange={set('subcategoria')}>{subs.map(([id, v]) => <option key={id} value={id}>{v.emoji} {v.nombre}</option>)}</select></Campo>
        <Campo etiqueta="Colonia"><select className={inputClase} value={f.colonia_id} onChange={set('colonia_id')}><option value="">Elegí</option>{colonias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></Campo>
        <div className="grid grid-cols-[1.4fr_1fr] gap-2">
          <Campo etiqueta="Calle o pasaje"><input className={inputClase} list="pasajes-reg" value={f.pasaje} onChange={set('pasaje')} maxLength={60} /><datalist id="pasajes-reg">{col?.pasajes.map((p) => <option key={p} value={p} />)}</datalist></Campo>
          <Campo etiqueta="Casa / local"><input className={inputClase} value={f.casa} onChange={set('casa')} maxLength={12} /></Campo>
        </div>
        <Campo etiqueta="Teléfono de contacto" ayuda="Solo lo ve el coordinador para verificar el negocio."><input className={inputClase} inputMode="tel" value={f.telefono} onChange={set('telefono')} maxLength={15} /></Campo>
        <Campo etiqueta="Horario (opcional)"><input className={inputClase} value={f.horario} onChange={set('horario')} maxLength={80} placeholder="Ej. 5:30 AM - 12:30 PM / 4:00 - 7:00 PM" /></Campo>
        <Campo etiqueta="Descripción (opcional)"><textarea className={cx(inputClase, 'min-h-[70px]')} value={f.descripcion} onChange={set('descripcion')} maxLength={300} /></Campo>
        <div><span className="mb-1 block text-sm font-semibold text-stone-700">Logo o foto del negocio (opcional)</span><SubirFoto compacto valor={logo} onChange={setLogo} carpeta="logos" /></div>
        <ErrorCaja error={error} />
      </div>
    </Hoja>
  )
}
