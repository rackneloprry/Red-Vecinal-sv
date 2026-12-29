import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppProvider } from './context/AppContext.jsx'
import App, { PantallaConfiguracion } from './App.jsx'
import { supabaseConfigurado } from './lib/supabase.js'
import '@fontsource-variable/nunito/wght.css' // en la app: no se le pide nada a Google
import './index.css'
import { iniciarDiagnostico } from './lib/diagnostico.js'
import { capturarProcedencia } from './lib/visita.js'
import { capturarInvitacion } from './lib/invitacion.js'
import { aplicarTema, escucharTemaDelTelefono } from './lib/tema.js'
import { prepararInstalacion } from './lib/instalar.js'

// Si se publicó una versión nueva con la app abierta, sus partes viejas ya no existen: se recarga una vez
window.addEventListener('vite:preloadError', (e) => {
  try {
    if (Date.now() - Number(sessionStorage.getItem('rv:recarga') || 0) < 60000 || !navigator.onLine) return
    sessionStorage.setItem('rv:recarga', String(Date.now()))
  } catch { return }
  e.preventDefault()
  window.location.reload()
})

prepararInstalacion() // antes de que el navegador avise que se puede instalar

aplicarTema()
escucharTemaDelTelefono()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {supabaseConfigurado ? <AppProvider><App /></AppProvider> : <PantallaConfiguracion />}
  </StrictMode>,
)

// Service Worker solo en producción (instalable como app y carga rápida con mala señal)
iniciarDiagnostico()
capturarProcedencia() // antes de limpiar el enlace de invitación
capturarInvitacion() // ?inv=CODIGO: lo invitó un negocio

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}
