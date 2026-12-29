/** Días y horas libres de un negocio con citas. Lo usan "Hacer cita" y "Reagendar". */
import { useMemo, useState } from 'react'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hoyLocal, horaTexto, DIAS_CORTOS, minutosAhoraLocal } from '../lib/formato.js'
import { cx } from '../components/ui.jsx'

const PASO_MIN = 30
export const DIAS_ADELANTE = 14
const aMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
const aHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

export function useAgendaDe(comercioId) {
  return useConsulta(async () => {
    const [disp, ocupadas] = await Promise.all([
      q(supabase.from('disponibilidad_servicios').select('*').eq('comercio_id', comercioId).eq('activo', true)),
      q(supabase.from('agenda_ocupada').select('*').eq('comercio_id', comercioId).gte('fecha', hoyLocal()).lte('fecha', hoyLocal(DIAS_ADELANTE))),
    ])
    return { disp, ocupadas }
  }, [comercioId], { tablas: [{ tabla: 'agenda_ocupada', filtro: `comercio_id=eq.${comercioId}` }, { tabla: 'disponibilidad_servicios', filtro: `comercio_id=eq.${comercioId}` }] })
}

/** cita: la que se está cambiando. Su propia hora no estorba, pero tampoco se ofrece. */
export function useHorasLibres(datos, modalidad, duracion, cita = null) {
  const [fecha, setFecha] = useState(null)
  const [hora, setHora] = useState(null)
  const dias = useMemo(() => {
    if (!datos) return []
    const ahora = minutosAhoraLocal()
    const lista = []
    for (let k = 0; k <= DIAS_ADELANTE; k++) {
      const f = hoyLocal(k)
      const dow = new Date(`${f}T12:00:00Z`).getUTCDay()
      const ocup = datos.ocupadas.filter((o) => o.fecha === f && o.cita_id !== cita?.id).map((o) => [aMin(o.hora_inicio), aMin(o.hora_fin)])
      const libres = new Set()
      for (const b of datos.disp.filter((d) => d.dia_semana === dow && d.modalidades.includes(modalidad))) {
        for (let m = aMin(b.hora_inicio); m + duracion <= aMin(b.hora_fin); m += PASO_MIN) {
          if (k === 0 && m < ahora + 15) continue
          if (cita?.fecha === f && aMin(cita.hora_inicio) === m) continue
          if (ocup.some(([i, fin]) => i < m + duracion && fin > m)) continue
          libres.add(m)
        }
      }
      if (libres.size) lista.push({ fecha: f, dow, horas: [...libres].sort((a, b) => a - b) })
    }
    return lista
  }, [datos, modalidad, duracion, cita])
  const dia = dias.find((d) => d.fecha === fecha) ?? null
  // Si la hora elegida se ocupa en vivo, se deselecciona
  const elegida = dia?.horas.includes(hora) ? { fecha, hora: aHHMM(hora) } : null
  return { dias, dia, hora, elegida, elegirDia: (f) => { setFecha(f); setHora(null) }, elegirHora: setHora }
}

export function ElegirHora({ dias, dia, hora, elegida, elegirDia, elegirHora, numeros = true }) {
  return (
    <>
      <div>
        <p className="mb-2 text-sm font-semibold text-stone-700">{numeros && '3. '}Día</p>
        {dias.length === 0 ? <p className="rounded-xl bg-stone-50 p-3 text-sm text-stone-500">No hay horas libres en las próximas 2 semanas.</p> : (
          <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 pb-1">
            {dias.map((d) => (
              <button key={d.fecha} type="button" onClick={() => elegirDia(d.fecha)}
                className={cx('flex w-16 shrink-0 flex-col items-center rounded-2xl border-2 py-2', dia?.fecha === d.fecha ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200 bg-white')}>
                <span className="text-[11px] font-semibold uppercase text-stone-500">{d.fecha === hoyLocal() ? 'Hoy' : DIAS_CORTOS[d.dow]}</span>
                <span className="text-lg font-extrabold text-stone-900">{Number(d.fecha.slice(8))}</span>
                <span className="text-[10px] text-vecinal-700">{d.horas.length} libres</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {dia && (
        <div>
          <p className="mb-2 text-sm font-semibold text-stone-700">{numeros && '4. '}Hora</p>
          <div className="grid grid-cols-3 gap-2">
            {dia.horas.map((m) => (
              <button key={m} type="button" onClick={() => elegirHora(m)}
                className={cx('min-h-[48px] rounded-xl border-2 text-sm font-bold', elegida && hora === m ? 'border-vecinal-600 bg-vecinal-600 text-white' : 'border-stone-200 text-stone-700')}>
                {horaTexto(aHHMM(m))}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
