/**
 * Registro de ruta de ambulante/visitante. Queda pendiente hasta que el
 * coordinador verifique el aval.
 */
import { useState } from 'react'
import { Route } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { DIAS_CORTOS } from '../lib/formato.js'
import { Hoja, Boton, Campo, inputClase, SubirFoto, ErrorCaja, cx } from '../components/ui.jsx'
import AvisoBorrador from '../components/AvisoBorrador.jsx'
import { useBorrador, useEstadoBorrador } from '../hooks/useBorrador.js'

export default function RegistrarRuta({ onCerrar, onListo }) {
  const { sesion, perfil, colonias, avisar } = useApp()
  const borrador = useEstadoBorrador('ruta') // si se sale sin querer, lo llenado no se pierde
  const [f, setF] = useBorrador('ruta', 'f', { nombre: perfil?.nombre ?? '', oficio: '', descripcion: '', avalado_por: '', hora_inicio: '08:00', hora_fin: '11:00', paradas: '' })
  const [cols, setCols] = useBorrador('ruta', 'cols', [])
  const [dias, setDias] = useBorrador('ruta', 'dias', [1, 2, 3, 4, 5, 6])
  const [foto, setFoto] = useBorrador('ruta', 'foto', null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const alternar = (lista, setLista, v) => setLista(lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v])
  const valido = f.nombre.trim().length >= 2 && f.oficio.trim().length >= 3 && f.avalado_por.trim().length >= 3 && cols.length > 0 && dias.length > 0 && f.hora_fin > f.hora_inicio

  const guardar = async () => {
    setGuardando(true); setError(null)
    try {
      await q(supabase.from('rutas_ambulantes').insert({
        owner_id: sesion.user.id, nombre: f.nombre.trim(), oficio: f.oficio.trim(), descripcion: f.descripcion.trim() || null,
        avalado_por: f.avalado_por.trim(), colonias: cols, dias: [...dias].sort(), hora_inicio: f.hora_inicio, hora_fin: f.hora_fin,
        paradas: f.paradas.split(',').map((p) => p.trim()).filter(Boolean).slice(0, 8), foto_url: foto,
      }))
      avisar('Ruta enviada. El coordinador confirmará tu aval.')
      borrador.borrar()
      onListo()
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Registrarme como vendedor ambulante"
      pie={<Boton tamano="lg" className="w-full" disabled={!valido} cargando={guardando} onClick={guardar}><Route className="h-5 w-5" /> Enviar a revisión</Boton>}>
      <div className="space-y-4">
        <AvisoBorrador estado={borrador} />
        <div className="grid grid-cols-2 gap-2">
          <Campo etiqueta="Tu nombre"><input className={inputClase} value={f.nombre} onChange={set('nombre')} maxLength={60} /></Campo>
          <Campo etiqueta="Oficio"><input className={inputClase} value={f.oficio} onChange={set('oficio')} maxLength={60} placeholder="Ej. Zapatero" /></Campo>
        </div>
        <Campo etiqueta="¿Quién te avala?" ayuda="Un comercio o vecino de la Red que te conoce. El coordinador lo verifica.">
          <input className={inputClase} value={f.avalado_por} onChange={set('avalado_por')} maxLength={80} placeholder="Ej. Tienda Don Chepe" />
        </Campo>
        <div>
          <span className="mb-1 block text-sm font-semibold text-stone-700">Vecindarios que recorrés</span>
          <div className="grid grid-cols-2 gap-2">
            {colonias.map((c) => <button key={c.id} type="button" onClick={() => alternar(cols, setCols, c.id)} className={cx('rounded-xl border-2 px-2 py-2 text-xs font-semibold', cols.includes(c.id) ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200')}>{c.nombre}</button>)}
          </div>
        </div>
        <div>
          <span className="mb-1 block text-sm font-semibold text-stone-700">Días</span>
          <div className="flex gap-1">{DIAS_CORTOS.map((d, i) => <button key={d} type="button" onClick={() => alternar(dias, setDias, i)} className={cx('h-10 flex-1 rounded-lg text-xs font-bold', dias.includes(i) ? 'bg-vecinal-600 text-white' : 'bg-stone-100 text-stone-600')}>{d}</button>)}</div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Campo etiqueta="Desde"><input type="time" className={inputClase} value={f.hora_inicio} onChange={set('hora_inicio')} /></Campo>
          <Campo etiqueta="Hasta"><input type="time" className={inputClase} value={f.hora_fin} onChange={set('hora_fin')} /></Campo>
        </div>
        <Campo etiqueta="Puntos de parada" ayuda="Separados por coma."><input className={inputClase} value={f.paradas} onChange={set('paradas')} placeholder="Entrada Calle Principal, Calle C" /></Campo>
        <Campo etiqueta="Descripción (opcional)"><textarea className={cx(inputClase, 'min-h-[60px]')} value={f.descripcion} onChange={set('descripcion')} maxLength={300} /></Campo>
        <div><span className="mb-1 block text-sm font-semibold text-stone-700">Foto (opcional)</span><SubirFoto compacto valor={foto} onChange={setFoto} carpeta="rutas" /></div>
        <ErrorCaja error={error} />
      </div>
    </Hoja>
  )
}
