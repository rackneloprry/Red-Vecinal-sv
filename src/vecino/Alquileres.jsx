/**
 * Alquileres de lugares (casas, cuartos/mesones, locales, cocheras): cada unidad con su
 * foto, precio y si es al mes, semana, día o noche. El vecino pregunta directo por WhatsApp
 * o llama. La app no cobra ni intermedia. Lo que ya se alquiló no aparece.
 */
import { Phone, MessageCircle, MapPin, KeyRound } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { usd } from '../lib/formato.js'
import { enlaceWhatsApp, soloDigitos } from '../lib/agendaDias.js'
import { PERIODOS } from '../lib/negocio.js'
import { EtiquetaProximidad, InsigniaDemo } from '../components/ui.jsx'
import { LogoNegocio, NombreRubro, BotonFavorito, BotonPerfil } from '../components/Negocio.jsx'
import { FotoAmpliable } from '../components/VisorFoto.jsx'

export const telefonoAlquiler = (c) => c.telefono_contacto || c.telefono || ''
export const disponibles = (productos) => (productos ?? []).filter((p) => p.activo !== false && p.stock !== 0)
export const precioAlquiler = (p) => `${usd(p.precio)} ${PERIODOS[p.periodo] ?? 'al mes'}`

export function TarjetaAlquiler({ comercio, productos }) {
  const { coloniaPorId } = useApp()
  const tel = telefonoAlquiler(comercio)
  const libres = disponibles(productos)
  const donde = [comercio.pasaje, coloniaPorId[comercio.colonia_id]?.nombre].filter(Boolean).join(', ')
  return (
    <article className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-stone-200/70">
      <div className="flex gap-1">
        <div className="flex min-w-0 flex-1 gap-3">
          <LogoNegocio comercio={comercio} tono="ambar" ampliable />
          <div className="min-w-0 flex-1">
            <h3 className="font-bold leading-tight text-stone-900">{comercio.nombre} <InsigniaDemo visible={comercio.es_demo} className="align-middle" /></h3>
            <p className="text-xs text-stone-500"><NombreRubro comercio={comercio} todas /></p>
            <BotonPerfil comercio={comercio} />
            <div className="mt-1.5 flex flex-wrap gap-1.5"><EtiquetaProximidad anillo={comercio.anillo} coloniaId={comercio.colonia_id} conEnvio={false} comercio={comercio} /></div>
          </div>
        </div>
        <BotonFavorito comercio={comercio} />
      </div>
      {donde && <p className="mt-2 flex items-center gap-1.5 text-sm text-stone-600"><MapPin className="h-4 w-4 shrink-0" /> {donde}</p>}
      {comercio.descripcion && <p className="mt-1 text-sm text-stone-600">{comercio.descripcion}</p>}
      {libres.length === 0 ? (
        <p className="mt-3 rounded-xl bg-stone-100 p-3 text-sm font-semibold text-stone-600">Por ahora todo está alquilado. Podés preguntar si pronto se desocupa algo.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {libres.map((p) => (
            <li key={p.id} className="overflow-hidden rounded-xl ring-1 ring-stone-200">
              {p.imagen_url && <FotoAmpliable src={p.imagen_url} titulo={p.nombre} lupa className="block aspect-[4/3] w-full" />}
              <div className="p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-base font-bold leading-tight text-stone-900">{p.nombre}</p>
                  <p className="shrink-0 text-base font-black text-vecinal-800">{precioAlquiler(p)}</p>
                </div>
                {p.descripcion && <p className="mt-0.5 text-sm text-stone-600">{p.descripcion}</p>}
                {tel && (
                  <a href={enlaceWhatsApp(tel, `Hola, vi en Red Vecinal: ${p.nombre} (${precioAlquiler(p)}). ¿Sigue disponible?`)} target="_blank" rel="noreferrer"
                    className="mt-2 flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#25D366] text-base font-bold text-white"><MessageCircle className="h-5 w-5" /> Preguntar por WhatsApp</a>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {tel && (
        <a href={`tel:${soloDigitos(tel)}`} className="mt-3 flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-white text-base font-bold text-vecinal-800 ring-1 ring-vecinal-300">
          <Phone className="h-5 w-5" /> Llamar
        </a>
      )}
      <p className="mt-2 flex items-center gap-1 text-xs text-stone-500"><KeyRound className="h-3.5 w-3.5" /> Lo arreglás directo con quien alquila. Visitá el lugar antes de dar dinero.</p>
    </article>
  )
}
