/**
 * "También le vendo directo a las casas": para proveedores que además pasan por los
 * pasajes vendiendo (agua, gas, pan…). Nombre, logo, vecindarios y días salen del
 * proveedor; aquí solo se pide qué vende a las casas, a qué horas pasa y dónde para.
 * Se aprueba junto con el proveedor y se usa desde "Voy pasando" (/ambulante).
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Home, Megaphone, Pencil } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { Boton, Hoja, Campo, ErrorCaja, inputClase, cx } from '../components/ui.jsx'

const SUGERIDO = { agua: 'Agua purificada (garrafones)', gas: 'Cilindros de gas', panaderia: 'Pan francés y pan dulce', lacteos: 'Leche, queso y crema', verduras: 'Frutas y verduras' }
export const casasInicial = (categoria) => ({ si: false, oficio: SUGERIDO[categoria] ?? '', hora_inicio: '07:00', hora_fin: '11:00', paradas: '' })
export const casasValido = (c) => !c.si || (c.oficio.trim().length >= 3 && c.hora_inicio && c.hora_fin && c.hora_fin > c.hora_inicio)
export const guardarCasas = (proveedorId, c) => rpc('ruta_de_proveedor', {
  p_proveedor: proveedorId, p_activa: true, p_oficio: c.oficio.trim(), p_hora_inicio: c.hora_inicio, p_hora_fin: c.hora_fin,
  p_paradas: c.paradas.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8),
})

/** La pregunta y los campos (dentro del registro de proveedor). */
export function PreguntaVentaCasas({ valor, onCambio }) {
  const set = (k) => (e) => onCambio({ ...valor, [k]: e.target.value })
  return (
    <div className="space-y-3 rounded-2xl bg-maiz-50 p-3.5 ring-1 ring-maiz-200">
      <p className="flex items-center gap-2 text-base font-bold text-amber-950"><Home className="h-5 w-5" /> ¿También le vendés directo a las casas, pasando por los vecindarios?</p>
      <div className="grid grid-cols-2 gap-2">
        {[[true, 'Sí, también'], [false, 'No, solo a tiendas']].map(([v, t]) => (
          <button key={t} type="button" onClick={() => onCambio({ ...valor, si: v })} aria-pressed={valor.si === v}
            className={cx('min-h-[48px] rounded-xl text-base font-bold ring-1', valor.si === v ? 'bg-white text-amber-950 ring-2 ring-amber-600' : 'bg-white/60 text-stone-700 ring-stone-300')}>{t}</button>
        ))}
      </div>
      {valor.si && <CamposCasas valor={valor} set={set} />}
    </div>
  )
}

function CamposCasas({ valor, set }) {
  return (
    <>
      <p className="text-sm text-amber-950">Los vecinos te van a ver en <b>Vendedores ambulantes</b> y te pueden pedir que pares en su pasaje. Tu nombre, vecindarios y días son los mismos de arriba.</p>
      <Campo etiqueta="¿Qué le vendés a las casas?"><input className={inputClase} value={valor.oficio} onChange={set('oficio')} maxLength={60} placeholder="Lo que ofrecés de casa en casa" /></Campo>
      <div className="grid grid-cols-2 gap-2">
        <Campo etiqueta="Empezás a pasar"><input type="time" className={inputClase} value={valor.hora_inicio} onChange={set('hora_inicio')} /></Campo>
        <Campo etiqueta="Terminás"><input type="time" className={inputClase} value={valor.hora_fin} onChange={set('hora_fin')} /></Campo>
      </div>
      {valor.hora_fin && valor.hora_inicio && valor.hora_fin <= valor.hora_inicio && <p className="text-sm font-semibold text-red-700">La hora de terminar tiene que ser después de la de empezar.</p>}
      <Campo etiqueta="Dónde parás (opcional)" ayuda="Separado por comas. Ej.: la cancha, la iglesia, el pasaje 4."><input className={inputClase} value={valor.paradas} onChange={set('paradas')} maxLength={300} /></Campo>
    </>
  )
}

