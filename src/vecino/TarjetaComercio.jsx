/**
 * Tarjeta de comercio con estado en vivo, ETA honesta (retiro y domicilio),
 * insignias de envío gratis y productos con stock real.
 */
import { useMemo, useState } from 'react'
import { Plus, ChevronDown, ChevronUp, Clock, Bike, Footprints, AlertTriangle, Gift, Package, Sparkles } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { usd } from '../lib/formato.js'
import { etaRecoger, etaDomicilio, insigniaEnvioGratis, NIVEL_FILA, SUBCATEGORIAS } from '../lib/negocio.js'
import { EstadoTienda, EtiquetaProximidad, cx } from '../components/ui.jsx'
import { BotonFiado } from './Fiado.jsx'
import { QueNecesitas } from './Pedir.jsx'
import { ordenarParaAhora } from '../lib/entender.js'

export function InsigniaGratis({ texto }) {
  if (!texto) return null
  return <span className="inline-flex items-center gap-1 rounded-full bg-fuchsia-50 px-2 py-0.5 text-[11px] font-bold text-fuchsia-800 ring-1 ring-inset ring-fuchsia-200"><Gift className="h-3 w-3" />{texto}</span>
}

export function LineaEta({ comercio, anillo }) {
  const cerrado = comercio.estado_tienda === 'cerrado' || comercio.estado_tienda === 'agotado'
  if (cerrado) return null
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
      {comercio.acepta_retiro && (
        <div className="flex items-center gap-1.5 rounded-xl bg-stone-50 px-2.5 py-1.5 ring-1 ring-stone-200">
          <Footprints className="h-4 w-4 text-vecinal-700" /><span>Listo en <b>~{etaRecoger(comercio)} min</b></span>
        </div>
      )}
      {comercio.acepta_domicilio && (
        <div className="flex items-center gap-1.5 rounded-xl bg-stone-50 px-2.5 py-1.5 ring-1 ring-stone-200">
          <Bike className="h-4 w-4 text-vecinal-700" /><span>En tu casa <b>~{etaDomicilio(comercio, anillo)} min</b></span>
        </div>
      )}
    </div>
  )
}

export function AvisoFila({ comercio }) {
  const aviso = NIVEL_FILA[comercio.nivel_fila]?.aviso
  if (!aviso || comercio.estado_tienda === 'cerrado') return null
  return (
    <p className="mt-2 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 ring-1 ring-amber-200">
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
      {aviso} Esperá la alerta “Listo para retirar” antes de salir de tu casa.
    </p>
  )
}

const MOTIVO = { tuyo: 'Siempre lo pedís', ahora: 'Se pide a esta hora' }

