/**
 * Registro de un negocio nuevo, paso a paso (pensado para quien no se lleva bien con la
 * tecnología ni con los trámites):
 *   1. Tu negocio (nombre y qué vende)   2. Dónde queda   3. Contacto
 *   4. Revisar todo (con "Cambiar" en cada parte) y decidir: seguir con el DUI o completar
 *      más tarde. En los pasos 1-3 el botón dice solo "Continuar" y siempre hay "Atrás".
 * Lo llenado se guarda en el teléfono (si se sale, no lo pierde). El negocio queda
 * "pendiente" hasta que el coordinador lo aprueba; para aprobarlo hace falta el DUI.
 */
import { useEffect, useState } from 'react'
import { Store, ArrowLeft, ArrowRight, IdCard, Clock, Pencil, ShieldCheck } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import SelectorRubro, { guardarExtras } from '../components/SelectorRubro.jsx'
import { Hoja, Boton, Campo, inputClase, SubirFoto, ErrorCaja, cx, Interruptor } from '../components/ui.jsx'
import DireccionConMapa from '../components/DireccionConMapa.jsx'
import BuscadorColonia from '../components/BuscadorColonia.jsx'
import VerificarIdentidad, { useMiVerificacion } from '../components/VerificarIdentidad.jsx'
import AvisoBorrador from '../components/AvisoBorrador.jsx'
import { useBorrador, useEstadoBorrador } from '../hooks/useBorrador.js'
import { useBotonAtras } from '../hooks/useBotonAtras.js'
import { capitalizar } from '../lib/rubros.js'
import { BotonAyuda } from '../components/ReportarProblema.jsx'
import { leerInvitacion, olvidarInvitacion, aceptarInvitacion } from '../lib/invitacion.js'

const PASOS = ['Tu negocio', 'Dónde queda', 'Contacto', 'Revisá tus datos']

