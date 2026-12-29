/**
 * Componentes de interfaz reutilizables.
 */
import { useBotonAtras } from '../hooks/useBotonAtras.js'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { metrosEntre, textoDistancia } from '../lib/distancia.js'
import { X, MapPin, Flame, Loader2, AlertTriangle, CheckCircle2, Camera, ImagePlus } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { ESTADO_TIENDA, TARIFAS } from '../lib/negocio.js'
import { CategoryIcon } from './CategoryIcon.jsx'
import { centavos } from '../lib/formato.js'
import { subirImagen } from '../lib/imagen.js'

export const cx = (...c) => c.filter(Boolean).join(' ')

export function Boton({ variante = 'primario', tamano = 'md', className, children, cargando, disabled, ...props }) {
  const variantes = {
    primario: 'bg-vecinal-700 text-white hover:bg-vecinal-800 shadow-sm',
    suave: 'bg-vecinal-50 text-vecinal-800 hover:bg-vecinal-100',
    maiz: 'bg-maiz-400 text-stone-900 hover:bg-maiz-300 shadow-sm',
    contorno: 'border border-stone-300 bg-white text-stone-700 hover:bg-stone-50',
    fantasma: 'text-stone-600 hover:bg-stone-100',
    peligro: 'bg-red-600 text-white hover:bg-red-700',
    oscuro: 'bg-stone-900 text-white hover:bg-stone-800',
  }
  const tamanos = { sm: 'text-xs px-3 py-1.5 min-h-[34px]', md: 'text-sm px-4 py-2.5 min-h-[44px]', lg: 'text-base px-5 py-3.5 min-h-[52px]', xl: 'text-lg px-6 py-5 min-h-[72px]' }
  return (
    <button type="button" disabled={disabled || cargando}
      className={cx('inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition active:scale-[.97] disabled:pointer-events-none disabled:opacity-50', variantes[variante], tamanos[tamano], className)}
      {...props}>
      {cargando && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  )
}

export function Chips({ opciones, valor, onChange }) {
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
      {opciones.map((o) => (
        <button key={o.id} type="button" onClick={() => onChange(o.id)}
          className={cx('flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition',
            valor === o.id ? 'border-vecinal-700 bg-vecinal-700 text-white shadow-sm' : 'border-stone-200 bg-white text-stone-700 hover:border-vecinal-300')}>
          {o.emoji && <span>{o.emoji}</span>}
          {o.icono && <o.icono className="h-4 w-4" />}
          {o.iconoNombre && <CategoryIcon name={o.iconoNombre} className="h-4 w-4" />}
          {o.nombre}
        </button>
      ))}
    </div>
  )
}

export function Segmentado({ opciones, valor, onChange, oscuro = false, className }) {
  return (
    <div className={cx('inline-flex rounded-xl p-1', oscuro ? 'bg-white/10' : 'bg-stone-200', className)}>
      {opciones.map((o) => (
        <button key={o.id} type="button" onClick={() => onChange(o.id)}
          className={cx('flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition',
            valor === o.id ? (oscuro ? 'bg-white text-stone-900' : 'bg-white text-stone-900 shadow-sm') : (oscuro ? 'text-stone-300' : 'text-stone-600'))}>
          {o.icono && <o.icono className="h-3.5 w-3.5" />}{o.nombre}
          {o.cuenta > 0 && <span className="rounded-full bg-comal-500 px-1.5 text-[10px] text-white">{o.cuenta}</span>}
        </button>
      ))}
    </div>
  )
}

export function Interruptor({ activo, onChange, etiqueta, id, claro = false, disabled }) {
  return (
    <label htmlFor={id} className={cx('flex cursor-pointer select-none items-center gap-2 text-sm', claro ? 'text-white' : 'text-stone-700', disabled && 'opacity-50')}>
      <span className="relative inline-flex shrink-0">
        <input id={id} type="checkbox" className="peer sr-only" checked={Boolean(activo)} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-6 w-11 rounded-full bg-stone-300 transition peer-checked:bg-vecinal-600 peer-focus-visible:ring-2 peer-focus-visible:ring-vecinal-400" />
        <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition peer-checked:translate-x-5" />
      </span>
      {etiqueta}
    </label>
  )
}

