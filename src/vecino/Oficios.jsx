/**
 * Oficios por obra (flujo cotizacion_servicio): albañiles, fontaneros, electricistas,
 * fletes, alquiler de sillas… Muestra la agenda de días libres/ocupados, la tarifa de
 * referencia y el contacto. El vecino pide días y el oficio los aprueba (041). El precio y
 * el pago se arreglan entre ellos.
 */
import { useState } from 'react'
import { Phone, MessageCircle, CalendarDays, BadgeDollarSign, Clock } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { esAlquiler } from '../lib/negocio.js'
import { disponibilidad, textoDisponibilidad, DIAS_CORTOS, diaSemana, enlaceWhatsApp, soloDigitos } from '../lib/agendaDias.js'
import { Boton, Hoja, EtiquetaProximidad, InsigniaDemo, cx } from '../components/ui.jsx'
import PedirDias from '../components/PedirDias.jsx'
import { LogoNegocio, NombreRubro, BotonFavorito, EtiquetaMio, BotonPerfil } from '../components/Negocio.jsx'

// Para alquileres por días (camión, herramientas, trajes) se pregunta por el alquiler, no por "un trabajo"
const mensajeOficio = (taxonomia, c) => (esAlquiler(taxonomia, c)
  ? 'Hola, lo vi en Red Vecinal. ¿Lo tiene disponible para alquilar? ¿Qué días y a qué precio?'
  : 'Hola, lo vi en Red Vecinal. ¿Tiene disponibilidad para un trabajo?')

export function telefonoDe(c) {
  return c.telefono_contacto || c.telefono || ''
}

export function TarjetaOficio({ comercio, marcas }) {
  const { taxonomia } = useApp()
  const [abierto, setAbierto] = useState(false)
  const [pedir, setPedir] = useState(false)
  const disp = disponibilidad(comercio, marcas)
  const tel = telefonoDe(comercio)
  return (
    <article className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
      <div className="flex gap-1">
      <button type="button" onClick={() => setAbierto(true)} className="flex min-w-0 flex-1 gap-3 text-left">
        <LogoNegocio comercio={comercio} tono="ambar" />
        <div className="min-w-0 flex-1">
          <h3 className="font-bold leading-tight text-stone-900">{comercio.nombre} <InsigniaDemo visible={comercio.es_demo} className="align-middle" /></h3>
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
      </button>
      <BotonFavorito comercio={comercio} />
      </div>
      <BotonPerfil comercio={comercio} />
      <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-stone-800"><BadgeDollarSign className="h-4 w-4 text-amber-600" /> {comercio.tarifa_referencia || 'A convenir'}</p>
      <MiniSemana dias={disp.dias.slice(0, 7)} />
      {disp.proximo && <Boton className="mt-3 w-full" onClick={() => setPedir(true)}><CalendarDays className="h-4 w-4" /> Pedir un día</Boton>}
      {tel && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <a href={`tel:${soloDigitos(tel)}`} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-vecinal-800 ring-1 ring-vecinal-300"><Phone className="h-4 w-4" /> Llamar</a>
          <a href={enlaceWhatsApp(tel, mensajeOficio(taxonomia, comercio))} target="_blank" rel="noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-vecinal-800 ring-1 ring-vecinal-300"><MessageCircle className="h-4 w-4" /> WhatsApp</a>
        </div>
      )}
      <button type="button" onClick={() => setAbierto(true)} className="mt-2 text-xs font-bold text-vecinal-700">Ver los próximos 30 días →</button>
      {abierto && <DetalleOficio comercio={comercio} disp={disp} onPedir={() => { setAbierto(false); setPedir(true) }} onCerrar={() => setAbierto(false)} />}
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

function DetalleOficio({ comercio, disp, onPedir, onCerrar }) {
  const { coloniaPorId, taxonomia } = useApp()
  const tel = telefonoDe(comercio)
  const primero = diaSemana(disp.dias[0].fecha)
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={comercio.nombre}
      pie={tel ? (
        <div className="grid grid-cols-2 gap-2">
          <a href={`tel:${soloDigitos(tel)}`} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-vecinal-700 py-3 font-bold text-white"><Phone className="h-5 w-5" /> Llamar</a>
          <a href={enlaceWhatsApp(tel, mensajeOficio(taxonomia, comercio))} target="_blank" rel="noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-white py-3 font-bold text-vecinal-800 ring-1 ring-vecinal-300"><MessageCircle className="h-5 w-5" /> WhatsApp</a>
        </div>
      ) : null}>
      <div className="space-y-3">
        <p className="text-sm text-stone-600"><NombreRubro comercio={comercio} todas /> · {coloniaPorId[comercio.colonia_id]?.corto} · {comercio.pasaje}</p>
        {comercio.descripcion && <p className="text-sm text-stone-700">{comercio.descripcion}</p>}
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5 font-semibold text-amber-900"><BadgeDollarSign className="h-4 w-4" /> {comercio.tarifa_referencia || 'A convenir'}</span>
          {comercio.horario && <span className="inline-flex items-center gap-1.5 rounded-xl bg-stone-100 px-3 py-1.5 text-stone-700"><Clock className="h-4 w-4" /> {comercio.horario}</span>}
        </div>
        <p className="text-sm font-bold text-stone-900">{textoDisponibilidad(disp)}</p>
        {disp.proximo && <Boton className="w-full" onClick={onPedir}><CalendarDays className="h-4 w-4" /> Pedir un día</Boton>}
        <div>
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-stone-400">
            {DIAS_CORTOS.map((d) => <span key={d}>{d}</span>)}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {Array.from({ length: primero }, (_, i) => <span key={`v${i}`} />)}
            {disp.dias.map((d, i) => (
              <div key={d.fecha} className={cx('flex aspect-square flex-col items-center justify-center rounded-lg text-sm font-bold',
                d.estado === 'libre' ? 'bg-vecinal-100 text-vecinal-900' : d.estado === 'ocupado' ? 'bg-red-100 text-red-700' : 'bg-stone-100 text-stone-400',
                i === 0 && 'ring-2 ring-stone-900')}>
                {Number(d.fecha.slice(8))}
              </div>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-stone-600">
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-vecinal-100" /> Libre</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-red-100" /> Ocupado</span>
            <span className="flex items-center gap-1"><span className="h-3 w-3 rounded bg-stone-100" /> No trabaja</span>
          </div>
        </div>
        <p className="rounded-xl bg-stone-50 p-3 text-xs text-stone-600">El precio y el trabajo se arreglan directamente con {comercio.nombre.split(' ')[0] === 'Don' ? comercio.nombre.split(' —')[0] : 'el proveedor'}. Red Vecinal no recibe el pago.</p>
        {!tel && <Boton variante="contorno" className="w-full" disabled>Sin teléfono registrado</Boton>}
      </div>
    </Hoja>
  )
}
