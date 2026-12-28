/** "Disponible ahora cerca de vos": anuncios de negocios y ambulantes, y lo que aparté (migración 036). */
import { useEffect, useState } from 'react'
import { Megaphone, Minus, Plus, Truck } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { avisarPush } from '../lib/push.js'
import { TIPOS_ANUNCIO, diaLargo, zonasQueFaltan } from '../lib/disponible.js'
import { direccionCompleta, direccionTexto, haceCuanto, usd } from '../lib/formato.js'
import { Boton, Campo, Hoja, InsigniaDemo, inputClase, cx } from '../components/ui.jsx'
import Avisame from '../components/Avisame.jsx'
import { FormUbicacion } from './Ubicacion.jsx'

const SOLO_MAPA = 'Ubicación marcada en el mapa'

export default function Disponible() {
  const { sesion, zona, anillo, verVecinas, coloniaPorId, cargarColonias, abrirPerfil } = useApp()
  const uid = sesion?.user?.id
  const ahora = useReloj(60000)
  const [apartar, setApartar] = useState(null)
  const [todos, setTodos] = useState(false)
  const lista = useConsulta(() => q(supabase.from('anuncios').select('*, comercios(id, nombre, colonia_id, es_demo), rutas_ambulantes(id, nombre, oficio, es_demo)')
    .eq('estado', 'activo').gt('termina_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(60)), [], { tablas: [{ tabla: 'anuncios' }] })
  const sigo = useConsulta(async () => (uid ? (await q(supabase.from('seguidores').select('negocio_id').eq('perfil_id', uid))).map((x) => x.negocio_id) : []), [uid])

  const visibles = (lista.data ?? []).filter((a) => new Date(a.termina_at) > ahora && (a.ruta_id
    ? a.rutas_ambulantes && zonasQueFaltan(a).includes(zona?.colonia_id)
    : a.comercios && (anillo(a.comercios.colonia_id) === 'local' || (verVecinas && anillo(a.comercios.colonia_id)))))
  const zonasClave = [...new Set((lista.data ?? []).map((a) => a.zona).filter(Boolean))].join(',')
  useEffect(() => { if (zonasClave) cargarColonias(zonasClave.split(',')).catch(() => {}) }, [zonasClave, cargarColonias])
  return (
    <>
      <MisApartados uid={uid} />
      {visibles.length > 0 && (
        <div>
          <h2 className="mb-3 flex items-center gap-2 px-1 text-xl font-black"><Megaphone className="h-5 w-5 text-comal-600" /> Disponible ahora</h2>
          <div className="space-y-2.5">
            {(todos ? visibles : visibles.slice(0, 2)).map((a) => {
              const t = TIPOS_ANUNCIO[a.tipo], n = a.comercios ?? a.rutas_ambulantes, aqui = a.zona === zona?.colonia_id
              return (
                <article key={a.id} className="rounded-[20px] bg-white p-3.5 shadow-[0_1px_2px_rgba(6,78,59,.06),0_4px_14px_rgba(6,78,59,.07)]">
                  <p className="text-lg font-black leading-tight text-stone-900">{t.frase(a)}{a.precio != null && <span className="text-vecinal-700"> · {usd(a.precio)}</span>}</p>
                  <p className="mt-0.5 text-[15px] text-stone-600">{n.nombre} <InsigniaDemo visible={n.es_demo} /> · {a.tipo === 'encargo' ? `para el ${diaLargo(a.para_fecha)}` : haceCuanto(a.created_at)}</p>
                  {a.ruta_id && (
                    <p className={cx('mt-1.5 flex items-center gap-1.5 text-[15px] font-bold', aqui ? 'text-vecinal-700' : 'text-sky-800')}>
                      <Truck className="h-4 w-4 shrink-0" />{aqui ? 'Anda en tu zona ahora' : `Viene hacia tu zona · en ${coloniaPorId[a.zona]?.corto ?? 'otra zona'}`}
                    </p>
                  )}
                  {a.ruta_id && <p className={cx('text-[15px] font-bold', a.cantidad < 5 ? 'text-comal-700' : 'text-stone-600')}>{a.cantidad === 0 ? 'Se terminó' : a.cantidad === 1 ? 'Queda 1' : a.cantidad < 5 ? `Quedan pocos: ${a.cantidad}` : `Quedan ${a.cantidad}`}</p>}
                  <div className="mt-3 flex gap-2">
                    <Boton className="flex-1" disabled={a.cantidad === 0} onClick={() => (a.ruta_id ? setApartar(a) : abrirPerfil(a.comercio_id))}>{t.boton}</Boton>
                    <Avisame negocioId={n.id} nombre={n.nombre} siguiendo={(sigo.data ?? []).includes(n.id)} onCambio={sigo.recargar} />
                  </div>
                </article>
              )
            })}
          </div>
          {visibles.length > 2 && <button type="button" onClick={() => setTodos(!todos)} className="mt-3 min-h-[48px] w-full rounded-2xl border-2 border-vecinal-200 bg-white font-extrabold text-vecinal-800">{todos ? 'Ver menos' : `Ver los ${visibles.length}`}</button>}
        </div>
      )}
      {apartar && <Apartar anuncio={apartar} onCerrar={() => { setApartar(null); lista.recargar() }} />}
    </>
  )
}

function Apartar({ anuncio: a, onCerrar }) {
  const { ubicacion, setUbicacion, zona, avisar } = useApp()
  const [n, setN] = useState(1)
  const [enviando, setEnviando] = useState(false)
  const tope = Math.min(a.cantidad, a.max_persona)
  const lista = direccionCompleta(ubicacion)
  const soloMapa = ubicacion?.pasaje === SOLO_MAPA
  const [sena, setSena] = useState(ubicacion?.referencia ?? '')
  const enviar = async () => {
    if (!(await pedirAutorizacion())) return
    setEnviando(true)
    try {
      const r = await rpc('apartar', { p_anuncio: a.id, p_cantidad: n, p_direccion: { ...ubicacion, referencia: sena.trim() } })
      avisarPush('apartado', r.id); avisar(`Listo: ${n} ${a.producto} a tu nombre`); onCerrar()
    } catch (e) { avisar(e.message, 'error') } finally { setEnviando(false) }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`Apartar ${a.producto}`} pie={lista && <Boton tamano="lg" className="w-full" cargando={enviando} disabled={soloMapa && sena.trim().length < 4} onClick={enviar}>Apartar {n}{a.precio != null && ` · ${usd(a.precio * n)}`}</Boton>}>
      {!lista ? <><p className="mb-2 text-base font-bold">¿Dónde lo recibís?</p><FormUbicacion inicial={ubicacion ?? { colonia_id: zona?.colonia_id }} textoBoton="Usar esta dirección" onGuardar={(u) => setUbicacion({ ...ubicacion, ...u })} /></> : (
        <div className="space-y-4">
          <div className="flex items-center justify-center gap-6">
            <button type="button" aria-label="Menos" disabled={n <= 1} onClick={() => setN(n - 1)} className="flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-100 disabled:opacity-40"><Minus /></button>
            <span className="min-w-[2ch] text-center text-4xl font-black">{n}</span>
            <button type="button" aria-label="Más" disabled={n >= tope} onClick={() => setN(n + 1)} className="flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-100 disabled:opacity-40"><Plus /></button>
          </div>
          <p className="text-base text-stone-700"><b>{a.rutas_ambulantes.nombre}</b> pasa por <b>{soloMapa ? 'tu zona' : direccionTexto(ubicacion)}</b>. Pagás al recibir.</p>
          {soloMapa && <Campo etiqueta="¿Cómo encuentra tu casa?"><input className={inputClase} value={sena} maxLength={200} onChange={(e) => setSena(e.target.value)} placeholder="Ej. calle B, casa 12, portón verde" /></Campo>}
          <p className="text-sm text-stone-500">Si no vas a estar, cancelalo para que otro lo aproveche. Después de 2 veces sin salir, no podrás apartar por 30 días.</p>
        </div>
      )}
    </Hoja>
  )
}

function MisApartados({ uid }) {
  const { avisar, coloniaPorId } = useApp()
  const m = useConsulta(() => q(supabase.from('apartados').select('*, rutas_ambulantes(nombre), anuncios(zona)').eq('cliente_id', uid).in('estado', ['apartado', 'no_llego'])
    .gte('created_at', new Date(Date.now() - 12 * 3600e3).toISOString()).order('created_at', { ascending: false })), [uid], { activo: Boolean(uid), tablas: uid ? [{ tabla: 'apartados', filtro: `cliente_id=eq.${uid}` }] : [] })
  if (!m.data?.length) return null
  const cancelar = async (x) => { try { await rpc('resolver_apartado', { p_id: x.id, p_estado: 'cancelado' }); avisarPush('apartado', x.id); avisar('Apartado cancelado'); m.recargar() } catch (e) { avisar(e.message, 'error') } }
  return (
    <div className="space-y-2.5">
      <h2 className="px-1 text-xl font-black">Lo que apartaste</h2>
      {m.data.map((x) => {
        const zonaAhora = x.anuncios?.zona   // null si el anuncio ya no se ve
        return (
          <article key={x.id} className="flex items-center gap-3 rounded-[20px] bg-vecinal-50 p-3.5 ring-1 ring-vecinal-200">
            <div className="flex-1"><p className="text-lg font-black text-stone-900">{x.cantidad} {x.producto}{x.precio != null && ` · ${usd(x.precio * x.cantidad)}`}</p>
              <p className="text-[15px] text-stone-700">{x.estado === 'no_llego' ? `${x.rutas_ambulantes?.nombre} avisó que hoy no llega` : zonaAhora === x.colonia_id ? `${x.rutas_ambulantes?.nombre} ya anda en tu zona` : `${x.rutas_ambulantes?.nombre}${zonaAhora ? ` anda en ${coloniaPorId[zonaAhora]?.corto ?? 'otra zona'}` : ''}`}</p></div>
            {x.estado === 'apartado' && <button type="button" onClick={() => cancelar(x)} className="min-h-[44px] px-2 text-sm font-bold text-red-700 underline">Cancelar</button>}
          </article>
        )
      })}
    </div>
  )
}
