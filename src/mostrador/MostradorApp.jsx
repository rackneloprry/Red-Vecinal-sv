/**
 * Modo Mostrador: pantalla para apoyar el celular en el negocio.
 * Abrir turno → desbloquea audio, pantalla siempre encendida, voz opcional.
 */
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Volume2, VolumeX, Power, ClipboardList, Package, CalendarDays, Settings, BarChart3, Megaphone, Store, BookOpen, Truck } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { desbloquearAudio, mantenerPantalla, reactivarPantallaAlVolver, sonarTimbre, hablar, callar } from '../lib/alertas.js'
import { Boton, Cargando, ErrorCaja, Vacio, cx } from '../components/ui.jsx'
import Tablero from './Tablero.jsx'
import Inventario from './Inventario.jsx'
import Agenda from './Agenda.jsx'
import Ajustes from './Ajustes.jsx'
import Numeros from './Numeros.jsx'
import RegistrarComercio from './RegistrarComercio.jsx'
import LibretaFiado from './LibretaFiado.jsx'
import Surtir from './Surtir.jsx'
import PreguntasMostrador from './PreguntasMostrador.jsx'

export default function MostradorApp() {
  const { sesion, avisar } = useApp()
  const uid = sesion.user.id
  const [comercioId, setComercioId] = useState(() => leerPref('mostrador:comercio', null))
  const [seccion, setSeccion] = useState('pedidos')
  const [turno, setTurno] = useState(false)
  const [voz, setVoz] = useState(() => leerPref('mostrador:voz', true))
  const [pantalla, setPantalla] = useState(false)
  const [registrar, setRegistrar] = useState(false)

  const mios = useConsulta(() => q(supabase.from('comercios').select('*').eq('owner_id', uid).order('created_at')), [uid], { tablas: [{ tabla: 'comercios', filtro: `owner_id=eq.${uid}` }] })
  const activos = (mios.data ?? []).filter((c) => c.estado_aprobacion === 'activo')
  const comercio = activos.find((c) => c.id === comercioId) ?? activos[0]

  // Solicitudes de fiado pendientes (insignia en la barra inferior)
  const solicitudesFiado = useConsulta(
    async () => (comercio ? (await supabase.from('cuentas_fiado').select('id', { count: 'exact', head: true }).eq('comercio_id', comercio.id).eq('estado', 'pendiente')).count ?? 0 : 0),
    [comercio?.id], { activo: Boolean(comercio), tablas: comercio ? [{ tabla: 'cuentas_fiado', filtro: `comercio_id=eq.${comercio.id}` }] : [] },
  )

  // Respuestas de proveedores aceptadas y aún no atendidas (insignia en Surtir)
  const respuestasProv = useConsulta(
    async () => (comercio ? (await supabase.from('solicitudes_proveedor').select('id', { count: 'exact', head: true }).eq('comercio_id', comercio.id).eq('estado', 'aceptada')).count ?? 0 : 0),
    [comercio?.id], { activo: Boolean(comercio), tablas: comercio ? [{ tabla: 'solicitudes_proveedor', filtro: `comercio_id=eq.${comercio.id}` }] : [] },
  )

  useEffect(() => reactivarPantallaAlVolver(() => turno), [turno])
  useEffect(() => () => { mantenerPantalla(false); callar() }, [])

  const actualizar = useCallback(async (cambios) => {
    mios.setData((l) => l.map((c) => (c.id === comercio.id ? { ...c, ...cambios } : c)))
    try { await q(supabase.from('comercios').update(cambios).eq('id', comercio.id)); return true } catch (e) { avisar(e.message, 'error'); mios.recargar(); return false }
  }, [comercio?.id, mios, avisar])

  const abrirTurno = async () => {
    await desbloquearAudio()
    const ok = await mantenerPantalla(true)
    setPantalla(ok)
    setTurno(true)
    sonarTimbre(1)
    if (voz) hablar('Turno abierto. Te aviso cuando entre un pedido.')
    if (comercio.estado_tienda === 'cerrado') actualizar({ estado_tienda: 'abierto' })
  }
  const cerrarTurno = async () => { await mantenerPantalla(false); setPantalla(false); setTurno(false); callar() }

  if (mios.cargando && !mios.data) return <Cargando className="min-h-dvh" />

  if (!comercio) {
    const pendientes = (mios.data ?? []).filter((c) => c.estado_aprobacion !== 'activo')
    return (
      <div className="mx-auto min-h-dvh max-w-md space-y-4 bg-stone-100 p-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <Link to="/cuenta" className="inline-flex items-center gap-1 text-sm font-semibold text-vecinal-700"><ArrowLeft className="h-4 w-4" /> Mi cuenta</Link>
        <ErrorCaja error={mios.error} onReintentar={mios.recargar} />
        {pendientes.length ? pendientes.map((c) => (
          <Vacio key={c.id} icono={Store} titulo={c.nombre} texto={c.estado_aprobacion === 'pendiente' ? 'Tu negocio está en revisión. Cuando el coordinador lo apruebe, esta pantalla se activa sola.' : 'Tu negocio está pausado. Contactá al coordinador.'} />
        )) : <Vacio icono={Store} titulo="Todavía no tenés un negocio" texto="Registralo y empezá a recibir pedidos de tu colonia." accion={<Boton onClick={() => setRegistrar(true)}>Registrar mi negocio</Boton>} />}
        {registrar && <RegistrarComercio onCerrar={() => setRegistrar(false)} onListo={() => { setRegistrar(false); mios.recargar() }} />}
      </div>
    )
  }

  const SECCIONES = [
    { id: 'pedidos', n: 'Pedidos', i: ClipboardList },
    { id: 'productos', n: 'Inventario', i: Package },
    { id: 'agenda', n: 'Turnos', i: CalendarDays },
    { id: 'fiado', n: 'Fiado', i: BookOpen, badge: solicitudesFiado.data },
    { id: 'surtir', n: 'Comprar', i: Truck, badge: respuestasProv.data },
    { id: 'numeros', n: 'Números', i: BarChart3 },
    { id: 'ajustes', n: 'Ajustes', i: Settings },
  ]

  return (
    <div className="mx-auto min-h-dvh max-w-2xl bg-stone-100">
      <header className="sticky top-0 z-30 bg-stone-900 pt-[env(safe-area-inset-top)] text-white">
        <div className="flex items-center gap-2 px-4 py-3">
          <Link to="/cuenta" className="rounded-full p-2 hover:bg-white/10" aria-label="Salir del mostrador"><ArrowLeft className="h-5 w-5" /></Link>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium uppercase tracking-wider text-stone-400">Modo Mostrador</p>
            {activos.length > 1 ? (
              <select className="max-w-full truncate bg-transparent font-bold outline-none [&>option]:text-stone-900" value={comercio.id} onChange={(e) => { setComercioId(e.target.value); guardarPref('mostrador:comercio', e.target.value) }}>
                {activos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            ) : <p className="truncate font-bold">{comercio.nombre}</p>}
          </div>
          <button type="button" onClick={() => { const v = !voz; setVoz(v); guardarPref('mostrador:voz', v); if (!v) callar() }}
            className={cx('flex h-11 items-center gap-1 rounded-xl px-3 text-xs font-bold ring-1', voz ? 'bg-white/15 ring-white/30' : 'ring-white/10 text-stone-400')} aria-label="Lectura por voz">
            {voz ? <Megaphone className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />} Voz
          </button>
        </div>
        {!turno ? (
          <button type="button" onClick={abrirTurno} className="flex w-full items-center justify-center gap-2 bg-vecinal-600 py-4 text-base font-black active:bg-vecinal-700">
            <Power className="h-6 w-6" /> Abrir turno y activar sonido
          </button>
        ) : (
          <div className="flex items-center justify-between gap-2 bg-vecinal-700 px-4 py-2 text-xs font-semibold">
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 animate-pulse rounded-full bg-maiz-300" /><Volume2 className="h-4 w-4" /> Turno abierto · sonido{voz ? ' y voz' : ''} activos{pantalla ? ' · pantalla encendida' : ''}</span>
            <button type="button" onClick={cerrarTurno} className="rounded-lg px-2 py-1 ring-1 ring-white/30">Cerrar turno</button>
          </div>
        )}
      </header>
      <main className="px-4 pb-28 pt-4">
        {/* Siempre escuchando preguntas de vecinos; la tarjeta se ve en Pedidos */}
        <PreguntasMostrador key={comercio.id} comercio={comercio} turnoAbierto={turno} voz={voz} visible={seccion === 'pedidos'} />
        {seccion === 'pedidos' && <Tablero comercio={comercio} turnoAbierto={turno} voz={voz} onActualizar={actualizar} />}
        {seccion === 'productos' && <Inventario comercio={comercio} />}
        {seccion === 'agenda' && <Agenda comercio={comercio} onActualizar={actualizar} turnoAbierto={turno} />}
        {seccion === 'fiado' && <LibretaFiado comercio={comercio} onActualizar={actualizar} />}
        {seccion === 'surtir' && <Surtir comercio={comercio} />}
        {seccion === 'numeros' && <Numeros comercio={comercio} />}
        {seccion === 'ajustes' && <Ajustes key={comercio.id} comercio={comercio} onActualizar={actualizar} />}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-2xl grid-cols-7">
          {SECCIONES.map((s) => (
            <button key={s.id} type="button" onClick={() => setSeccion(s.id)} className={cx('relative flex min-h-[60px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold sm:text-[11px]', seccion === s.id ? 'text-vecinal-700' : 'text-stone-500')}>
              <s.i className="h-5 w-5" />{s.n}
              {s.badge > 0 && <span className="absolute right-1 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-comal-500 px-1 text-[10px] text-white">{s.badge}</span>}
            </button>
          ))}
        </div>
      </nav>
    </div>
  )
}