/** Hoja inferior estilo app nativa (modal centrado en escritorio). */
export function Hoja({ abierta, onCerrar, titulo, acciones, children, pie, ancho = 'max-w-md', encima = false }) {
  useBotonAtras(abierta, onCerrar) // "atrás" del teléfono cierra la hoja en vez de salir de la app
  useEffect(() => {
    if (!abierta) return undefined
    const onKey = (e) => e.key === 'Escape' && onCerrar?.()
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [abierta, onCerrar])
  if (!abierta) return null
  // Se dibuja directo en <body>: así una hoja abierta desde otra (o desde la cámara) queda encima
  return createPortal(
    <div className={cx('fixed inset-0 flex items-end justify-center sm:items-center', encima ? 'z-[80]' : 'z-[55]')} role="dialog" aria-modal="true" aria-label={titulo}>
      <div className="absolute inset-0 animate-fade-in bg-stone-900/50 backdrop-blur-[2px]" onClick={onCerrar} />
      <div className={cx('relative flex max-h-[94dvh] w-full animate-slide-up flex-col rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl', ancho)}>
        <div className="flex items-center justify-between gap-2 border-b border-stone-100 px-5 pb-3 pt-4">
          <div className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-stone-300 sm:hidden" />
          <h2 className={cx('text-lg font-bold text-stone-900', acciones && 'min-w-0 flex-1 truncate')}>{titulo}</h2>
          {acciones}
          {onCerrar && (
            <button type="button" onClick={onCerrar} className="rounded-full p-2 text-stone-500 hover:bg-stone-100" aria-label="Cerrar"><X className="h-5 w-5" /></button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
        {pie && <div className="border-t border-stone-100 px-5 py-3 pb-[max(.75rem,env(safe-area-inset-bottom))]">{pie}</div>}
      </div>
    </div>,
    document.body,
  )
}

const TONOS = { local: 'bg-vecinal-50 text-vecinal-800 ring-vecinal-200', inter: 'bg-amber-50 text-amber-800 ring-amber-200' }

/** "Local • Envío: 35 centavos" / "En El Cenizal • Envío a otro vecindario: 75 centavos" */
export function EtiquetaProximidad({ anillo, coloniaId, conEnvio = true, className, comercio }) {
  const { coloniaPorId, zona: ubicacion } = useApp()
  const dist = comercio ? textoDistancia(metrosEntre(ubicacion, comercio)) : null
  if (!anillo) return null
  const col = coloniaPorId[coloniaId]
  const otraEtapa = anillo === 'local' && coloniaId && ubicacion?.colonia_id && coloniaId !== ubicacion.colonia_id
  let texto
  if (anillo === 'local') texto = `${otraEtapa ? `En ${col?.etiqueta ?? 'tu zona'}` : 'Local'}${dist ? ` • ${dist}` : ''}${conEnvio ? ` • Envío: ${centavos(TARIFAS.local)}` : ''}`
  else texto = `En ${col?.corto ?? 'vecindario cercano'}${dist ? ` • ${dist}` : ''}${conEnvio ? ` • Envío a otro vecindario: ${centavos(TARIFAS.inter)}` : ''}`
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset', TONOS[anillo], className)}>
      <MapPin className="h-3 w-3" />{texto}
    </span>
  )
}

export function EstadoTienda({ comercio, grande = false }) {
  const cfg = ESTADO_TIENDA[comercio.estado_tienda] ?? ESTADO_TIENDA.cerrado
  const texto = comercio.estado_tienda === 'preventa' && comercio.preventa_horario ? `Preventa mediodía (${comercio.preventa_horario})` : cfg.texto
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full font-bold', grande ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-[11px]', cfg.clase)}>
      {cfg.pulso && (
        <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" /><span className="relative inline-flex h-2 w-2 rounded-full bg-white" /></span>
      )}
      {cfg.pulso && <Flame className={grande ? 'h-4 w-4' : 'h-3 w-3'} />}
      {texto}
    </span>
  )
}

export function Vacio({ icono: Icono, titulo, texto, accion }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-stone-300 bg-white/60 px-6 py-10 text-center">
      {Icono && <Icono className="mb-3 h-10 w-10 text-stone-300" />}
      <p className="font-semibold text-stone-700">{titulo}</p>
      {texto && <p className="mt-1 text-sm text-stone-500">{texto}</p>}
      {accion && <div className="mt-4">{accion}</div>}
    </div>
  )
}

