/**
 * "Instalá Red Vecinal en tu teléfono": tarjeta en Mi cuenta y aviso en el inicio.
 * Con Chrome en Android abre la ventana de instalación; en iPhone explica los pasos;
 * dentro de Facebook/Instagram pide abrirla en Chrome.
 */
import { useEffect, useState } from 'react'
import { Download, Share, PlusSquare, MoreVertical, X, Smartphone, Copy } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { modoInstalacion, instalarAhora, suscribirInstalacion } from '../lib/instalar.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { Hoja, Boton, cx } from './ui.jsx'

function useModo() {
  const [modo, setModo] = useState(modoInstalacion)
  useEffect(() => suscribirInstalacion(() => setModo(modoInstalacion())), [])
  return modo
}

function Paso({ n, children }) {
  return <li className="flex gap-3 text-base"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-vecinal-700 font-black text-white">{n}</span><span className="pt-1">{children}</span></li>
}

/** Pasos cuando no hay botón automático. */
function HojaPasos({ modo, onCerrar }) {
  const { avisar } = useApp()
  const copiar = async () => { try { await navigator.clipboard.writeText(window.location.origin); avisar('Enlace copiado: pegalo en Chrome') } catch { avisar('No se pudo copiar', 'error') } }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Instalar Red Vecinal">
      {modo === 'iphone' && (
        <ol className="space-y-4">
          <Paso n={1}>Abrí esta página en <b>Safari</b> (el navegador de la brújula azul).</Paso>
          <Paso n={2}>Tocá el botón <b>Compartir</b> <Share className="inline h-5 w-5 align-text-bottom text-sky-600" /> abajo en la pantalla.</Paso>
          <Paso n={3}>Bajá y tocá <b>«Agregar a inicio»</b> <PlusSquare className="inline h-5 w-5 align-text-bottom" />.</Paso>
          <Paso n={4}>Tocá <b>«Agregar»</b>. Listo: Red Vecinal queda en tu pantalla como cualquier app.</Paso>
        </ol>
      )}
      {modo === 'app' && (
        <div className="space-y-4">
          <p className="text-base">Estás viendo Red Vecinal dentro de otra app (Facebook, Instagram…). Desde aquí no se puede instalar.</p>
          <ol className="space-y-4">
            <Paso n={1}>Tocá los <b>tres puntos</b> <MoreVertical className="inline h-5 w-5 align-text-bottom" /> arriba a la derecha.</Paso>
            <Paso n={2}>Elegí <b>«Abrir en Chrome»</b> (o «Abrir en el navegador»).</Paso>
            <Paso n={3}>Ahí vas a ver el botón para instalar.</Paso>
          </ol>
          <Boton variante="contorno" className="w-full" onClick={copiar}><Copy className="h-4 w-4" /> Copiar el enlace</Boton>
        </div>
      )}
      {modo === 'menu' && (
        <ol className="space-y-4">
          <Paso n={1}>Abrí esta página en <b>Chrome</b>.</Paso>
          <Paso n={2}>Tocá los <b>tres puntos</b> <MoreVertical className="inline h-5 w-5 align-text-bottom" /> arriba a la derecha.</Paso>
          <Paso n={3}>Tocá <b>«Instalar aplicación»</b> o <b>«Agregar a la pantalla principal»</b>.</Paso>
          <Paso n={4}>Confirmá. Red Vecinal queda en tu pantalla como cualquier app.</Paso>
        </ol>
      )}
    </Hoja>
  )
}

function useInstalar() {
  const { avisar } = useApp()
  const modo = useModo()
  const [pasos, setPasos] = useState(false)
  const instalar = async () => {
    if (modo === 'boton') { if (await instalarAhora()) avisar('¡Listo! Red Vecinal ya está en tu pantalla de inicio') }
    else setPasos(true)
  }
  return { modo, instalar, hoja: pasos && <HojaPasos modo={modo} onCerrar={() => setPasos(false)} /> }
}

/** Tarjeta para Mi cuenta (siempre que no esté instalada). */
export function TarjetaInstalar({ className }) {
  const { modo, instalar, hoja } = useInstalar()
  if (modo === 'instalada') return null
  return (
    <div className={cx('rounded-3xl bg-white p-4 ring-1 ring-stone-200', className)}>
      <div className="flex items-center gap-3">
        <img src="/icon-192.png" alt="" className="h-14 w-14 shrink-0 rounded-2xl" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-extrabold text-stone-900">Instalá la app en tu teléfono</p>
          <p className="text-sm text-stone-600">Abre más rápido, sin buscarla en el navegador, y queda junto a tus otras apps.</p>
        </div>
      </div>
      <Boton tamano="lg" className="mt-3 w-full" onClick={instalar}><Download className="h-5 w-5" /> Instalar Red Vecinal</Boton>
      {hoja}
    </div>
  )
}

/** Aviso en el inicio: aparece desde la segunda visita, se puede cerrar (vuelve en 14 días). */
export function AvisoInstalar({ className }) {
  const { modo, instalar, hoja } = useInstalar()
  const [visible, setVisible] = useState(() => {
    const hasta = leerPref('instalar:oculto_hasta', 0)
    // Una visita por cada vez que se abre la app (no por cada vuelta al inicio)
    let visitas = leerPref('instalar:visitas', 0)
    try { if (!sessionStorage.getItem('rv:visita-contada')) { visitas += 1; guardarPref('instalar:visitas', visitas); sessionStorage.setItem('rv:visita-contada', '1') } } catch { /* nada */ }
    return visitas >= 2 && Date.now() > hasta
  })
  if (!visible || modo === 'instalada') return null
  const cerrar = () => { guardarPref('instalar:oculto_hasta', Date.now() + 14 * 864e5); setVisible(false) }
  return (
    <div className={cx('relative flex items-center gap-3 rounded-[20px] bg-vecinal-700 p-3.5 pr-10 text-white', className)}>
      <Smartphone className="h-9 w-9 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-base font-black leading-tight">Tené Red Vecinal en tu pantalla</p>
        <button type="button" onClick={instalar} className="mt-1.5 rounded-xl bg-[#ffffff] px-4 py-2 text-base font-black text-vecinal-800">Instalar</button>
      </div>
      <button type="button" onClick={cerrar} aria-label="Ahora no" className="absolute right-2 top-2 rounded-full p-1.5 text-white/80 hover:bg-white/10"><X className="h-5 w-5" /></button>
      {hoja}
    </div>
  )
}

/** Esquina superior derecha del inicio: "Instalar" (o "Cambiar" si la app ya está instalada). */
export function BotonInstalarArriba({ onCambiar }) {
  const { modo, instalar, hoja } = useInstalar()
  if (modo === 'instalada') {
    return <button type="button" onClick={onCambiar} className="shrink-0 px-1 py-2 text-sm font-extrabold underline underline-offset-2">Cambiar</button>
  }
  return (
    <>
      <button type="button" onClick={instalar} className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full bg-[#ffffff] px-3.5 text-[15px] font-black text-[#065f46] shadow-sm">
        <Download className="h-[18px] w-[18px]" /> Instalar
      </button>
      {hoja}
    </>
  )
}
