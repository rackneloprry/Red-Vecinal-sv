/**
 * Buscador de colonias de todo El Salvador.
 *  - Escribís "10 de oct" o "la cima san marcos" y salen las que coinciden, con su distrito.
 *  - Sin escribir nada: sugerencias por la zona aproximada de la conexión (sin pedir permiso)
 *    y los vecindarios que ya tienen negocios en la Red.
 *  - "No aparece mi vecindario": el vecino la agrega con su distrito.
 *  - Los ejemplos ("Ej. …") y los vecindarios con negocios salen de lo que está cerca del
 *    vecino (GPS si lo permitió; si no, la zona aproximada de su conexión). Sin ubicación
 *    no se muestran ejemplos inventados ni de otra parte del país.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, MapPin, Plus, Loader2, ChevronRight, Store, ArrowLeft } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase } from '../lib/supabase.js'
import { normalizar } from '../lib/formato.js'
import { metrosEntre } from '../lib/distancia.js'
import { Boton, inputClase, cx } from './ui.jsx'

const TIPO = { 'caserío': 'Caserío', pueblo: 'Pueblo', ciudad: 'Ciudad' }

// Se piden una sola vez por visita
let distritosCache = null
async function cargarDistritos() {
  if (!distritosCache) {
    distritosCache = supabase.from('distritos').select('id, nombre, municipio, departamento, lat, lng').order('nombre')
      .then(({ data }) => data ?? []).catch(() => [])
  }
  return distritosCache
}
let zonaCache = null
async function zonaAproximada() {
  if (!zonaCache) {
    zonaCache = fetch('/api/zona', { cache: 'no-store' })
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
      .then((z) => (z?.pais === 'SV' && z.lat != null ? z : null)).catch(() => null)
  }
  return zonaCache
}

// Dos nombres cortos de vecindarios cercanos para el "Ej. …"
const ejemplosCache = new Map()
function ejemplosCerca(ref) {
  const k = `${ref.lat.toFixed(2)},${ref.lng.toFixed(2)}`
  if (!ejemplosCache.has(k)) {
    ejemplosCache.set(k, supabase.rpc('colonias_cerca', { p_lat: ref.lat, p_lng: ref.lng, p_limite: 20 })
      .then(({ data }) => {
        const vistos = new Set()
        return (data ?? [])
          .filter((c) => c.nombre.length <= 26 && !/^\d/.test(c.nombre))
          .sort((a, b) => (a.tipo === 'colonia' ? 0 : 1) - (b.tipo === 'colonia' ? 0 : 1) || Number(a.metros) - Number(b.metros))
          .filter((c) => { const n = normalizar(c.nombre).replace(/^(colonia|col|residencial|res|urbanizacion|urb|comunidad|barrio|condominios?|lotificacion|reparto|caserio|canton)\b\s*/, ''); if (vistos.has(n)) return false; vistos.add(n); return true })
          .slice(0, 2).map((c) => c.nombre)
      }).catch(() => []))
  }
  return ejemplosCache.get(k)
}
const ejemplo = (nombres) => (nombres.length ? `Ej. ${nombres.join(' o ')}` : null)
const RADIO_RED_CERCA = 10000 // metros: los vecindarios con negocios se sugieren solo si están cerca

export function useDistritos() {
  const [lista, setLista] = useState(distritosCache && Array.isArray(distritosCache) ? distritosCache : [])
  useEffect(() => { let vivo = true; cargarDistritos().then((d) => vivo && setLista(d)); return () => { vivo = false } }, [])
  return lista
}

function FilaColonia({ c, onClick }) {
  const lugar = [c.distrito, c.departamento].filter(Boolean).join(', ')
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-2xl bg-white px-3.5 py-3 text-left ring-1 ring-stone-200 active:bg-vecinal-50">
      <MapPin className={cx('h-5 w-5 shrink-0', c.servicio ? 'text-vecinal-700' : 'text-stone-400')} />
      <span className="min-w-0 flex-1">
        <span className="block text-[17px] font-extrabold leading-tight text-stone-900">{c.nombre}</span>
        <span className="block text-sm text-stone-600">{TIPO[c.tipo] ? `${TIPO[c.tipo]} · ` : ''}{lugar}</span>
        {c.servicio && <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-vecinal-100 px-2 py-0.5 text-xs font-bold text-vecinal-800"><Store className="h-3 w-3" /> Con negocios en Red Vecinal</span>}
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-stone-400" />
    </button>
  )
}

