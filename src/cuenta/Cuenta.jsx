/**
 * Mi cuenta: crear cuenta / iniciar sesión (correo+contraseña o Google),
 * convertir la sesión de invitado en cuenta (conserva el historial),
 * accesos por rol y solicitudes: registrar negocio, ser repartidor, registrar ruta.
 */
import { TarjetaAvisos } from '../components/AvisosTelefono.jsx'
import { TarjetaEliminarCuenta } from './EliminarCuenta.jsx'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, LogIn, LogOut, Store, Bike, Route, ShieldCheck, Mail, KeyRound, UserRound, Clock, CheckCircle2, Truck, Megaphone, ClipboardList, LifeBuoy } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { autorizarEntrada, estaAutorizado, pedirAutorizacion, retirarAutorizacion } from '../lib/autorizacion.js'
import { AutorizarIdentidad } from '../components/Autorizacion.jsx'
import { supabase, q, mensajeError } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { Boton, Campo, inputClase, ErrorCaja, Segmentado, Cargando, Confirmar, cx } from '../components/ui.jsx'
import RegistrarComercio from '../mostrador/RegistrarComercio.jsx'
import RegistrarRuta from '../ambulante/RegistrarRuta.jsx'
import RegistrarProveedor from '../proveedor/RegistrarProveedor.jsx'
import RegistrarAnunciante from '../anunciante/RegistrarAnunciante.jsx'
import Campana from '../components/Campana.jsx'
import { useConfigRed } from '../hooks/useConfigRed.js'
import VerificarIdentidad, { useMiVerificacion, EstadoIdentidad } from '../components/VerificarIdentidad.jsx'
import ReclamarNegocio from './ReclamarNegocio.jsx'
import { BotonAyuda } from '../components/ReportarProblema.jsx'
import { AvisoInvitacionCuenta } from '../components/Invitacion.jsx'
import { AvisoEmpleo } from './Empleo.jsx'
import { TarjetaInvitar } from '../components/InvitarVecinos.jsx'
import Apariencia from '../components/Apariencia.jsx'
import { TarjetaInstalar } from '../components/InstalarApp.jsx'
import { tieneHistorial } from '../lib/invitado.js'
import { leerInvitacion } from '../lib/invitacion.js'

function IconoGoogle() {
  return <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true"><path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9c-.3 1.4-1 2.5-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-8z" /><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8C3.9 20.5 7.7 23 12 23z" /><path fill="#FBBC05" d="M5.8 14.2c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2V7H2.1C1.4 8.5 1 10.2 1 12s.4 3.5 1.1 5l3.7-2.8z" /><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2C17.5 2.1 15 1 12 1 7.7 1 3.9 3.5 2.1 7l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z" /></svg>
}

