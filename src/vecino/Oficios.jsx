/**
 * Oficios por obra (flujo cotizacion_servicio): albañiles, fontaneros, electricistas,
 * fletes, alquiler de sillas… Muestra la agenda de días libres/ocupados, la tarifa de
 * referencia y el contacto. El vecino pide días y el oficio los aprueba (041). El precio y
 * el pago se arreglan entre ellos.
 */
import { useState } from 'react'
import { CalendarDays, BadgeDollarSign } from 'lucide-react'
import { disponibilidad, textoDisponibilidad, DIAS_CORTOS, diaSemana } from '../lib/agendaDias.js'
import { Boton, EtiquetaProximidad, cx } from '../components/ui.jsx'
import PedirDias from '../components/PedirDias.jsx'
import { LogoNegocio, NombreRubro, BotonFavorito, EtiquetaMio, NombreNegocio } from '../components/Negocio.jsx'

export function TarjetaOficio({ comercio, marcas }) {
  const [pedir, setPedir] = useState(false)
  const disp = disponibilidad(comercio, marcas)
  return (
    <article className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
      <div className="flex gap-1">
      <div className="flex min-w-0 flex-1 gap-3">
        <LogoNegocio comercio={comercio} tono="ambar" />
        <div className="min-w-0 flex-1">
          <NombreNegocio comercio={comercio} />
          <p className="text-xs text-stone-500"><NombreRubro comercio={comercio} todas /></p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <EtiquetaMio comercio={comercio} />
            <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset',
              disp.hoy ? 'bg-vecinal-50 text-vecinal-800 ring-vecinal-200' : disp.proximo ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-stone-100 text-stone-600 ring-stone-200')}>
              <CalendarDays className="h-3 w-3" /> {textoDisponibilidad(disp)}
            </span>
            <EtiquetaProximidad anillo={comercio.anillo} coloniaId={comercio.colonia_id} conEnvio={false} comercio={comercio} />
          </div>
        </div>
      </div>
      <BotonFavorito comercio={comercio} />
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-stone-800"><BadgeDollarSign className="h-4 w-4 text-amber-600" /> {comercio.tarifa_referencia || 'A convenir'}</p>
      <MiniSemana dias={disp.dias.slice(0, 7)} />
      <Boton className="mt-3 w-full" onClick={() => setPedir(true)}><CalendarDays className="h-4 w-4" /> Agendar</Boton>
      {pedir && <PedirDias comercio={comercio} onCerrar={() => setPedir(false)} />}
    </article>
  )
}

function MiniSemana({ dias }) {
  return (
    <div className="mt-2 grid grid-cols-7 gap-1">
      {dias.map((d) => (
        <div key={d.fecha} className={cx('rounded-lg py-1 text-center text-[10px] font-bold leading-tight',
          d.estado === 'libre' ? 'bg-vecinal-50 text-vecinal-800' : d.estado === 'ocupado' ? 'bg-red-50 text-red-700 line-through' : 'bg-stone-100 text-stone-400')}>
          {DIAS_CORTOS[diaSemana(d.fecha)]}<br /><span className="text-xs">{Number(d.fecha.slice(8))}</span>
        </div>
      ))}
    </div>
  )
}
