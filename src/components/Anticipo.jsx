/**
 * Anticipos protegidos SIN custodia (migración 029). Red Vecinal no guarda el dinero:
 * el vecino le paga directo al negocio y la app registra, protege y media en reclamos.
 */
import { useState } from 'react'
import { HandCoins, ShieldAlert } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { useConfigRed } from '../hooks/useConfigRed.js'
import { usd, fechaHora } from '../lib/formato.js'
import { Boton, Hoja, Campo, inputClase, cx } from './ui.jsx'
import { HojaMotivo } from './Motivo.jsx'

export const AVISO_SIN_CUSTODIA = 'Red Vecinal no guarda este dinero: se lo pagás directo al negocio. Queda registrado en la app y, si el negocio no cumple, podés reclamar.'

/** Anticipos de una lista de pedidos, en vivo. Devuelve { [pedido_id]: anticipo } */
export function useAnticipos({ comercioId, clienteId }) {
  const r = useConsulta(
    () => {
      let c = supabase.from('anticipos').select('*').order('created_at', { ascending: false })
      if (comercioId) c = c.eq('comercio_id', comercioId)
      if (clienteId) c = c.eq('cliente_id', clienteId)
      return q(c.limit(100))
    },
    [comercioId, clienteId],
    { activo: Boolean(comercioId || clienteId), tablas: comercioId ? [{ tabla: 'anticipos', filtro: `comercio_id=eq.${comercioId}` }] : clienteId ? [{ tabla: 'anticipos', filtro: `cliente_id=eq.${clienteId}` }] : [] },
  )
  const porPedido = {}
  for (const a of r.data ?? []) if (!porPedido[a.pedido_id]) porPedido[a.pedido_id] = a
  return { porPedido, lista: r.data ?? [], recargar: r.recargar }
}

const llamar = async (avisar, fn, args, ok) => {
  try { await rpc(fn, args); if (ok) avisar(ok); return true } catch (e) { avisar(e.message, 'error'); return false }
}

/** Lo que se cobra al entregar, descontando el anticipo */
export const aCobrar = (p) => Math.max(0, Number(p.total) - Number(p.anticipo_pagado || 0))

export function HojaPedirAnticipo({ pedido, onCerrar, onListo }) {
  const { avisar } = useApp()
  const { anticipoMaxPct, anticipoMaxMonto } = useConfigRed()
  const max = Math.min(Math.round(Number(pedido.total) * anticipoMaxPct) / 100, anticipoMaxMonto)
  const [monto, setMonto] = useState('')
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const m = Number(String(monto).replace(',', '.'))
  const enviar = async () => {
    setEnviando(true)
    if (await llamar(avisar, 'solicitar_anticipo', { p_pedido: pedido.id, p_monto: m, p_nota: nota.trim() || null }, 'Anticipo pedido. El vecino decide si lo da.')) onListo?.()
    setEnviando(false)
  }
  return (
    <Hoja abierta onCerrar={onCerrar} titulo="Pedir un anticipo"
      pie={<Boton tamano="lg" className="w-full" disabled={!(m > 0 && m <= max)} cargando={enviando} onClick={enviar}><HandCoins className="h-5 w-5" /> Pedir {m > 0 ? usd(m) : 'anticipo'}</Boton>}>
      <div className="space-y-3">
        <p className="text-sm text-stone-600">Para pedidos a la medida o que te cuestan material. El vecino te lo paga directo (efectivo o transferencia) y vos confirmás cuando te llegue. Si el pedido se cancela, tenés <b>48 horas</b> para devolverlo; si el vecino canceló tarde, primero se descuenta la multa.</p>
        <Campo etiqueta={`Monto (máximo ${usd(max)}: ${anticipoMaxPct} % del pedido, hasta ${usd(anticipoMaxMonto)})`}>
          <input className={inputClase} inputMode="decimal" placeholder={`Ej. ${usd(max)}`} value={monto} onChange={(e) => setMonto(e.target.value)} />
        </Campo>
        <Campo etiqueta="¿Para qué es? (lo ve el vecino)">
          <input className={inputClase} maxLength={200} placeholder="Ej. para comprar la tela" value={nota} onChange={(e) => setNota(e.target.value)} />
        </Campo>
        {m > max && <p className="text-sm font-semibold text-red-700">El máximo es {usd(max)}.</p>}
      </div>
    </Hoja>
  )
}

