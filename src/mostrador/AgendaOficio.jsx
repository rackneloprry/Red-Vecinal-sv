/**
 * Agenda por días para oficios (albañil, fontanero, fletes, alquiler de sillas…).
 * El oficio marca los días que ya tiene trabajo (con una nota privada que solo él ve),
 * abre días extra y edita sus días laborales, su tarifa de referencia y su teléfono.
 * El vecino solo ve "libre / ocupado"; el precio se arregla directo con él.
 */
import { useState } from 'react'
import { CalendarDays, BadgeDollarSign, Save, Lock } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { diasDeAgenda, hoySV, sumarDias, DIAS_CORTOS, DIAS_LARGOS, diaSemana, fechaCorta } from '../lib/agendaDias.js'
import { PasarMes } from '../components/PedirDias.jsx'
import { EditarTrabajosHechos } from '../components/TrabajosHechos.jsx'
import TelefonoPublico from '../components/TelefonoPublico.jsx'
import { Boton, Hoja, Campo, Cargando, ErrorCaja, Interruptor, cx, inputClase } from '../components/ui.jsx'

export default function AgendaOficio({ comercio, onActualizar }) {
  const { avisar } = useApp()
  const desde = hoySV()
  const marcas = useConsulta(() => q(supabase.from('agenda_oficios').select('*').eq('comercio_id', comercio.id)
    .gte('fecha', desde).lte('fecha', sumarDias(desde, 90)).order('fecha')), [comercio.id, desde],
  { tablas: [{ tabla: 'agenda_oficios', filtro: `comercio_id=eq.${comercio.id}` }] })
  const [dia, setDia] = useState(null)
  const [datos, setDatos] = useState({ tarifa: comercio.tarifa_referencia ?? '', dias: comercio.dias_laborales ?? [1, 2, 3, 4, 5, 6] })
  const [guardando, setGuardando] = useState(false)

  const [pagina, setPagina] = useState(0)
  const dias = diasDeAgenda({ ...comercio, dias_laborales: datos.dias }, marcas.data ?? [], 90, desde).slice(pagina * 30, pagina * 30 + 30)
  const primero = diaSemana(dias[0].fecha)
  const ocupados = dias.filter((d) => d.estado === 'ocupado').length

  const guardarDatos = async () => {
    setGuardando(true)
    const ok = await onActualizar({ tarifa_referencia: datos.tarifa.trim() || null, dias_laborales: [...datos.dias].sort() })
    if (ok) avisar('Datos guardados')
    setGuardando(false)
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <h2 className="flex items-center gap-2 text-lg font-extrabold"><CalendarDays className="h-5 w-5 text-vecinal-700" /> Mis días</h2>
        <p className="text-sm text-stone-600">Tocá un día para marcarlo <b className="text-red-700">ocupado</b> (con una nota que solo vos ves) o para liberarlo. Los vecinos piden tus días libres y vos los aprobás.</p>
        {marcas.error && <ErrorCaja error={marcas.error} onReintentar={marcas.recargar} />}
        {marcas.cargando && !marcas.data ? <Cargando /> : (
          <>
            <div className="mt-2"><PasarMes dias={dias} pagina={pagina} paginas={3} onChange={setPagina} /></div>
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-stone-400">{DIAS_CORTOS.map((d) => <span key={d}>{d}</span>)}</div>
            <div className="mt-1 grid grid-cols-7 gap-1">
              {Array.from({ length: primero }, (_, i) => <span key={`v${i}`} />)}
              {dias.map((d, i) => (
                <button key={d.fecha} type="button" onClick={() => setDia(d)}
                  className={cx('relative flex aspect-square flex-col items-center justify-center rounded-lg text-sm font-bold',
                    d.estado === 'libre' ? 'bg-vecinal-100 text-vecinal-900' : d.estado === 'ocupado' ? 'bg-red-100 text-red-700' : 'bg-stone-100 text-stone-400',
                    i === 0 && pagina === 0 && 'ring-2 ring-stone-900')}>
                  {Number(d.fecha.slice(8))}
                  {d.nota && <Lock className="absolute right-0.5 top-0.5 h-2.5 w-2.5" />}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-stone-500">{ocupados} día{ocupados === 1 ? '' : 's'} ocupado{ocupados === 1 ? '' : 's'} en estos 30 días.</p>
          </>
        )}
      </div>

      <div className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <h3 className="font-bold">Lo que ven los vecinos</h3>
        <div>
          <span className="mb-1 block text-sm font-semibold text-stone-700">Días que trabajás</span>
          <div className="grid grid-cols-7 gap-1">
            {DIAS_CORTOS.map((n, i) => (
              <button key={n} type="button" onClick={() => setDatos((x) => ({ ...x, dias: x.dias.includes(i) ? x.dias.filter((d) => d !== i) : [...x.dias, i] }))}
                className={cx('rounded-lg py-2 text-xs font-bold ring-1', datos.dias.includes(i) ? 'bg-vecinal-700 text-white ring-vecinal-700' : 'bg-white text-stone-500 ring-stone-300')}>{n}</button>
            ))}
          </div>
        </div>
        <Campo etiqueta={<span className="flex items-center gap-1"><BadgeDollarSign className="h-4 w-4" /> Tarifa de referencia (opcional)</span>} ayuda='Si lo dejás vacío dice "A convenir".'>
          <input className={inputClase} maxLength={60} placeholder="Ej. $25 / día · Visita desde $10" value={datos.tarifa} onChange={(e) => setDatos((x) => ({ ...x, tarifa: e.target.value }))} />
        </Campo>
        {comercio.fotos_trabajos !== undefined && <EditarTrabajosHechos comercio={comercio} onActualizar={onActualizar} />}
        <TelefonoPublico comercio={comercio} onActualizar={onActualizar} />
        <div className="space-y-1 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
          <Interruptor id="recibe-llamadas" activo={comercio.recibe_llamadas !== false} onChange={(v) => onActualizar({ recibe_llamadas: v })} etiqueta="Recibir llamadas por la app" />
          <p className="text-sm text-stone-600">Suena con la app abierta. Si está cerrada, te llega un aviso. Nadie ve tu número.</p>
        </div>
        {comercio.recibe_fotos != null && (
          <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
            <Interruptor id="recibe-fotos" activo={comercio.recibe_fotos !== false} onChange={(v) => onActualizar({ recibe_fotos: v })} etiqueta="Recibir fotos en el chat" />
            <p className="mt-2 text-sm text-stone-600">{comercio.recibe_fotos !== false ? 'Los vecinos te pueden mandar fotos cuando ya hay un pedido o un trabajo.' : 'Los vecinos solo te escriben o mandan notas de voz.'}</p>
          </div>
        )}
        <Boton className="w-full" cargando={guardando} onClick={guardarDatos}><Save className="h-4 w-4" /> Guardar</Boton>
      </div>

      {dia && <EditarDia comercio={comercio} dia={dia} onCerrar={() => setDia(null)} onListo={() => { setDia(null); marcas.recargar() }} />}
    </section>
  )
}

function EditarDia({ comercio, dia, onCerrar, onListo }) {
  const { avisar } = useApp()
  const [nota, setNota] = useState(dia.nota ?? '')
  const [guardando, setGuardando] = useState(false)
  const aprobado = Boolean(dia.marca?.solicitud_id)
  const laboral = (comercio.dias_laborales ?? [1, 2, 3, 4, 5, 6]).includes(diaSemana(dia.fecha))
  const hacer = async (accion) => {
    setGuardando(true)
    try {
      if (accion === 'liberar') await q(supabase.from('agenda_oficios').delete().eq('comercio_id', comercio.id).eq('fecha', dia.fecha))
      else await q(supabase.from('agenda_oficios').upsert({ comercio_id: comercio.id, fecha: dia.fecha, estado: accion, nota_privada: nota.trim() || null }, { onConflict: 'comercio_id,fecha' }))
      avisar(accion === 'ocupado' ? 'Día marcado ocupado' : accion === 'disponible_extra' ? 'Día abierto como disponible' : 'Día liberado')
      onListo()
    } catch (e) { avisar(e.message, 'error') } finally { setGuardando(false) }
  }
  const d = new Date(`${dia.fecha}T12:00:00Z`)
  return (
    <Hoja abierta onCerrar={onCerrar} titulo={`${DIAS_LARGOS[d.getUTCDay()]} ${fechaCorta(dia.fecha).split(' ')[1]}`}>
      <div className="space-y-3">
        <p className="text-sm text-stone-600">Ahora: <b>{dia.estado === 'ocupado' ? 'Ocupado' : dia.estado === 'libre' ? 'Libre' : 'No trabajás ese día'}</b></p>
        <Campo etiqueta={<span className="flex items-center gap-1"><Lock className="h-3.5 w-3.5" /> Nota privada (solo la ves vos)</span>}>
          <textarea disabled={aprobado} className={cx(inputClase, 'min-h-[70px]')} maxLength={200} placeholder="Ej. Repello donde Doña Ana, Pasaje 4 · $40" value={nota} onChange={(e) => setNota(e.target.value)} />
        </Campo>
        {aprobado ? <p className="rounded-xl bg-vecinal-50 p-3 text-[15px] font-semibold text-vecinal-900">Es un trabajo aprobado. Para moverlo o cancelarlo, andá a Trabajos → Me piden.</p> : <div className="grid gap-2">
          <Boton variante="peligro" cargando={guardando} onClick={() => hacer('ocupado')}>{dia.estado === 'ocupado' ? 'Guardar nota (sigue ocupado)' : 'Marcar ocupado'}</Boton>
          {!laboral && dia.estado !== 'libre' && <Boton cargando={guardando} onClick={() => hacer('disponible_extra')}>Abrir este día como disponible</Boton>}
          {dia.marca && <Boton variante="contorno" cargando={guardando} onClick={() => hacer('liberar')}>{laboral ? 'Liberar el día' : 'Volver a "no trabajo"'}</Boton>}
        </div>}
      </div>
    </Hoja>
  )
}