export function Cargando({ texto = 'Cargando…', className }) {
  return (
    <div className={cx('flex items-center justify-center gap-2 py-10 text-sm text-stone-500', className)}>
      <Loader2 className="h-5 w-5 animate-spin" /> {texto}
    </div>
  )
}

export function ErrorCaja({ error, onReintentar }) {
  if (!error) return null
  return (
    <div className="flex items-start gap-2 rounded-2xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex-1">{error}</div>
      {onReintentar && <button type="button" onClick={onReintentar} className="font-semibold underline">Reintentar</button>}
    </div>
  )
}

export function Campo({ etiqueta, ayuda, children, className }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-sm font-semibold text-stone-700">{etiqueta}</span>
      {children}
      {ayuda && <span className="mt-1 block text-xs text-stone-500">{ayuda}</span>}
    </label>
  )
}

export const inputClase = 'w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-base text-stone-900 outline-none transition placeholder:text-stone-400 focus:border-vecinal-500 focus:ring-2 focus:ring-vecinal-200 disabled:bg-stone-100'

export function Aviso() {
  const { toast } = useApp()
  if (!toast) return null
  const error = toast.tipo === 'error'
  return (
    <div key={toast.id} className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[97] flex justify-center px-4" role="status">
      <div className={cx('flex max-w-md animate-fade-in items-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-semibold text-white shadow-lg', error ? 'bg-red-600' : 'bg-stone-900')}>
        {error ? <AlertTriangle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0 text-vecinal-300" />}
        {toast.mensaje}
      </div>
    </div>
  )
}

/** Selector de foto: comprime en el navegador y sube a Storage. */
export function SubirFoto({ valor, onChange, carpeta, etiqueta = 'Agregar foto', className, compacto = false }) {
  const { avisar } = useApp()
  const ref = useRef(null)
  const [subiendo, setSubiendo] = useState(false)
  const elegir = async (e) => {
    const archivo = e.target.files?.[0]
    e.target.value = ''
    if (!archivo) return
    setSubiendo(true)
    try {
      onChange(await subirImagen(archivo, carpeta))
    } catch (err) {
      avisar(err.message, 'error')
    } finally {
      setSubiendo(false)
    }
  }
  return (
    <div className={className}>
      <input ref={ref} type="file" accept="image/*" className="hidden" onChange={elegir} />
      {valor ? (
        <div className={cx('relative overflow-hidden rounded-2xl bg-stone-100 ring-1 ring-stone-200', compacto ? 'h-20 w-20' : 'aspect-[4/3] w-full')}>
          <img src={valor} alt="" className="h-full w-full object-cover" />
          <button type="button" onClick={() => onChange(null)} className="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1 text-white" aria-label="Quitar foto"><X className="h-4 w-4" /></button>
        </div>
      ) : (
        <button type="button" onClick={() => ref.current?.click()} disabled={subiendo}
          className={cx('flex flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 text-xs font-semibold text-stone-500 transition hover:border-vecinal-400',
            compacto ? 'h-20 w-20' : 'aspect-[4/3] w-full')}>
          {subiendo ? <Loader2 className="h-6 w-6 animate-spin" /> : compacto ? <ImagePlus className="h-6 w-6" /> : <Camera className="h-7 w-7" />}
          {subiendo ? 'Revisando…' : etiqueta}
        </button>
      )}
    </div>
  )
}

/** Confirmación integrada (los diálogos del navegador están prohibidos en algunos entornos). */
export function Confirmar({ abierta, titulo, texto, textoOk = 'Sí, continuar', peligro, onOk, onCancelar, cargando }) {
  return (
    <Hoja abierta={abierta} onCerrar={onCancelar} titulo={titulo}
      pie={<div className="grid grid-cols-2 gap-2"><Boton variante="contorno" onClick={onCancelar}>Volver</Boton><Boton variante={peligro ? 'peligro' : 'primario'} onClick={onOk} cargando={cargando}>{textoOk}</Boton></div>}>
      <p className="text-sm text-stone-600">{texto}</p>
    </Hoja>
  )
}

/** Insignia discreta para los negocios de prueba */
export function InsigniaDemo({ visible, className }) {
  if (!visible) return null
  return <span className={cx('rounded bg-stone-200 px-1 py-px text-[9px] font-black tracking-wider text-stone-600', className)} title="Negocio de prueba">DEMO</span>
}
