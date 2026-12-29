/**
 * Llamar al número, desde el chat (migración 045). La llamada dentro de la app está en Llamada.jsx.
 *   · El vecino llama al oficio si su teléfono es público.
 *   · El oficio no ve el número del vecino: lo pide, y el vecino autoriza solo a ese negocio.
 * Las opciones van en la hoja del teléfono; con soloPedido, en el chat solo sale la pregunta de si autoriza.
 */
import { useState } from 'react'
import { Phone, ShieldCheck } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { soloTel } from '../lib/trabajos.js'
import { Boton } from './ui.jsx'

const Marcar = ({ tel }) => <a href={`tel:${soloTel(tel)}`} className="mb-3 flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-white font-bold text-vecinal-800 ring-1 ring-vecinal-300"><Phone className="h-5 w-5" /> Llamar a su teléfono</a>

export default function Llamar({ tipo, refId, comercioId, rol, telefono, quien, soloPedido = false }) {
  const { avisar } = useApp()
  const [ocupado, setOcupado] = useState(false)
  const args = { p_tipo: tipo, p_ref: refId, p_comercio: comercioId }
  const conPermiso = tipo !== 'consulta' // al preguntar no se da ningún número
  const d = useConsulta(async () => {
    const permiso = await q(supabase.from('permisos_telefono').select('id, estado').match({ tipo, ref_id: refId, comercio_id: comercioId }).maybeSingle())
    return { permiso, numero: rol === 'comercio' && permiso?.estado === 'autorizado' ? await rpc('ver_telefono', args) : null }
  }, [tipo, refId, comercioId, rol], { activo: conPermiso, tablas: [{ tabla: 'permisos_telefono', filtro: `ref_id=eq.${refId}` }] })
  const estado = d.data?.permiso?.estado
  const hacer = async (fn, texto) => { setOcupado(true); try { await fn(); avisar(texto) } catch (e) { avisar(e.message, 'error') } finally { setOcupado(false); d.recargar() } }
  const autorizar = (si) => hacer(() => rpc('autorizar_telefono', { ...args, p_si: si }), si ? 'Listo, ya puede llamarte' : 'Listo, no ve tu número')
  if (soloPedido && (rol !== 'cliente' || estado !== 'pedido')) return null
  if (!conPermiso) return rol === 'cliente' && telefono ? <Marcar tel={telefono} /> : null
  if (!d.data) return null
  if (rol === 'comercio') {
    if (d.data.numero) return <Marcar tel={d.data.numero} />
    if (estado) return <p className="mb-3 rounded-xl bg-stone-50 p-3 text-[15px] text-stone-700 ring-1 ring-stone-200">{estado === 'negado' ? 'Prefiere no dar su número. Escribile o mandale una nota de voz.' : 'Pediste su número. Te avisamos si lo autoriza.'}</p>
    return <Boton variante="contorno" className="mb-3 min-h-[48px] w-full" cargando={ocupado} onClick={() => hacer(() => rpc('pedir_telefono', args), 'Le preguntamos si te autoriza')}><Phone className="h-5 w-5" /> Pedir su número para llamar</Boton>
  }
  return (
    <>
      {telefono && !soloPedido && <Marcar tel={telefono} />}
      {estado === 'pedido' && (
        <div className="mb-3 rounded-xl bg-maiz-50 p-3 ring-1 ring-maiz-200">
          <p className="flex items-start gap-2 text-base font-bold text-stone-900"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" /> {quien} pide tu número para llamarte</p>
          <p className="mt-1 text-sm text-stone-700">Si autorizás, lo ve solo ese negocio.</p>
          <div className="mt-2 grid grid-cols-2 gap-2"><Boton cargando={ocupado} onClick={() => autorizar(true)}>Autorizar</Boton><Boton variante="contorno" disabled={ocupado} onClick={() => autorizar(false)}>No</Boton></div>
        </div>
      )}
      {estado === 'autorizado' && <p className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-stone-50 px-3 text-sm text-stone-700 ring-1 ring-stone-200">Puede ver tu número.<button type="button" disabled={ocupado} onClick={() => autorizar(false)} className="min-h-[44px] font-bold underline">Quitar permiso</button></p>}
      {estado === 'negado' && <p className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-stone-50 px-3 text-sm text-stone-700 ring-1 ring-stone-200">No ve tu número.<button type="button" disabled={ocupado} onClick={() => autorizar(true)} className="min-h-[44px] font-bold underline">Autorizar</button></p>}
    </>
  )
}
