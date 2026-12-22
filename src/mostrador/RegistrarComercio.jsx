/**
 * Registro de un negocio nuevo. Queda "pendiente" hasta que el coordinador lo aprueba,
 * y para aprobarlo el dueño debe verificar su identidad (DUI + fotos + selfie).
 */
import { useEffect, useState } from 'react'
import { Store } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import SelectorRubro, { guardarExtras } from '../components/SelectorRubro.jsx'
import { Hoja, Boton, Campo, inputClase, SubirFoto, ErrorCaja, cx } from '../components/ui.jsx'
import DireccionConMapa from '../components/DireccionConMapa.jsx'
import BuscadorColonia from '../components/BuscadorColonia.jsx'
import VerificarIdentidad, { useMiVerificacion } from '../components/VerificarIdentidad.jsx'
import AvisoBorrador from '../components/AvisoBorrador.jsx'
import { useBorrador, useEstadoBorrador } from '../hooks/useBorrador.js'

export default function RegistrarComercio({ onCerrar, onListo }) {
  const { sesion, coloniaPorId, cargarColonias, ubicacion, avisar, taxonomia } = useApp()
  // Lo que va llenando se guarda en el teléfono: si se sale sin querer, no lo pierde
  const borrador = useEstadoBorrador('comercio')
  const [rubro, setRubro] = useBorrador('comercio', 'rubro', { principal: null, extras: [], texto: '' })
  const [f, setF] = useBorrador('comercio', 'f', { nombre: '', colonia_id: ubicacion?.colonia_id ?? '', pasaje: '', telefono: '', descripcion: '', horario: '' })
  const [punto, setPunto] = useBorrador('comercio', 'punto', null)
  const [verificar, setVerificar] = useState(null)
  const identidad = useMiVerificacion()
  const [logo, setLogo] = useBorrador('comercio', 'logo', null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  // Borrador con un vecindario que no está cargado: se trae
  useEffect(() => { if (f.colonia_id && !coloniaPorId[f.colonia_id]) cargarColonias([f.colonia_id]) }, [f.colonia_id, coloniaPorId, cargarColonias])
  const faltan = [f.nombre.trim().length < 3 && 'el nombre', !rubro.principal && 'qué vendés', !f.colonia_id && 'el vecindario', !f.pasaje.trim() && 'la dirección', f.telefono.trim().length < 8 && 'el teléfono'].filter(Boolean)
  const valido = faltan.length === 0

  const guardar = async () => {
    setGuardando(true); setError(null)
    try {
      const nuevo = await q(supabase.from('comercios').insert({
        owner_id: sesion.user.id, nombre: f.nombre.trim(), categoria: 'comida', subcategoria: rubro.principal, rubro_texto: rubro.principal?.startsWith('otros-') ? (rubro.texto || null) : null,
        colonia_id: f.colonia_id, pasaje: f.pasaje.trim(), telefono: f.telefono.trim(),
        lat: punto ? Math.round(punto.lat * 1e6) / 1e6 : null, lng: punto ? Math.round(punto.lng * 1e6) / 1e6 : null,
        descripcion: f.descripcion.trim() || null, horario: f.horario.trim() || null, logo_url: logo,
        agenda_activa: false, estado_tienda: 'cerrado',
      }).select('id').single())
      await guardarExtras(supabase, taxonomia, nuevo.id, rubro.extras)
      borrador.borrar()
      avisar(identidad.verificada || identidad.pendiente ? '¡Listo! Revisamos tu negocio y te avisamos.' : 'Paso 1 listo: tu negocio quedó guardado.')
      if (identidad.verificada || identidad.pendiente) onListo()
      else setVerificar(nuevo.id)
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Registrar mi negocio"
      pie={(
        <div className="space-y-1.5">
          {!valido && <p className="text-center text-sm text-stone-600">Falta: {faltan.join(', ')}</p>}
          <Boton tamano="lg" className="w-full" disabled={!valido} cargando={guardando} onClick={guardar}><Store className="h-5 w-5" /> {identidad.verificada || identidad.pendiente ? 'Enviar a revisión' : 'Guardar y seguir'}</Boton>
        </div>
      )}>
      <div className="space-y-4">
        <AvisoBorrador estado={borrador} />
        {!identidad.verificada && !identidad.pendiente && !borrador.restaurado && <ComoFunciona />}
        <Campo etiqueta="Nombre del negocio"><input className={inputClase} value={f.nombre} onChange={set('nombre')} maxLength={80} placeholder="Ej. Tortillería Doña Toña" /></Campo>
        <SelectorRubro principal={rubro.principal} extras={rubro.extras} texto={rubro.texto} onCambio={setRubro} />
        <Campo etiqueta="Vecindario del negocio">
          {f.colonia_id && coloniaPorId[f.colonia_id] ? (
            <div className="flex items-center gap-2 rounded-xl bg-vecinal-50 px-3 py-2.5 ring-1 ring-vecinal-200">
              <span className="flex-1 text-base font-bold">{coloniaPorId[f.colonia_id].nombre}{coloniaPorId[f.colonia_id].distrito ? <span className="font-normal text-stone-600"> · {coloniaPorId[f.colonia_id].distrito.nombre}</span> : null}</span>
              <button type="button" onClick={() => setF((x) => ({ ...x, colonia_id: '' }))} className="text-sm font-bold text-vecinal-700 underline">Cambiar</button>
            </div>
          ) : (
            <BuscadorColonia placeholder="Buscá el vecindario del negocio" onElegir={async (c) => { await cargarColonias([c.id]); setF((x) => ({ ...x, colonia_id: c.id })) }} />
          )}
        </Campo>
        <DireccionConMapa etiqueta="Dirección del negocio" texto={f.pasaje} onTexto={(v) => setF((x) => ({ ...x, pasaje: v }))} punto={punto} onPunto={setPunto} coloniaId={f.colonia_id} textoGps="Estoy en el negocio" />
        <Campo etiqueta="Teléfono de contacto" ayuda="Solo lo ve el coordinador para verificar el negocio."><input className={inputClase} inputMode="tel" value={f.telefono} onChange={set('telefono')} maxLength={15} /></Campo>
        <Campo etiqueta="Horario (opcional)"><input className={inputClase} value={f.horario} onChange={set('horario')} maxLength={80} placeholder="Ej. 5:30 AM - 12:30 PM / 4:00 - 7:00 PM" /></Campo>
        <Campo etiqueta="Descripción (opcional)"><textarea className={cx(inputClase, 'min-h-[70px]')} value={f.descripcion} onChange={set('descripcion')} maxLength={300} /></Campo>
        <div><span className="mb-1 block text-sm font-semibold text-stone-700">Logo o foto del negocio (opcional)</span><SubirFoto compacto valor={logo} onChange={setLogo} carpeta="logos" /></div>
        <ErrorCaja error={error} />
      </div>
      {verificar && <VerificarIdentidad paso="Paso 2 de 3" motivo="comercio" referencia={verificar} onCerrar={() => { setVerificar(null); onListo() }} onListo={() => { setVerificar(null); onListo() }} />}
    </Hoja>
  )
}

/** Los pasos, dichos desde el principio, para que nadie se sorprenda a la mitad. */
function ComoFunciona() {
  const pasos = [
    ['Los datos de tu negocio', 'Nombre, qué vendés y dónde queda. Unos 3 minutos.'],
    ['Confirmar que sos vos', 'Con tu DUI: 3 fotos. Si no lo tenés a mano, lo podés hacer después.'],
    ['Lo revisamos y te avisamos', 'Cuando esté aprobado, tu negocio aparece para los vecinos.'],
  ]
  return (
    <div className="rounded-2xl bg-vecinal-50 p-4 ring-1 ring-vecinal-200">
      <p className="text-base font-black text-vecinal-900">Así funciona</p>
      <ol className="mt-2 space-y-2.5">
        {pasos.map(([t, d], i) => (
          <li key={t} className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-vecinal-700 text-sm font-black text-white">{i + 1}</span>
            <span><span className="block text-base font-bold leading-tight text-stone-900">{t}</span><span className="block text-sm leading-snug text-stone-600">{d}</span></span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-sm text-stone-600">Lo que vas llenando queda guardado en este teléfono, por si te salís.</p>
    </div>
  )
}
