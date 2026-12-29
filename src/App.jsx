/**
 * Rutas de la app y protección por rol.
 *   /              Vecino (4 pestañas)
 *   /mis-pedidos   Pedidos y citas en vivo
 *   /cuenta        Acceso, roles y registros
 *   /listas        Mis listas de compra (comparar precios entre tiendas)
 *   /mostrador     Comercio (KDS)
 *   /repartidor    Repartidor de la Red
 *   /ambulante     Vendedor ambulante
 *   /proveedor     Proveedor (solicitudes de tiendas, demanda, ofertas)
 *   /anunciante    Anunciante (avisos para los vecindarios)
 *   /censo         Censista: registrar negocios en persona
 *   /admin         Coordinador
 *   /privacidad    Política de Privacidad (pública)
 *   /terminos      Condiciones del Servicio (pública)
 */
import Llamadas from './components/Llamada.jsx'
import { LeerAviso } from './components/Campana.jsx'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate, Link } from 'react-router-dom'
import { Loader2, ShieldAlert, Settings } from 'lucide-react'
import { useApp } from './context/AppContext.jsx'
import { AvisoPolitica, PedirAutorizacion } from './components/Autorizacion.jsx'
import { POLITICA_DESDE } from './legal/datos.js'
import { supabaseConfigurado } from './lib/supabase.js'
import { Aviso } from './components/ui.jsx'
import VecinoApp from './vecino/VecinoApp.jsx'

// Los modos de trabajo se cargan aparte: el vecino no descarga código que no usa
const MisPedidos = lazy(() => import('./vecino/MisPedidos.jsx'))
const Notificaciones = lazy(() => import('./cuenta/Notificaciones.jsx'))
const Cuenta = lazy(() => import('./cuenta/Cuenta.jsx'))
const EnlaceEmpleo = lazy(() => import('./cuenta/Empleo.jsx').then((m) => ({ default: m.EnlaceEmpleo })))
const MisListas = lazy(() => import('./vecino/MisListas.jsx'))
const MostradorApp = lazy(() => import('./mostrador/MostradorApp.jsx'))
const RepartidorApp = lazy(() => import('./repartidor/RepartidorApp.jsx'))
const AmbulanteApp = lazy(() => import('./ambulante/AmbulanteApp.jsx'))
const AdminApp = lazy(() => import('./admin/AdminApp.jsx'))
const ProveedorApp = lazy(() => import('./proveedor/ProveedorApp.jsx'))
const AnuncianteApp = lazy(() => import('./anunciante/AnuncianteApp.jsx'))
const CensoApp = lazy(() => import('./censo/CensoApp.jsx'))
const PaginaEliminarCuenta = lazy(() => import('./cuenta/EliminarCuenta.jsx'))
const Privacidad = lazy(() => import('./legal/Legal.jsx').then((m) => ({ default: m.Privacidad })))
const Terminos = lazy(() => import('./legal/Legal.jsx').then((m) => ({ default: m.Terminos })))

const Girando = () => <div className="flex min-h-dvh items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-vecinal-700" /></div>

export function PantallaConfiguracion() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-stone-100 p-6">
      <div className="max-w-md rounded-3xl bg-white p-6 shadow-card ring-1 ring-stone-200">
        <Settings className="h-10 w-10 text-vecinal-700" />
        <h1 className="mt-3 text-xl font-extrabold">Falta conectar Supabase</h1>
        <p className="mt-2 text-sm text-stone-600">Red Vecinal funciona solo con datos reales. Configurá estas variables de entorno (en <code>.env</code> o en Vercel) y volvé a compilar:</p>
        <pre className="mt-3 overflow-x-auto rounded-xl bg-stone-900 p-3 text-xs text-stone-100">VITE_SUPABASE_URL=https://xxxx.supabase.co{'\n'}VITE_SUPABASE_ANON_KEY=eyJ...</pre>
        <p className="mt-3 text-xs text-stone-500">Los pasos completos están en el README del repositorio.</p>
      </div>
    </div>
  )
}

function Guardia({ permitido, children, texto }) {
  const { cuentaReal, perfil, listo } = useApp()
  if (!listo || (cuentaReal && !perfil)) return <Girando />
  if (!cuentaReal) return <Navigate to="/cuenta" replace />
  if (!permitido(perfil)) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
        <ShieldAlert className="h-10 w-10 text-stone-400" />
        <p className="font-semibold text-stone-800">{texto}</p>
        <Link to="/cuenta" className="font-semibold text-vecinal-700 underline">Ir a mi cuenta</Link>
      </div>
    )
  }
  return children
}

export default function App() {
  const { listo } = useApp()
  if (!listo) {
    return <div className="flex min-h-dvh items-center justify-center bg-vecinal-800 text-white"><Loader2 className="h-8 w-8 animate-spin" /></div>
  }
  const activo = (p) => p?.estado === 'activo'
  return (
    <BrowserRouter>
      <LeerAviso />
      <Suspense fallback={<Girando />}>
      <Routes>
        <Route path="/" element={<VecinoApp />} />
        <Route path="/negocio/:id" element={<VecinoApp />} />
        <Route path="/mis-pedidos" element={<MisPedidos />} />
        <Route path="/notificaciones" element={<Notificaciones />} />
        <Route path="/cuenta" element={<Cuenta />} />
        <Route path="/equipo" element={<EnlaceEmpleo />} />
        <Route path="/listas" element={<MisListas />} />
        <Route path="/mostrador" element={<Guardia permitido={activo} texto="Tu cuenta está pausada."><MostradorApp /></Guardia>} />
        <Route path="/repartidor" element={<Guardia permitido={(p) => activo(p) && ['repartidor', 'admin'].includes(p.rol)} texto="Solo repartidores aprobados por el coordinador."><RepartidorApp /></Guardia>} />
        <Route path="/ambulante" element={<Guardia permitido={activo} texto="Tu cuenta está pausada."><AmbulanteApp /></Guardia>} />
        <Route path="/proveedor" element={<Guardia permitido={activo} texto="Tu cuenta está pausada."><ProveedorApp /></Guardia>} />
        <Route path="/anunciante" element={<Guardia permitido={activo} texto="Tu cuenta está pausada."><AnuncianteApp /></Guardia>} />
        <Route path="/censo" element={<Guardia permitido={(p) => activo(p) && ['censista', 'admin'].includes(p.rol)} texto="Solo censistas asignados por el coordinador."><CensoApp /></Guardia>} />
        <Route path="/admin" element={<Guardia permitido={(p) => activo(p) && p.rol === 'admin'} texto="Solo coordinadores."><AdminApp /></Guardia>} />
        <Route path="/privacidad" element={<Privacidad />} />
        <Route path="/eliminar-cuenta" element={<PaginaEliminarCuenta />} />
        <Route path="/terminos" element={<Terminos />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      <Llamadas />
      <Aviso />
      <PedirAutorizacion />
      <AvisoPolitica desde={POLITICA_DESDE} />
    </BrowserRouter>
  )
}

export { supabaseConfigurado }
