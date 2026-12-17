/**
 * Pestaña 2: Barrio y Servicios (ropa, barbería, uñas, costura, pasteles).
 */
import { useMemo, useState } from 'react'
import { Scissors, CalendarPlus, Clock, Store, Home, CalendarClock } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { useProximidad } from './useProximidad.js'
import { AvisoRespaldo, useAgregarConConfirmacion } from './VecinoApp.jsx'
import { FilaProducto, InsigniaGratis, LineaEta } from './TarjetaComercio.jsx'
import AgendarCita from './AgendarCita.jsx'
import RecomendarNegocio from './RecomendarNegocio.jsx'
import { BotonFiado } from './Fiado.jsx'
import { Chips, Vacio, Boton, EtiquetaProximidad, EstadoTienda, cx } from '../components/ui.jsx'
import { SUBCATEGORIAS, insigniaEnvioGratis } from '../lib/negocio.js'
import { usd } from '../lib/formato.js'

const SUBS = [{ id: 'todos', nombre: 'Todo' }, ...['ropa', 'barberia', 'unas', 'costura', 'pasteles'].map((id) => ({ id, nombre: SUBCATEGORIAS[id].nombre, emoji: SUBCATEGORIAS[id].emoji }))]

function TarjetaServicio({ comercio, productos, onAgregar, onAgendar }) {
  const servicios = productos.filter((p) => p.tipo === 'servicio')
  const articulos = productos.filter((p) => p.tipo === 'producto')
  const esEncargo = comercio.subcategoria === 'pasteles'
  return (
    <article className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
      <div className="flex gap-3">
        {comercio.logo_url ? <img src={comercio.logo_url} alt="" className="h-12 w-12 shrink-0 rounded-2xl object-cover" />
          : <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-violet-50 text-2xl ring-1 ring-violet-100">{SUBCATEGORIAS[comercio.subcategoria]?.emoji}</div>}
        <div className="min-w-0 flex-1">
          <h3 className="font-bold leading-tight text-stone-900">{comercio.nombre}</h3>
          <p className="text-xs text-stone-500">{SUBCATEGORIAS[comercio.subcategoria]?.nombre}</p>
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
            <Boton className="mt-3 w-full" onClick={() => onAgendar(comercio, servicios)}><CalendarPlus className="h-4 w-4" /> Reservar mi turno aquí</Boton>
          ) : <p className="mt-2 text-xs text-stone-500">Este negocio todavía no recibe reservas de turno por la app.</p>}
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

export default function ServiciosTab({ catalogo, busqueda }) {
  const [sub, setSub] = useState('todos')
  const [agenda, setAgenda] = useState(null)
  const { intentar, modal } = useAgregarConConfirmacion()
  const { ubicacion } = useApp()
  const base = useMemo(() => catalogo.comercios.filter((c) => c.categoria === 'servicios' && (sub === 'todos' || c.subcategoria === sub)), [catalogo, sub])
  const { items, respaldo } = useProximidad(base, {
    busqueda,
    textoDe: (c) => [c.nombre, c.descripcion, ...(catalogo.porComercio[c.id] ?? []).map((p) => p.nombre)].join(' '),
  })
  return (
    <section className={cx('space-y-3')}>
      <div>
        <h1 className="text-xl font-extrabold text-stone-900">Barrio y Servicios</h1>
        <p className="text-sm text-stone-500">Reservá turno en barberías, salones de uñas, costureras y otros negocios del barrio, sin llamadas.</p>
      </div>
      <Chips opciones={SUBS} valor={sub} onChange={setSub} />
      <AvisoRespaldo visible={respaldo} que="emprendedores de esta categoría" />
      {items.length === 0 ? <Vacio icono={Scissors} titulo="Todavía no hay emprendedores aquí" texto="Activá “Ver colonias vecinas” para ver más." />
        : <div className="space-y-3">{items.map((c) => <TarjetaServicio key={c.id} comercio={c} productos={catalogo.porComercio[c.id] ?? []} onAgregar={intentar} onAgendar={(com, s) => setAgenda({ com, s })} />)}</div>}
      <RecomendarNegocio />
      {agenda && ubicacion && <AgendarCita comercio={agenda.com} servicios={agenda.s} onCerrar={() => setAgenda(null)} />}
      {modal}
    </section>
  )
}
