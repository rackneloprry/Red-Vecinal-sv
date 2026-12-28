/** Los días que el vecino pidió a un oficio: espera, acepta los que le proponen, elige otros o cancela (migración 041). */
import { useState } from 'react'
import { CalendarCheck, CalendarClock, CalendarX } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hoySV, textoDias } from '../lib/agendaDias.js'
import { cuandoVisita, useAbrirChat } from '../lib/trabajos.js'
import { Boton, Confirmar, cx } from '../components/ui.jsx'
import { VerFotos } from '../components/FotosPrivadas.jsx'
import ChatTrabajo, { BotonEscribir, PorContestar, textoContactar } from '../components/ChatTrabajo.jsx'
import PedirDias from '../components/PedirDias.jsx'

/** Mis solicitudes de días. La consulta va aparte para contar lo nuevo sin mostrar la lista. */
export function useMisDias(uid) {
  return useConsulta(async () => {
    const f = await q(supabase.from('solicitudes_dias').select('*, comercios(id, nombre, dias_laborales, telefono_contacto), mensajes_dias(id, rol, texto, audio_path, leido_at, created_at)').eq('cliente_id', uid).order('created_at', { ascending: false }).limit(20))
    const hace3 = Date.now() - 3 * 864e5
    return f.filter((s) => (s.estado === 'cancelada' ? s.cancelada_por === 'negocio' && new Date(s.updated_at) > hace3 : s.estado !== 'aprobada' || s.hasta >= hoySV()))
  }, [uid], { activo: Boolean(uid), tablas: uid ? [{ tabla: 'solicitudes_dias', filtro: `cliente_id=eq.${uid}` }, { tabla: 'mensajes_dias' }] : [] })
}
export const diasNuevos = (d) => (d ?? []).filter((s) => s.estado === 'propuesta' || s.mensajes_dias.some((m) => m.rol === 'comercio' && !m.leido_at)).length

export default function MisDias({ d }) {
  const { avisar } = useApp()
  const [otros, setOtros] = useState(null)
  const [cancelar, setCancelar] = useState(null)
  const [chat, setChat] = useState(null)
  useAbrirChat(Boolean(d.data), (id) => setChat(d.data.find((s) => s.id === id) ?? null), 'hablardias')
  const hacer = async (fn, texto) => { try { await fn(); avisar(texto) } catch (e) { avisar(e.message, 'error') } finally { d.recargar() } }
  return (
    <>
      {(d.data ?? []).map((s) => {
        const quien = s.comercios?.nombre?.split(' —')[0] ?? 'El oficio'
        const paso = s.estado === 'pendiente' && s.desde < hoySV()
        const vence = s.guardado_hasta && new Date(s.guardado_hasta) > new Date()
        const [Icono, tono, titulo] = s.estado === 'aprobada' ? [CalendarCheck, 'ring-vecinal-500 ring-2', `${quien} aprobó tus días`]
          : s.estado === 'propuesta' ? [CalendarClock, 'ring-comal-500 ring-2', s.movida_por ? `Esos días ya no están. ${quien} te ofrece:` : `${quien} te propone:`]
          : s.estado === 'cancelada' ? [CalendarX, 'ring-stone-200', `${quien} no puede esos días`]
          : [CalendarClock, 'ring-stone-200', paso ? 'La fecha pasó sin respuesta' : `Falta que ${quien} lo apruebe`]
        return (
          <article key={s.id} className={cx('rounded-2xl bg-white p-4 ring-1', tono)}>
            <p className="flex items-start gap-2 text-[15px] font-bold text-stone-700"><Icono className="h-5 w-5 shrink-0" /> {titulo}</p>
            <p className={cx('mt-1 text-lg font-black leading-snug first-letter:uppercase', s.estado === 'cancelada' ? 'text-stone-500 line-through' : 'text-stone-900')}>
              {s.estado === 'propuesta' ? (s.prop_dias ? textoDias(s.prop_dias) : 'Elegí otros días') : textoDias(s.dias)}</p>
            <p className="line-clamp-2 text-[15px] text-stone-600">{s.descripcion}</p>
            <VerFotos rutas={s.fotos} />
            {s.estado === 'propuesta' && s.prop_dias && vence && <p className="mt-1 text-sm text-stone-600">Te los guardamos hasta el {cuandoVisita(s.guardado_hasta)}</p>}
            {s.estado === 'propuesta' && s.aprobada_at && <p className="mt-1 text-sm text-stone-600">Mientras no respondás, seguís con {textoDias(s.dias)}.</p>}
            {s.estado === 'cancelada' ? <p className="mt-1 text-[15px] text-stone-700">{s.motivo ? `${s.motivo}. ` : ''}Podés publicar lo que necesitás y otros te mandan precio.</p> : (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <PorContestar mensajes={s.mensajes_dias} rol="cliente" />
                {s.estado === 'propuesta' && s.prop_dias && <Boton onClick={() => hacer(() => rpc('aceptar_dias', { p_id: s.id }), 'Listo, esos días son tuyos')}>Acepto esos días</Boton>}
                <BotonEscribir texto={textoContactar(s.mensajes_dias, 'cliente')} sinLeer={s.mensajes_dias.filter((m) => m.rol === 'comercio' && !m.leido_at).length} onClick={() => setChat(s)} />
                <Boton variante="contorno" onClick={() => setOtros(s)}>{s.estado === 'propuesta' || paso ? 'Elegir otros' : 'Cambiar días'}</Boton>
                <button type="button" onClick={() => setCancelar(s)} className="min-h-[44px] px-2 text-sm font-bold text-stone-600 underline">Cancelar</button>
              </div>
            )}
          </article>
        )
      })}
      {chat && <ChatTrabajo trabajo={chat} rol="cliente" telefono={chat.comercios?.telefono_contacto} titulo={chat.comercios?.nombre?.split(' —')[0] ?? 'Chat'} onCerrar={() => { setChat(null); d.recargar() }} />}
      {otros && <PedirDias comercio={otros.comercios} solicitud={otros} onCerrar={() => setOtros(null)} onListo={d.recargar} />}
      <Confirmar abierta={Boolean(cancelar)} peligro titulo="¿Cancelar tu solicitud?" texto="Esos días quedan libres para otra persona." textoOk="Sí, cancelar" onCancelar={() => setCancelar(null)}
        onOk={() => { const s = cancelar; setCancelar(null); hacer(() => rpc('cancelar_dias', { p_id: s.id }), 'Solicitud cancelada') }} />
    </>
  )
}
