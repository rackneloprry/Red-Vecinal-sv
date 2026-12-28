/**
 * Modo Mostrador: pantalla para apoyar el celular en el negocio.
 * Abrir turno → desbloquea audio, pantalla siempre encendida, voz opcional.
 * El turno queda abierto (aunque se recargue la página o se salga del mostrador)
 * hasta "Cerrar negocio" o hasta el fin del horario del negocio; se puede extender.
 */
import { PoliticaCancelacion } from './Cancelaciones.jsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { KeyRound, ArrowLeft, Volume2, VolumeX, Power, ClipboardList, Package, CalendarDays, Settings, BarChart3, Megaphone, Store, BookOpen, Truck, TimerReset, BellRing, UserPlus, Users, Menu, Hammer } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { desbloquearAudio, mantenerPantalla, reactivarPantallaAlVolver, sonarTimbre, hablar, callar } from '../lib/alertas.js'
import { Boton, Cargando, ErrorCaja, Hoja, Vacio, Confirmar, cx } from '../components/ui.jsx'
import { finDeTurno } from '../lib/horario.js'
import { hora } from '../lib/formato.js'
import Tablero from './Tablero.jsx'
import Inventario from './Inventario.jsx'
import Anunciar from './Anunciar.jsx'
import Clientas from './Clientas.jsx'
import Trabajos from './Trabajos.jsx'
import Cancelados from './Cancelados.jsx'
import { BotonCampana } from '../components/Campana.jsx'
import { useSinLeer } from '../hooks/useNotificaciones.js'
import Agenda from './Agenda.jsx'
import Ajustes from './Ajustes.jsx'
import Invitar from './Invitar.jsx'
import Numeros from './Numeros.jsx'
import RegistrarComercio from './RegistrarComercio.jsx'
import LibretaFiado from './LibretaFiado.jsx'
import Surtir from './Surtir.jsx'
import PreguntasMostrador from './PreguntasMostrador.jsx'
import TraspasosMostrador from './TraspasosMostrador.jsx'
import OtrosNegocios from './OtrosNegocios.jsx'
import Equipo from './Equipo.jsx'
import { ResenasDueno } from './PerfilDueno.jsx'
import AgendaOficio from './AgendaOficio.jsx'
import { flujoDe, esInmueble } from '../lib/negocio.js'
import MisAlquileres from './MisAlquileres.jsx'

