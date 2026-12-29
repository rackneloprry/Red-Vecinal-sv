/**
 * Pestaña 1: Comida y Diario.
 */
import { useMemo, useState } from 'react'
import { UtensilsCrossed, Gift } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { useProximidad } from './useProximidad.js'
import { AvisoRespaldo, useAgregarConConfirmacion } from './VecinoApp.jsx'
import TarjetaComercio from './TarjetaComercio.jsx'
import AvisosColonia from './AvisosColonia.jsx'
import NegociosLejanos, { useNegociosLejanos } from './NegociosLejanos.jsx'
import RecomendarNegocio from './RecomendarNegocio.jsx'
import { comoPregunta } from '../lib/compras.js'
import { PreguntarHoja, useTiendasCercanas, ProductosEncontrados } from './Pedir.jsx'
import { buscarEn } from '../lib/entender.js'
import { Chips, Vacio, Interruptor } from '../components/ui.jsx'
import { insigniaEnvioGratis } from '../lib/negocio.js'
import { useFiltrosTaxonomia } from './filtros.js'

const PESTANA = ['comida_diario']

export default function ComidaTab({ catalogo, busqueda, ranking, subInicial }) {
  const { compararNegocios } = useApp()
  const [sub, setSub] = useState(subInicial ?? 'todos')
  const [soloGratis, setSoloGratis] = useState(false)
  const [preguntar, setPreguntar] = useState(null)
  const cercanas = useTiendasCercanas(catalogo)
  const { intentar, modal } = useAgregarConConfirmacion()

  const deComida = useMemo(() => catalogo.comercios.filter((c) => c.categoria === 'comida'), [catalogo])
  const filtros = useFiltrosTaxonomia(deComida, PESTANA)
  const base = useMemo(() => deComida.filter((c) => filtros.coincide(c, sub) &&
    (!soloGratis || insigniaEnvioGratis(c, catalogo.porComercio[c.id] ?? []))), [deComida, filtros, sub, soloGratis, catalogo])

  const { items, respaldo } = useProximidad(base, {
    busqueda,
    textoDe: (c) => [c.nombre, c.descripcion, c.rubro_texto, ...(catalogo.porComercio[c.id] ?? []).map((p) => p.nombre)].join(' '),
    // También encuentra la tienda si tiene el producto aunque esté mal escrito ("guevos", "arros")
    coincide: (c, b) => buscarEn(b, catalogo.porComercio[c.id] ?? [], 0.8).length > 0,
  })
  // Favoritos y donde ya compró primero; luego zona, estado y cercanía real
  const ordenados = [...items].sort((a, b) => compararNegocios(a, b))
  const lejanos = useNegociosLejanos(busqueda, catalogo, ordenados, 'comida')

  return (
    <section className="space-y-3">
      {busqueda.trim().length >= 2 && <ProductosEncontrados busqueda={busqueda} catalogo={catalogo} tiendas={cercanas} onAgregar={intentar} onPreguntar={() => setPreguntar(comoPregunta(busqueda))} />}
      <Chips opciones={filtros.opciones} valor={sub} onChange={setSub} />
      <Interruptor id="gratis" activo={soloGratis} onChange={setSoloGratis} etiqueta={<span className="flex items-center gap-1"><Gift className="h-4 w-4 text-fuchsia-600" /> Solo con envío gratis</span>} />
      <AvisoRespaldo visible={respaldo} que="negocios de esta categoría" />
      {ordenados.length === 0 && lejanos.length > 0 ? null : ordenados.length === 0 ? (
        <Vacio icono={UtensilsCrossed} titulo="Todavía no hay negocios aquí" texto="Activá “Ver vecindarios cercanos” o invitá a tu tortillería favorita a registrarse en Red Vecinal." />
      ) : (
        <div className="space-y-3">{ordenados.map((c) => <TarjetaComercio key={c.id} comercio={c} productos={catalogo.porComercio[c.id] ?? []} ranking={ranking} cercanas={cercanas} onAgregar={intentar} />)}</div>
      )}
      {busqueda.trim().length >= 3 && <NegociosLejanos lejanos={lejanos} />}
      <AvisosColonia />
      <RecomendarNegocio />
      {preguntar && <PreguntarHoja textoInicial={preguntar} cercanas={cercanas} catalogo={catalogo} onCerrar={() => setPreguntar(null)} onEnviada={() => setPreguntar(null)} />}
      {modal}
    </section>
  )
}