export default function BuscadorColonia({ onElegir, punto = null, placeholder = 'Escribí el nombre de tu residencial, colonia o barrio', autoFocus = false, conSugerencias = true, explorar = false }) {
  const { colonias, sesion, avisar } = useApp()
  const distritos = useDistritos()
  const [texto, setTexto] = useState('')
  const [resultados, setResultados] = useState(null)
  const [buscando, setBuscando] = useState(false)
  const [zona, setZona] = useState(null)
  const [distrito, setDistrito] = useState(null) // { id, nombre, colonias }
  const [agregar, setAgregar] = useState(null)   // { nombre, distrito_id }
  const [eligiendo, setEligiendo] = useState(false)
  const turno = useRef(0)
  const [ejemplos, setEjemplos] = useState([])
  const ref = punto ?? zona

  useEffect(() => { let vivo = true; zonaAproximada().then((z) => vivo && setZona(z)); return () => { vivo = false } }, [])
  useEffect(() => {
    const lat = ref?.lat, lng = ref?.lng
    if (lat == null) { setEjemplos([]); return }
    let vivo = true
    ejemplosCerca({ lat, lng }).then((e) => vivo && setEjemplos(e))
    return () => { vivo = false }
  }, [ref?.lat, ref?.lng])

  // Búsqueda con una pausa corta mientras escribe
  useEffect(() => {
    const t = texto.trim()
    if (normalizar(t).replace(/\s/g, '').length < 2) { setResultados(null); return }
    const n = ++turno.current
    setBuscando(true)
    const id = setTimeout(async () => {
      const { data } = await supabase.rpc('buscar_colonias', { p_texto: t, p_lat: ref?.lat ?? null, p_lng: ref?.lng ?? null, p_limite: 15 })
      if (n === turno.current) { setResultados(data ?? []); setBuscando(false) }
    }, 250)
    return () => clearTimeout(id)
  }, [texto, ref?.lat, ref?.lng])

  const cercanos = useMemo(() => {
    if (!ref || !distritos.length) return []
    return [...distritos].filter((d) => d.lat != null).map((d) => ({ ...d, m: metrosEntre(ref, d) })).sort((a, b) => a.m - b.m).slice(0, 6)
  }, [ref, distritos])

  const abrirDistrito = async (d) => {
    setDistrito({ ...d, colonias: null })
    const { data } = await supabase.rpc('colonias_de_distrito', { p_distrito: d.id })
    setDistrito({ ...d, colonias: (data ?? []).map((c) => ({ ...c, distrito: d.nombre, departamento: d.departamento })) })
  }

  const elegir = async (c) => {
    setEligiendo(true)
    try { await onElegir(c) } catch (e) { avisar(e.message, 'error') } finally { setEligiendo(false) }
  }

  const guardarNueva = async () => {
    if (!sesion) { avisar('Esperá un momento y probá de nuevo', 'error'); return }
    setEligiendo(true)
    const { data, error } = await supabase.rpc('sugerir_colonia', { p_nombre: agregar.nombre, p_distrito: agregar.distrito_id, p_lat: punto?.lat ?? null, p_lng: punto?.lng ?? null })
    setEligiendo(false)
    if (error) { avisar(error.message, 'error'); return }
    const d = distritos.find((x) => x.id === data.distrito_id)
    avisar('Agregamos tu vecindario')
    elegir({ ...data, distrito: d?.nombre, departamento: d?.departamento })
  }

  if (agregar) {
    const filtro = normalizar(agregar.buscaDistrito ?? '')
    const opciones = (filtro.length >= 2 ? distritos.filter((d) => normalizar(`${d.nombre} ${d.municipio} ${d.departamento}`).includes(filtro)) : cercanos).slice(0, 8)
    const elegido = distritos.find((d) => d.id === agregar.distrito_id)
    return (
      <div className="space-y-3">
        <button type="button" onClick={() => setAgregar(null)} className="flex items-center gap-1 text-sm font-bold text-vecinal-700"><ArrowLeft className="h-4 w-4" /> Volver a buscar</button>
        <label className="block">
          <span className="mb-1 block text-base font-bold text-stone-800">Nombre de tu residencial, colonia o barrio</span>
          <input className={cx(inputClase, 'text-lg')} maxLength={80} value={agregar.nombre} onChange={(e) => setAgregar((a) => ({ ...a, nombre: e.target.value }))} placeholder="Como lo conocen tus vecinos" />
        </label>
        <div>
          <span className="mb-1 block text-base font-bold text-stone-800">¿En qué municipio o distrito?</span>
          {elegido ? (
            <div className="flex items-center gap-2 rounded-2xl bg-vecinal-50 px-3.5 py-3 ring-1 ring-vecinal-200">
              <MapPin className="h-5 w-5 text-vecinal-700" />
              <span className="flex-1 text-base font-bold">{elegido.nombre} <span className="font-normal text-stone-600">· {elegido.departamento}</span></span>
              <button type="button" onClick={() => setAgregar((a) => ({ ...a, distrito_id: null }))} className="text-sm font-bold text-vecinal-700 underline">Cambiar</button>
            </div>
          ) : (
            <>
              <input className={inputClase} value={agregar.buscaDistrito ?? ''} onChange={(e) => setAgregar((a) => ({ ...a, buscaDistrito: e.target.value }))} placeholder={ejemplo(cercanos.slice(0, 2).map((d) => d.nombre)) ?? 'Escribí tu municipio o distrito'} />
              <div className="mt-2 flex flex-wrap gap-2">
                {opciones.map((d) => (
                  <button key={d.id} type="button" onClick={() => setAgregar((a) => ({ ...a, distrito_id: d.id }))}
                    className="rounded-full bg-white px-3.5 py-2 text-sm font-bold text-stone-800 ring-1 ring-stone-300">{d.nombre} <span className="font-normal text-stone-500">· {d.departamento}</span></button>
                ))}
              </div>
            </>
          )}
        </div>
        <Boton tamano="lg" className="w-full" disabled={agregar.nombre.trim().length < 3 || !agregar.distrito_id} cargando={eligiendo} onClick={guardarNueva}>Usar este vecindario</Boton>
      </div>
    )
  }

  if (distrito) {
    return (
      <div className="space-y-2.5">
        <button type="button" onClick={() => setDistrito(null)} className="flex items-center gap-1 text-sm font-bold text-vecinal-700"><ArrowLeft className="h-4 w-4" /> Volver</button>
        <p className="text-lg font-black">Vecindarios de {distrito.nombre}</p>
        {!distrito.colonias ? <p className="flex items-center gap-2 py-4 text-stone-500"><Loader2 className="h-5 w-5 animate-spin" /> Buscando…</p> : (
          <>
            {distrito.colonias.map((c) => <FilaColonia key={c.id} c={c} onClick={() => elegir(c)} />)}
            <button type="button" onClick={() => setAgregar({ nombre: '', distrito_id: distrito.id })} className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-stone-300 text-base font-bold text-stone-700"><Plus className="h-5 w-5" /> No aparece mi vecindario</button>
          </>
        )}
      </div>
    )
  }

  // Solo los que quedan cerca de esta persona; sin ubicación no se sugieren
  const conRed = explorar ? colonias.filter((c) => c.servicio !== false).slice(0, 8) : ref?.lat == null ? [] : colonias
    .filter((c) => c.servicio !== false && c.lat != null)
    .map((c) => ({ c, m: metrosEntre(ref, { lat: Number(c.lat), lng: Number(c.lng) }) }))
    .filter((x) => x.m <= RADIO_RED_CERCA).sort((a, b) => a.m - b.m).slice(0, 6).map((x) => x.c)
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2.5 rounded-2xl border-2 border-stone-300 bg-white px-3.5 focus-within:border-vecinal-600">
        {buscando ? <Loader2 className="h-5 w-5 shrink-0 animate-spin text-stone-400" /> : <Search className="h-5 w-5 shrink-0 text-stone-500" />}
        <input value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus={autoFocus} aria-label="Buscar vecindario" enterKeyHint="search"
          placeholder={ejemplo(ejemplos) ?? placeholder} className="h-14 min-w-0 flex-1 border-0 bg-transparent text-lg text-stone-900 outline-none placeholder:text-stone-400" />
      </label>

      {resultados && (
        <div className="space-y-2">
          {resultados.map((c) => <FilaColonia key={c.id} c={c} onClick={() => elegir(c)} />)}
          {resultados.length === 0 && !buscando && <p className="px-1 text-base text-stone-600">No encontramos “{texto.trim()}”.</p>}
          <button type="button" onClick={() => setAgregar({ nombre: texto.trim(), distrito_id: null })} disabled={eligiendo}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-stone-300 text-base font-bold text-stone-700"><Plus className="h-5 w-5" /> No aparece mi vecindario</button>
        </div>
      )}

      {!resultados && conSugerencias && cercanos.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-bold text-stone-600">{explorar ? 'Municipios cerca de vos' : '¿Vivís por aquí? Tocá tu municipio'}</p>
          <div className="flex flex-wrap gap-2">
            {cercanos.map((d) => (
              <button key={d.id} type="button" onClick={() => abrirDistrito(d)} className="min-h-[44px] rounded-full bg-white px-4 text-base font-bold text-stone-800 ring-1 ring-stone-300 active:bg-vecinal-50">{d.nombre}</button>
            ))}
          </div>
        </div>
      )}

      {!resultados && conSugerencias && conRed.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-bold text-stone-600">{explorar ? 'Vecindarios que ya tienen negocios en Red Vecinal' : 'Cerca de vos, ya con negocios en Red Vecinal'}</p>
          <div className="grid grid-cols-2 gap-2">
            {conRed.map((c) => (
              <button key={c.id} type="button" onClick={() => elegir({ ...c, distrito: c.distrito?.nombre })} disabled={eligiendo}
                className="flex min-h-[60px] items-center rounded-2xl border-2 border-stone-200 bg-white px-3 py-2 text-left text-base font-extrabold leading-tight text-stone-800 active:border-vecinal-600">{c.corto ?? c.nombre}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
