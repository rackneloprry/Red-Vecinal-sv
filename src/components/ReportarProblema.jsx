/**
 * "Reportar un problema" y "Pedir ayuda".
 *  - La persona elige qué pasó (botones grandes), puede contarlo con sus palabras y, si
 *    quiere, agregar una captura de pantalla.
 *  - Antes de enviar se le dice qué datos técnicos van con el reporte y cuáles no.
 *  - Si el coordinador configuró un número de WhatsApp de ayuda, se puede escribir ahí.
 * <BotonAyuda /> es el enlace pequeño que se pone en los formularios largos.
 */
import { useState } from 'react'
import { LifeBuoy, RotateCcw, Camera, Search, ShoppingBag, MessageCircle, ImagePlus, CheckCircle2, X } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConfigRed } from '../hooks/useConfigRed.js'
import { contextoTecnico } from '../lib/diagnostico.js'
import { subirFotoPrivada } from '../lib/imagen.js'
import { Hoja, Boton, ErrorCaja, inputClase, cx } from './ui.jsx'

const TIPOS = [
  { id: 'se_cerro', n: 'La página se cerró o se recargó', i: RotateCcw },
  { id: 'camara', n: 'La cámara o las fotos', i: Camera },
  { id: 'no_encuentro', n: 'No encuentro lo que busco', i: Search },
  { id: 'pedido', n: 'Un pedido o una tienda', i: ShoppingBag },
  { id: 'otro', n: 'Otra cosa', i: MessageCircle },
]

const enlaceWhatsApp = (numero, texto) => `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`