export default function MostradorApp() {
  const { sesion, avisar, taxonomia, resenasActivas } = useApp()
  const uid = sesion.user.id
  const [comercioId, setComercioId] = useState(() => leerPref('mostrador:comercio', null))
  const [seccion, setSeccion] = useState('pedidos')
  // Turno guardado: { comercio_id, hasta (ISO o null = hasta que lo cierre) }
  const [turnoGuardado, setTurnoGuardado] = useState(() => {
    const t = leerPref('mostrador:turno', null)
    return t && (!t.hasta || new Date(t.hasta) > new Date()) ? t : null
  })
  const turno = Boolean(turnoGuardado)
  const [sonidoListo, setSonidoListo] = useState(false)
  const guardarTurno = (t) => { setTurnoGuardado(t); guardarPref('mostrador:turno', t) }
  const [voz, setVoz] = useState(() => leerPref('mostrador:voz', true))
  const [, setPantalla] = useState(false)
  const [registrar, setRegistrar] = useState(false)
  const [mas, setMas] = useState(false)

  // Negocios propios + negocios donde trabaja como empleado (marcados con _empleo)
  const mios = useConsulta(async () => {
    const [propios, empleos] = await Promise.all([
      q(supabase.from('comercios').select('*').eq('owner_id', uid).order('created_at')),
      q(supabase.from('empleados_comercio').select('id, puede_inventario, comercios(*)').eq('user_id', uid).eq('estado', 'activo')),
    ])
    return [...propios, ...empleos.filter((e) => e.comercios).map((e) => ({ ...e.comercios, _empleo: { id: e.id, inventario: e.puede_inventario } }))]
  }, [uid], { tablas: [{ tabla: 'comercios', filtro: `owner_id=eq.${uid}` }, { tabla: 'empleados_comercio', filtro: `user_id=eq.${uid}` }] })
  const activos = (mios.data ?? []).filter((c) => c.estado_aprobacion === 'activo')
  const comercio = activos.find((c) => c.id === comercioId) ?? activos[0]
  // Los oficios por obra abren en "Trabajos"; los demás en "Pedidos"
  const flujoActual = comercio ? flujoDe(taxonomia, comercio) : null
  // Alquiler de casas/cuartos/locales: abre en "Mis alquileres" (no hay pedidos ni turno)
  const inmueble = esInmueble(comercio)
  // Desde un aviso: abre ESE negocio y la pantalla que toca (?negocio=…&ver=agenda)
  const [params, setParams] = useSearchParams()
  const destino = useRef(null)
  const sinLeer = useSinLeer()
  useEffect(() => {
    const id = params.get('negocio')
    if (!id || !mios.data) return
    const ver = params.get('ver') ?? 'pedidos'
    if (activos.some((c) => c.id === id)) {
      if (id === comercio?.id) setSeccion(ver)
      else { destino.current = ver; setComercioId(id); guardarPref('mostrador:comercio', id) }
    }
    setParams((p) => { p.delete('negocio'); p.delete('ver'); return p }, { replace: true })
  }, [params, mios.data]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (comercio?.id && destino.current) { setSeccion(destino.current); destino.current = null; return }
    setSeccion(inmueble ? 'alquileres' : flujoActual === 'cotizacion_servicio' ? 'trabajos' : flujoActual === 'agenda_citas' ? 'agenda' : 'pedidos')
  }, [comercio?.id, flujoActual, inmueble])

  // Pedidos sin atender: insignia y timbre aunque esté viendo otra pantalla
  const enPedidos = useRef(false)
  enPedidos.current = seccion === 'pedidos'
  const nuevos = useConsulta(
    async () => (comercio ? (await supabase.from('pedidos').select('id', { count: 'exact', head: true }).eq('comercio_id', comercio.id).eq('estado', 'recibido')).count ?? 0 : 0),
    [comercio?.id], { activo: Boolean(comercio), tablas: comercio ? [{ tabla: 'pedidos', filtro: `comercio_id=eq.${comercio.id}` }] : [],
      onCambio: (p) => { if (p.eventType === 'INSERT' && turno && !enPedidos.current) sonarTimbre(3) } },
  )
  const sinProductos = useConsulta(
    async () => (comercio ? (await supabase.from('productos_servicios').select('id', { count: 'exact', head: true }).eq('comercio_id', comercio.id)).count === 0 : false),
    [comercio?.id, seccion], { activo: Boolean(comercio) },
  )

  // Solicitudes de fiado pendientes (insignia en la barra inferior)
  const solicitudesFiado = useConsulta(
    async () => (comercio ? (await supabase.from('cuentas_fiado').select('id', { count: 'exact', head: true }).eq('comercio_id', comercio.id).eq('estado', 'pendiente')).count ?? 0 : 0),
    [comercio?.id], { activo: Boolean(comercio), tablas: comercio ? [{ tabla: 'cuentas_fiado', filtro: `comercio_id=eq.${comercio.id}` }] : [] },
  )

  // Oficios: solicitudes por responder. No abren ni cierran: suena cuando llega una y la app está a la vista
  const oficio = flujoActual === 'cotizacion_servicio'
  const solicitudes = useConsulta(
    async () => {
      if (!oficio) return 0
      const [dias, preguntas] = await Promise.all([
        supabase.from('solicitudes_dias').select('id', { count: 'exact', head: true }).eq('comercio_id', comercio.id).eq('estado', 'pendiente'),
        supabase.from('mensajes_consulta').select('consulta_id, consultas!inner(comercio_id)').eq('consultas.comercio_id', comercio.id).eq('rol', 'cliente').is('leido_at', null),
      ])
      return (dias.count ?? 0) + new Set((preguntas.data ?? []).map((m) => m.consulta_id)).size
    },
    [comercio?.id, oficio], { activo: Boolean(comercio && oficio), tablas: comercio && oficio ? [{ tabla: 'solicitudes_dias', filtro: `comercio_id=eq.${comercio.id}` }, { tabla: 'mensajes_consulta' }] : [],
      onCambio: (p) => { if (p.eventType === 'INSERT' && p.new?.rol !== 'comercio' && p.new?.autor_id !== sesion?.user?.id && !p.new?.es_llamada) sonarTimbre(3) } },
  )
  useEffect(() => {
    if (!oficio) return undefined
    const h = () => { desbloquearAudio() }
    document.addEventListener('pointerdown', h, { once: true })
    return () => document.removeEventListener('pointerdown', h)
  }, [oficio])

  // Respuestas de proveedores aceptadas y aún no atendidas (insignia en Surtir)
  const respuestasProv = useConsulta(
    async () => (comercio ? (await supabase.from('solicitudes_proveedor').select('id', { count: 'exact', head: true }).eq('comercio_id', comercio.id).eq('estado', 'aceptada')).count ?? 0 : 0),
    [comercio?.id], { activo: Boolean(comercio), tablas: comercio ? [{ tabla: 'solicitudes_proveedor', filtro: `comercio_id=eq.${comercio.id}` }] : [] },
  )

  useEffect(() => reactivarPantallaAlVolver(() => turno), [turno])
  useEffect(() => () => { mantenerPantalla(false); callar() }, [])

  const actualizar = useCallback(async (cambios) => {
    mios.setData((l) => l.map((c) => (c.id === comercio.id ? { ...c, ...cambios } : c)))
    try {
      // Abrir/cerrar y la fila van por una función que también acepta a los empleados
      const soloMostrador = Object.keys(cambios).every((k) => ['estado_tienda', 'nivel_fila'].includes(k))
      if (soloMostrador) await rpc('estado_mostrador', { p_comercio: comercio.id, p_estado_tienda: cambios.estado_tienda ?? null, p_nivel_fila: cambios.nivel_fila ?? null })
      else await q(supabase.from('comercios').update(cambios).eq('id', comercio.id))
      return true
    } catch (e) { avisar(e.message, 'error'); mios.recargar(); return false }
  }, [comercio?.id, mios, avisar])

  const activarSonido = async ({ esperar = false } = {}) => {
    await desbloquearAudio()
    setPantalla(await mantenerPantalla(true))
    // Si fue el primer toque en cualquier botón, el aviso se quita después del toque
    // (si desaparece antes, la pantalla se mueve y el toque cae en otro botón)
    if (esperar) setTimeout(() => setSonidoListo(true), 600)
    else setSonidoListo(true)
  }
  const abrirTurno = async () => {
    await activarSonido()
    const fin = finDeTurno(comercio.horario)
    guardarTurno({ comercio_id: comercio.id, hasta: fin ? fin.toISOString() : null })
    sonarTimbre(1)
    if (voz) hablar(fin ? `Negocio abierto hasta las ${hora(fin)}. Te aviso cuando entre un pedido.` : 'Negocio abierto. Te aviso cuando entre un pedido.')
    if (comercio.estado_tienda === 'cerrado') actualizar({ estado_tienda: 'abierto' })
  }
  const cerrarTurno = async ({ automatico = false } = {}) => {
    await mantenerPantalla(false); setPantalla(false); guardarTurno(null); callar()
    actualizar({ estado_tienda: 'cerrado' }) // los vecinos lo ven "Cerrado"
    if (automatico) {
      avisar('Terminó tu horario: tu negocio quedó "Cerrado"')
      if (voz) hablar('Terminó tu horario. Cerré el negocio.')
    }
  }
  const extender = (minutos = 60) => {
    const base = Math.max(Date.now(), turnoGuardado?.hasta ? new Date(turnoGuardado.hasta).getTime() : Date.now())
    const hasta = new Date(base + minutos * 60000)
    guardarTurno({ ...turnoGuardado, hasta: hasta.toISOString() })
    avisar(`Horario extendido hasta las ${hora(hasta)}`)
  }

  // Cierre automático al terminar el horario (salvo que se extienda)
  useEffect(() => {
    if (!turnoGuardado?.hasta || flujoActual === 'cotizacion_servicio') return undefined
    const revisar = () => { if (comercio && new Date(turnoGuardado.hasta) <= new Date()) cerrarTurno({ automatico: true }) }
    revisar()
    const t = setInterval(revisar, 20000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnoGuardado?.hasta, comercio?.id])

  // Al volver con el turno abierto, el navegador pide un toque para el sonido: el primer toque lo reactiva
  useEffect(() => {
    if (!turno || sonidoListo) return undefined
    const h = () => { activarSonido({ esperar: true }) }
    document.addEventListener('pointerdown', h, { once: true })
    return () => document.removeEventListener('pointerdown', h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turno, sonidoListo])
  useReloj(30000)
  const finAviso = turnoGuardado?.hasta ? new Date(turnoGuardado.hasta) : null
  const minutosRestantes = finAviso ? Math.round((finAviso.getTime() - Date.now()) / 60000) : null

  if (mios.cargando && !mios.data) return <Cargando className="min-h-dvh" />

  if (!comercio) {
    const pendientes = (mios.data ?? []).filter((c) => c.estado_aprobacion !== 'activo')
    return (
      <div className="mx-auto min-h-dvh max-w-md space-y-4 bg-stone-100 p-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <Link to="/cuenta" className="inline-flex items-center gap-1 text-sm font-semibold text-vecinal-700"><ArrowLeft className="h-4 w-4" /> Mi cuenta</Link>
        <ErrorCaja error={mios.error} onReintentar={mios.recargar} />
        {pendientes.length ? pendientes.map((c) => (
          <Vacio key={c.id} icono={Store} titulo={c.nombre} texto={c.estado_aprobacion === 'pendiente' ? 'Tu negocio está en revisión. Cuando el coordinador lo apruebe, esta pantalla se activa sola.' : 'Tu negocio está pausado. Contactá al coordinador.'} />
        )) : <Vacio icono={Store} titulo="Todavía no tenés un negocio" texto="Registralo y empezá a recibir pedidos de tu vecindario." accion={<Boton onClick={() => setRegistrar(true)}>Registrar mi negocio</Boton>} />}
        {registrar && <RegistrarComercio onCerrar={() => setRegistrar(false)} onListo={() => { setRegistrar(false); mios.recargar() }} />}
      </div>
    )
  }

  const esOficio = flujoActual === 'cotizacion_servicio'
  const conTurnos = flujoActual === 'agenda_citas'
  const empleo = comercio._empleo   // si atiende como empleado: solo lo del día a día
  const elegir = (id) => { setComercioId(id); guardarPref('mostrador:comercio', id); if (id === comercio.id) setSeccion(esOficio ? 'trabajos' : 'pedidos') }
  // Los otros negocios abiertos de la misma persona también suenan (ver OtrosNegocios)
  const otrosAbiertos = activos.filter((c) => c.id !== comercio.id && c.estado_tienda !== 'cerrado' && flujoDe(taxonomia, c) !== 'cotizacion_servicio')
  const SECCIONES = inmueble ? [
    { id: 'alquileres', n: 'Mis alquileres', i: KeyRound },
    ...(empleo ? [] : [{ id: 'invitar', n: 'Invitar', i: UserPlus }, { id: 'ajustes', n: 'Ajustes', i: Settings }]),
  ] : empleo ? [
    { id: 'pedidos', n: 'Pedidos', i: ClipboardList },
    ...(esOficio ? [{ id: 'trabajos', n: 'Trabajos', i: Hammer }] : []),
    ...(empleo.inventario ? [{ id: 'productos', n: 'Inventario', i: Package }] : []),
    { id: 'agenda', n: 'Citas', i: CalendarDays },
  ] : porFlujo([
    ...(esOficio ? [{ id: 'trabajos', n: 'Trabajos', i: Hammer, badge: solicitudes.data }, { id: 'dias', n: 'Mis días', i: CalendarDays }] : []),
    { id: 'pedidos', n: 'Pedidos', i: ClipboardList, badge: nuevos.data },
    { id: 'productos', n: conTurnos || esOficio ? 'Servicios' : 'Productos', i: Package },
    { id: 'agenda', n: 'Citas', i: CalendarDays },
    { id: 'clientas', n: 'Clientes', i: Users },
    { id: 'fiado', n: 'Fiado', i: BookOpen, badge: solicitudesFiado.data },
    { id: 'surtir', n: 'Comprar', i: Truck, badge: respuestasProv.data },
    { id: 'numeros', n: 'Números', i: BarChart3 },
    { id: 'invitar', n: 'Invitar', i: UserPlus },
    { id: 'ajustes', n: 'Ajustes', i: Settings },
  ].filter((s) => !esOficio || !['pedidos', 'agenda', 'clientas', 'fiado'].includes(s.id) || s.badge > 0), flujoActual)
  const barra = SECCIONES.filter((s) => !s.mas), resto = SECCIONES.filter((s) => s.mas)

  return (
    <div className="mx-auto min-h-dvh max-w-2xl bg-stone-100">
      <header className="sticky top-0 z-30 bg-stone-900 pt-[env(safe-area-inset-top)] text-white">
        <div className="flex items-center gap-2 px-4 py-3">
          <Link to="/cuenta" className="rounded-full p-2 hover:bg-white/10" aria-label="Salir del mostrador"><ArrowLeft className="h-5 w-5" /></Link>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium uppercase tracking-wider text-stone-400">{empleo ? 'Atendiendo como empleado' : esOficio ? 'Mis trabajos' : 'Modo Mostrador'}</p>
            {activos.length > 1 ? (
              <select className="max-w-full truncate bg-transparent font-bold outline-none [&>option]:text-stone-900" value={comercio.id} onChange={(e) => elegir(e.target.value)}>
                {activos.map((c) => <option key={c.id} value={c.id}>{flujoDe(taxonomia, c) === 'cotizacion_servicio' ? '🔨' : c.estado_tienda !== 'cerrado' ? '🟢' : '⚪'} {c.nombre}{sinLeer.por[c.id] ? ` (${sinLeer.por[c.id]})` : ''}</option>)}
              </select>
            ) : <p className="truncate font-bold">{comercio.nombre}</p>}
          </div>
          <BotonCampana total={sinLeer.total} />
          {!esOficio && <button type="button" onClick={() => { const v = !voz; setVoz(v); guardarPref('mostrador:voz', v); if (!v) callar() }}
            className={cx('flex h-11 items-center gap-1 rounded-xl px-3 text-xs font-bold ring-1', voz ? 'bg-white/15 ring-white/30' : 'ring-white/10 text-stone-400')} aria-label="Lectura por voz">
            {voz ? <Megaphone className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />} Voz
          </button>}
        </div>
        {inmueble || esOficio ? null : !turno ? (
          <button type="button" onClick={abrirTurno} className="flex w-full items-center justify-center gap-2 bg-vecinal-600 py-4 text-base font-black active:bg-vecinal-700">
            <Power className="h-6 w-6" /> Abrir negocio y activar sonido
          </button>
        ) : (
          <>
            {!sonidoListo && (
              <button type="button" onClick={() => activarSonido()} className="flex w-full animate-pulse items-center justify-center gap-2 bg-comal-500 py-3 text-sm font-black">
                <BellRing className="h-5 w-5" /> Tocá aquí para reactivar el sonido
              </button>
            )}
            <div className="flex items-center justify-between gap-2 bg-vecinal-700 px-4 py-2 text-xs font-semibold">
              <span className="flex min-w-0 items-center gap-1.5"><span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-maiz-300" /><Volume2 className="h-4 w-4 shrink-0" />
                <span className="truncate">{finAviso ? `Abierto hasta ${hora(finAviso)}` : 'Abierto hasta que lo cierres'}{voz ? ' · con voz' : ''}</span></span>
              <span className="flex shrink-0 gap-1.5">
                <button type="button" onClick={() => extender(60)} className="flex items-center gap-1 rounded-lg px-2 py-1 ring-1 ring-white/30"><TimerReset className="h-3.5 w-3.5" /> +1 h</button>
                <button type="button" onClick={() => cerrarTurno()} className="rounded-lg px-2 py-1 ring-1 ring-white/30">Cerrar negocio</button>
              </span>
            </div>
            {minutosRestantes != null && minutosRestantes <= 15 && (
              <div className="flex items-center justify-between gap-2 bg-amber-400 px-4 py-2 text-xs font-bold text-stone-900">
                <span>Tu horario termina en {Math.max(minutosRestantes, 0)} min. ¿Seguís atendiendo?</span>
                <button type="button" onClick={() => extender(60)} className="rounded-lg bg-stone-900 px-2.5 py-1 text-white">Extender horario 1 h</button>
              </div>
            )}
          </>
        )}
      </header>
      <main className="px-4 pb-28 pt-4">
        <Cancelados negocios={activos} turnoAbierto={turno} voz={voz} />
        <OtrosNegocios otros={otrosAbiertos} turnoAbierto={turno} voz={voz} onIr={elegir} />
        {/* Siempre escuchando preguntas de vecinos; la tarjeta se ve en Pedidos */}
        {seccion === 'alquileres' && inmueble && <MisAlquileres key={`a-${comercio.id}`} comercio={comercio} />}
        {!inmueble && <PreguntasMostrador key={comercio.id} comercio={comercio} turnoAbierto={turno} voz={voz} visible={seccion === 'pedidos'} />}
        {!inmueble && <TraspasosMostrador key={`t-${comercio.id}`} comercio={comercio} turnoAbierto={turno} voz={voz} visible={seccion === 'pedidos'} />}
        {seccion === 'trabajos' && esOficio && <Trabajos key={`tr-${comercio.id}`} comercio={comercio} />}
        {seccion === 'dias' && esOficio && !empleo && <AgendaOficio key={comercio.id} comercio={comercio} onActualizar={actualizar} />}
        {!inmueble && ['pedidos', 'agenda', 'dias'].includes(seccion) && (
          <div className="mb-3 space-y-3">
            {sinProductos.data === true && !empleo && !esOficio && <button type="button" onClick={() => setSeccion('productos')} className="w-full rounded-2xl bg-maiz-100 p-4 text-left text-amber-950"><span className="block text-lg font-black">Los vecinos todavía no te pueden pedir</span><span className="text-base">Te falta decir qué ofrecés y a qué precio. Tocá aquí: ya te dejamos una lista.</span></button>}
            <Anunciar key={`an-${comercio.id}`} comercio={comercio} />
          </div>
        )}
        {!empleo && seccion === 'clientas' && <Clientas key={`cl-${comercio.id}`} comercio={comercio} />}
        {seccion === 'pedidos' && <Tablero comercio={comercio} turnoAbierto={turno} voz={voz} onActualizar={actualizar} esDueno={!empleo} />}
        {seccion === 'productos' && (!empleo || empleo.inventario) && <Inventario comercio={comercio} />}
        {seccion === 'agenda' && <Agenda comercio={comercio} onActualizar={actualizar} turnoAbierto={turno} esDueno={!empleo} />}
        {empleo && <SalirDelEquipo empleo={empleo} comercio={comercio} onListo={() => { setComercioId(null); mios.recargar() }} />}
        {!empleo && seccion === 'fiado' && <LibretaFiado comercio={comercio} onActualizar={actualizar} />}
        {!empleo && seccion === 'surtir' && <Surtir comercio={comercio} />}
        {!empleo && seccion === 'numeros' && resenasActivas && <ResenasDueno key={`r-${comercio.id}`} comercio={comercio} />}
        {!empleo && seccion === 'numeros' && <Numeros comercio={comercio} />}
        {!empleo && seccion === 'invitar' && <Invitar key={comercio.id} comercio={comercio} />}
        {!empleo && seccion === 'ajustes' && <Equipo key={`e-${comercio.id}`} comercio={comercio} />}
        {!empleo && seccion === 'ajustes' && <Ajustes key={comercio.id} comercio={comercio} onActualizar={actualizar} />}
        {!empleo && seccion === 'ajustes' && !inmueble && <PoliticaCancelacion key={`pc-${comercio.id}`} comercio={comercio} />}
        {!empleo && seccion === 'ajustes' && (
          <button type="button" onClick={() => setRegistrar(true)} className="mt-4 flex min-h-[56px] w-full items-center gap-3 rounded-2xl bg-white px-4 text-left ring-1 ring-stone-200">
            <Store className="h-6 w-6 text-vecinal-700" /><span className="flex-1"><span className="block font-bold">Agregar otro negocio</span><span className="text-sm text-stone-600">Con la misma cuenta: cada uno con su horario y sus pedidos</span></span>
          </button>
        )}
      </main>
      {registrar && <RegistrarComercio onCerrar={() => setRegistrar(false)} onListo={() => { setRegistrar(false); mios.recargar() }} />}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-2xl" style={{ gridTemplateColumns: `repeat(${barra.length + (resto.length ? 1 : 0)}, minmax(0, 1fr))` }}>
          {barra.map((s) => (
            <button key={s.id} type="button" onClick={() => setSeccion(s.id)} className={cx('relative flex min-h-[60px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold sm:text-[11px]', seccion === s.id ? 'text-vecinal-700' : 'text-stone-500')}>
              <s.i className="h-5 w-5" />{s.n}
              {s.badge > 0 && <span className="absolute right-1 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-comal-500 px-1 text-[10px] text-white">{s.badge}</span>}
            </button>
          ))}
          {resto.length > 0 && (
            <button type="button" onClick={() => setMas(true)} className={cx('relative flex min-h-[60px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold sm:text-[11px]', resto.some((s) => s.id === seccion) ? 'text-vecinal-700' : 'text-stone-500')}>
              <Menu className="h-5 w-5" />Más
              {resto.some((s) => s.badge > 0) && <span className="absolute right-3 top-1.5 h-2.5 w-2.5 rounded-full bg-comal-500" />}
            </button>
          )}
        </div>
      </nav>
      <Hoja abierta={mas} onCerrar={() => setMas(false)} titulo="Más">
        <div className="grid grid-cols-2 gap-2">
          {resto.map((s) => (
            <button key={s.id} type="button" onClick={() => { setSeccion(s.id); setMas(false) }} className="flex min-h-[64px] items-center gap-3 rounded-2xl bg-white px-4 text-left text-base font-bold text-stone-900 ring-1 ring-stone-200">
              <s.i className="h-6 w-6 text-vecinal-700" /><span className="flex-1">{s.n}</span>{s.badge > 0 && <span className="rounded-full bg-comal-500 px-2 py-0.5 text-xs text-white">{s.badge}</span>}
            </button>
          ))}
        </div>
      </Hoja>
    </div>
  )
}

/** Lo que cada tipo de negocio usa a diario va en la barra; lo demás queda en "Más". */
const DIARIO = {
  agenda_citas: ['agenda', 'productos', 'clientas', 'numeros', 'ajustes'],
  cotizacion_servicio: ['trabajos', 'dias', 'productos', 'numeros'],
  encargo: ['pedidos', 'productos', 'fiado', 'numeros'],
  carrito_productos: ['pedidos', 'productos', 'fiado', 'surtir', 'numeros'],
}
function porFlujo(secciones, flujo) {
  const orden = DIARIO[flujo] ?? DIARIO.carrito_productos
  const pos = (s) => { const i = orden.indexOf(s.id); return i < 0 ? 99 : i }
  return secciones.map((s) => ({ ...s, mas: !orden.includes(s.id) })).sort((a, b) => pos(a) - pos(b))
}

/** El empleado puede dejar de atender un negocio (por ejemplo, si ya no trabaja ahí). */
function SalirDelEquipo({ empleo, comercio, onListo }) {
  const { avisar } = useApp()
  const [preguntar, setPreguntar] = useState(false)
  const salir = async () => { try { await rpc('quitar_empleado', { p_empleado: empleo.id }); avisar(`Ya no atendés ${comercio.nombre}`); onListo() } catch (e) { avisar(e.message, 'error') } }
  return (
    <>
      <button type="button" onClick={() => setPreguntar(true)} className="mt-6 w-full py-3 text-center text-sm font-semibold text-stone-500 underline underline-offset-2">Ya no trabajo en {comercio.nombre}</button>
      <Confirmar abierta={preguntar} titulo={`¿Dejar de atender ${comercio.nombre}?`} texto="Ya no vas a ver sus pedidos. Si volvés a trabajar ahí, el dueño te manda otro enlace." peligro textoOk="Dejar de atender" onOk={salir} onCancelar={() => setPreguntar(false)} />
    </>
  )
}
