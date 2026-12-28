/**
 * Oficios por obra (flujo cotizacion_servicio): albañiles, fontaneros, electricistas,
 * fletes, alquiler de sillas… Muestra la agenda de días libres/ocupados, la tarifa de
 * referencia y el contacto. El vecino pide días y el oficio los aprueba (041). El precio y
 * el pago se arreglan entre ellos.
 */
import { useState } from 'react'
import { Phone, MessageCircle, CalendarDays, BadgeDollarSign } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { esAlquiler } from '../lib/negocio.js'
import { disponibilidad, textoDisponibilidad, DIAS_CORTOS, diaSemana, enlaceWhatsApp, soloDigitos } from '../lib/agendaDias.js'
import { Boton, EtiquetaProximidad, cx } from '../components/ui.jsx'
import PedirDias from '../components/PedirDias.jsx'
import { LogoNegocio, NombreRubro, BotonFavorito, EtiquetaMio, NombreNegocio } from '../components/Negocio.jsx'

// Para alquileres por días (camión, herramientas, trajes) se pregunta por el alquiler, no por "un trabajo"
const mensajeOficio = (taxonomia, c) => (esAlquiler(taxonomia, c)
  ? 'Hola, lo vi en Red Vecinal. ¿Lo tiene disponible para alquilar? ¿Qué días y a qué precio?'
  : 'Hola, lo vi en Red Vecinal. ¿Tiene disponibilidad para un trabajo?')

export function telefonoDe(c) {
  return c.telefono_contacto || c.telefono || ''
}

export function TarjetaOficio({ comercio, marcas }) {
  const { taxonomia } = useApp()
  const [pedir, setPedir] = useState(false)
  const disp = disponibilidad(comercio, marcas)
  const tel = telefonoDe(comercio)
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
      <Boton className="mt-3 w-full" onClick={() => setPedir(true)}><CalendarDays className="h-4 w-4" /> Pedir un día</Boton>
      {tel && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <a href={`tel:${soloDigitos(tel)}`} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-vecinal-800 ring-1 ring-vecinal-300"><Phone className="h-4 w-4" /> Llamar</a>
          <a href={enlaceWhatsApp(tel, mensajeOficio(taxonomia, comercio))} target="_blank" rel="noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-vecinal-800 ring-1 ring-vecinal-300"><MessageCircle className="h-4 w-4" /> WhatsApp</a>
        </div>
      )}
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
