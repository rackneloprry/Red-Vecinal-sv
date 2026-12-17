/**
 * Hoja para decir por qué: opciones por categoría con un toque + recuadro para
 * explicar con más detalle. Se usa al cancelar, regresar o pedir un cambio.
 */
import { useState } from 'react'
import { Boton, Hoja, cx, inputClase } from './ui.jsx'

export const MOTIVOS_CLIENTE = ['Me equivoqué en el pedido', 'Ya no lo necesito', 'Tarda demasiado', 'Lo conseguí en otro lado', 'Cambié la dirección o el pago']
export const MOTIVOS_COMERCIO = ['Se agotó un producto', 'Estamos por cerrar', 'No llegamos a esa dirección', 'El cliente no responde', 'El cliente lo pidió', 'Pago no coincide']
export const MOTIVOS_REGRESAR = ['Me faltó algo del pedido', 'Lo marqué por error', 'El cliente pidió un cambio']

export function HojaMotivo({ titulo, explicacion, opciones = [], obligatorio = true, textoOk = 'Confirmar', peligro = false, placeholder = 'Contá más (opcional)', casilla, onConfirmar, onCerrar }) {
  const [elegido, setElegido] = useState(null)
  const [detalle, setDetalle] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [marcada, setMarcada] = useState(casilla?.inicial ?? false)
  const motivo = [elegido, detalle.trim()].filter(Boolean).join(': ')
  const listo = !obligatorio || motivo.length >= 3
  const confirmar = async () => {
    setEnviando(true)
    try { await onConfirmar(motivo, marcada) } catch { /* el error ya se mostró en pantalla */ } finally { setEnviando(false) }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={titulo}
      pie={<div className="grid grid-cols-2 gap-2">
        <Boton variante="contorno" onClick={onCerrar}>Volver</Boton>
        <Boton variante={peligro ? 'peligro' : 'primario'} disabled={!listo} cargando={enviando} onClick={confirmar}>{textoOk}</Boton>
      </div>}>
      <div className="space-y-3">
        {explicacion && <p className="text-sm text-stone-600">{explicacion}</p>}
        {opciones.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {opciones.map((o) => (
              <button key={o} type="button" onClick={() => setElegido(elegido === o ? null : o)}
                className={cx('rounded-full px-3 py-2 text-sm font-semibold ring-1 transition', elegido === o ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-stone-700 ring-stone-300')}>
                {o}
              </button>
            ))}
          </div>
        )}
        <textarea className={cx(inputClase, 'min-h-[80px]')} maxLength={200} placeholder={placeholder} value={detalle} onChange={(e) => setDetalle(e.target.value)} />
        {obligatorio && !listo && <p className="text-xs text-stone-500">Elegí una opción o escribí el motivo.</p>}
        {casilla && (
          <label className="flex items-start gap-2 rounded-xl bg-vecinal-50 p-3 text-sm text-vecinal-950 ring-1 ring-vecinal-200">
            <input type="checkbox" className="mt-0.5 h-5 w-5" checked={marcada} onChange={(e) => setMarcada(e.target.checked)} />
            <span><b>{casilla.texto}</b>{casilla.ayuda && <span className="block text-xs text-vecinal-800">{casilla.ayuda}</span>}</span>
          </label>
        )}
      </div>
    </Hoja>
  )
}
