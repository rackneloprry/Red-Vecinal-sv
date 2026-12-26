/**
 * Agendar Cita nativo: servicio (duración/precio) → modalidad → día → bloque
 * horario disponible. Las horas ocupadas se ocultan en vivo (Realtime sobre
 * agenda_ocupada). La reserva final la valida el servidor (RPC agendar_cita).
 */
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarCheck, Store, Home, Clock } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { pedirAutorizacion } from '../lib/autorizacion.js'
import { FormUbicacion } from './Ubicacion.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { usd, hoyLocal, horaTexto, DIAS_CORTOS, minutosAhoraLocal, direccionTexto, direccionCompleta } from '../lib/formato.js'
import { Hoja, Boton, Cargando, ErrorCaja, Campo, inputClase, cx } from '../components/ui.jsx'

const PASO_MIN = 30
const DIAS_ADELANTE = 14
const aMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
const aHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

export default function AgendarCita({ comercio, servicios, onCerrar }) {
  const { ubicacion: casa, setUbicacion, zona, avisar } = useApp()
  const ubicacion = casa ?? zona
  const navigate = useNavigate()
  const [servicioId, setServicioId] = useState(servicios[0]?.id ?? '')
  const [modalidad, setModalidad] = useState('en_local')
  const [fecha, setFecha] = useState(null)
  const [hora, setHora] = useState(null)
  const [nota, setNota] = useState('')
  const [nombre, setNombre] = useState(ubicacion?.nombre ?? '')
  const [telefono, setTelefono] = useState(ubicacion?.telefono ?? '')
  const [enviando, setEnviando] = useState(false)
  const [errorEnvio, setErrorEnvio] = useState(null)
  const servicio = servicios.find((s) => s.id === servicioId)
  const duracion = servicio?.duracion_min ?? 30

  const desde = hoyLocal()
  const hasta = hoyLocal(DIAS_ADELANTE)
  const datos = useConsulta(async () => {
    const [disp, ocupadas] = await Promise.all([
      q(supabase.from('disponibilidad_servicios').select('*').eq('comercio_id', comercio.id).eq('activo', true)),
      q(supabase.from('agenda_ocupada').select('*').eq('comercio_id', comercio.id).gte('fecha', desde).lte('fecha', hasta)),
    ])
    return { disp, ocupadas }
  }, [comercio.id], { tablas: [{ tabla: 'agenda_ocupada', filtro: `comercio_id=eq.${comercio.id}` }, { tabla: 'disponibilidad_servicios', filtro: `comercio_id=eq.${comercio.id}` }] })

  const modalidadesPosibles = useMemo(() => {
    const s = new Set((datos.data?.disp ?? []).flatMap((d) => d.modalidades))
    return ['en_local', 'a_domicilio'].filter((m) => s.has(m))
  }, [datos.data])

  /** Bloques libres por día para el servicio y modalidad elegidos. */
  const dias = useMemo(() => {
    if (!datos.data) return []
    const ahora = minutosAhoraLocal()
    const lista = []
    for (let k = 0; k <= DIAS_ADELANTE; k++) {
      const f = hoyLocal(k)
      const dow = new Date(`${f}T12:00:00Z`).getUTCDay()
      const ocup = datos.data.ocupadas.filter((o) => o.fecha === f).map((o) => [aMin(o.hora_inicio), aMin(o.hora_fin)])
      const libres = new Set()
      for (const b of datos.data.disp.filter((d) => d.dia_semana === dow && d.modalidades.includes(modalidad))) {
        for (let m = aMin(b.hora_inicio); m + duracion <= aMin(b.hora_fin); m += PASO_MIN) {
          if (k === 0 && m < ahora + 15) continue
          if (ocup.some(([i, fin]) => i < m + duracion && fin > m)) continue
          libres.add(m)
        }
      }
      if (libres.size) lista.push({ fecha: f, dow, horas: [...libres].sort((a, b) => a - b) })
    }
    return lista
  }, [datos.data, modalidad, duracion])

  const diaSel = dias.find((d) => d.fecha === fecha) ?? null
  // Si la hora elegida se ocupa en vivo, se deselecciona
  const horaValida = diaSel?.horas.includes(hora) ? hora : null

  const confirmar = async () => {
    if (!(await pedirAutorizacion())) return
    setEnviando(true)
    setErrorEnvio(null)
    try {
      const cita = await rpc('agendar_cita', {
        payload: {
          servicio_id: servicioId, fecha, hora_inicio: aHHMM(horaValida), modalidad, nota,
          cliente_nombre: nombre, cliente_telefono: telefono,
          colonia_id: ubicacion.colonia_id, pasaje: direccionCompleta(ubicacion) ? ubicacion.pasaje : 'Va al local', casa: ubicacion.casa ?? '', referencia: ubicacion.referencia, lat: ubicacion.lat ?? null, lng: ubicacion.lng ?? null,
        },
      })
      avisar('¡Turno reservado! Te avisamos cuando el negocio lo confirme.')
      onCerrar()
      navigate(`/mis-pedidos?cita=${cita.id}`)
    } catch (e) {
      setErrorEnvio(e.message)
      datos.recargar()
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`Reservar turno en ${comercio.nombre}`}
      pie={<Boton tamano="lg" className="w-full" disabled={!horaValida || !servicio || (modalidad === 'a_domicilio' && !direccionCompleta(casa))} cargando={enviando} onClick={confirmar}>
        <CalendarCheck className="h-5 w-5" /> {horaValida ? `Reservar a las ${horaTexto(aHHMM(horaValida))} · ${usd(servicio?.precio)}` : 'Elegí día y hora'}
      </Boton>}>
      {datos.cargando && !datos.data ? <Cargando /> : (
        <div className="space-y-5">
          <ErrorCaja error={datos.error} onReintentar={datos.recargar} />
          <div>
            <p className="mb-2 text-sm font-semibold text-stone-700">1. Servicio</p>
            <div className="grid gap-2">
              {servicios.map((s) => (
                <button key={s.id} type="button" onClick={() => { setServicioId(s.id); setHora(null) }}
                  className={cx('flex items-center gap-3 rounded-xl border-2 px-3 py-2.5 text-left', servicioId === s.id ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200')}>
                  <span className="flex-1 text-sm font-medium text-stone-800">{s.nombre}</span>
                  <span className="flex items-center gap-1 text-xs text-stone-500"><Clock className="h-3.5 w-3.5" />{s.duracion_min ?? 30} min</span>
                  <span className="text-sm font-bold">{usd(s.precio)}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold text-stone-700">2. Modalidad</p>
            <div className="grid grid-cols-2 gap-2">
              {[{ id: 'en_local', nombre: `Ir al local (${comercio.pasaje})`, icono: Store }, { id: 'a_domicilio', nombre: 'A domicilio', icono: Home }].map((m) => {
                const posible = modalidadesPosibles.includes(m.id)
                return (
                  <button key={m.id} type="button" disabled={!posible} onClick={() => { setModalidad(m.id); setFecha(null); setHora(null) }}
                    className={cx('flex flex-col items-start gap-1 rounded-2xl border-2 p-3 text-left text-xs font-semibold disabled:opacity-40',
                      modalidad === m.id && posible ? 'border-vecinal-600 bg-vecinal-50 text-vecinal-900' : 'border-stone-200 text-stone-600')}>
                    <m.icono className="h-5 w-5" />{m.nombre}{!posible && <span className="font-normal">No disponible</span>}
                  </button>
                )
              })}
            </div>
            {modalidad === 'a_domicilio' && (direccionCompleta(casa)
              ? <p className="mt-2 text-sm text-stone-600">Te atenderán en {direccionTexto(casa)}.</p>
              : <div className="mt-3"><p className="mb-2 text-base font-bold">¿A dónde llegan?</p><FormUbicacion inicial={casa ?? { colonia_id: ubicacion.colonia_id }} textoBoton="Usar esta dirección" onGuardar={(u) => { setUbicacion({ ...casa, ...u }); avisar('Dirección guardada') }} /></div>)}
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold text-stone-700">3. Día</p>
            {dias.length === 0 ? <p className="rounded-xl bg-stone-50 p-3 text-sm text-stone-500">No hay horarios libres en las próximas 2 semanas para esta modalidad.</p> : (
              <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 pb-1">
                {dias.map((d) => (
                  <button key={d.fecha} type="button" onClick={() => { setFecha(d.fecha); setHora(null) }}
                    className={cx('flex w-16 shrink-0 flex-col items-center rounded-2xl border-2 py-2', fecha === d.fecha ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200 bg-white')}>
                    <span className="text-[11px] font-semibold uppercase text-stone-500">{d.fecha === desde ? 'Hoy' : DIAS_CORTOS[d.dow]}</span>
                    <span className="text-lg font-extrabold text-stone-900">{Number(d.fecha.slice(8))}</span>
                    <span className="text-[10px] text-vecinal-700">{d.horas.length} libres</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {diaSel && (
            <div>
              <p className="mb-2 text-sm font-semibold text-stone-700">4. Hora <span className="font-normal text-stone-500">(se actualiza en vivo)</span></p>
              <div className="grid grid-cols-3 gap-2">
                {diaSel.horas.map((m) => (
                  <button key={m} type="button" onClick={() => setHora(m)}
                    className={cx('rounded-xl border-2 py-2.5 text-sm font-bold', horaValida === m ? 'border-vecinal-600 bg-vecinal-600 text-white' : 'border-stone-200 text-stone-700')}>
                    {horaTexto(aHHMM(m))}
                  </button>
                ))}
              </div>
            </div>
          )}
          {horaValida != null && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Campo etiqueta="Tu nombre"><input className={inputClase} value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={40} /></Campo>
                <Campo etiqueta="Teléfono"><input className={inputClase} inputMode="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} maxLength={15} /></Campo>
              </div>
              <textarea className={cx(inputClase, 'min-h-[60px] text-sm')} placeholder="Nota (opcional): ej. corte degradado bajo" value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} />
            </div>
          )}
          <ErrorCaja error={errorEnvio} />
        </div>
      )}
    </Hoja>
  )
}
