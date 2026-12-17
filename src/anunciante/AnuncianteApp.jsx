/**
 * Panel del anunciante: crear avisos para colonias (perifoneo, promociones,
 * eventos), ver su estado de revisión, pausarlos o borrarlos.
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Megaphone, Plus, Pencil, Trash2, Pause, Play, Clock, MapPin, PowerOff } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { useConfigRed } from '../hooks/useConfigRed.js'
import { fechaHora, localAIso } from '../lib/formato.js'
import { TIPOS_AVISO, ESTADO_AVISO } from '../lib/negocio.js'
import { Boton, Cargando, ErrorCaja, Vacio, Hoja, Campo, Confirmar, SubirFoto, inputClase, cx } from '../components/ui.jsx'
import RegistrarAnunciante from './RegistrarAnunciante.jsx'

const TZ = 'America/El_Salvador'
const partes = (iso) => {
  if (!iso) return ['', '']
  const d = new Date(iso)
  return [d.toLocaleDateString('en-CA', { timeZone: TZ }), d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })]
}

function FormAviso({ anunciante, inicial, onCerrar, onListo }) {
  const { colonias, avisar } = useApp()
  // Por defecto: desde la próxima hora en punto, durante 3 horas
  const proxima = Math.ceil(Date.now() / 3600000) * 3600000
  const ini = partes(inicial?.inicia_at ?? new Date(proxima).toISOString())
  const fin = partes(inicial?.termina_at ?? new Date(proxima + 3 * 3600000).toISOString())
  const [f, setF] = useState({
    tipo: inicial?.tipo ?? 'perifoneo', titulo: inicial?.titulo ?? '', texto: inicial?.texto ?? '', lugar: inicial?.lugar ?? '',
    fecha: ini[0], desde: ini[1], fechaFin: fin[0], hasta: fin[1],
  })
  const [cols, setCols] = useState(inicial?.colonias ?? [])
  const [imagen, setImagen] = useState(inicial?.imagen_url ?? null)
  const [guardando, setGuardando] = useState(false)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const inicia = localAIso(f.fecha, f.desde)
  const termina = localAIso(f.fechaFin, f.hasta)
  const duracionOk = new Date(termina) > new Date(inicia) && new Date(termina) - new Date(inicia) <= 31 * 86400000
  const valido = f.titulo.trim().length >= 3 && cols.length > 0 && duracionOk && new Date(termina) > Date.now()

  const guardar = async () => {
    setGuardando(true)
    const datos = { tipo: f.tipo, titulo: f.titulo.trim(), texto: f.texto.trim() || null, lugar: f.lugar.trim() || null, colonias: cols, inicia_at: inicia, termina_at: termina, imagen_url: imagen }
    try {
      if (inicial?.id) await q(supabase.from('avisos').update(datos).eq('id', inicial.id))
      else await q(supabase.from('avisos').insert({ ...datos, anunciante_id: anunciante.id }))
      avisar('Aviso enviado a revisión'); onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={inicial?.id ? 'Editar aviso' : 'Nuevo aviso'}
      pie={<Boton tamano="lg" className="w-full" disabled={!valido} cargando={guardando} onClick={guardar}><Megaphone className="h-5 w-5" /> Enviar a revisión</Boton>}>
      <div className="space-y-3">
        {inicial?.id && inicial.estado === 'aprobado' && <p className="rounded-xl bg-amber-50 p-2.5 text-xs text-amber-900 ring-1 ring-amber-200">Al guardar cambios, el aviso vuelve a revisión y deja de mostrarse hasta que el coordinador lo apruebe.</p>}
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(TIPOS_AVISO).map(([id, t]) => (
            <button key={id} type="button" onClick={() => setF((x) => ({ ...x, tipo: id }))} className={cx('rounded-xl border-2 px-2 py-2 text-left text-xs font-semibold', f.tipo === id ? 'border-fuchsia-600 bg-fuchsia-50' : 'border-stone-200')}>{t.emoji} {t.nombre}</button>
          ))}
        </div>
        <Campo etiqueta="Título"><input className={inputClase} value={f.titulo} onChange={set('titulo')} maxLength={80} placeholder="Ej. Claro pasa hoy con chips y recargas" /></Campo>
        <Campo etiqueta="Detalle (opcional)"><textarea className={cx(inputClase, 'min-h-[70px]')} value={f.texto} onChange={set('texto')} maxLength={280} placeholder="Recarga $5 y llevate $10 de saldo. Traé tu DUI." /></Campo>
        <Campo etiqueta="Dónde (opcional)"><input className={inputClase} value={f.lugar} onChange={set('lugar')} maxLength={120} placeholder="Pasaje 3, Calle Cinco y frente a la iglesia" /></Campo>
        <div>
          <span className="mb-1 block text-sm font-semibold text-stone-700">Colonias</span>
          <div className="grid grid-cols-2 gap-2">
            {colonias.map((c) => <button key={c.id} type="button" onClick={() => setCols((l) => (l.includes(c.id) ? l.filter((x) => x !== c.id) : [...l, c.id]))} className={cx('rounded-xl border-2 px-2 py-2 text-xs font-semibold', cols.includes(c.id) ? 'border-fuchsia-600 bg-fuchsia-50' : 'border-stone-200')}>{c.nombre}</button>)}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Campo etiqueta="Empieza"><input type="date" className={inputClase} value={f.fecha} onChange={set('fecha')} /></Campo>
          <Campo etiqueta="Hora"><input type="time" className={inputClase} value={f.desde} onChange={set('desde')} /></Campo>
          <Campo etiqueta="Termina"><input type="date" className={inputClase} value={f.fechaFin} onChange={set('fechaFin')} /></Campo>
          <Campo etiqueta="Hora"><input type="time" className={inputClase} value={f.hasta} onChange={set('hasta')} /></Campo>
        </div>
        {!duracionOk && <p className="text-xs font-semibold text-red-700">La fecha de fin debe ser después del inicio y como máximo 31 días.</p>}
        {duracionOk && new Date(termina) <= Date.now() && <p className="text-xs font-semibold text-red-700">La hora de fin ya pasó.</p>}
        <div><span className="mb-1 block text-sm font-semibold text-stone-700">Imagen (opcional)</span><SubirFoto compacto valor={imagen} onChange={setImagen} carpeta="avisos" /></div>
      </div>
    </Hoja>
  )
}

export default function AnuncianteApp() {
  const { sesion, coloniaPorId, avisar } = useApp()
  const uid = sesion.user.id
  const { anunciantesActivos, cargando: cargandoConfig } = useConfigRed()
  const [form, setForm] = useState(null)
  const [editar, setEditar] = useState(false)
  const [borrar, setBorrar] = useState(null)
  const mios = useConsulta(() => q(supabase.from('anunciantes').select('*').eq('owner_id', uid).order('created_at')), [uid], { tablas: [{ tabla: 'anunciantes', filtro: `owner_id=eq.${uid}` }] })
  const anunciante = (mios.data ?? []).find((a) => a.estado_aprobacion === 'activo')
  const avisos = useConsulta(() => (anunciante ? q(supabase.from('avisos').select('*').eq('anunciante_id', anunciante.id).order('inicia_at', { ascending: false })) : []), [anunciante?.id],
    { tablas: anunciante ? [{ tabla: 'avisos', filtro: `anunciante_id=eq.${anunciante.id}` }] : [] })
  const cambiarEstado = async (a, estado) => { try { await q(supabase.from('avisos').update({ estado }).eq('id', a.id)); avisos.recargar() } catch (e) { avisar(e.message, 'error') } }

  if ((mios.cargando && !mios.data) || cargandoConfig) return <Cargando className="min-h-dvh" />
  return (
    <div className="mx-auto min-h-dvh max-w-md bg-stone-100">
      <header className="sticky top-0 z-30 flex items-center gap-2 bg-fuchsia-900 px-4 pb-3 pt-[max(.75rem,env(safe-area-inset-top))] text-white">
        <Link to="/cuenta" className="rounded-full p-2 hover:bg-white/10" aria-label="Volver"><ArrowLeft className="h-5 w-5" /></Link>
        <div className="min-w-0 flex-1"><p className="text-[11px] uppercase tracking-wider text-fuchsia-200">Mis avisos</p><p className="truncate font-bold">{anunciante?.marca ?? 'Anunciante'}</p></div>
        {anunciante && <button type="button" onClick={() => setEditar(true)} className="rounded-full p-2 hover:bg-white/10" aria-label="Editar mis datos"><Pencil className="h-5 w-5" /></button>}
      </header>
      <main className="space-y-3 px-4 py-4 pb-12">
        <ErrorCaja error={mios.error} onReintentar={mios.recargar} />
        {!anunciantesActivos && <p className="flex gap-2 rounded-2xl bg-stone-200 p-3 text-sm text-stone-700"><PowerOff className="mt-0.5 h-4 w-4 shrink-0" />Los avisos están en pausa en toda la Red. Tus avisos se guardan, pero los vecinos no los ven hasta que el coordinador reactive el módulo.</p>}
        {!anunciante ? (
          <Vacio icono={Megaphone} titulo={mios.data?.length ? 'Tu registro está en revisión' : 'Todavía no sos anunciante'}
            texto={mios.data?.length ? (mios.data[0].estado_aprobacion === 'pausado' ? 'Tu cuenta de anunciante está pausada. Contactá al coordinador.' : 'Cuando el coordinador lo apruebe, podés publicar avisos.') : 'Registrate desde Mi cuenta → Quiero anunciar.'} />
        ) : (
          <>
            <Boton className="w-full" disabled={!anunciantesActivos} onClick={() => setForm({})}><Plus className="h-4 w-4" /> Nuevo aviso</Boton>
            <ErrorCaja error={avisos.error} onReintentar={avisos.recargar} />
            {avisos.cargando && !avisos.data ? <Cargando /> : avisos.data?.length === 0 ? <Vacio icono={Megaphone} titulo="Sin avisos todavía" texto="Contale a los vecinos cuándo y dónde vas a pasar." /> : avisos.data.map((a) => {
              const vencido = new Date(a.termina_at) < Date.now()
              return (
                <article key={a.id} className={cx('rounded-2xl bg-white p-4 ring-1 ring-stone-200', vencido && 'opacity-60')}>
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold">{TIPOS_AVISO[a.tipo]?.emoji} {a.titulo}</p>
                    <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold', vencido ? 'bg-stone-100 text-stone-500' : ESTADO_AVISO[a.estado].clase)}>{vencido ? 'Vencido' : ESTADO_AVISO[a.estado].texto}</span>
                  </div>
                  {a.texto && <p className="mt-1 text-sm text-stone-700">{a.texto}</p>}
                  <p className="mt-2 flex items-center gap-1 text-xs text-stone-500"><Clock className="h-3.5 w-3.5" />{fechaHora(a.inicia_at)} → {fechaHora(a.termina_at)}</p>
                  <p className="flex items-center gap-1 text-xs text-stone-500"><MapPin className="h-3.5 w-3.5" />{a.colonias.map((c) => coloniaPorId[c]?.corto).join(', ')}{a.lugar ? ` · ${a.lugar}` : ''}</p>
                  {a.estado === 'rechazado' && a.motivo && <p className="mt-2 rounded-xl bg-red-50 p-2 text-xs text-red-800">Motivo: {a.motivo}</p>}
                  {!vencido && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Boton tamano="sm" variante="contorno" disabled={!anunciantesActivos} onClick={() => setForm(a)}><Pencil className="h-4 w-4" /> Editar</Boton>
                      {['aprobado', 'pendiente'].includes(a.estado) && <Boton tamano="sm" variante="contorno" onClick={() => cambiarEstado(a, 'pausado')}><Pause className="h-4 w-4" /> Pausar</Boton>}
                      {a.estado === 'pausado' && <Boton tamano="sm" variante="contorno" onClick={() => cambiarEstado(a, 'pendiente')}><Play className="h-4 w-4" /> Reanudar (a revisión)</Boton>}
                      <Boton tamano="sm" variante="fantasma" className="text-red-600" onClick={() => setBorrar(a)}><Trash2 className="h-4 w-4" /> Borrar</Boton>
                    </div>
                  )}
                </article>
              )
            })}
          </>
        )}
      </main>
      {form && <FormAviso anunciante={anunciante} inicial={form} onCerrar={() => setForm(null)} onListo={() => { setForm(null); avisos.recargar() }} />}
      {editar && <RegistrarAnunciante inicial={anunciante} onCerrar={() => setEditar(false)} onListo={() => { setEditar(false); mios.recargar() }} />}
      <Confirmar abierta={Boolean(borrar)} titulo="¿Borrar aviso?" texto={`“${borrar?.titulo}” se elimina para siempre.`} textoOk="Borrar" peligro onCancelar={() => setBorrar(null)}
        onOk={async () => { try { await q(supabase.from('avisos').delete().eq('id', borrar.id)); setBorrar(null); avisos.recargar() } catch (e) { avisar(e.message, 'error') } }} />
    </div>
  )
}