export function FilaProducto({ p, onAgregar, bloqueado, motivo }) {
  const agotado = p.stock === 0
  return (
    <li className="flex items-center gap-3 py-2">
      {p.imagen_url ? <img src={p.imagen_url} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-xl object-cover ring-1 ring-stone-200" />
        : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-stone-100"><Package className="h-5 w-5 text-stone-300" /></span>}
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-tight text-stone-800">{p.nombre}</p>
        <div className="mt-0.5 flex flex-wrap gap-1">
          {motivo && <span className="rounded bg-sky-50 px-1 text-[10px] font-bold text-sky-700">{MOTIVO[motivo]}</span>}
          {p.es_combo && <span className="rounded bg-maiz-100 px-1 text-[10px] font-bold text-maiz-700">COMBO</span>}
          {p.incluye_envio_gratis && <span className="rounded bg-fuchsia-50 px-1 text-[10px] font-bold text-fuchsia-700">ENVÍO GRATIS</span>}
          {p.stock != null && p.stock > 0 && p.stock <= 5 && <span className="text-[10px] font-semibold text-comal-600">Quedan {p.stock}</span>}
          {agotado && <span className="text-[10px] font-semibold text-stone-500">Agotado</span>}
        </div>
      </div>
      <span className="text-sm font-bold text-stone-900">{usd(p.precio)}</span>
      <button type="button" disabled={bloqueado || agotado} onClick={() => onAgregar(p)}
        className="flex h-10 w-10 items-center justify-center rounded-full bg-vecinal-700 text-white shadow-sm transition active:scale-90 disabled:bg-stone-300" aria-label={`Agregar ${p.nombre}`}>
        <Plus className="h-5 w-5" />
      </button>
    </li>
  )
}

const VISIBLES = 5

export default function TarjetaComercio({ comercio, productos, onAgregar, ranking, cercanas }) {
  const { anillo } = useApp()
  const [expandido, setExpandido] = useState(false)
  // Primero lo que este vecino pide siempre y lo que más se pide a esta hora
  const ordenada = useMemo(() => ordenarParaAhora(productos.filter((p) => p.tipo === 'producto'), ranking ?? {}), [productos, ranking])
  const lista = ordenada.map((x) => x.p)
  const visibles = expandido ? ordenada : ordenada.slice(0, VISIBLES)
  const a = comercio.anillo ?? anillo(comercio.colonia_id)
  const cerrado = comercio.estado_tienda === 'cerrado'
  // Cerrado/agotado: se puede seguir pidiendo, pero programado (el servidor lo valida)
  const bloqueado = false

  return (
    <article className={cx('overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-stone-200/70', cerrado && 'opacity-90')}>
      <div className={cx('h-1.5', comercio.estado_tienda === 'tanda' ? 'bg-gradient-to-r from-comal-500 via-maiz-400 to-comal-500' : comercio.estado_tienda === 'preventa' ? 'bg-maiz-300' : 'bg-transparent')} />
      <div className="p-4">
        <div className="flex gap-3">
          {comercio.logo_url ? <img src={comercio.logo_url} alt="" className="h-12 w-12 shrink-0 rounded-2xl object-cover ring-1 ring-stone-200" />
            : <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-maiz-50 text-2xl ring-1 ring-maiz-100">{SUBCATEGORIAS[comercio.subcategoria]?.emoji}</div>}
          <div className="min-w-0 flex-1">
            <h3 className="font-bold leading-tight text-stone-900">{comercio.nombre}</h3>
            <p className="text-xs text-stone-500">{SUBCATEGORIAS[comercio.subcategoria]?.nombre} · {comercio.pasaje}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <EstadoTienda comercio={comercio} />
              <EtiquetaProximidad anillo={a} coloniaId={comercio.colonia_id} />
              <InsigniaGratis texto={insigniaEnvioGratis(comercio, productos)} />
            </div>
          </div>
        </div>
        {comercio.descripcion && <p className="mt-2 text-sm text-stone-600">{comercio.descripcion}</p>}
        {comercio.horario && <p className="mt-1 flex items-center gap-1 text-xs text-stone-500"><Clock className="h-3 w-3" /> {comercio.horario}</p>}
        <LineaEta comercio={comercio} anillo={a} />
        <AvisoFila comercio={comercio} />
        <BotonFiado comercio={comercio} />
        {(cerrado || comercio.estado_tienda === 'agotado') && (
          <p className="mt-2 rounded-xl bg-stone-100 px-3 py-2 text-xs font-medium text-stone-600">
            {cerrado ? 'Cerrado ahora.' : 'Se acabó la tanda.'} Podés dejar tu pedido programado para más tarde.
          </p>
        )}
        {lista.length === 0 ? <p className="mt-3 text-sm text-stone-500">Este comercio aún no publica productos.</p> : (
          <>
            {lista.length > 2 && <QueNecesitas comercio={comercio} productos={productos} cercanas={cercanas} />}
            {lista.length > VISIBLES && !expandido && <p className="mt-3 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-stone-500"><Sparkles className="h-3.5 w-3.5 text-maiz-500" /> Lo más pedido ahora</p>}
            <ul className="mt-1 divide-y divide-stone-100">
              {visibles.map(({ p, motivo }) => <FilaProducto key={p.id} p={p} motivo={motivo} bloqueado={bloqueado} onAgregar={(x) => onAgregar(comercio, x)} />)}
            </ul>
          </>
        )}
        {lista.length > VISIBLES && (
          <button type="button" onClick={() => setExpandido(!expandido)} className="mt-1 flex w-full items-center justify-center gap-1 py-2 text-xs font-semibold text-vecinal-700">
            {expandido ? <>Ver menos <ChevronUp className="h-3.5 w-3.5" /></> : <>Ver los {lista.length} productos <ChevronDown className="h-3.5 w-3.5" /></>}
          </button>
        )}
      </div>
    </article>
  )
}