/** Bloque del anticipo en el ticket del negocio */
export function AnticipoNegocio({ a }) {
  const { avisar } = useApp()
  const [reclamo, setReclamo] = useState(false)
  if (!a || ['rechazado', 'cancelado'].includes(a.estado)) {
    return a?.estado === 'rechazado' ? <p className="mt-2 rounded-lg bg-stone-100 px-2.5 py-1.5 text-xs text-stone-700">El vecino no aceptó dar anticipo. Podés hacer el pedido igual o cancelarlo.</p> : null
  }
  return (
    <div className={cx('mt-2 rounded-xl px-3 py-2 text-sm ring-1', a.estado === 'en_reclamo' ? 'bg-red-50 ring-red-200' : 'bg-violet-50 ring-violet-200')}>
      <p className="flex items-center gap-1.5 font-bold text-violet-950"><HandCoins className="h-4 w-4" /> Anticipo {usd(a.monto)}{a.nota ? ` · ${a.nota}` : ''}</p>
      {a.estado === 'solicitado' && <p className="text-xs text-violet-900">Esperando que el vecino lo pague.</p>}
      {a.estado === 'pagado' && (
        <>
          <p className="text-xs text-violet-900">El vecino dice que lo pagó por {a.metodo}. ¿Te llegó?</p>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <Boton tamano="sm" onClick={() => llamar(avisar, 'confirmar_anticipo', { p_anticipo: a.id, p_recibido: true }, 'Anticipo confirmado')}>Sí, me llegó</Boton>
            <Boton tamano="sm" variante="contorno" onClick={() => llamar(avisar, 'confirmar_anticipo', { p_anticipo: a.id, p_recibido: false }, 'Abrimos un reclamo: Red Vecinal lo revisa')}>No me llegó</Boton>
          </div>
        </>
      )}
      {['confirmado', 'aplicado'].includes(a.estado) && <p className="text-xs font-semibold text-violet-900">Recibido ✓ · se descuenta de lo que se cobra al entregar.</p>}
      {a.estado === 'por_devolver' && <p className="text-xs font-semibold text-red-800">Tenés que devolver {usd(a.monto_devolver)} antes de {fechaHora(a.devolver_antes)}.</p>}
      {a.estado === 'en_reclamo' && <p className="flex items-center gap-1 text-xs font-semibold text-red-800"><ShieldAlert className="h-3.5 w-3.5" />En reclamo: {a.reclamo}. Red Vecinal lo está revisando.</p>}
      {['confirmado', 'aplicado'].includes(a.estado) && (
        <button type="button" onClick={() => setReclamo(true)} className="mt-1 text-xs font-semibold text-stone-500 underline">Reportar un problema con el anticipo</button>
      )}
      {reclamo && <HojaMotivo titulo="Reclamo del anticipo" opciones={['El vecino no pagó todo', 'Pagó otra cantidad']} textoOk="Enviar a Red Vecinal"
        explicacion="Red Vecinal revisa ambos lados y decide." onCerrar={() => setReclamo(false)}
        onConfirmar={async (m) => { if (await llamar(avisar, 'reclamar_anticipo', { p_anticipo: a.id, p_texto: m }, 'Reclamo enviado')) setReclamo(false) }} />}
    </div>
  )
}