/** Tarjeta en el Modo Proveedor: activar, cambiar o quitar la venta a las casas. */
export function TarjetaVentaCasas({ proveedor }) {
  const { avisar } = useApp()
  const ruta = useConsulta(async () => (await q(supabase.from('rutas_ambulantes').select('*').eq('proveedor_id', proveedor.id)))[0] ?? null,
    [proveedor.id], { tablas: [{ tabla: 'rutas_ambulantes', filtro: `proveedor_id=eq.${proveedor.id}` }] })
  const [editar, setEditar] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)
  const r = ruta.data
  const abrir = () => setEditar(r
    ? { si: true, oficio: r.oficio, hora_inicio: r.hora_inicio.slice(0, 5), hora_fin: r.hora_fin.slice(0, 5), paradas: (r.paradas ?? []).join(', ') }
    : { ...casasInicial(proveedor.categoria), si: true })
  const guardar = async () => {
    setGuardando(true); setError(null)
    try { await guardarCasas(proveedor.id, editar); avisar(r ? 'Cambios guardados' : 'Listo: los vecinos ya te ven en Vendedores ambulantes'); setEditar(null); ruta.recargar() } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }
  const quitar = async () => {
    try { await rpc('ruta_de_proveedor', { p_proveedor: proveedor.id, p_activa: false }); avisar('Quitamos tu venta a las casas'); setEditar(null); ruta.recargar() } catch (e) { avisar(e.message, 'error') }
  }
  if (ruta.cargando && !ruta.data) return null
  return (
    <div className="mb-4 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      {r ? (
        <>
          <p className="flex items-center gap-2 font-bold"><Home className="h-5 w-5 text-amber-700" /> También vendés a las casas</p>
          <p className="mt-0.5 text-sm text-stone-600">{r.oficio} · de {r.hora_inicio.slice(0, 5)} a {r.hora_fin.slice(0, 5)}{r.estado_aprobacion !== 'activo' ? ' · en revisión' : ''}</p>
          <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
            {r.estado_aprobacion === 'activo'
              ? <Link to="/ambulante" className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-amber-600 text-base font-black text-white"><Megaphone className="h-5 w-5" /> Voy pasando</Link>
              : <span className="flex min-h-[48px] items-center justify-center rounded-xl bg-stone-100 text-sm text-stone-600">Se activa cuando aprueben tu registro</span>}
            <Boton variante="contorno" onClick={abrir}><Pencil className="h-4 w-4" /> Cambiar</Boton>
          </div>
        </>
      ) : (
        <>
          <p className="flex items-center gap-2 font-bold"><Home className="h-5 w-5 text-amber-700" /> ¿También le vendés directo a las casas?</p>
          <p className="mt-0.5 text-sm text-stone-600">Si pasás por los pasajes vendiendo, los vecinos te pueden ver y pedirte que pares. No hace falta registrarte otra vez.</p>
          <Boton className="mt-3 w-full" onClick={abrir}><Home className="h-4 w-4" /> Sí, también vendo a las casas</Boton>
        </>
      )}
      {editar && (
        <Hoja abierta onCerrar={() => setEditar(null)} titulo="Venta a las casas"
          pie={<Boton tamano="lg" className="w-full" disabled={!casasValido(editar)} cargando={guardando} onClick={guardar}>Guardar</Boton>}>
          <div className="space-y-3">
            <CamposCasas valor={editar} set={(k) => (e) => setEditar((x) => ({ ...x, [k]: e.target.value }))} />
            <ErrorCaja error={error} />
            {r && <button type="button" onClick={quitar} className="w-full py-2 text-center text-base font-bold text-red-700 underline underline-offset-2">Ya no vendo a las casas</button>}
          </div>
        </Hoja>
      )}
    </div>
  )
}
