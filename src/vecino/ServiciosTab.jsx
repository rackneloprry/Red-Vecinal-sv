/**
 * Pestaña 2: Barrio y Servicios. Filtros desde la taxonomía oficial.
 *   · Turnos (agenda_citas), productos y encargos: tarjeta de servicio.
 *   · Oficios por obra (cotizacion_servicio): tarjeta con agenda por días y contacto directo,
 *     primero los disponibles hoy y luego por el próximo día libre.
 */
import { useMemo, useState } from 'react'
import { Scissors, CalendarPlus, Clock, Store, Home, CalendarClock } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { useProximidad } from './useProximidad.js'
import { AvisoRespaldo, useAgregarConConfirmacion } from './VecinoApp.jsx'
import { FilaProducto, InsigniaGratis, LineaEta } from './TarjetaComercio.jsx'
import AgendarCita from './AgendarCita.jsx'
import RecomendarNegocio from './RecomendarNegocio.jsx'
import NegociosLejanos, { useNegociosLejanos } from './NegociosLejanos.jsx'
import { TarjetaAlquiler } from './Alquileres.jsx'
import { BotonFiado } from './Fiado.jsx'
import { Chips, Vacio, Boton, EtiquetaProximidad, EstadoTienda, InsigniaDemo, cx } from '../components/ui.jsx'
import { insigniaEnvioGratis, flujoDe, esInmueble } from '../lib/negocio.js'
import { LogoNegocio, NombreRubro, SinPublicar, BotonPerfil } from '../components/Negocio.jsx'
import { useFiltrosTaxonomia } from './filtros.js'
import Necesito from './Necesito.jsx'
import { TarjetaOficio } from './Oficios.jsx'
import { disponibilidad } from '../lib/agendaDias.js'
import { supabase } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd } from '../lib/formato.js'

const PESTANA = ['barrio_servicios']
const ORDEN_ANILLO = { local: 0, inter: 1 }

function TarjetaServicio({ comercio, productos, onAgregar, onAgendar }) {
  const { taxonomia } = useApp()
  const servicios = productos.filter((p) => p.tipo === 'servicio')
  const articulos = productos.filter((p) => p.tipo === 'producto')
  const esEncargo = flujoDe(taxonomia, comercio) === 'encargo'
  return (
    <article className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
      <div className="flex gap-3">
        <LogoNegocio comercio={comercio} tono="violeta" ampliable />
        <div className="min-w-0 flex-1">
          <h3 className="font-bold leading-tight text-stone-900">{comercio.nombre} <InsigniaDemo visible={comercio.es_demo} className="align-middle" /></h3>
          <p className="text-xs text-stone-500"><NombreRubro comercio={comercio} todas /></p>
          <BotonPerfil comercio={comercio} />
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <EstadoTienda comercio={comercio} />
            <EtiquetaProximidad anillo={comercio.anillo} coloniaId={comercio.colonia_id} conEnvio={articulos.length > 0} />
            <InsigniaGratis texto={articulos.length ? insigniaEnvioGratis(comercio, productos) : null} />
          </div>
        </div>
      </div>
      {comercio.descripcion && <p className="mt-2 text-sm text-stone-600">{comercio.descripcion}</p>}
      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
        <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-stone-700"><Store className="h-3 w-3" /> En local ({comercio.pasaje})</span>
        {comercio.acepta_domicilio && <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-violet-800"><Home className="h-3 w-3" /> A domicilio</span>}
        {esEncargo && <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-rose-800"><CalendarClock className="h-3 w-3" /> Por encargo: programá la fecha</span>}
      </div>
      {comercio.horario && <p className="mt-2 flex items-center gap-1 text-xs text-stone-500"><Clock className="h-3 w-3" /> {comercio.horario}</p>}

      {servicios.length === 0 && articulos.length === 0 && <SinPublicar comercio={comercio} />}
      {servicios.length > 0 && (
        <>
          <ul className="mt-3 divide-y divide-stone-100 rounded-xl ring-1 ring-stone-200">
            {servicios.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="flex-1 text-stone-800">{s.nombre}</span>
                <span className="text-xs text-stone-500">{s.duracion_min ?? 30} min</span>
                <span className="font-bold">{usd(s.precio)}</span>
              </li>
            ))}
          </ul>
          {comercio.agenda_activa ? (
            <Boton className="mt-3 w-full" onClick={() => onAgendar(comercio, servicios)}><CalendarPlus className="h-4 w-4" /> Hacer cita aquí</Boton>
          ) : <p className="mt-2 text-xs text-stone-500">Este negocio todavía no recibe citas por la app.</p>}
        </>
      )}
      {articulos.length > 0 && (
        <>
          <LineaEta comercio={comercio} anillo={comercio.anillo} />
          <ul className="mt-2 divide-y divide-stone-100">{articulos.map((p) => <FilaProducto key={p.id} p={p} onAgregar={(x) => onAgregar(comercio, x)} />)}</ul>
          <BotonFiado comercio={comercio} />
        </>
      )}
    </article>
  )
}

