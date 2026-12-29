/** Los días que el vecino pidió a un oficio: espera, acepta los que le proponen, elige otros o cancela (migración 041). */
import { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { hoySV, textoDias } from '../lib/agendaDias.js'
import { cuandoVisita, useAbrirChat } from '../lib/trabajos.js'
import { Boton, Confirmar } from '../components/ui.jsx'
import { VerFotos } from '../components/FotosPrivadas.jsx'
import ChatTrabajo, { BotonEscribir, PorContestar, textoContactar } from '../components/ChatTrabajo.jsx'
import PedirDias from '../components/PedirDias.jsx'
import { TarjetaAgenda } from './TarjetaAgenda.jsx'

const corto = (n) => n?.split(' —')[0] ?? 'El oficio'

/** Mis solicitudes de días. Las que canceló el negocio se ven 3 días. */
export function useMisDias(uid) {
  return useConsulta(async () => {
    const f = await q(supabase.from('solicitudes_dias').select('*, comercios(id, nombre, dias_laborales, telefono_contacto), mensajes_dias(id, rol, texto, audio_path, leido_at, created_at)').eq('cliente_id', uid).order('created_at', { ascending: false }).limit(20))
    const hace3 = Date.now() - 3 * 864e5
    return f.filter((s) => s.estado !== 'cancelada' || (s.cancelada_por === 'negocio' && new Date(s.updated_at) > hace3))
  }, [uid], { activo: Boolean(uid), tablas: uid ? [{ tabla: 'solicitudes_dias', filtro: `cliente_id=eq.${uid}` }, { tabla: 'mensajes_dias' }] : [] })
}

/** tarjeta(s) dibuja una solicitud; hojas trae su chat, el calendario y la confirmación. */
export function useTarjetasDias(d) {
  const { avisar } = useApp()
  const [otros, setOtros] = useState(null)
  const [cancelar, setCancelar] = useState(null)
  const [chat, setChat] = useState(null)
  useAbrirChat(Boolean(d.data), (id) => setChat(d.data.find((s) => s.id === id) ?? null), 'hablardias')
  const hacer = async (fn, texto) => { try { await fn(); avisar(texto) } catch (e) { avisar(e.message, 'error') } finally { d.recargar() } }
  const tarjeta = (s, pasada = false) => {
    const quien = corto(s.comercios?.nombre)
    const sinRespuesta = s.estado === 'pendiente' && s.desde < hoySV()
    const vence = s.guardado_hasta && new Date(s.guardado_hasta) > new Date()
    const propone = s.estado === 'propuesta'
    const estado = propone ? 'responder' : s.estado === 'aprobada' ? (pasada ? 'terminada' : 'confirmada') : s.estado === 'cancelada' ? 'cancelada' : 'espera'
    return (
      <TarjetaAgenda key={s.id} estado={estado} nombre={quien} texto={s.descripcion}
        etiqueta={propone ? 'Te propone otros días' : s.estado === 'cancelada' ? 'No puede esos días' : sinRespuesta ? 'La fecha pasó sin respuesta' : undefined}
        cuando={propone ? (s.prop_dias ? textoDias(s.prop_dias) : 'Elegí otros días') : textoDias(s.dias)}>
        <VerFotos rutas={s.fotos} />
        {propone && s.movida_por && <p className="mt-1 text-[15px] text-stone-700">Los días que pediste ya no están libres.</p>}
        {propone && s.prop_dias && vence && <p className="mt-1 text-sm text-stone-600">Te los guardamos hasta el {cuandoVisita(s.guardado_hasta)}</p>}
        {propone && s.aprobada_at && <p className="mt-1 text-sm text-stone-600">Mientras no respondás, seguís con {textoDias(s.dias)}.</p>}
        {s.estado === 'cancelada' && <p className="mt-1 text-[15px] text-stone-700">{s.motivo ? `${s.motivo}. ` : ''}Podés publicar lo que necesitás y otros te mandan precio.</p>}
        {s.estado !== 'cancelada' && !pasada && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <PorContestar mensajes={s.mensajes_dias} rol="cliente" />
            {propone && s.prop_dias && <Boton onClick={() => hacer(() => rpc('aceptar_dias', { p_id: s.id }), 'Listo, esos días son tuyos')}>Acepto esos días</Boton>}
            <BotonEscribir texto={textoContactar(s.mensajes_dias, 'cliente')} sinLeer={s.mensajes_dias.filter((m) => m.rol === 'comercio' && !m.leido_at).length} onClick={() => setChat(s)} />
            <Boton variante="contorno" onClick={() => setOtros(s)}>{propone || sinRespuesta ? 'Elegir otros' : 'Cambiar días'}</Boton>
            <button type="button" onClick={() => setCancelar(s)} className="min-h-[44px] px-2 text-sm font-bold text-stone-600 underline">Cancelar</button>
          </div>
        )}
      </TarjetaAgenda>
    )
  }
  const hojas = (
    <>
      {chat && <ChatTrabajo trabajo={chat} rol="cliente" telefono={chat.comercios?.telefono_contacto} titulo={corto(chat.comercios?.nombre)} onCerrar={() => { setChat(null); d.recargar() }} />}
      {otros && <PedirDias comercio={otros.comercios} solicitud={otros} onCerrar={() => setOtros(null)} onListo={d.recargar} />}
      <Confirmar abierta={Boolean(cancelar)} peligro titulo="¿Cancelar tu solicitud?" texto="Esos días quedan libres para otra persona." textoOk="Sí, cancelar" onCancelar={() => setCancelar(null)}
        onOk={() => { const s = cancelar; setCancelar(null); hacer(() => rpc('cancelar_dias', { p_id: s.id }), 'Solicitud cancelada') }} />
    </>
  )
  return { tarjeta, hojas }
}
