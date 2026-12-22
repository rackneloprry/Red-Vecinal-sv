/**
 * Publicar en Venta de Garaje en 3 pasos (requiere cuenta iniciada).
 * Fotos comprimidas en el navegador antes de subirlas.
 */
import { useState } from 'react'
import { ChevronLeft, ChevronRight, Send, DollarSign, Repeat, ShieldCheck } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { CATEGORIAS_GARAJE } from '../lib/negocio.js'
import { usd } from '../lib/formato.js'
import { Hoja, Boton, Campo, inputClase, SubirFoto, ErrorCaja, cx } from '../components/ui.jsx'
import AvisoBorrador from '../components/AvisoBorrador.jsx'
import { useBorrador, useEstadoBorrador } from '../hooks/useBorrador.js'

const ESTADOS = ['Como nuevo', 'Buen estado', 'Usado', 'Funciona bien', 'Para reparar']

export default function PublicarGaraje({ onCerrar, onPublicado }) {
  const { sesion, perfil, ubicacion: casa, zona, coloniaPorId, avisar } = useApp()
  const ubicacion = casa ?? zona
  const [paso, setPaso] = useState(1)
  const borrador = useEstadoBorrador('garaje') // si se sale sin querer, lo llenado no se pierde
  const [f, setF] = useBorrador('garaje', 'f', { titulo: '', categoria: 'hogar', estado_articulo: 'Buen estado', descripcion: '', modo: 'precio', precio: '', acepta_cambio: false, alias: perfil?.nombre ?? ubicacion?.nombre ?? '' })
  const [fotos, setFotos] = useBorrador('garaje', 'fotos', [])
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? (v.target.type === 'checkbox' ? v.target.checked : v.target.value) : v }))

  const conPrecio = f.modo === 'precio'
  const precio = Number(String(f.precio).replace(',', '.'))
  const valido = { 1: f.titulo.trim().length >= 3, 2: !conPrecio || (precio > 0 && precio < 100000), 3: f.alias.trim().length >= 2 }

  const publicar = async () => {
    setGuardando(true)
    setError(null)
    try {
      const art = await q(supabase.from('venta_garaje').insert({
        vendedor_id: sesion.user.id, vendedor_alias: f.alias.trim(), titulo: f.titulo.trim(), descripcion: f.descripcion.trim() || null,
        categoria: f.categoria, estado_articulo: f.estado_articulo, precio: conPrecio ? +precio.toFixed(2) : null,
        acepta_cambio: !conPrecio || f.acepta_cambio, colonia_id: ubicacion.colonia_id, fotos,
      }).select().single())
      avisar('¡Publicado en tu vecindario!')
      onPublicado?.(art)
      borrador.borrar()
      onCerrar()
    } catch (e) {
      setError(e.message)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Publicar en Venta de Garaje"
      pie={<div className="flex gap-2">
        {paso > 1 && <Boton variante="contorno" onClick={() => setPaso(paso - 1)}><ChevronLeft className="h-4 w-4" /> Atrás</Boton>}
        {paso < 3 ? <Boton className="flex-1" disabled={!valido[paso]} onClick={() => setPaso(paso + 1)}>Siguiente <ChevronRight className="h-4 w-4" /></Boton>
          : <Boton className="flex-1" disabled={!valido[3]} cargando={guardando} onClick={publicar}><Send className="h-4 w-4" /> Publicar</Boton>}
      </div>}>
      <ol className="mb-5 flex gap-1.5">
        {['Fotos y artículo', 'Precio o cambio', 'Revisar'].map((n, i) => (
          <li key={n} className="flex-1">
            <div className={cx('h-1.5 rounded-full', i + 1 <= paso ? 'bg-vecinal-600' : 'bg-stone-200')} />
            <span className={cx('mt-1 block text-[11px] font-semibold', i + 1 === paso ? 'text-vecinal-700' : 'text-stone-400')}>{i + 1}. {n}</span>
          </li>
        ))}
      </ol>
      {paso === 1 && (
        <div className="space-y-4">
        <AvisoBorrador estado={borrador} />
          <div>
            <span className="mb-1 block text-sm font-semibold text-stone-700">Fotos (hasta 4)</span>
            <div className="flex flex-wrap gap-2">
              {fotos.map((url, i) => <SubirFoto key={url} compacto valor={url} carpeta="garaje" onChange={(v) => setFotos((xs) => (v ? xs.map((x, j) => (j === i ? v : x)) : xs.filter((_, j) => j !== i)))} />)}
              {fotos.length < 4 && <SubirFoto compacto valor={null} carpeta="garaje" etiqueta="Foto" onChange={(v) => v && setFotos((xs) => [...xs, v])} />}
            </div>
            <p className="mt-1 text-xs text-stone-500">Se comprimen automáticamente para gastar menos datos.</p>
          </div>
          <Campo etiqueta="¿Qué vendés?"><input className={inputClase} placeholder="Ej. Ropero de madera de 2 puertas" value={f.titulo} onChange={set('titulo')} maxLength={80} /></Campo>
          <div className="grid grid-cols-3 gap-2">
            {CATEGORIAS_GARAJE.map((c) => (
              <button key={c.id} type="button" onClick={() => set('categoria')(c.id)}
                className={cx('rounded-xl border-2 px-2 py-2 text-xs font-semibold', f.categoria === c.id ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 text-stone-600')}>
                <span className="block text-lg">{c.emoji}</span>{c.nombre}
              </button>
            ))}
          </div>
          <Campo etiqueta="Estado"><select className={inputClase} value={f.estado_articulo} onChange={set('estado_articulo')}>{ESTADOS.map((e) => <option key={e}>{e}</option>)}</select></Campo>
        </div>
      )}
      {paso === 2 && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {[{ id: 'precio', nombre: 'Precio en $', icono: DollarSign }, { id: 'cambio', nombre: 'Solo cambio', icono: Repeat }].map((m) => (
              <button key={m.id} type="button" onClick={() => set('modo')(m.id)}
                className={cx('flex flex-col items-center gap-1 rounded-2xl border-2 p-3 text-sm font-semibold', f.modo === m.id ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 text-stone-600')}>
                <m.icono className="h-5 w-5" />{m.nombre}
              </button>
            ))}
          </div>
          {conPrecio && (
            <>
              <Campo etiqueta="Precio (USD)"><input className={inputClase} inputMode="decimal" placeholder="0.00" value={f.precio} onChange={set('precio')} /></Campo>
              <label className="flex items-center gap-2 text-sm text-stone-700"><input type="checkbox" className="h-5 w-5 accent-vecinal-600" checked={f.acepta_cambio} onChange={set('acepta_cambio')} /> También acepto cambio</label>
            </>
          )}
          <Campo etiqueta="Descripción (opcional)" ayuda={conPrecio ? 'Medidas, detalles, dónde lo entregás.' : 'Contá qué te gustaría recibir a cambio.'}>
            <textarea className={cx(inputClase, 'min-h-[90px]')} value={f.descripcion} onChange={set('descripcion')} maxLength={500} />
          </Campo>
        </div>
      )}
      {paso === 3 && (
        <div className="space-y-4">
          <Campo etiqueta="¿Cómo te mostramos?" ayuda="Tu nombre o algo como “Vecina del Pasaje 4”."><input className={inputClase} value={f.alias} onChange={set('alias')} maxLength={40} /></Campo>
          <div className="overflow-hidden rounded-2xl ring-1 ring-stone-200">
            {fotos[0] && <img src={fotos[0]} alt="" className="aspect-[4/3] w-full object-cover" />}
            <div className="p-3">
              <p className="font-bold text-stone-900">{f.titulo}</p>
              <p className="text-sm text-stone-700">{conPrecio && precio > 0 ? usd(precio) : ''}{conPrecio && f.acepta_cambio ? ' · ' : ''}{!conPrecio || f.acepta_cambio ? 'Acepto cambio' : ''}</p>
              <p className="mt-1 flex items-center gap-1 text-xs text-stone-500"><ShieldCheck className="h-3.5 w-3.5 text-vecinal-600" />{f.alias || 'Vecino/a'} · {coloniaPorId[ubicacion.colonia_id]?.nombre} (sin dirección exacta)</p>
            </div>
          </div>
          <p className="text-xs text-stone-500">Los interesados te escriben por el chat de Red Vecinal. Tu teléfono y dirección no se muestran.</p>
          <ErrorCaja error={error} />
        </div>
      )}
    </Hoja>
  )
}