/** Anticipos que el negocio tiene que devolver (de pedidos cancelados) */
export function AnticiposPorDevolver({ comercio }) {
  const { avisar } = useApp()
  const { lista, recargar } = useAnticipos({ comercioId: comercio.id })
  const pend = lista.filter((a) => a.estado === 'por_devolver')
  if (!pend.length) return null
  return (
    <section className="rounded-2xl bg-red-50 p-3 ring-1 ring-red-200">
      <p className="text-sm font-black text-red-950">Anticipos por devolver ({pend.length})</p>
      <ul className="mt-2 space-y-2">
        {pend.map((a) => {
          const vencido = new Date(a.devolver_antes) < new Date()
          return (
            <li key={a.id} className="rounded-xl bg-white p-2.5 text-sm ring-1 ring-red-100">
              <p><b>{usd(a.monto_devolver)}</b> de un anticipo de {usd(a.monto)} · {vencido ? <b className="text-red-700">¡vencido!</b> : `antes de ${fechaHora(a.devolver_antes)}`}</p>
              <p className="text-xs text-stone-600">Devolvéselo al vecino como te lo pagó y marcalo aquí. Mientras tengas uno vencido no podés pedir anticipos.</p>
              <Boton tamano="sm" className="mt-2 w-full" onClick={async () => { if (await llamar(avisar, 'marcar_anticipo_devuelto', { p_anticipo: a.id }, 'Marcado como devuelto')) recargar() }}>Ya se lo devolví</Boton>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Bloque del anticipo en la tarjeta del vecino */
export function AnticipoVecino({ a, nombreNegocio }) {
  const { avisar } = useApp()
  const [pagar, setPagar] = useState(false)
  const [reclamo, setReclamo] = useState(false)
  if (!a || ['rechazado', 'cancelado'].includes(a.estado)) return null
  return (
    <div className={cx('mt-3 rounded-2xl p-3 text-sm ring-2', a.estado === 'solicitado' ? 'bg-violet-50 ring-violet-300' : a.estado === 'por_devolver' || a.estado === 'en_reclamo' ? 'bg-red-50 ring-red-200' : 'bg-violet-50 ring-violet-100')}>
      <p className="flex items-center gap-1.5 font-black text-violet-950"><HandCoins className="h-4 w-4" /> {a.estado === 'solicitado' ? `${nombreNegocio} te pide un anticipo de ${usd(a.monto)}` : `Anticipo de ${usd(a.monto)}`}</p>
      {a.nota && <p className="text-violet-900">“{a.nota}”</p>}
      {a.estado === 'solicitado' && (
        <>
          <p className="mt-1 text-xs text-violet-900">{AVISO_SIN_CUSTODIA}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Boton tamano="sm" onClick={() => setPagar(true)}>Ya lo pagué</Boton>
            <Boton tamano="sm" variante="contorno" onClick={() => llamar(avisar, 'responder_anticipo', { p_anticipo: a.id, p_pague: false }, 'Le avisamos al negocio')}>No quiero dar anticipo</Boton>
          </div>
        </>
      )}
      {a.estado === 'pagado' && <p className="text-xs text-violet-900">Esperando que el negocio confirme que le llegó.</p>}
      {a.estado === 'confirmado' && <p className="text-xs font-semibold text-violet-900">El negocio confirmó que lo recibió ✓ Se descuenta de lo que pagás al recibir.</p>}
      {a.estado === 'aplicado' && <p className="text-xs text-violet-900">Se usó en tu pedido ✓</p>}
      {a.estado === 'por_devolver' && <p className="text-xs font-semibold text-red-800">El negocio te tiene que devolver {usd(a.monto_devolver)} antes de {fechaHora(a.devolver_antes)}.</p>}
      {a.estado === 'devuelto' && <p className="text-xs text-violet-900">El negocio dice que ya te lo devolvió.</p>}
      {a.estado === 'en_reclamo' && <p className="text-xs font-semibold text-red-800">En reclamo: Red Vecinal lo está revisando.</p>}
      {a.estado === 'resuelto' && a.resolucion && <p className="text-xs text-violet-900">Red Vecinal lo resolvió: {a.resolucion}</p>}
      {['pagado', 'confirmado', 'por_devolver', 'devuelto', 'aplicado'].includes(a.estado) && (
        <button type="button" onClick={() => setReclamo(true)} className="mt-1 text-xs font-semibold text-red-700 underline">{a.estado === 'devuelto' ? 'No me lo devolvieron' : 'Tengo un problema con el anticipo'}</button>
      )}
      {pagar && (
        <Hoja abierta onCerrar={() => setPagar(false)} titulo="¿Cómo lo pagaste?">
          <p className="mb-3 text-sm text-stone-600">{AVISO_SIN_CUSTODIA}</p>
          <div className="grid gap-2">
            {[['efectivo', 'En efectivo'], ['transferencia', 'Por transferencia']].map(([m, t]) => (
              <Boton key={m} tamano="lg" variante="contorno" onClick={async () => { if (await llamar(avisar, 'responder_anticipo', { p_anticipo: a.id, p_pague: true, p_metodo: m }, 'Listo. El negocio va a confirmar que le llegó.')) setPagar(false) }}>{t}</Boton>
            ))}
          </div>
        </Hoja>
      )}
      {reclamo && <HojaMotivo titulo="Reclamo del anticipo" opciones={['No me devolvieron el dinero', 'El negocio no cumplió', 'Pagué y no lo reconocen']} textoOk="Enviar a Red Vecinal"
        explicacion="Red Vecinal revisa ambos lados. Si el negocio tiene que devolverlo, tiene 48 horas y puede quedar pausado." onCerrar={() => setReclamo(false)}
        onConfirmar={async (m) => { if (await llamar(avisar, 'reclamar_anticipo', { p_anticipo: a.id, p_texto: m }, 'Reclamo enviado')) setReclamo(false) }} />}
    </div>
  )
}