export default function ReportarProblema({ onCerrar, tipoInicial = null }) {
  const { avisar } = useApp()
  const { soporteWhatsapp } = useConfigRed()
  const [tipo, setTipo] = useState(tipoInicial)
  const [mensaje, setMensaje] = useState('')
  const [captura, setCaptura] = useState(null) // { archivo, vista }
  const [enviando, setEnviando] = useState(false)
  const [listo, setListo] = useState(null) // id corto del reporte
  const [error, setError] = useState(null)

  // Hace falta elegir qué pasó y contarlo (aunque sea en pocas palabras)
  const faltan = [!tipo && 'elegir qué pasó', mensaje.trim().length < 5 && 'contarnos qué pasó'].filter(Boolean)
  const enviar = async () => {
    setEnviando(true); setError(null)
    try {
      const ruta = captura ? await subirFotoPrivada(captura.archivo, 'reportes') : null
      const r = await q(supabase.from('reportes').insert({ tipo, mensaje: mensaje.trim(), captura: ruta, contexto: contextoTecnico() }).select('id').single())
      setListo(r.id.slice(0, 6).toUpperCase())
    } catch (e) { setError(e.message) } finally { setEnviando(false) }
  }
  const elegirCaptura = (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setCaptura({ archivo: f, vista: URL.createObjectURL(f) }) }
  const textoWa = `Hola, necesito ayuda con Red Vecinal${listo ? ` (reporte ${listo})` : ''}.${tipo ? ` ${TIPOS.find((t) => t.id === tipo)?.n}.` : ''}${mensaje.trim() ? ` ${mensaje.trim()}` : ''}`

  if (listo) {
    return (
      <Hoja encima abierta onCerrar={onCerrar} titulo="¡Gracias por avisar!">
        <div className="space-y-4 text-center">
          <CheckCircle2 className="mx-auto h-14 w-14 text-vecinal-600" />
          <p className="text-lg leading-snug text-stone-800">Recibimos tu reporte <b>{listo}</b>. Lo vamos a revisar para arreglarlo.</p>
          {soporteWhatsapp && (
            <a href={enlaceWhatsApp(soporteWhatsapp, textoWa)} target="_blank" rel="noreferrer"
              className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-lg font-black text-white">
              <MessageCircle className="h-5 w-5" /> Escribirnos por WhatsApp
            </a>
          )}
          <Boton variante="contorno" tamano="lg" className="w-full" onClick={() => { avisar('Reporte enviado'); onCerrar() }}>Listo</Boton>
        </div>
      </Hoja>
    )
  }

  return (
    <Hoja encima abierta onCerrar={onCerrar} titulo="Reportar un problema"
      pie={(
        <div className="space-y-1.5">
          {faltan.length > 0 && <p className="text-center text-sm text-stone-600">Falta: {faltan.join(' y ')}</p>}
          <Boton tamano="lg" className="w-full" disabled={faltan.length > 0} cargando={enviando} onClick={enviar}>Enviar reporte</Boton>
        </div>
      )}>
      <div className="space-y-4">
        <p className="text-base leading-snug text-stone-700">Contanos qué pasó y lo arreglamos. Lo que llevabas hecho no se pierde.</p>
        <div>
          <p className="mb-2 text-base font-bold text-stone-800">¿Qué pasó?</p>
          <div className="space-y-2">
            {TIPOS.map((t) => (
              <button key={t.id} type="button" onClick={() => setTipo(t.id)} aria-pressed={tipo === t.id}
                className={cx('flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-3.5 text-left text-base font-bold ring-1',
                  tipo === t.id ? 'bg-vecinal-50 text-vecinal-900 ring-2 ring-vecinal-600' : 'bg-white text-stone-800 ring-stone-300')}>
                <t.i className="h-5 w-5 shrink-0" /> {t.n}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="mb-1 block text-base font-bold text-stone-800">Contanos con tus palabras</span>
          <textarea className={cx(inputClase, 'min-h-[90px] text-base')} maxLength={1000} value={mensaje} onChange={(e) => setMensaje(e.target.value)}
            placeholder="Qué estabas haciendo y qué salió en la pantalla" required aria-required="true" />
        </label>
        <div>
          <span className="mb-1 block text-base font-bold text-stone-800">Captura de pantalla <span className="font-normal text-stone-500">(opcional)</span></span>
          {captura ? (
            <div className="flex items-center gap-3 rounded-2xl bg-stone-50 p-2.5 ring-1 ring-stone-200">
              <img src={captura.vista} alt="" className="h-20 w-14 rounded-lg bg-stone-200 object-contain" />
              <span className="flex-1 text-sm text-stone-700">Lista. Revisá que no se vea nada privado.</span>
              <button type="button" onClick={() => setCaptura(null)} aria-label="Quitar captura" className="rounded-full p-2 text-stone-500"><X className="h-5 w-5" /></button>
            </div>
          ) : (
            <label className="flex min-h-[52px] cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-stone-300 text-base font-bold text-stone-700">
              <ImagePlus className="h-5 w-5" /> Agregar captura
              <input type="file" accept="image/*" className="hidden" onChange={elegirCaptura} />
            </label>
          )}
        </div>
        <p className="rounded-2xl bg-stone-50 p-3 text-sm leading-snug text-stone-600 ring-1 ring-stone-200">
          Junto con tu reporte mandamos datos técnicos para encontrar la falla: en qué pantalla estabas, el tipo de teléfono y navegador, y los últimos errores. <b>No mandamos tus fotos del DUI, tu número de DUI ni contraseñas.</b> Solo lo ve el equipo de Red Vecinal.
        </p>
        {soporteWhatsapp && (
          <a href={enlaceWhatsApp(soporteWhatsapp, textoWa)} target="_blank" rel="noreferrer"
            className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border-2 border-[#25D366] text-base font-extrabold text-[#128C7E]">
            <MessageCircle className="h-5 w-5" /> ¿Necesitás ayuda ya? Escribinos por WhatsApp
          </a>
        )}
        <ErrorCaja error={error} />
      </div>
    </Hoja>
  )
}

/** Enlace pequeño "¿Algo no funciona?" para poner dentro de formularios. */
export function BotonAyuda({ tipo = null, className, texto = '¿Algo no funciona? Avisanos' }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setAbierto(true)} className={cx('inline-flex min-h-[44px] items-center gap-1.5 text-base font-bold text-stone-600 underline underline-offset-2', className)}>
        <LifeBuoy className="h-5 w-5" /> {texto}
      </button>
      {abierto && <ReportarProblema tipoInicial={tipo} onCerrar={() => setAbierto(false)} />}
    </>
  )
}
