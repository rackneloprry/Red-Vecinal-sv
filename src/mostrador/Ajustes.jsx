/**
 * Ajustes del negocio: datos, ETA base, entregas, envío gratis (con candado
 * solo-local) y métodos de pago.
 */
import { useEffect, useState } from 'react'
import { Save, Lock } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { flujoDe } from '../lib/negocio.js'
import { datosDeTransferencia } from '../lib/transferencia.js'
import TelefonoPublico from '../components/TelefonoPublico.jsx'
import { Boton, Campo, inputClase, Interruptor, SubirFoto, cx } from '../components/ui.jsx'
import { EditorHorario } from './PerfilDueno.jsx'

function Seccion({ titulo, children }) {
  return <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200"><h3 className="font-bold text-stone-900">{titulo}</h3>{children}</section>
}

export default function Ajustes({ comercio, onActualizar }) {
  const { avisar, taxonomia } = useApp()
  const oficio = flujoDe(taxonomia, comercio) === 'cotizacion_servicio' // no reparte, no hace fila ni da fiado
  const [f, setF] = useState(() => ({ ...comercio, envio_gratis_minimo: comercio.envio_gratis_minimo ?? '', datos_transferencia: null })) // null = todavía no llegan
  const [guardando, setGuardando] = useState(false)
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }))

  // Los datos bancarios no vienen con el negocio: se piden aparte
  useEffect(() => {
    let vigente = true
    datosDeTransferencia(comercio.id).then((d) => vigente && setF((x) => (x.datos_transferencia == null ? { ...x, datos_transferencia: d } : x))).catch(() => {})
    return () => { vigente = false }
  }, [comercio.id])

  const guardar = async () => {
    if (!oficio && !f.acepta_domicilio && !f.acepta_retiro) return avisar('Activá al menos domicilio o retiro', 'error')
    if (!f.acepta_efectivo && !f.acepta_transferencia) return avisar('Activá al menos un método de pago', 'error')
    if (f.acepta_transferencia && (f.datos_transferencia != null || !comercio.acepta_transferencia) && !String(f.datos_transferencia ?? '').trim()) return avisar('Escribí los datos de tu cuenta para transferencias', 'error')
    setGuardando(true)
    const minimo = String(f.envio_gratis_minimo).trim() === '' ? null : Number(String(f.envio_gratis_minimo).replace(',', '.'))
    const ok = await onActualizar({
      nombre: f.nombre.trim(), descripcion: f.descripcion || null, horario: f.horario || null, preventa_horario: f.preventa_horario || null, logo_url: f.logo_url,
      tiempo_base_min: Math.max(0, parseInt(f.tiempo_base_min, 10) || 0), min_por_pedido: Math.max(0, Number(f.min_por_pedido) || 0),
      acepta_domicilio: f.acepta_domicilio, acepta_retiro: f.acepta_retiro, tiene_reparto_propio: f.tiene_reparto_propio,
      envio_gratis_siempre: f.envio_gratis_siempre, envio_gratis_minimo: minimo && minimo > 0 ? minimo : null, envio_gratis_solo_local: f.envio_gratis_solo_local,
      acepta_efectivo: f.acepta_efectivo, acepta_transferencia: f.acepta_transferencia, ...(f.datos_transferencia != null && { datos_transferencia: f.datos_transferencia.trim() }), // vacío = borrarlos
      acepta_fiado: f.acepta_fiado,
      lo_especial: (f.lo_especial ?? '').trim() || null, horario_semana: f.horario_semana ?? null,
      telefono_mayoreo: (f.telefono_mayoreo ?? '').trim() || null, nota_mayoreo: (f.nota_mayoreo ?? '').trim() || null,
    })
    setGuardando(false)
    if (ok) avisar('Ajustes guardados')
  }

  return (
    <div className="space-y-3 pb-4">
      <Seccion titulo="Tu negocio">
        <div className="flex gap-3"><SubirFoto compacto valor={f.logo_url} onChange={set('logo_url')} carpeta="logos" /><div className="flex-1"><Campo etiqueta="Nombre"><input className={inputClase} value={f.nombre} onChange={set('nombre')} maxLength={80} /></Campo></div></div>
        <Campo etiqueta="Descripción"><textarea className={cx(inputClase, 'min-h-[60px]')} value={f.descripcion ?? ''} onChange={set('descripcion')} maxLength={300} /></Campo>
        <Campo etiqueta="Horario"><input className={inputClase} value={f.horario ?? ''} onChange={set('horario')} maxLength={80} /></Campo>
        {comercio.categoria === 'comida' && <Campo etiqueta="Horario de preventa"><input className={inputClase} value={f.preventa_horario ?? ''} onChange={set('preventa_horario')} maxLength={40} placeholder="11:00 AM - 12:30 PM" /></Campo>}
      </Seccion>
      <Seccion titulo="Tu perfil (lo ven los vecinos)">
        <Campo etiqueta="¿Qué tiene de especial tu negocio?" ayuda="Una frase. Ej.: “Tortillas de maíz criollo hechas a mano desde 1998”.">
          <input className={inputClase} value={f.lo_especial ?? ''} onChange={set('lo_especial')} maxLength={160} />
        </Campo>
        <div>
          <span className="mb-1 block text-sm font-semibold text-stone-700">Horario de atención</span>
          <p className="mb-2 text-xs text-stone-500">Con esto los vecinos ven “Abierto · cierra a las 7 p. m.”, como en Google.</p>
          <EditorHorario valor={f.horario_semana} onChange={set('horario_semana')} />
        </div>
        <TelefonoPublico comercio={comercio} onActualizar={onActualizar} />
        {comercio.categoria === 'comida' && comercio.recibe_preguntas != null && (
          <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
            <Interruptor id="recibe-preguntas" activo={comercio.recibe_preguntas !== false} onChange={(v) => onActualizar({ recibe_preguntas: v })} etiqueta="Recibir preguntas de los vecinos" />
            <p className="mt-2 text-sm text-stone-600">{comercio.recibe_preguntas !== false ? 'Te pueden preguntar si tenés un producto.' : 'No te llegan preguntas nuevas.'}</p>
          </div>
        )}
        {comercio.recibe_fotos != null && (
          <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
            <Interruptor id="recibe-fotos" activo={comercio.recibe_fotos !== false} onChange={(v) => onActualizar({ recibe_fotos: v })} etiqueta="Recibir fotos en el chat" />
            <p className="mt-2 text-sm text-stone-600">{comercio.recibe_fotos !== false ? 'Los vecinos te pueden mandar fotos cuando ya hay un pedido o un trabajo.' : 'Los vecinos solo te escriben o mandan notas de voz.'}</p>
          </div>
        )}
        {!oficio && <>
        <Campo etiqueta="Teléfono para pedidos grandes (opcional)" ayuda="Si lo ponés, lo ven los vecinos."><input className={inputClase} inputMode="tel" value={f.telefono_mayoreo ?? ''} onChange={set('telefono_mayoreo')} maxLength={20} placeholder="7XXX-XXXX" /></Campo>
        <Campo etiqueta="Sobre pedidos grandes y encargos (opcional)"><input className={inputClase} value={f.nota_mayoreo ?? ''} onChange={set('nota_mayoreo')} maxLength={200} placeholder="Ej.: más de 100 tortillas, con un día de anticipación" /></Campo>
        </>}
      </Seccion>
      {!oficio && <>
      <Seccion titulo="Tiempo de espera (ETA honesta)">
        <p className="text-xs text-stone-500">ETA retiro = tiempo base + (pedidos en cola × minutos por pedido) + ajuste de fila. Domicilio suma 8 / 12 / 18 min según el vecindario.</p>
        <div className="grid grid-cols-2 gap-2">
          <Campo etiqueta="Tiempo base (min)"><input className={inputClase} type="number" min="0" inputMode="numeric" value={f.tiempo_base_min} onChange={set('tiempo_base_min')} /></Campo>
          <Campo etiqueta="Min. por pedido en cola"><input className={inputClase} type="number" min="0" step="0.5" inputMode="decimal" value={f.min_por_pedido} onChange={set('min_por_pedido')} /></Campo>
        </div>
      </Seccion>
      <Seccion titulo="Entregas">
        <Interruptor id="dom" activo={f.acepta_domicilio} onChange={set('acepta_domicilio')} etiqueta="Envío a domicilio" />
        <Interruptor id="ret" activo={f.acepta_retiro} onChange={set('acepta_retiro')} etiqueta="Retiro en el local" />
        <Interruptor id="propio" activo={f.tiene_reparto_propio} onChange={set('tiene_reparto_propio')} disabled={!f.acepta_domicilio} etiqueta="Tengo reparto propio (no usar repartidores de la Red)" />
      </Seccion>
      <Seccion titulo="Envío gratis">
        <Interruptor id="siempre" activo={f.envio_gratis_siempre} onChange={set('envio_gratis_siempre')} etiqueta="Envío gratis siempre" />
        <Campo etiqueta="Envío gratis desde (USD)" ayuda="Dejalo vacío para no usar mínimo."><input className={inputClase} inputMode="decimal" value={f.envio_gratis_minimo} onChange={set('envio_gratis_minimo')} placeholder="Ej. 5.00" /></Campo>
        <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
          <Interruptor id="candado" activo={f.envio_gratis_solo_local} onChange={set('envio_gratis_solo_local')} etiqueta={<span className="flex items-center gap-1 font-semibold"><Lock className="h-4 w-4" /> Envío gratis solo en mi vecindario</span>} />
          <p className="mt-1 text-xs text-amber-900">Recomendado: protege tu margen. A otro vecindario el envío es de $0.75 y lo paga el vecino.</p>
        </div>
        <p className="text-xs text-stone-500">Cuando el envío es gratis, la tarifa del repartidor la asumís vos y aparece en tus estadísticas como subsidio.</p>
      </Seccion>
      </>}
      <Seccion titulo="Pagos">
        <Interruptor id="ef" activo={f.acepta_efectivo} onChange={set('acepta_efectivo')} etiqueta={oficio ? 'Efectivo' : 'Efectivo contra entrega'} />
        <Interruptor id="tr" activo={f.acepta_transferencia} onChange={set('acepta_transferencia')} etiqueta="Transferencia / Chivo / Nequi" />
        {f.acepta_transferencia && <Campo etiqueta="Datos para transferir" ayuda="Banco, tipo y número de cuenta, nombre; o tu usuario de Chivo."><textarea className={cx(inputClase, 'min-h-[80px]')} value={f.datos_transferencia ?? ''} onChange={set('datos_transferencia')} maxLength={300} /></Campo>}
        {!oficio && <Interruptor id="fiado" activo={f.acepta_fiado} onChange={set('acepta_fiado')} etiqueta="Acepto fiado a clientes aprobados" />}
        {!oficio && f.acepta_fiado && <p className="text-xs text-stone-500">Gestioná solicitudes, límites y abonos en la pestaña “Fiado”.</p>}
      </Seccion>
      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))]"><Boton tamano="lg" className="w-full shadow-lg" cargando={guardando} onClick={guardar}><Save className="h-5 w-5" /> Guardar ajustes</Boton></div>
    </div>
  )
}
