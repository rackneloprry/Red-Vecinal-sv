/**
 * Equipo del negocio (solo el dueño): invitar a empleados con un enlace, darles o
 * quitarles el permiso de inventario y precios, y quitarlos. Cada empleado atiende desde
 * su propio teléfono y su propia cuenta.
 */
import { useState } from 'react'
import { Users, UserPlus, Trash2, Copy, Send, Clock } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { Boton, Hoja, Campo, Interruptor, Confirmar, ErrorCaja, inputClase } from '../components/ui.jsx'

export const enlaceEmpleo = (codigo) => `${window.location.origin}/equipo?e=${codigo}`
const mensajeEmpleo = (negocio, nombre, codigo) =>
  `Hola ${nombre}, te agrego para que atiendas ${negocio} en Red Vecinal desde tu teléfono. Abrí este enlace y entrá con tu cuenta de Google:\n${enlaceEmpleo(codigo)}`

export default function Equipo({ comercio }) {
  const { avisar } = useApp()
  const lista = useConsulta(() => q(supabase.from('empleados_comercio').select('*').eq('comercio_id', comercio.id).order('created_at')), [comercio.id])
  const [nuevo, setNuevo] = useState(null)
  const [enviar, setEnviar] = useState(null)   // invitación recién creada (o reenviada)
  const [quitar, setQuitar] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)

  const invitar = async () => {
    setGuardando(true); setError(null)
    try { const e = await rpc('invitar_empleado', { p_comercio: comercio.id, p_nombre: nuevo.nombre.trim(), p_inventario: nuevo.inventario }); setNuevo(null); setEnviar(e); lista.recargar() } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }
  const permiso = async (e, v) => { try { await rpc('permiso_inventario_empleado', { p_empleado: e.id, p_puede: v }); lista.recargar() } catch (x) { avisar(x.message, 'error') } }
  const confirmarQuitar = async () => {
    try { await rpc('quitar_empleado', { p_empleado: quitar.id }); avisar(quitar.estado === 'activo' ? `${quitar.nombre} ya no puede atender` : 'Invitación quitada'); setQuitar(null); lista.recargar() } catch (x) { avisar(x.message, 'error') }
  }
  const mensaje = enviar ? mensajeEmpleo(comercio.nombre, enviar.nombre, enviar.codigo) : ''
  const copiar = async () => { try { await navigator.clipboard.writeText(mensaje); avisar('Mensaje copiado') } catch { avisar('No se pudo copiar', 'error') } }
  const personas = lista.data ?? []

  return (
    <section className="mb-4 space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
      <div>
        <h3 className="flex items-center gap-2 font-bold text-stone-900"><Users className="h-5 w-5 text-vecinal-700" /> Empleados de {comercio.nombre}</h3>
        <p className="mt-0.5 text-sm text-stone-600">Atienden desde su teléfono: pedidos, preguntas, turnos y abrir o cerrar. No ven tu fiado, tus compras ni tus números, ni cambian los datos del negocio.</p>
      </div>
      <ErrorCaja error={lista.error} onReintentar={lista.recargar} />
      {personas.map((e) => (
        <div key={e.id} className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1"><span className="block truncate text-base font-bold">{e.nombre}</span>
              {e.estado === 'activo' ? <span className="text-xs font-semibold text-vecinal-700">Puede atender</span>
                : <span className="flex items-center gap-1 text-xs font-semibold text-amber-700"><Clock className="h-3.5 w-3.5" /> Todavía no abrió el enlace</span>}</span>
            {e.estado === 'invitado' && <Boton variante="contorno" onClick={() => setEnviar(e)}><Send className="h-4 w-4" /> Enviar</Boton>}
            <button type="button" onClick={() => setQuitar(e)} className="rounded-lg p-2.5 text-red-600 hover:bg-red-50" aria-label={`Quitar a ${e.nombre}`}><Trash2 className="h-5 w-5" /></button>
          </div>
          <div className="mt-2"><Interruptor id={`inv-${e.id}`} activo={e.puede_inventario} onChange={(v) => permiso(e, v)} etiqueta={<span className="text-sm">También puede cambiar inventario y precios</span>} /></div>
        </div>
      ))}
      <Boton className="w-full" onClick={() => setNuevo({ nombre: '', inventario: false })}><UserPlus className="h-5 w-5" /> Agregar empleado</Boton>

      <Hoja abierta={Boolean(nuevo)} onCerrar={() => setNuevo(null)} titulo="Agregar empleado"
        pie={<Boton tamano="lg" className="w-full" disabled={(nuevo?.nombre.trim().length ?? 0) < 2} cargando={guardando} onClick={invitar}>Crear enlace para enviarle</Boton>}>
        {nuevo && (
          <div className="space-y-4">
            <Campo etiqueta="¿Cómo se llama?"><input className={inputClase} value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} maxLength={60} placeholder="Nombre de la persona" /></Campo>
            <Interruptor id="nuevo-inv" activo={nuevo.inventario} onChange={(v) => setNuevo({ ...nuevo, inventario: v })} etiqueta={<span className="text-sm font-semibold">También puede cambiar inventario y precios</span>} />
            <p className="text-sm text-stone-600">Le vas a mandar un enlace por WhatsApp. Lo abre en su teléfono, entra con su cuenta de Google y listo. El enlace sirve una sola vez y vence en 14 días.</p>
            <ErrorCaja error={error} />
          </div>
        )}
      </Hoja>

      <Hoja abierta={Boolean(enviar)} onCerrar={() => setEnviar(null)} titulo={`Enviale el enlace a ${enviar?.nombre ?? ''}`}>
        {enviar && (
          <div className="space-y-3">
            <p className="whitespace-pre-line rounded-xl bg-stone-50 p-3 text-sm ring-1 ring-stone-200">{mensaje}</p>
            <a href={`https://wa.me/?text=${encodeURIComponent(mensaje)}`} target="_blank" rel="noreferrer"
              className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-[#25D366] text-base font-black text-white"><Send className="h-5 w-5" /> Enviar por WhatsApp</a>
            <Boton variante="contorno" className="w-full" onClick={copiar}><Copy className="h-4 w-4" /> Copiar mensaje</Boton>
            <p className="text-xs text-stone-500">Mandáselo solo a esa persona: quien abra el enlace primero queda como tu empleado.</p>
          </div>
        )}
      </Hoja>

      <Confirmar abierta={Boolean(quitar)} titulo={quitar?.estado === 'activo' ? `¿Quitar a ${quitar?.nombre}?` : '¿Quitar esta invitación?'}
        texto={quitar?.estado === 'activo' ? 'Deja de ver y atender los pedidos de este negocio desde ya.' : 'El enlace que le mandaste deja de servir.'}
        onOk={confirmarQuitar} onCancelar={() => setQuitar(null)} peligro textoOk="Quitar" />
    </section>
  )
}