function Acceso() {
  const { esAnonimo, avisar, sesion } = useApp()
  const [entrando, setEntrando] = useState(false)
  const [modo, setModo] = useState('entrar')
  const [email, setEmail] = useState('')
  const [clave, setClave] = useState('')
  const [nombre, setNombre] = useState('')
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState(null)
  const [enviado, setEnviado] = useState(null)
  const volver = `${window.location.origin}/cuenta`

  // Al volver de Google con error, Supabase lo deja en la URL (?error=… o #error=…).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const h = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const codigo = q.get('error_code') || h.get('error_code')
    const desc = q.get('error_description') || h.get('error_description')
    if (!codigo && !desc && !q.get('error') && !h.get('error')) return
    window.history.replaceState(null, '', window.location.pathname)
    if (['identity_already_exists', 'email_exists', 'user_already_exists'].includes(codigo) || /already linked|already exists|already been registered/i.test(desc || '')) {
      // Ese Google o ese correo ya tienen cuenta en la Red: entrar directo a esa cuenta (Supabase une el Google con el correo)
      setEntrando(true); avisar('Ese Google ya tiene cuenta. Elegilo otra vez para entrar')
      supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: volver } })
      return
    }
    setError(/exchange external code|server_error/i.test(desc || '')
      ? 'No se pudo completar el acceso con Google. Probá de nuevo en un momento o entrá con tu correo.'
      : `No se pudo entrar con Google${desc ? `: ${desc}` : '.'}`)
  }, [volver, avisar])
  // Si vuelve atrás desde Google sin elegir, el botón queda listo otra vez
  useEffect(() => { const h = () => setEntrando(false); window.addEventListener('pageshow', h); return () => window.removeEventListener('pageshow', h) }, [])

  const enviar = async (e) => {
    e.preventDefault()
    if (modo === 'crear' && !(await pedirAutorizacion())) return
    setCargando(true); setError(null)
    try {
      if (modo === 'entrar') {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password: clave })
        if (err) throw err
        avisar('¡Bienvenido de vuelta!')
      } else if (modo === 'crear') {
        if (esAnonimo) {
          // Convierte la sesión de invitado en cuenta: conserva pedidos y citas
          const { error: err } = await supabase.auth.updateUser({ email, data: { nombre } }, { emailRedirectTo: `${volver}?definir=1` })
          if (err) throw err
          await supabase.from('perfiles').update({ nombre }).eq('id', (await supabase.auth.getUser()).data.user.id)
          setEnviado('Te enviamos un enlace para confirmar tu correo. Al abrirlo vas a definir tu contraseña.')
        } else {
          const { error: err } = await supabase.auth.signUp({ email, password: clave, options: { data: { nombre }, emailRedirectTo: volver } })
          if (err) throw err
          setEnviado('Revisá tu correo para confirmar la cuenta.')
        }
      } else {
        const { error: err } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${volver}?definir=1` })
        if (err) throw err
        setEnviado('Te enviamos un enlace para crear una contraseña nueva.')
      }
    } catch (err) {
      setError(/Invalid login/i.test(err.message) ? 'Correo o contraseña incorrectos.' : mensajeError(err))
    } finally { setCargando(false) }
  }

  const google = async () => {
    if (!(await autorizarEntrada())) return
    setError(null); setEntrando(true)
    const opciones = { provider: 'google', options: { redirectTo: volver } }
    // Un invitado con pedidos, citas o listas se une a su Google (los conserva); si no tiene nada, entra directo
    const unir = esAnonimo && await tieneHistorial(sesion.user.id)
    let r = unir ? await supabase.auth.linkIdentity(opciones) : await supabase.auth.signInWithOAuth(opciones)
    if (r.error && unir) r = await supabase.auth.signInWithOAuth(opciones)
    if (r.error) { setError(mensajeError(r.error)); setEntrando(false) } // si no hay error, el navegador ya va camino a Google
  }

  if (enviado) return <div className="rounded-2xl bg-vecinal-50 p-4 text-sm text-vecinal-900 ring-1 ring-vecinal-200"><Mail className="mb-2 h-6 w-6" />{enviado}</div>

  return (
    <div className="space-y-4">
      <Boton variante="contorno" tamano="lg" className="w-full" cargando={entrando} onClick={google}><IconoGoogle /> Continuar con Google</Boton>
      <div className="flex items-center gap-3 text-xs text-stone-400"><span className="h-px flex-1 bg-stone-200" />o con tu correo<span className="h-px flex-1 bg-stone-200" /></div>
      <Segmentado valor={modo} onChange={setModo} opciones={[{ id: 'entrar', nombre: 'Entrar' }, { id: 'crear', nombre: 'Crear cuenta' }, { id: 'olvide', nombre: 'Olvidé mi clave' }]} />
      <form onSubmit={enviar} className="space-y-3">
        {modo === 'crear' && <Campo etiqueta="Nombre"><input className={inputClase} value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={40} autoComplete="name" /></Campo>}
        <Campo etiqueta="Correo"><input type="email" className={inputClase} value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></Campo>
        {(modo === 'entrar' || (modo === 'crear' && !esAnonimo)) && (
          <Campo etiqueta="Contraseña" ayuda={modo === 'crear' ? 'Mínimo 8 caracteres.' : null}>
            <input type="password" className={inputClase} value={clave} onChange={(e) => setClave(e.target.value)} required minLength={modo === 'crear' ? 8 : 1} autoComplete={modo === 'entrar' ? 'current-password' : 'new-password'} />
          </Campo>
        )}
        <ErrorCaja error={error} />
        <Boton type="submit" tamano="lg" className="w-full" cargando={cargando}>
          {modo === 'entrar' ? <><LogIn className="h-5 w-5" /> Entrar</> : modo === 'crear' ? 'Crear mi cuenta' : 'Enviar enlace'}
        </Boton>
        {modo === 'crear' && esAnonimo && <p className="text-xs text-stone-500">Tus pedidos y citas como invitado se quedan en tu cuenta nueva.</p>}
      </form>
    </div>
  )
}

function DefinirClave({ onListo }) {
  const { avisar } = useApp()
  const [clave, setClave] = useState('')
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState(null)
  return (
    <form className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200" onSubmit={async (e) => {
      e.preventDefault(); setCargando(true); setError(null)
      const { error: err } = await supabase.auth.updateUser({ password: clave })
      setCargando(false)
      if (err) setError(mensajeError(err)); else { avisar('Contraseña guardada'); onListo() }
    }}>
      <p className="flex items-center gap-2 font-bold"><KeyRound className="h-5 w-5 text-vecinal-700" /> Definí tu contraseña</p>
      <input type="password" className={inputClase} value={clave} onChange={(e) => setClave(e.target.value)} minLength={8} required autoComplete="new-password" placeholder="Mínimo 8 caracteres" />
      <ErrorCaja error={error} />
      <Boton type="submit" className="w-full" cargando={cargando}>Guardar contraseña</Boton>
    </form>
  )
}

function Accesos() {
  const { perfil, sesion, avisar, recargarPerfil } = useApp()
  const uid = sesion.user.id
  // /cuenta?registrar=comercio abre directo el registro del negocio (enlace de la bienvenida)
  const [params] = useSearchParams()
  // ?registrar=proveedor viene de la invitación de un negocio
  const invitadoPara = leerInvitacion()?.para
  const [form, setForm] = useState(() => (['comercio', 'proveedor'].includes(params.get('registrar')) ? params.get('registrar')
    : ['comercio', 'proveedor'].includes(invitadoPara) ? invitadoPara : null))
  const resaltarRepartidor = params.get('registrar') === 'repartidor'
  const mis = useConsulta(async () => {
    const [comercios, rutas, proveedores, anunciantes, empleos] = await Promise.all([
      q(supabase.from('comercios').select('id, nombre, estado_aprobacion').eq('owner_id', uid)),
      q(supabase.from('rutas_ambulantes').select('id, nombre, estado_aprobacion, proveedor_id').eq('owner_id', uid)),
      q(supabase.from('proveedores').select('id, nombre, estado_aprobacion').eq('owner_id', uid)),
      q(supabase.from('anunciantes').select('id, marca, estado_aprobacion').eq('owner_id', uid)),
      q(supabase.from('empleados_comercio').select('id, comercios(nombre, estado_aprobacion)').eq('user_id', uid).eq('estado', 'activo')),
    ])
    return { comercios, rutas, proveedores, anunciantes, empleos }
  }, [uid], { tablas: [...['comercios', 'rutas_ambulantes', 'proveedores', 'anunciantes'].map((tabla) => ({ tabla, filtro: `owner_id=eq.${uid}` })), { tabla: 'empleados_comercio', filtro: `user_id=eq.${uid}` }] })
  const { anunciantesActivos } = useConfigRed()
  const identidad = useMiVerificacion()
  const autIdentidad = useConsulta(() => estaAutorizado('identidad'), [uid])

  // Cualquier registro recoge datos: primero la autorización
  const abrir = async (f) => { if (await pedirAutorizacion()) setForm(f) }
  const pedirRepartidor = async () => {
    if (!(await pedirAutorizacion())) return
    if (!identidad.verificada && !identidad.pendiente) { setForm('dui-repartidor'); return }
    try {
      await q(supabase.from('perfiles').update({ solicitud_rol: 'repartidor' }).eq('id', uid))
      await recargarPerfil()
      avisar('Solicitud enviada al coordinador')
    } catch (e) { avisar(e.message, 'error') }
  }

  // Invitado a registrarse pero ya lo está: no se abre el formulario otra vez
  const yaProveedor = (mis.data?.proveedores ?? []).length > 0
  const yaComercio = (mis.data?.comercios ?? []).length > 0
  useEffect(() => {
    if (!mis.data) return
    if (form === 'proveedor' && yaProveedor) { setForm(null); avisar('Ya estás registrado como proveedor') }
    if (form === 'comercio' && invitadoPara === 'comercio' && yaComercio) { setForm(null); avisar('Ya tenés un negocio registrado en Red Vecinal') }
  }, [mis.data]) // eslint-disable-line react-hooks/exhaustive-deps

  if (mis.cargando && !mis.data) return <Cargando />
  const comercios = mis.data?.comercios ?? []
  const rutas = mis.data?.rutas ?? []
  const proveedores = mis.data?.proveedores ?? []
  const anunciantes = mis.data?.anunciantes ?? []
  const empleos = (mis.data?.empleos ?? []).filter((e) => e.comercios?.estado_aprobacion === 'activo')
  const necesitaDui = !identidad.verificada && (comercios.some((c) => c.estado_aprobacion === 'pendiente') || proveedores.some((p) => p.estado_aprobacion === 'pendiente') || perfil?.solicitud_rol === 'repartidor')
  const Fila = ({ to, icono: Icono, titulo, texto, color }) => (
    <Link to={to} className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
      <span className={cx('flex h-11 w-11 items-center justify-center rounded-xl', color)}><Icono className="h-5 w-5" /></span>
      <span className="flex-1"><span className="block font-bold text-stone-900">{titulo}</span><span className="block text-xs text-stone-500">{texto}</span></span>
    </Link>
  )
  const Pendiente = ({ texto }) => <p className="flex items-center gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200"><Clock className="h-4 w-4" />{texto}</p>

  return (
    <div className="space-y-3">
      {identidad.verificada && autIdentidad.data === false && <AutorizarIdentidad onListo={autIdentidad.recargar} />}
      {necesitaDui && <EstadoIdentidad v={identidad} onVerificar={() => setForm('dui')} />}
      {['censista', 'admin'].includes(perfil?.rol) && perfil?.estado === 'activo' && <Fila to="/censo" icono={ClipboardList} titulo="Modo Censo" texto="Registrar negocios del vecindario en persona" color="bg-amber-600 text-white" />}
      {perfil?.rol === 'admin' && <Fila to="/admin" icono={ShieldCheck} titulo="Panel de Coordinador" texto="Aprobaciones, pedidos activos y compras en bloque" color="bg-stone-900 text-white" />}
      {comercios.filter((c) => c.estado_aprobacion === 'activo').length > 0 && <Fila to="/mostrador" icono={Store} titulo="Modo Mostrador" texto={[...comercios.map((c) => c.nombre), ...empleos.map((e) => `${e.comercios.nombre} (empleado)`)].join(', ')} color="bg-vecinal-700 text-white" />}
      {!comercios.some((c) => c.estado_aprobacion === 'activo') && empleos.length > 0 && <Fila to="/mostrador" icono={Store} titulo="Atender como empleado" texto={empleos.map((e) => e.comercios.nombre).join(', ')} color="bg-vecinal-700 text-white" />}
      {comercios.filter((c) => c.estado_aprobacion === 'pendiente').map((c) => <Pendiente key={c.id} texto={`“${c.nombre}” está en revisión. Te avisamos al aprobarlo.`} />)}
      {comercios.filter((c) => c.estado_aprobacion === 'pausado').map((c) => <Pendiente key={c.id} texto={`“${c.nombre}” está pausado por el coordinador.`} />)}
      {comercios.filter((c) => c.estado_aprobacion === 'reclamo_revision').map((c) => <Pendiente key={c.id} texto={`Reclamaste “${c.nombre}”. El coordinador está verificando tus datos.`} />)}
      {['repartidor', 'admin'].includes(perfil?.rol) && perfil?.estado === 'activo' && <Fila to="/repartidor" icono={Bike} titulo="Modo Repartidor" texto="Entregas por pasaje en tiempo real" color="bg-violet-600 text-white" />}
      {perfil?.solicitud_rol === 'repartidor' && <Pendiente texto="Tu solicitud de repartidor está en revisión." />}
      {rutas.some((r) => r.estado_aprobacion === 'activo') && (rutas.some((r) => r.estado_aprobacion === 'activo' && !r.proveedor_id)
        ? <Fila to="/ambulante" icono={Route} titulo="Modo Vendedor ambulante" texto="Avisá que vas pasando y recibí solicitudes de parada" color="bg-sky-600 text-white" />
        : <Fila to="/ambulante" icono={Route} titulo="Voy pasando · venta a las casas" texto="Avisá a los vecinos que vas pasando por su pasaje" color="bg-amber-600 text-white" />)}
      {/* La venta a las casas de un proveedor se aprueba con el proveedor: no se repite como pendiente */}
      {rutas.filter((r) => r.estado_aprobacion !== 'activo' && !r.proveedor_id).map((r) => <Pendiente key={r.id} texto={`Vendedor ambulante “${r.nombre}”: ${r.estado_aprobacion === 'pendiente' ? 'en revisión' : 'pausada'}.`} />)}
      {proveedores.some((p) => p.estado_aprobacion === 'activo') && <Fila to="/proveedor" icono={Truck} titulo="Modo Proveedor" texto="Solicitudes de tiendas, demanda de tu zona y ofertas" color="bg-sky-900 text-white" />}
      {proveedores.filter((p) => p.estado_aprobacion !== 'activo').map((p) => <Pendiente key={p.id} texto={`Proveedor “${p.nombre}”: ${p.estado_aprobacion === 'pendiente' ? 'en revisión' : 'pausado'}.`} />)}
      {anunciantes.some((a) => a.estado_aprobacion === 'activo') && <Fila to="/anunciante" icono={Megaphone} titulo="Mis avisos" texto={anunciantesActivos ? 'Publicá avisos para los vecindarios' : 'Avisos en pausa en la Red'} color="bg-fuchsia-700 text-white" />}
      {anunciantes.filter((a) => a.estado_aprobacion !== 'activo').map((a) => <Pendiente key={a.id} texto={`Anunciante “${a.marca}”: ${a.estado_aprobacion === 'pendiente' ? 'en revisión' : 'pausado'}.`} />)}

      <h2 className="pt-3 text-sm font-bold uppercase tracking-wide text-stone-500">Sumate a la Red</h2>
      <div className="grid gap-2">
        <Boton variante="contorno" className="justify-start" onClick={() => abrir('comercio')}><Store className="h-5 w-5 text-vecinal-700" /> {comercios.length ? 'Agregar otro negocio' : 'Registrar mi negocio'}</Boton>
        <Boton variante="contorno" className="justify-start" onClick={() => abrir('reclamar')}><KeyRound className="h-5 w-5 text-amber-600" /> Tengo un código de mi negocio</Boton>
        {perfil?.rol === 'cliente' && !perfil?.solicitud_rol && <Boton variante="contorno" className={cx('justify-start', resaltarRepartidor && 'ring-2 ring-violet-500')} onClick={pedirRepartidor}><Bike className="h-5 w-5 text-violet-600" /> Quiero ser repartidor del barrio</Boton>}
        <Boton variante="contorno" className="justify-start" onClick={() => abrir('ruta')}><Route className="h-5 w-5 text-sky-600" /> Soy vendedor ambulante</Boton>
        {proveedores.length === 0 && <Boton variante="contorno" className="justify-start" onClick={() => abrir('proveedor')}><Truck className="h-5 w-5 text-sky-900" /> Vendo al por mayor a tiendas</Boton>}
        {anunciantesActivos && anunciantes.length === 0 && <Boton variante="contorno" className="justify-start" onClick={() => abrir('anunciante')}><Megaphone className="h-5 w-5 text-fuchsia-700" /> Quiero anunciar en los vecindarios</Boton>}
      </div>
      {form === 'comercio' && <RegistrarComercio onCerrar={() => setForm(null)} onListo={() => { setForm(null); mis.recargar() }} />}
      {form === 'ruta' && <RegistrarRuta onCerrar={() => setForm(null)} onListo={() => { setForm(null); mis.recargar() }} />}
      {form === 'proveedor' && <RegistrarProveedor onCerrar={() => setForm(null)} onListo={() => { setForm(null); mis.recargar() }} />}
      {form === 'reclamar' && <ReclamarNegocio onCerrar={() => setForm(null)} onListo={() => { setForm(null); mis.recargar() }} />}
      {form === 'dui' && <VerificarIdentidad motivo={proveedores.some((p) => p.estado_aprobacion === 'pendiente') && !comercios.some((c) => c.estado_aprobacion === 'pendiente') ? 'proveedor' : perfil?.solicitud_rol === 'repartidor' && !comercios.length && !proveedores.length ? 'repartidor' : 'comercio'} onCerrar={() => setForm(null)} onListo={() => { setForm(null); identidad.recargar() }} />}
      {form === 'dui-repartidor' && <VerificarIdentidad motivo="repartidor" onCerrar={() => setForm(null)} onListo={async () => { setForm(null); identidad.recargar(); await q(supabase.from('perfiles').update({ solicitud_rol: 'repartidor' }).eq('id', uid)); await recargarPerfil(); avisar('Solicitud enviada al coordinador') }} />}
      {form === 'anunciante' && <RegistrarAnunciante onCerrar={() => setForm(null)} onListo={() => { setForm(null); mis.recargar() }} />}
    </div>
  )
}

function RetirarAutorizacion() {
  const { avisar, recargarPerfil } = useApp()
  const [hay, setHay] = useState(false)
  const [abierta, setAbierta] = useState(false)
  useEffect(() => { estaAutorizado().then(setHay).catch(() => {}) }, [])
  if (!hay) return null
  const retirar = async () => {
    try { await retirarAutorizacion(); await recargarPerfil(); setHay(false); avisar('Consentimiento revocado') } catch (e) { avisar(e.message, 'error') }
    setAbierta(false)
  }
  return (
    <>
      <button type="button" onClick={() => setAbierta(true)} className="mx-auto block text-xs text-stone-500 underline">Revocar consentimiento</button>
      <Confirmar abierta={abierta} titulo="Revocar consentimiento" texto="Se eliminarán de su perfil el teléfono y la dirección. Para realizar nuevos pedidos o registros se solicitará nuevamente." textoOk="Revocar" onOk={retirar} onCancelar={() => setAbierta(false)} />
    </>
  )
}

export default function Cuenta() {
  const { cuentaReal, perfil, sesion, cerrarSesion, avisar } = useApp()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [definir, setDefinir] = useState(params.get('definir') === '1')
  useEffect(() => { if (params.get('definir') === '1') setDefinir(true) }, [params])

  return (
    <div className="mx-auto min-h-dvh max-w-md bg-stone-100">
      <header className="sticky top-0 z-30 flex items-center gap-2 bg-vecinal-800 px-4 pb-3 pt-[max(.75rem,env(safe-area-inset-top))] text-white">
        <Link to="/" className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></Link>
        <h1 className="flex-1 font-bold">Mi cuenta</h1>
        <Campana />
      </header>
      <main className="space-y-4 px-4 py-4 pb-12">
        <AvisoEmpleo />
        <AvisoInvitacionCuenta />
        {cuentaReal && definir && <DefinirClave onListo={() => { setDefinir(false); setParams({}) }} />}
        {cuentaReal ? (
          <>
            <div className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-vecinal-100 text-vecinal-800"><UserRound className="h-6 w-6" /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold text-stone-900">{perfil?.nombre || 'Vecino/a'}</p>
                <p className="truncate text-xs text-stone-500">{sesion.user.email}</p>
                <p className="mt-0.5 flex items-center gap-1 text-xs font-semibold capitalize text-vecinal-700"><CheckCircle2 className="h-3.5 w-3.5" /> {perfil?.rol}</p>
              </div>
              <Boton variante="fantasma" tamano="sm" onClick={async () => { await cerrarSesion(); avisar('Sesión cerrada'); navigate('/') }}><LogOut className="h-4 w-4" /> Salir</Boton>
            </div>
            <Accesos />
          </>
        ) : (
          <div className="rounded-3xl bg-white p-5 shadow-card ring-1 ring-stone-200">
            <h2 className="text-lg font-extrabold text-stone-900">Entrá o creá tu cuenta</h2>
            <p className="mb-4 mt-1 text-sm text-stone-500">No es obligatoria para pedir. La necesitás para publicar en Venta de Garaje, registrar tu negocio, ser repartidor o guardar tu historial en otro teléfono.</p>
            <Acceso />
          </div>
        )}
        <TarjetaInstalar />
        <TarjetaAvisos />
        <TarjetaInvitar className="!rounded-3xl" />
        <Apariencia />
        <div className="flex items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-stone-200">
          <LifeBuoy className="h-7 w-7 shrink-0 text-vecinal-700" />
          <div className="min-w-0 flex-1">
            <p className="text-base font-extrabold text-stone-900">¿Necesitás ayuda?</p>
            <BotonAyuda texto="Reportar un problema" className="!min-h-0 text-vecinal-700" />
          </div>
        </div>
        <p className="pt-2 text-center text-xs text-stone-500"><Link className="underline" to="/privacidad">Privacidad</Link> · <Link className="underline" to="/terminos">Condiciones del servicio</Link></p>
        {sesion && <RetirarAutorizacion />}
        <TarjetaEliminarCuenta />
      </main>
    </div>
  )
}
