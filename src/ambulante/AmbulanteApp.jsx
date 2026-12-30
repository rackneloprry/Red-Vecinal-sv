/**
 * Panel del ambulante: activar "En ruta", marcar parada actual y recibir
 * solicitudes de parada en vivo.
 */
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Radio, MapPin, Check, X, CheckCheck, Power } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { haceCuanto, direccionTexto, enlaceMapa } from '../lib/formato.js'
import { desbloquearAudio, sonarTimbre, hablar } from '../lib/alertas.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import VoyPasando from './VoyPasando.jsx'
import { AvisoActivarAvisos } from '../components/AvisosTelefono.jsx'
import { Boton, Cargando, ErrorCaja, Vacio, Interruptor, inputClase, cx } from '../components/ui.jsx'

export default function AmbulanteApp() {
  const { sesion, coloniaPorId, cargarColonias, avisar } = useApp()
  const uid = sesion.user.id
  const [sonido, setSonido] = useState(false)
  const sonidoRef = useRef(false)
  sonidoRef.current = sonido
  const rutas = useConsulta(() => q(supabase.from('rutas_ambulantes').select('*').eq('owner_id', uid).eq('estado_aprobacion', 'activo').order('created_at').order('id')), [uid],
    { tablas: [{ tabla: 'rutas_ambulantes', filtro: `owner_id=eq.${uid}` }] })
  // Con varias rutas se elige una y se queda esa, aunque los datos cambien de orden
  const [rutaId, setRutaId] = useState(() => leerPref('ambulante:ruta', null))
  const ruta = rutas.data?.find((r) => r.id === rutaId) ?? rutas.data?.[0]
  useEffect(() => { if (ruta) cargarColonias(ruta.colonias).catch(() => {}) }, [ruta, cargarColonias])
  const sols = useConsulta(
    () => (ruta ? q(supabase.from('solicitudes_parada').select('*').eq('ruta_id', ruta.id).gte('created_at', new Date(Date.now() - 86400000).toISOString()).order('created_at', { ascending: false })) : []),
    [ruta?.id], {
      tablas: ruta ? [{ tabla: 'solicitudes_parada', filtro: `ruta_id=eq.${ruta.id}` }] : [],
      onCambio: (p) => { if (p.eventType === 'INSERT' && sonidoRef.current) { sonarTimbre(2); hablar(`Nueva solicitud en ${p.new.pasaje}`) } },
    },
  )
  const actualizarRuta = async (cambios) => { try { await q(supabase.from('rutas_ambulantes').update(cambios).eq('id', ruta.id)); rutas.recargar() } catch (e) { avisar(e.message, 'error') } }
  const responder = async (s, estado) => { try { await q(supabase.from('solicitudes_parada').update({ estado }).eq('id', s.id)); sols.recargar() } catch (e) { avisar(e.message, 'error') } }

  if (rutas.cargando && !rutas.data) return <Cargando className="min-h-dvh" />
  return (
    <div className="mx-auto min-h-dvh max-w-md bg-stone-100">
      <header className="sticky top-0 z-30 flex items-center gap-2 bg-sky-800 px-4 pb-3 pt-[max(.75rem,env(safe-area-inset-top))] text-white">
        <Link to="/cuenta" className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></Link>
        <div className="flex-1"><p className="text-[11px] uppercase tracking-wider text-sky-200">Mi ruta</p><p className="font-bold">{ruta?.nombre ?? 'Ambulante'}</p></div>
      </header>
      <main className="space-y-3 px-4 py-4 pb-12">
        <ErrorCaja error={rutas.error} onReintentar={rutas.recargar} />
        {!ruta ? <Vacio icono={MapPin} titulo="Tu ruta aún no está aprobada" texto="Registrala desde Mi cuenta. El coordinador la revisa y la aprueba." /> : (
          <>
            {rutas.data.length > 1 && (
              <select aria-label="Elegí la ruta" value={ruta.id} onChange={(e) => { setRutaId(e.target.value); guardarPref('ambulante:ruta', e.target.value) }} className={cx(inputClase, 'text-base font-bold')}>
                {rutas.data.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </select>
            )}
            <AvisoActivarAvisos para="ambulante" />
            <VoyPasando key={ruta.id} ruta={ruta} onCambio={rutas.recargar} />
            <div className={cx('rounded-2xl p-4 ring-1', ruta.en_ruta ? 'bg-vecinal-600 text-white ring-vecinal-600' : 'bg-white ring-stone-200')}>
              <Interruptor id="enruta" claro={ruta.en_ruta} activo={ruta.en_ruta} onChange={(v) => actualizarRuta({ en_ruta: v, parada_actual: v ? ruta.parada_actual ?? ruta.paradas[0] ?? null : null })}
                etiqueta={<span className="flex items-center gap-1.5 text-base font-bold"><Radio className={cx('h-5 w-5', ruta.en_ruta && 'animate-pulse')} />{ruta.en_ruta ? 'Estoy en ruta' : 'Activar “En ruta ahora”'}</span>} />
              {ruta.en_ruta && ruta.paradas.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {ruta.paradas.map((p) => <button key={p} type="button" onClick={() => actualizarRuta({ parada_actual: p })} className={cx('rounded-full px-3 py-1.5 text-xs font-bold', ruta.parada_actual === p ? 'bg-white text-vecinal-800' : 'bg-white/15')}>{p}</button>)}
                </div>
              )}
            </div>
            {!sonido && <Boton variante="oscuro" className="w-full" onClick={async () => { await desbloquearAudio(); setSonido(true); sonarTimbre(1) }}><Power className="h-4 w-4" /> Activar sonido para solicitudes</Boton>}
            <h2 className="pt-1 text-sm font-bold uppercase tracking-wide text-stone-500">Solicitudes de parada (últimas 24 h)</h2>
            {sols.data?.length === 0 && <Vacio icono={MapPin} titulo="Sin solicitudes todavía" />}
            {sols.data?.map((s) => (
              <article key={s.id} className={cx('rounded-2xl bg-white p-4 ring-2', s.estado === 'pendiente' ? 'ring-comal-500' : 'ring-transparent')}>
                <p className="flex items-center gap-1.5 text-base font-black"><MapPin className="h-4 w-4 text-comal-500" />{direccionTexto(s)}</p>
                {enlaceMapa(s) && <a href={enlaceMapa(s)} target="_blank" rel="noreferrer" className="text-xs font-bold text-sky-700 underline">Ver en mapa</a>}
                <p className="text-xs text-stone-500">{coloniaPorId[s.colonia_id]?.nombre} · {s.cliente_nombre || 'Vecino/a'} · {haceCuanto(s.created_at)}</p>
                {s.nota && <p className="mt-1 text-sm text-stone-700">“{s.nota}”</p>}
                <div className="mt-3 flex gap-2">
                  {s.estado === 'pendiente' && <><Boton className="flex-1" onClick={() => responder(s, 'aceptada')}><Check className="h-4 w-4" /> Voy para allá</Boton><Boton variante="contorno" onClick={() => responder(s, 'rechazada')} aria-label="No puedo"><X className="h-4 w-4" /></Boton></>}
                  {s.estado === 'aceptada' && <Boton className="flex-1" onClick={() => responder(s, 'atendida')}><CheckCheck className="h-4 w-4" /> Atendida</Boton>}
                  {!['pendiente', 'aceptada'].includes(s.estado) && <span className="text-sm font-semibold capitalize text-stone-500">{s.estado}</span>}
                </div>
              </article>
            ))}
          </>
        )}
      </main>
    </div>
  )
}
