/**
 * Perfil del negocio (como la ficha de Google): foto grande que se agranda, valoración y
 * reseñas, si está abierto ahora y su horario de la semana, lo especial del negocio,
 * dirección, contacto y contacto para pedidos grandes. Desde aquí se pasa a pedir.
 * Se abre con abrirPerfil(comercio) y también con el enlace red-vecinal.online/negocio/ID.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, MapPin, Phone, MessageCircle, Sparkles, Share2, ShoppingBag, ChevronDown, BadgeCheck, Flag, Package, Navigation, CalendarDays, Tag } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { estadoHorario, rangoTexto } from '../lib/horario.js'
import { DIAS, haceCuanto, enlaceMapa, usd } from '../lib/formato.js'
import { enlaceWhatsApp, soloDigitos, textoDias } from '../lib/agendaDias.js'
import { nombreRubro, esInmueble, flujoDe } from '../lib/negocio.js'
import Reportar from '../components/Reportar.jsx'
import PedirDias, { CalendarioDias, useAgenda } from '../components/PedirDias.jsx'
import { Contactar } from '../components/Preguntas.jsx'
import { Hoja, Boton, Cargando, Confirmar, ErrorCaja, InsigniaDemo, cx } from '../components/ui.jsx'
import { LogoNegocio, BotonFavorito } from '../components/Negocio.jsx'
import { TrabajosHechos } from '../components/TrabajosHechos.jsx'
import { resenasDemo } from '../lib/resenasDemo.js'
import { FotoAmpliable } from '../components/VisorFoto.jsx'
import { Valoracion, ElegirEstrellas, EstrellasFijas } from '../components/Valoracion.jsx'

const corto = (t) => t.replace(/\s?a\.\s?m\./g, ' AM').replace(/\s?p\.\s?m\./g, ' PM')
function Horario({ comercio, oficio }) { // un oficio no abre ni cierra: se ve su horario de hoy
  const rango = (d) => (!oficio ? rangoTexto(d) : d ? corto(rangoTexto(d)) : 'No trabaja')
  const [ver, setVer] = useState(false)
  const semana = comercio.horario_semana
  const estado = estadoHorario(semana)
  const hoy = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/El_Salvador' })).getDay()
  if (!estado) return comercio.horario ? <p className="flex items-center gap-2 text-base text-stone-700"><Clock className="h-5 w-5 shrink-0 text-stone-500" /> {comercio.horario}</p> : null
  return (
    <div>
      <button type="button" onClick={() => setVer(!ver)} className="flex w-full items-center gap-2 text-left text-base" aria-expanded={ver}>
        <Clock className="h-5 w-5 shrink-0 text-stone-500" />
        {oficio ? <span className="min-w-0 text-stone-700">{semana[hoy] ? `Hoy ${rango(semana[hoy])}` : 'Hoy no trabaja'}</span>
          : <span className={cx('flex-1 font-bold', estado.abierto ? 'text-vecinal-700' : 'text-red-700')}>{estado.texto}</span>}
        <ChevronDown className={cx('h-5 w-5 text-stone-500 transition-transform', ver && 'rotate-180')} />
      </button>
      {ver && (
        <table className="mt-2 w-full text-base">
          <tbody>
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <tr key={d} className={cx(d === hoy && 'font-bold')}>
                <td className="py-1 pl-7">{DIAS[d]}</td>
                <td className={cx('py-1 text-right', !semana[d] && 'text-stone-500')}>{rango(semana[d])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function Resenas({ comercio }) {
  const { cuentaReal, avisar, sesion } = useApp()
  const [lista, setLista] = useState(null)
  const [estrellas, setEstrellas] = useState(0)
  const [texto, setTexto] = useState('')
  const [escribiendo, setEscribiendo] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [reportar, setReportar] = useState(null)
  const [mio, setMio] = useState(null) // { puede, quitada, corregida } (migración 052)
  // Los comentarios solo se muestran si el coordinador los habilitó; las estrellas siempre
  const [publicos, setPublicos] = useState(false)
  const cargar = () => {
    if (cuentaReal) rpc('mi_resena_estado', { p_comercio: comercio.id }).then((r) => setMio(r?.[0] ?? null)).catch(() => setMio(null))
    rpc('comentarios_visibles', { p_comercio: comercio.id }).then((v) => setPublicos(v === true)).catch(() => setPublicos(false))
    return rpc('resenas_de', { p_comercio: comercio.id }).then((r) => setLista(r ?? [])).catch(() => setLista([]))
  }
  useEffect(() => { cargar() }, [comercio.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const mia = (lista ?? []).find((r) => r.es_mia)
  const esMio = comercio.owner_id && comercio.owner_id === sesion?.user?.id
  const abrirForm = () => { setEstrellas(mia?.estrellas ?? 0); setTexto(mia?.texto ?? ''); setEscribiendo(true) }
  const guardar = async () => {
    setGuardando(true)
    try { await rpc('escribir_resena', { p_comercio: comercio.id, p_estrellas: estrellas, p_texto: texto.trim() || null }); avisar('¡Gracias por tu opinión!'); setEscribiendo(false); cargar() } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }
  const borrar = async () => { try { await rpc('borrar_mi_resena', { p_comercio: comercio.id }); setEscribiendo(false); cargar() } catch (e) { avisar(e.message, 'error') } }
  const confirmarReporte = async () => { try { await rpc('reportar_resena', { p_resena: reportar.id, p_motivo: 'Reportada por un vecino' }); avisar('Gracias. El coordinador la va a revisar.') } catch (e) { avisar(e.message, 'error') } setReportar(null) }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xl font-black">Reseñas</h3>
        <Valoracion comercio={comercio} grande />
      </div>
      {mio?.quitada && !escribiendo && <p className="rounded-xl bg-amber-50 p-3 text-base text-amber-950 ring-1 ring-amber-200">{mio.corregida ? 'Corregiste tu reseña. El equipo la revisa antes de mostrarla.' : 'El equipo quitó tu reseña y ya no cuenta. Podés corregirla.'}</p>}
      {!esMio && (escribiendo ? (
        <div className="space-y-3 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
          <p className="text-base font-bold">¿Cómo te fue con {comercio.nombre}?</p>
          <ElegirEstrellas valor={estrellas} onChange={setEstrellas} />
          <textarea className="min-h-[90px] w-full rounded-xl border border-stone-300 bg-white p-3 text-base" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={500}
            placeholder="Contá qué te gustó o qué pueden mejorar (opcional)" />
          <p className="text-xs text-stone-600">{publicos
            ? 'Se publica con tu primer nombre y la inicial de tu apellido. No pongas teléfonos ni datos de otras personas.'
            : 'Tus estrellas se suman a la calificación del negocio. Tu comentario lo lee solo el equipo de Red Vecinal para cuidar la calidad.'}</p>
          <div className="grid grid-cols-2 gap-2">
            <Boton variante="contorno" onClick={() => setEscribiendo(false)}>Cancelar</Boton>
            <Boton disabled={!estrellas} cargando={guardando} onClick={guardar}>Publicar</Boton>
          </div>
          {mia && <button type="button" onClick={borrar} className="w-full py-1 text-center text-sm font-semibold text-red-700 underline">Borrar mi reseña</button>}
        </div>
      ) : cuentaReal && mio?.puede === false ? (
        <p className="rounded-xl bg-stone-100 p-3 text-base text-stone-700">Podés calificarlo después de recibir un pedido, una cita o un trabajo por la app.</p>
      ) : cuentaReal ? (
        <Boton variante="contorno" className="w-full" onClick={abrirForm}>{mia ? 'Cambiar mi reseña' : 'Escribir una reseña'}</Boton>
      ) : (
        <p className="rounded-xl bg-stone-100 p-3 text-sm text-stone-700">Para dejar tu opinión, <Link to="/cuenta" className="font-bold text-vecinal-700 underline">entrá con tu cuenta de Google</Link>.</p>
      ))}
      {!publicos && lista !== null && (comercio.num_resenas > 0 || !comercio.es_demo) && (
        <p className="rounded-xl bg-stone-50 p-3 text-base text-stone-600 ring-1 ring-stone-200">
          {comercio.num_resenas > 0 ? `${comercio.num_resenas === 1 ? 'Una persona calificó' : `${comercio.num_resenas} personas calificaron`} este negocio. ` : 'Todavía nadie ha calificado este negocio. '}
          Los comentarios los revisa el equipo de Red Vecinal.
        </p>
      )}
      {lista === null ? <p className="text-sm text-stone-500">Cargando reseñas…</p> : lista.length === 0 ? (
        publicos ? <p className="rounded-xl bg-stone-50 p-3 text-base text-stone-600 ring-1 ring-stone-200">Todavía nadie ha opinado. {esMio ? '' : '¡Sé la primera persona!'}</p> : null
      ) : (
        <ul className="space-y-3">
          {lista.map((r) => (
            <li key={r.id} className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-base font-bold">{r.autor}{r.es_mia ? (publicos ? ' (vos)' : ' (tu reseña · solo la ve el equipo)') : ''}</span>
                <EstrellasFijas n={r.estrellas} />
                <span className="text-xs text-stone-500">{haceCuanto(r.updated_at ?? r.created_at)}</span>
              </div>
              {r.verificada && <p className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-vecinal-700"><BadgeCheck className="h-3.5 w-3.5" /> Compró por la app</p>}
              {r.texto && <p className="mt-1 text-base text-stone-800">{r.texto}</p>}
              {r.respuesta && <div className="mt-2 rounded-xl bg-stone-50 p-2.5 text-sm ring-1 ring-stone-200"><b>Respuesta del negocio:</b> {r.respuesta}</div>}
              {!r.es_mia && <button type="button" onClick={() => setReportar(r)} className="mt-1 flex items-center gap-1 py-1 text-xs text-stone-500"><Flag className="h-3 w-3" /> Reportar</button>}
            </li>
          ))}
        </ul>
      )}
      <Confirmar abierta={Boolean(reportar)} titulo="¿Reportar esta reseña?" texto="Si es ofensiva, falsa o tiene datos personales, el coordinador la revisa y la puede ocultar." textoOk="Reportar" onOk={confirmarReporte} onCancelar={() => setReportar(null)} />
    </section>
  )
}

/** Solo en negocios de ejemplo y hasta que llegue la primera reseña de verdad. Cada reseña dice que es de ejemplo, también si se comparte una captura. */
function ResenasDeEjemplo({ comercio, conTitulo }) {
  const d = resenasDemo(comercio)
  if (!d) return null
  return (
    <section className="space-y-3">
      {conTitulo && <div className="flex items-center justify-between gap-2"><h3 className="text-xl font-black">Reseñas</h3><Valoracion comercio={comercio} grande /></div>}
      <p className="rounded-xl bg-stone-50 p-3 text-base text-stone-600 ring-1 ring-stone-200">Este negocio es de ejemplo. Estas reseñas no son de personas reales: desaparecen con la primera de verdad.</p>
      <ul className="space-y-3">
        {d.lista.map((r) => (
          <li key={r.id} className="rounded-2xl bg-white p-3 ring-1 ring-stone-200">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-base font-bold">{r.autor}</span><EstrellasFijas n={r.estrellas} />
              <span className="text-xs text-stone-500">{haceCuanto(r.created_at)}</span>
              <span className="ml-auto rounded-full bg-stone-200 px-2 py-0.5 text-xs font-bold text-stone-700">Ejemplo</span>
            </div>
            <p className="mt-1 text-base text-stone-800">{r.texto}</p>
            {r.respuesta && <div className="mt-2 rounded-xl bg-stone-50 p-2.5 text-sm ring-1 ring-stone-200"><b>Respuesta del negocio:</b> {r.respuesta}</div>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function ListaPrecios({ productos, oficio }) {
  return (
    <ul className="mt-1">
      {productos.map((p) => (
        <li key={p.id} className="flex items-center gap-3 border-t border-stone-100 py-2.5 first:border-t-0">
          {p.imagen_url && <FotoAmpliable src={p.imagen_url} titulo={p.nombre} className="h-14 w-14 rounded-xl" />}
          <div className="min-w-0 flex-1"><p className="text-base font-bold text-stone-900">{p.nombre}</p>{p.descripcion && <p className="text-sm text-stone-600">{p.descripcion}</p>}</div>
          <p className="shrink-0 text-right text-base font-black text-stone-900">{Number(p.precio) > 0 ? <>{oficio && <span className="block text-xs font-semibold text-stone-500">Desde</span>}{usd(p.precio)}</> : 'A convenir'}</p>
        </li>
      ))}
    </ul>
  )
}

/** Lo que ofrece y cuánto cuesta, sin salir del perfil */
function Servicios({ comercio, productos }) {
  return (
    <section>
      <h3 className="text-xl font-black">Servicios y precios</h3>
      {comercio.tarifa_referencia && <p className="mt-1 text-lg font-bold text-vecinal-700">{comercio.tarifa_referencia}</p>}
      {productos.length > 0 ? (
        <ListaPrecios productos={productos} />
      ) : <p className="mt-1 text-base text-stone-600">{comercio.tarifa_referencia ? 'El precio final depende del trabajo.' : 'Todavía no publicó precios. Preguntale directo.'}</p>}
    </section>
  )
}

/** Servicios del oficio por grupos ("Fontanería": fugas, grifos…): se toca el grupo y se ven sus precios */
function HojaServicios({ comercio, productos, onCerrar }) {
  const grupos = []
  for (const p of productos) { const n = p.grupo || 'Servicios', g = grupos.find((x) => x.n === n); if (g) g.lista.push(p); else grupos.push({ n, lista: [p] }) }
  const [abierto, setAbierto] = useState(grupos[0]?.n)
  return (
    <Hoja abierta encima onCerrar={onCerrar} titulo="Servicios y precios">
      <div className="space-y-3">
        {comercio.tarifa_referencia && <p className="text-lg font-bold text-vecinal-700">{comercio.tarifa_referencia}</p>}
        {grupos.map((g) => {
          const ver = abierto === g.n || grupos.length === 1
          return (
            <section key={g.n} className="overflow-hidden rounded-2xl ring-1 ring-stone-200">
              <button type="button" aria-expanded={ver} onClick={() => setAbierto(ver ? null : g.n)} className="flex min-h-[56px] w-full items-center gap-2 bg-stone-50 px-4 text-left">
                <span className="flex-1 text-lg font-black text-stone-900">{g.n}</span><span className="text-sm text-stone-500">{g.lista.length}</span>
                <ChevronDown className={cx('h-5 w-5 text-stone-500 transition-transform', ver && 'rotate-180')} />
              </button>
              {ver && <div className="px-4"><ListaPrecios productos={g.lista} oficio /></div>}
            </section>
          )
        })}
        <p className="text-sm text-stone-600">{comercio.es_demo ? 'Precios de ejemplo. ' : ''}El precio final depende del trabajo.</p>
      </div>
    </Hoja>
  )
}

function DiasLibres({ comercio, marcados, setMarcados, onAgendar }) {
  const { avisar } = useApp()
  const a = useAgenda(comercio)
  return (
    <section>
      <h3 className="text-xl font-black">Días libres</h3>
      <p className="mb-2 text-base text-stone-600 first-letter:uppercase">{marcados.size ? textoDias([...marcados]) : 'Tocá los días que querés.'}</p>
      <ErrorCaja error={a.error} onReintentar={a.recargar} />
      {a.cargando && !a.data ? <Cargando /> : <CalendarioDias dias={a.dias} pedidos={a.pedidos} valor={marcados} onChange={setMarcados} />}
      <Boton tamano="lg" className="mt-4 w-full" onClick={() => (marcados.size ? onAgendar() : avisar('Primero tocá los días que querés', 'error'))}><CalendarDays className="h-5 w-5" /> {marcados.size > 1 ? 'Agendar estos días' : marcados.size ? 'Agendar este día' : 'Agendar'}</Boton>
    </section>
  )
}

export default function PerfilNegocio({ comercio, productos = [], onPedir, onCerrar }) {
  const { coloniaPorId, taxonomia, avisar, resenasActivas, sesion } = useApp()
  const flujo = flujoDe(taxonomia, comercio)
  const inmueble = esInmueble(comercio)
  const oficio = flujo === 'cotizacion_servicio' && !inmueble
  const [marcados, setMarcados] = useState(() => new Set())
  const [pedir, setPedir] = useState(false)
  const [contactar, setContactar] = useState(false)
  const esMio = Boolean(comercio.owner_id && comercio.owner_id === sesion?.user?.id)
  const [verServicios, setVerServicios] = useState(false)
  const col = coloniaPorId[comercio.colonia_id]
  const tel = comercio.telefono_contacto || ''
  const mapa = enlaceMapa(comercio)
  const enlace = `${window.location.origin}/negocio/${comercio.id}`
  const compartir = async () => {
    const texto = `Mirá ${comercio.nombre} en Red Vecinal: ${enlace}`
    try { if (navigator.share) await navigator.share({ text: texto }); else { await navigator.clipboard.writeText(texto); avisar('Enlace copiado') } } catch { /* canceló */ }
  }
  const textoPedir = inmueble ? 'Ver lo que alquila' : flujo === 'agenda_citas' ? 'Hacer cita' : 'Ver productos y pedir'
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={comercio.nombre}
      pie={oficio ? (productos.length > 0 ? <Boton tamano="lg" variante="contorno" className="w-full" onClick={() => setVerServicios(true)}><Tag className="h-5 w-5" /> Ver servicios y precios</Boton> : null) : onPedir ? <Boton tamano="lg" className="w-full" onClick={onPedir}><ShoppingBag className="h-5 w-5" /> {textoPedir}{productos.length ? ` (${productos.length})` : ''}</Boton> : null}>
      <div className={oficio ? 'space-y-4' : 'space-y-5'}>
        {oficio ? (
          <div>
            <div className="mb-3 flex justify-center">{comercio.logo_url ? <FotoAmpliable src={comercio.logo_url} titulo={comercio.nombre} className="h-24 w-24 rounded-2xl ring-1 ring-stone-200" /> : <LogoNegocio comercio={comercio} tamano="h-24 w-24" />}</div>
            <div className="flex items-start gap-2">
              <h2 className="flex-1 text-2xl font-black leading-tight text-stone-900">{comercio.nombre} <InsigniaDemo visible={comercio.es_demo} className="align-middle" /></h2>
              <BotonFavorito comercio={comercio} />
            </div>
            <div className="mt-1 flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-base leading-snug text-stone-600">{nombreRubro(taxonomia, comercio)}</p>
                {(comercio.es_demo || (resenasActivas && comercio.num_resenas > 0)) && <Valoracion comercio={comercio} />}
                <Horario comercio={comercio} oficio />
              </div>
              <button type="button" onClick={() => (esMio ? avisar('Este negocio es tuyo. Así lo ven los vecinos') : setContactar(true))} className="mt-0.5 inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 text-[15px] font-bold text-white active:scale-95"><MessageCircle className="h-5 w-5" /> Contactar</button>
            </div>
          </div>
        ) : <>
          {comercio.logo_url
            ? <FotoAmpliable src={comercio.logo_url} titulo={comercio.nombre} lupa className="block aspect-[16/10] w-full rounded-2xl ring-1 ring-stone-200" />
            : <div className="flex justify-center"><LogoNegocio comercio={comercio} tamano="h-24 w-24" /></div>}
          <div className="space-y-1.5">
            <div className="flex items-start gap-2">
              <h2 className="flex-1 text-2xl font-black leading-tight text-stone-900">{comercio.nombre} <InsigniaDemo visible={comercio.es_demo} className="align-middle" /></h2>
              <BotonFavorito comercio={comercio} />
            </div>
            <p className="text-base text-stone-600">{nombreRubro(taxonomia, comercio)}</p>
            {(resenasActivas || comercio.es_demo) && (comercio.num_resenas > 0 || comercio.es_demo ? <Valoracion comercio={comercio} grande /> : <p className="text-sm text-stone-500">Sin reseñas todavía</p>)}
          </div>
          <Horario comercio={comercio} />
        </>}
        {oficio && <TrabajosHechos comercio={comercio} />}
        {comercio.lo_especial && (
          <div className="flex gap-3 rounded-2xl bg-maiz-50 p-3.5 text-amber-950 ring-1 ring-maiz-200">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-maiz-600" />
            <div><p className="text-xs font-bold uppercase tracking-wide text-maiz-700">Lo especial de este negocio</p><p className="text-base font-semibold">{comercio.lo_especial}</p></div>
          </div>
        )}
        {comercio.descripcion && <p className="text-base text-stone-700">{comercio.descripcion}</p>}
        {oficio && comercio.tarifa_referencia && <p className="text-lg font-bold text-vecinal-700">{comercio.tarifa_referencia}</p>}
        {comercio.categoria !== 'comida' && !inmueble && !oficio && <Servicios comercio={comercio} productos={productos} />}
        {oficio && <DiasLibres comercio={comercio} marcados={marcados} setMarcados={setMarcados} onAgendar={() => setPedir(true)} />}
        <div className="space-y-2">
          <p className="flex items-start gap-2 text-base text-stone-700"><MapPin className="mt-0.5 h-5 w-5 shrink-0 text-stone-500" /> {[comercio.pasaje, col?.nombre].filter(Boolean).join(', ') || 'Dirección no indicada'}</p>
          {mapa && !oficio && <a href={mapa} target="_blank" rel="noreferrer" className="ml-7 inline-flex items-center gap-1 text-base font-bold text-vecinal-700 underline"><Navigation className="h-4 w-4" /> Cómo llegar</a>}
        </div>
        {tel && !oficio && (
          <div className="grid grid-cols-2 gap-2">
            <a href={enlaceWhatsApp(tel, `Hola, lo vi en Red Vecinal.`)} target="_blank" rel="noreferrer" className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-[#25D366] text-base font-bold text-white"><MessageCircle className="h-5 w-5" /> WhatsApp</a>
            <a href={`tel:${soloDigitos(tel)}`} className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-white text-base font-bold text-vecinal-800 ring-1 ring-vecinal-300"><Phone className="h-5 w-5" /> Llamar</a>
          </div>
        )}
        {(comercio.telefono_mayoreo || comercio.nota_mayoreo) && (
          <div className="space-y-2 rounded-2xl bg-sky-50 p-3.5 text-sky-950 ring-1 ring-sky-200">
            <p className="flex items-center gap-2 text-base font-bold"><Package className="h-5 w-5" /> Pedidos grandes y encargos</p>
            {comercio.nota_mayoreo && <p className="text-base">{comercio.nota_mayoreo}</p>}
            {comercio.telefono_mayoreo && (
              <a href={enlaceWhatsApp(comercio.telefono_mayoreo, `Hola, lo vi en Red Vecinal. Quiero cotizar un pedido grande.`)} target="_blank" rel="noreferrer"
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-white text-base font-bold text-sky-900 ring-1 ring-sky-300"><MessageCircle className="h-5 w-5" /> {comercio.telefono_mayoreo}</a>
            )}
          </div>
        )}
        <button type="button" onClick={compartir} className="flex w-full items-center justify-center gap-2 py-2 text-base font-bold text-vecinal-700"><Share2 className="h-5 w-5" /> Compartir este negocio</button>
        {resenasActivas && <Resenas comercio={comercio} />}
        {comercio.es_demo && !comercio.num_resenas && <ResenasDeEjemplo comercio={comercio} conTitulo={!resenasActivas} />}
        {!esMio && <Reportar texto="Reportar" opciones={[{ tabla: 'comercios', refId: comercio.id, nombre: 'El negocio' }, ...productos.map((p) => ({ tabla: 'productos_servicios', refId: p.id, nombre: p.nombre }))]} />}
      </div>
      {contactar && <Contactar comercio={comercio} onCerrar={() => setContactar(false)} />}
      {verServicios && <HojaServicios comercio={comercio} productos={productos} onCerrar={() => setVerServicios(false)} />}
      {pedir && <PedirDias comercio={comercio} inicial={[...marcados]} onCerrar={() => setPedir(false)} onListo={onCerrar} />}
    </Hoja>
  )
}
