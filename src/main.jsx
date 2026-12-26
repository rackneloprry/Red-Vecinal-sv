import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppProvider } from './context/AppContext.jsx'
import App, { PantallaConfiguracion } from './App.jsx'
import { supabaseConfigurado } from './lib/supabase.js'
import './index.css'
import { iniciarDiagnostico } from './lib/diagnostico.js'
import { capturarProcedencia } from './lib/visita.js'
import { capturarInvitacion } from './lib/invitacion.js'
import { aplicarTema, escucharTemaDelTelefono } from './lib/tema.js'
import { prepararInstalacion } from './lib/instalar.js'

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
