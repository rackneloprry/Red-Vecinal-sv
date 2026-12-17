/**
 * Preguntas de vecinos en el mostrador: "¿Tenés Maseca?".
 * Suena el timbre y se lee en voz alta (con el turno abierto). La tienda responde
 * "Sí, a tanto" (y lo agrega a su inventario con un toque) o "No hay".
 */
import { useRef, useState } from 'react'
import { MessageCircleQuestion, Check, X, Send } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, mensajeError } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { sonarTimbre, hablar } from '../lib/alertas.js'
import { haceCuanto } from '../lib/formato.js'
import { Boton, cx, inputClase } from '../components/ui.jsx'

/**
 * Nombre corto para el inventario a partir de la pregunta:
 * "¿Tenés Maseca de 2 libras?" → "Maseca de 2 libras";
 * "tiene manzanita te decías que vienen en bolsita…" → "Manzanita".
 * Se respetan las tildes; la tienda lo puede corregir antes de guardar.
 */
function productoDeLaPregunta(texto) {
  let t = (texto ?? '').replace(/[¿?¡!]/g, ' ').trim()
  t = t.replace(/^(hola|buenas|buenos días|buenas tardes|buenas noches)[,\s]+/i, '')
  t = t.replace(/^(tiene|tienen|tenés|tenes|tendrá|tendrán|hay|venden|vende|me vende|me vendés|quiero|necesito|busco|ocupo)\s+/i, '')
  t = t.split(/,|\s+(?:que|para|porque|y|o|pero|con el|con la)\s+/i)[0]
  const palabras = t.split(/\s+/).filter(Boolean)
  const corto = palabras.slice(0, palabras.length > 4 && !/\d/.test(palabras.slice(1, 4).join(' ')) ? 2 : 4).join(' ')
  return corto ? corto.charAt(0).toUpperCase() + corto.slice(1) : ''
}

export default function PreguntasMostrador({ comercio, turnoAbierto, voz, visible }) {
  const turnoRef = useRef(turnoAbierto)
  turnoRef.current = turnoAbierto
  const vozRef = useRef(voz)
  vozRef.current = voz

  const datos = useConsulta(async () => {
    const [preguntas, mias] = await Promise.all([
      q(supabase.from('preguntas_tienda').select('id, texto, cliente_nombre, comercios, created_at, expira_at')
        .contains('comercios', [comercio.id]).gt('expira_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(20)),
      q(supabase.from('respuestas_pregunta').select('pregunta_id').eq('comercio_id', comercio.id).gt('created_at', new Date(Date.now() - 6 * 3600e3).toISOString())),
    ])
    const respondidas = new Set(mias.map((r) => r.pregunta_id))
    return preguntas.filter((p) => !respondidas.has(p.id))
  }, [comercio.id], {
    tablas: [{ tabla: 'preguntas_tienda' }, { tabla: 'respuestas_pregunta', filtro: `comercio_id=eq.${comercio.id}` }],
    onCambio: (payload) => {
      if (payload.table !== 'preguntas_tienda' || payload.eventType !== 'INSERT') return
      const p = payload.new
      if (!p?.comercios?.includes(comercio.id) || !turnoRef.current) return
      sonarTimbre(2)
      if (vozRef.current) hablar(`Un vecino pregunta: ${p.texto}`)
    },
  })

  const pendientes = datos.data ?? []
  if (!visible || !pendientes.length) return null
  return (
    <section className="mb-4 space-y-2 rounded-2xl bg-sky-50 p-3 ring-2 ring-sky-300">
      <p className="flex items-center gap-2 text-sm font-extrabold text-sky-900"><MessageCircleQuestion className="h-5 w-5" /> Vecinos preguntan ({pendientes.length})</p>
      {pendientes.map((p) => <Pregunta key={p.id} p={p} comercio={comercio} onListo={datos.recargar} />)}
    </section>
  )
}

function Pregunta({ p, comercio, onListo }) {
  const { avisar } = useApp()
  const [modo, setModo] = useState(null) // null | 'si'
  const [precio, setPrecio] = useState('')
  const [nombre, setNombre] = useState(() => productoDeLaPregunta(p.texto))
  const [agregar, setAgregar] = useState(true)
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)

  const responder = async (tiene) => {
    const pr = precio.trim() ? Number(precio.replace(',', '.')) : null
    if (tiene && precio.trim() && (Number.isNaN(pr) || pr < 0)) { avisar('Revisá el precio', 'error'); return }
    setEnviando(true)
    try {
      await q(supabase.rpc('responder_pregunta', {
        p_pregunta: p.id, p_comercio: comercio.id, p_tiene: tiene, p_precio: tiene ? pr : null,
        p_nota: nota.trim() || null, p_agregar_nombre: tiene && agregar && pr != null ? nombre.trim() : null,
      }))
      avisar(tiene ? (agregar && pr != null ? 'Respondido y agregado a tu inventario' : 'Respondido: sí hay') : 'Respondido: no hay')
      onListo()
    } catch (e) { avisar(mensajeError(e), 'error') } finally { setEnviando(false) }
  }

  return (
    <div className="rounded-xl bg-white p-3 ring-1 ring-sky-100">
      <p className="text-base font-bold leading-snug text-stone-900">“{p.texto}”</p>
      <p className="text-xs text-stone-500">{p.cliente_nombre ? `${p.cliente_nombre} · ` : ''}{haceCuanto(p.created_at)}{p.comercios.length > 1 ? ` · se preguntó a ${p.comercios.length} tiendas` : ''}</p>
      {modo === 'si' ? (
        <div className="mt-2 space-y-2">
          <div className="flex gap-2">
            <label className="flex-1">
              <span className="text-xs font-semibold text-stone-600">Precio (opcional)</span>
              <div className="relative"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-500">$</span>
                <input autoFocus inputMode="decimal" className={cx(inputClase, 'pl-7')} placeholder="1.10" value={precio} onChange={(e) => setPrecio(e.target.value)} /></div>
            </label>
          </div>
          <input className={inputClase} maxLength={120} placeholder="Nota (ej. solo de 2 libras)" value={nota} onChange={(e) => setNota(e.target.value)} />
          {precio.trim() && (
            <label className="flex items-start gap-2 rounded-lg bg-stone-50 p-2 text-sm text-stone-700">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={agregar} onChange={(e) => setAgregar(e.target.checked)} />
              <span className="flex-1">Agregarlo a mi inventario para que lo puedan pedir
                {agregar && <input className={cx(inputClase, 'mt-1 py-1.5 text-sm')} maxLength={100} value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre del producto" />}
              </span>
            </label>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Boton variante="contorno" onClick={() => setModo(null)}>Volver</Boton>
            <Boton cargando={enviando} disabled={agregar && precio.trim() && nombre.trim().length < 2} onClick={() => responder(true)}><Send className="h-4 w-4" /> Responder</Boton>
          </div>
        </div>
      ) : (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Boton onClick={() => setModo('si')}><Check className="h-5 w-5" /> Sí tengo</Boton>
          <Boton variante="contorno" cargando={enviando} onClick={() => responder(false)}><X className="h-5 w-5" /> No hay</Boton>
        </div>
      )}
    </div>
  )
}