export default function RegistrarComercio({ onCerrar, onListo }) {
  const { sesion, coloniaPorId, cargarColonias, ubicacion, avisar, taxonomia } = useApp()
  // Lo que va llenando (y en qué paso va) se guarda en el teléfono
  const borrador = useEstadoBorrador('comercio')
  const [paso, setPaso] = useBorrador('comercio', 'paso', 0)
  const [rubro, setRubro] = useBorrador('comercio', 'rubro', { principal: null, extras: [], texto: '' })
  const [f, setF] = useBorrador('comercio', 'f', { nombre: '', colonia_id: ubicacion?.colonia_id ?? '', pasaje: '', telefono: '', mostrar_tel: false, descripcion: '', horario: '' })
  const [punto, setPunto] = useBorrador('comercio', 'punto', null)
  const [logo, setLogo] = useBorrador('comercio', 'logo', null)
  const [verificar, setVerificar] = useState(null)
  const identidad = useMiVerificacion()
  const yaVerificado = identidad.verificada || identidad.pendiente
  const [guardando, setGuardando] = useState(null) // 'dui' | 'despues' | 'enviar'
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  // Borrador con un vecindario que no está cargado: se trae
  useEffect(() => { if (f.colonia_id && !coloniaPorId[f.colonia_id]) cargarColonias([f.colonia_id]) }, [f.colonia_id, coloniaPorId, cargarColonias])

  // Lo que falta en cada paso (en palabras simples)
  const faltaPorPaso = [
    [f.nombre.trim().length < 3 && 'el nombre', !rubro.principal && 'qué vendés'],
    [!f.colonia_id && 'el vecindario', !f.pasaje.trim() && 'la dirección'],
    [f.telefono.replace(/\D/g, '').length < 8 && 'el teléfono'],
    [],
  ].map((l) => l.filter(Boolean))
  const faltan = faltaPorPaso[paso] ?? []

  const ir = (n) => { setPaso(n); setError(null); document.querySelector('[role=dialog] .overflow-y-auto')?.scrollTo({ top: 0 }) }
  // "Atrás" del teléfono: regresa un paso (en el primero, cierra)
  useBotonAtras(paso > 0, () => ir(paso - 1), paso)

  const guardar = async (como) => {
    setGuardando(como); setError(null)
    try {
      const nuevo = await q(supabase.from('comercios').insert({
        owner_id: sesion.user.id, nombre: f.nombre.trim(), categoria: 'comida', subcategoria: rubro.principal, rubro_texto: rubro.principal?.startsWith('otros-') ? (rubro.texto || null) : null,
        colonia_id: f.colonia_id, pasaje: f.pasaje.trim(), telefono: f.telefono.trim(), telefono_contacto: f.mostrar_tel ? f.telefono.trim() : null,
        lat: punto ? Math.round(punto.lat * 1e6) / 1e6 : null, lng: punto ? Math.round(punto.lng * 1e6) / 1e6 : null,
        descripcion: f.descripcion.trim() || null, horario: f.horario.trim() || null, logo_url: logo,
        agenda_activa: false, estado_tienda: 'cerrado',
      }).select('id').single())
      await guardarExtras(supabase, taxonomia, nuevo.id, rubro.extras)
      borrador.borrar()
      // Si llegó por la invitación de otro negocio, ahora sí cuenta
      const inv = leerInvitacion()
      if (inv?.para === 'comercio') { aceptarInvitacion(supabase, inv, 'comercio').then(() => olvidarInvitacion()) }
      if (como === 'dui') { avisar('Tu negocio quedó guardado.'); setVerificar(nuevo.id); return }
      avisar(como === 'despues' ? 'Tu negocio quedó guardado. Te falta confirmar con tu DUI: lo terminás en Mi cuenta.' : '¡Listo! Revisamos tu negocio y te avisamos.')
      onListo()
    } catch (e) { setError(e.message) } finally { setGuardando(null) }
  }

  const colonia = coloniaPorId[f.colonia_id]
  const sub = taxonomia.subPorSlug[rubro.principal]
  const queVende = rubro.principal?.startsWith('otros-') ? capitalizar(rubro.texto) : sub?.nombre

  const pie = paso < 3 ? (
    <div className="space-y-1.5">
      {faltan.length > 0 && <p className="text-center text-sm text-stone-600">Falta: {faltan.join(' y ')}</p>}
      <div className={cx('grid gap-2', paso > 0 ? 'grid-cols-[auto_1fr]' : 'grid-cols-1')}>
        {paso > 0 && (
          <button type="button" onClick={() => ir(paso - 1)} className="flex min-h-[52px] items-center gap-1.5 rounded-2xl border-2 border-stone-300 px-4 text-lg font-extrabold text-stone-700">
            <ArrowLeft className="h-5 w-5" /> Atrás
          </button>
        )}
        <Boton tamano="lg" className="w-full" disabled={faltan.length > 0} onClick={() => ir(paso + 1)}>Continuar <ArrowRight className="h-5 w-5" /></Boton>
      </div>
    </div>
  ) : yaVerificado ? (
    <div className="grid grid-cols-[auto_1fr] gap-2">
      <button type="button" onClick={() => ir(2)} className="flex min-h-[52px] items-center gap-1.5 rounded-2xl border-2 border-stone-300 px-4 text-lg font-extrabold text-stone-700"><ArrowLeft className="h-5 w-5" /> Atrás</button>
      <Boton tamano="lg" className="w-full" cargando={guardando === 'enviar'} onClick={() => guardar('enviar')}><Store className="h-5 w-5" /> Enviar a revisión</Boton>
    </div>
  ) : (
    <div className="space-y-2">
      <Boton tamano="lg" className="w-full" cargando={guardando === 'dui'} disabled={Boolean(guardando)} onClick={() => guardar('dui')}><IdCard className="h-5 w-5" /> Seguir con mi DUI</Boton>
      <button type="button" disabled={Boolean(guardando)} onClick={() => guardar('despues')}
        className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-stone-300 text-lg font-extrabold text-stone-800 disabled:opacity-60">
        <Clock className="h-5 w-5" /> {guardando === 'despues' ? 'Guardando…' : 'Completar más tarde'}
      </button>
    </div>
  )

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Registrar mi negocio" pie={pie}>
      <div className="space-y-4">
        <Progreso paso={paso} />
        <AvisoBorrador estado={borrador} />

        {paso === 0 && (
          <>
            {!yaVerificado && !borrador.restaurado && <ComoFunciona />}
            <Campo etiqueta="Nombre del negocio"><input className={cx(inputClase, 'text-lg')} value={f.nombre} onChange={set('nombre')} maxLength={80} placeholder="Como lo conocen los vecinos" /></Campo>
            <SelectorRubro principal={rubro.principal} extras={rubro.extras} texto={rubro.texto} onCambio={setRubro} />
          </>
        )}

        {paso === 1 && (
          <>
            <Campo etiqueta="Vecindario del negocio">
              {colonia ? (
                <div className="flex items-center gap-2 rounded-xl bg-vecinal-50 px-3 py-2.5 ring-1 ring-vecinal-200">
                  <span className="flex-1 text-base font-bold">{colonia.nombre}{colonia.distrito ? <span className="font-normal text-stone-600"> · {colonia.distrito.nombre}</span> : null}</span>
                  <button type="button" onClick={() => setF((x) => ({ ...x, colonia_id: '' }))} className="text-sm font-bold text-vecinal-700 underline">Cambiar</button>
                </div>
              ) : (
                <BuscadorColonia placeholder="Buscá el vecindario del negocio" onElegir={async (c) => { await cargarColonias([c.id]); setF((x) => ({ ...x, colonia_id: c.id })) }} />
              )}
            </Campo>
            <DireccionConMapa etiqueta="Dirección del negocio" texto={f.pasaje} onTexto={(v) => setF((x) => ({ ...x, pasaje: v }))} punto={punto} onPunto={setPunto} coloniaId={f.colonia_id} textoGps="Estoy en el negocio" />
          </>
        )}

        {paso === 2 && (
          <>
            <Campo etiqueta="Teléfono del negocio" ayuda="Es para confirmar tu negocio. Vos decidís si también lo ven los vecinos."><input className={cx(inputClase, 'text-lg')} inputMode="tel" value={f.telefono} onChange={set('telefono')} maxLength={15} /></Campo>
            <Interruptor id="tel-publico" activo={f.mostrar_tel} onChange={(v) => setF((x) => ({ ...x, mostrar_tel: v }))} etiqueta="Mostrar mi teléfono a los vecinos" />
            <p className="text-sm font-bold text-stone-500">Lo que sigue es opcional</p>
            <Campo etiqueta="Horario"><input className={inputClase} value={f.horario} onChange={set('horario')} maxLength={80} placeholder="Ej. 8:00 AM a 6:00 PM" /></Campo>
            <Campo etiqueta="Algo más que quieras contar"><textarea className={cx(inputClase, 'min-h-[70px]')} value={f.descripcion} onChange={set('descripcion')} maxLength={300} /></Campo>
            <div><span className="mb-1 block text-sm font-semibold text-stone-700">Foto o logo del negocio</span><SubirFoto compacto valor={logo} onChange={setLogo} carpeta="logos" /></div>
          </>
        )}

        {paso === 3 && (
          <>
            <p className="text-base leading-snug text-stone-700">Mirá que todo esté bien. Si algo quedó mal, tocá <b>Cambiar</b>.</p>
            <Resumen titulo="Tu negocio" onCambiar={() => ir(0)} filas={[['Nombre', f.nombre.trim()], ['Qué vende', queVende], rubro.extras.length > 0 && ['También', rubro.extras.map((x) => taxonomia.subPorSlug[x]?.nombre).filter(Boolean).join(', ')]]} />
            <Resumen titulo="Dónde queda" onCambiar={() => ir(1)} filas={[['Vecindario', colonia ? `${colonia.nombre}${colonia.distrito ? `, ${colonia.distrito.nombre}` : ''}` : ''], ['Dirección', f.pasaje.trim()], ['En el mapa', punto ? 'Marcado ✓' : 'Sin marcar']]} />
            <Resumen titulo="Contacto" onCambiar={() => ir(2)} filas={[['Teléfono', f.telefono.trim()], f.horario.trim() && ['Horario', f.horario.trim()], f.descripcion.trim() && ['Más', f.descripcion.trim()], ['Foto', logo ? 'Lista ✓' : 'Sin foto']]} />
            {!yaVerificado && (
              <div className="rounded-2xl bg-maiz-50 p-4 ring-1 ring-maiz-200">
                <p className="flex items-center gap-2 text-base font-black text-amber-950"><ShieldCheck className="h-5 w-5" /> Lo último: confirmar que sos vos</p>
                <p className="mt-1 text-base leading-snug text-amber-950">Para aprobar tu negocio pedimos tu DUI (3 fotos, unos 3 minutos). Si no lo tenés a mano, tocá <b>Completar más tarde</b>: tu negocio queda guardado y lo terminás en <b>Mi cuenta</b>.</p>
              </div>
            )}
            <ErrorCaja error={error} />
          </>
        )}
      </div>
      <div className="mt-6 flex justify-center"><BotonAyuda /></div>
      {verificar && <VerificarIdentidad paso="Paso 2 de 3" motivo="comercio" referencia={verificar} onCerrar={() => { setVerificar(null); onListo() }} onListo={() => { setVerificar(null); onListo() }} />}
    </Hoja>
  )
}