export default function ServiciosTab({ catalogo, busqueda, subInicial }) {
  const [sub, setSub] = useState(subInicial ?? 'todos')
  const [agenda, setAgenda] = useState(null)
  const { intentar, modal } = useAgregarConConfirmacion()
  const { taxonomia, infoNegocio } = useApp()
  const deServicios = useMemo(() => catalogo.comercios.filter((c) => c.categoria === 'servicios'), [catalogo])
  const filtros = useFiltrosTaxonomia(deServicios, PESTANA)
  const base = useMemo(() => deServicios.filter((c) => filtros.coincide(c, sub)), [deServicios, filtros, sub])
  const { items, respaldo } = useProximidad(base, {
    busqueda,
    textoDe: (c) => [c.nombre, c.descripcion, c.rubro_texto, c.tarifa_referencia, ...(catalogo.porComercio[c.id] ?? []).map((p) => p.nombre)].join(' '),
  })
  // Agenda pública (solo fecha y estado) de los oficios de la lista
  const oficios = useMemo(() => items.filter((c) => flujoDe(taxonomia, c) === 'cotizacion_servicio'), [items, taxonomia])
  const idsOficios = oficios.map((c) => c.id).sort().join()
  const marcas = useConsulta(async () => {
    if (!idsOficios) return []
    const { data } = await supabase.rpc('agenda_publica', { p_comercios: idsOficios.split(','), p_dias: 30 })
    return data ?? []
  }, [idsOficios])
  const ordenados = useMemo(() => {
    const espera = (c) => (flujoDe(taxonomia, c) === 'cotizacion_servicio' ? disponibilidad(c, marcas.data ?? []).enDias ?? 99 : 0)
    const mio = (c) => { const i = infoNegocio(c); return i.favorito ? 0 : i.veces > 0 ? 1 : 2 }
    return [...items].sort((a, b) => mio(a) - mio(b) || (ORDEN_ANILLO[a.anillo] ?? 2) - (ORDEN_ANILLO[b.anillo] ?? 2) || espera(a) - espera(b)
      || (infoNegocio(a).metros ?? 1e9) - (infoNegocio(b).metros ?? 1e9))
  }, [items, marcas.data, taxonomia, infoNegocio])

  const lejanos = useNegociosLejanos(busqueda, catalogo, ordenados, 'servicios')
  return (
    <section className={cx('space-y-3')}>
      <p className="text-base text-stone-600">{subInicial === 'cat:alquileres'
        ? 'Casas, cuartos, locales y cocheras; camiones, herramientas y trajes por día. Preguntá directo a quien alquila.'
        : 'Hacé cita o mirá qué día tiene libre el albañil, el fontanero o el del flete, y llamalo directo.'}</p>
      {subInicial !== 'cat:alquileres' && <Necesito />}
      <Chips opciones={subInicial?.startsWith('cat:') ? filtros.deCategoria(subInicial.slice(4)) : filtros.opciones} valor={sub} onChange={setSub} />
      <AvisoRespaldo visible={respaldo} que="emprendedores de esta categoría" />
      {ordenados.length === 0 && lejanos.length > 0 ? null : ordenados.length === 0 ? <Vacio icono={Scissors} titulo="Todavía no hay emprendedores aquí" texto="Activá “Ver vecindarios cercanos” para ver más." />
        : <div className="space-y-3">{ordenados.map((c) => (esInmueble(c)
          ? <TarjetaAlquiler key={c.id} comercio={c} productos={catalogo.porComercio[c.id] ?? []} />
          : flujoDe(taxonomia, c) === 'cotizacion_servicio'
          ? <TarjetaOficio key={c.id} comercio={c} marcas={marcas.data ?? []} />
          : <TarjetaServicio key={c.id} comercio={c} productos={catalogo.porComercio[c.id] ?? []} onAgregar={intentar} onAgendar={(com, s) => setAgenda({ com, s })} />))}</div>}
      {busqueda.trim().length >= 3 && <NegociosLejanos lejanos={lejanos} />}
      <RecomendarNegocio />
      {agenda && <AgendarCita comercio={agenda.com} servicios={agenda.s} onCerrar={() => setAgenda(null)} />}
      {modal}
    </section>
  )
}
