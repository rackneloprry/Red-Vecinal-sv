/**
 * Pestaña 1: Comida y Diario.
 */
import { useMemo, useState } from 'react'
import { Flame, UtensilsCrossed, Gift } from 'lucide-react'
import { useProximidad } from './useProximidad.js'
import { AvisoRespaldo, useAgregarConConfirmacion } from './VecinoApp.jsx'
import TarjetaComercio from './TarjetaComercio.jsx'
import AvisosColonia from './AvisosColonia.jsx'
import RecomendarNegocio from './RecomendarNegocio.jsx'
import { MisPreguntas, PreguntarHoja, useTiendasCercanas, ProductosEncontrados } from './Pedir.jsx'
import { buscarEn } from '../lib/entender.js'
import { Chips, Vacio, Interruptor } from '../components/ui.jsx'
import { SUBCATEGORIAS, insigniaEnvioGratis } from '../lib/negocio.js'

const SUBS = [{ id: 'todos', nombre: 'Todo' }, ...['tortillas', 'pan_tarde', 'tienditas', 'pupuserias', 'comida_preparada'].map((id) => ({ id, nombre: SUBCATEGORIAS[id].nombre, emoji: SUBCATEGORIAS[id].emoji }))]
const PRIORIDAD = { tanda: 0, preventa: 1, abierto: 2, agotado: 3, cerrado: 4 }

export default function ComidaTab({ catalogo, busqueda, ranking, abrirCarrito }) {
  const [sub, setSub] = useState('todos')
  const [soloGratis, setSoloGratis] = useState(false)
  const [preguntar, setPreguntar] = useState(null)
  const cercanas = useTiendasCercanas(catalogo)
  const { intentar, modal } = useAgregarConConfirmacion()

  const base = useMemo(() => catalogo.comercios.filter((c) =>
    c.categoria === 'comida' && (sub === 'todos' || c.subcategoria === sub) &&
    (!soloGratis || insigniaEnvioGratis(c, catalogo.porComercio[c.id] ?? []))), [catalogo, sub, soloGratis])

  const { items, respaldo } = useProximidad(base, {
    busqueda,
    textoDe: (c) => [c.nombre, c.descripcion, ...(catalogo.porComercio[c.id] ?? []).map((p) => p.nombre)].join(' '),
    // También encuentra la tienda si tiene el producto aunque esté mal escrito ("guevos", "arros")
    coincide: (c, b) => buscarEn(b, catalogo.porComercio[c.id] ?? [], 0.8).length > 0,
  })
  const ordenados = [...items].sort((a, b) => (PRIORIDAD[a.estado_tienda] ?? 9) - (PRIORIDAD[b.estado_tienda] ?? 9))
  const tandas = ordenados.filter((c) => c.estado_tienda === 'tanda')

  return (
    <section className="space-y-3">
      <div>
        <h1 className="text-xl font-extrabold text-stone-900">Comida y Diario</h1>
        <p className="text-sm text-stone-500">Con el tiempo de espera real de cada negocio.</p>
      </div>
      <MisPreguntas catalogo={catalogo} abrirCarrito={abrirCarrito} />
      {busqueda.trim().length >= 2 && <ProductosEncontrados busqueda={busqueda} catalogo={catalogo} tiendas={cercanas} onAgregar={intentar} onPreguntar={() => setPreguntar(`¿Tenés ${busqueda.trim()}?`)} />}
      <AvisosColonia />
      <Chips opciones={SUBS} valor={sub} onChange={setSub} />
      <Interruptor id="gratis" activo={soloGratis} onChange={setSoloGratis} etiqueta={<span className="flex items-center gap-1"><Gift className="h-4 w-4 text-fuchsia-600" /> Solo con envío gratis</span>} />
      {tandas.length > 0 && (
        <div className="flex items-center gap-2 rounded-2xl bg-gradient-to-r from-comal-500 to-maiz-500 px-4 py-3 text-white shadow-sm">
          <Flame className="h-5 w-5 animate-steam" />
          <p className="text-sm font-semibold">¡Tanda caliente ahorita en {tandas.map((t) => t.nombre).join(', ')}!</p>
        </div>
      )}
      <AvisoRespaldo visible={respaldo} que="negocios de esta categoría" />
      {ordenados.length === 0 ? (
        <Vacio icono={UtensilsCrossed} titulo="Todavía no hay negocios aquí" texto="Activá “Ver colonias vecinas” o invitá a tu tortillería favorita a registrarse en Red Vecinal." />
      ) : (
        <div className="space-y-3">{ordenados.map((c) => <TarjetaComercio key={c.id} comercio={c} productos={catalogo.porComercio[c.id] ?? []} ranking={ranking} cercanas={cercanas} onAgregar={intentar} />)}</div>
      )}
      <RecomendarNegocio />
      {preguntar && <PreguntarHoja textoInicial={preguntar} cercanas={cercanas} onCerrar={() => setPreguntar(null)} onEnviada={() => setPreguntar(null)} />}
      {modal}
    </section>
  )
}