function Progreso({ paso }) {
  return (
    <div>
      <p className="text-sm font-bold text-vecinal-700">Paso {paso + 1} de {PASOS.length} · <span className="text-stone-800">{PASOS[paso]}</span></p>
      <div className="mt-1.5 grid grid-cols-4 gap-1.5" aria-hidden="true">
        {PASOS.map((p, i) => <span key={p} className={cx('h-1.5 rounded-full', i <= paso ? 'bg-vecinal-600' : 'bg-stone-200')} />)}
      </div>
    </div>
  )
}

function Resumen({ titulo, filas, onCambiar }) {
  return (
    <div className="rounded-2xl bg-white p-3.5 ring-1 ring-stone-200">
      <div className="flex items-center justify-between gap-2">
        <p className="text-base font-black text-stone-900">{titulo}</p>
        <button type="button" onClick={onCambiar} className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2 text-base font-bold text-vecinal-700 underline underline-offset-2"><Pencil className="h-4 w-4" /> Cambiar</button>
      </div>
      <dl className="mt-1 space-y-1">
        {filas.filter(Boolean).map(([k, v]) => (
          <div key={k} className="flex gap-2 text-base"><dt className="w-24 shrink-0 text-stone-500">{k}</dt><dd className="min-w-0 flex-1 break-words font-semibold text-stone-900">{v || '—'}</dd></div>
        ))}
      </dl>
    </div>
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
