/**
 * Datos demo: cuántos quedan y botón (zona de peligro) para borrarlos todos antes de
 * salir con vecinos reales. Doble confirmación: hay que escribir LIMPIAR.
 * Llama a limpiar_datos_demo(): borra lo marcado es_demo y lo que se hizo con negocios
 * demo, sin tocar colonias, categorías, subcategorías ni perfiles reales.
 */
import { useState } from 'react'
import { FlaskConical, Trash2, AlertTriangle } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { Boton, Hoja, Cargando, cx, inputClase } from '../components/ui.jsx'

const contar = async (tabla) => {
  const { count } = await supabase.from(tabla).select('*', { count: 'exact', head: true }).eq('es_demo', true)
  return count ?? 0
}

export function useConteoDemo() {
  return useConsulta(async () => {
    const [comercios, productos, garaje, rutas] = await Promise.all(['comercios', 'productos_servicios', 'venta_garaje', 'rutas_ambulantes'].map(contar))
    return { comercios, productos, garaje, rutas }
  }, [])
}

export function AvisoDemo({ onVer }) {
  const conteo = useConteoDemo()
  if (!conteo.data?.comercios) return null
  return (
    <button type="button" onClick={onVer} className="mb-3 flex w-full items-center gap-2 rounded-2xl bg-amber-50 p-3 text-left text-sm text-amber-950 ring-1 ring-amber-200">
      <FlaskConical className="h-5 w-5 shrink-0" />
      <span className="flex-1">Hay <b>{conteo.data.comercios} negocios DEMO</b> activos. Borralos antes de lanzar con vecinos reales.</span>
      <span className="text-xs font-bold underline">Ver</span>
    </button>
  )
}

export default function DatosDemo() {
  const { avisar } = useApp()
  const conteo = useConteoDemo()
  const [abierta, setAbierta] = useState(false)
  const [texto, setTexto] = useState('')
  const [borrando, setBorrando] = useState(false)
  const [resultado, setResultado] = useState(null)
  const c = conteo.data

  const limpiar = async () => {
    setBorrando(true)
    try {
      const r = await rpc('limpiar_datos_demo')
      setResultado(r)
      avisar('Datos demo borrados')
      setAbierta(false); setTexto('')
      conteo.recargar()
    } catch (e) { avisar(e.message, 'error') } finally { setBorrando(false) }
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <h2 className="flex items-center gap-2 text-lg font-extrabold"><FlaskConical className="h-5 w-5 text-amber-600" /> Datos demo</h2>
        <p className="mt-1 text-sm text-stone-600">Los negocios de prueba llevan la insignia <span className="rounded bg-stone-200 px-1 text-[9px] font-black text-stone-600">DEMO</span>. Sirven para probar la app en vivo; borralos antes de invitar a vecinos reales.</p>
        {conteo.cargando && !c ? <Cargando /> : c && (
          <div className="mt-3 grid grid-cols-2 gap-2 text-center">
            {[['Negocios', c.comercios], ['Productos y servicios', c.productos], ['Venta de garaje', c.garaje], ['Vendedores ambulantes', c.rutas]].map(([n, v]) => (
              <div key={n} className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200"><p className="text-2xl font-black">{v}</p><p className="text-xs text-stone-500">{n}</p></div>
            ))}
          </div>
        )}
        {resultado && <p className="mt-3 rounded-xl bg-vecinal-50 p-3 text-xs text-vecinal-900">Borrado: {Object.entries(resultado).filter(([, v]) => v > 0).map(([k, v]) => `${v} ${k.replace('_', ' ')}`).join(' · ') || 'nada'}.</p>}
      </div>

      <div className="rounded-2xl border-2 border-red-200 bg-red-50 p-4">
        <h3 className="flex items-center gap-2 font-extrabold text-red-900"><AlertTriangle className="h-5 w-5" /> Zona de peligro</h3>
        <p className="mt-1 text-sm text-red-900">Borra <b>todos</b> los negocios demo y lo que se hizo con ellos: pedidos (aunque los haya hecho un vecino real), turnos, fiado, agenda, compras, venta de garaje y vendedores ambulantes demo. No toca colonias, categorías ni cuentas de personas. No se puede deshacer.</p>
        <Boton variante="peligro" className="mt-3 w-full" disabled={!c?.comercios && !c?.garaje && !c?.rutas && !c?.productos} onClick={() => setAbierta(true)}><Trash2 className="h-4 w-4" /> Limpiar datos demo</Boton>
      </div>

      <Hoja abierta={abierta} onCerrar={() => { setAbierta(false); setTexto('') }} titulo="¿Borrar todos los datos demo?"
        pie={<Boton variante="peligro" tamano="lg" className="w-full" disabled={texto.trim() !== 'LIMPIAR'} cargando={borrando} onClick={limpiar}><Trash2 className="h-5 w-5" /> Borrar para siempre</Boton>}>
        <div className="space-y-3">
          <p className="text-sm text-stone-700">Se van a borrar {c?.comercios ?? 0} negocios demo con todo lo relacionado. Esta acción no se puede deshacer.</p>
          <label className="block text-sm font-semibold text-stone-700">Escribí <b className="font-mono">LIMPIAR</b> para confirmar
            <input className={cx(inputClase, 'mt-1 font-mono uppercase')} autoCapitalize="characters" value={texto} onChange={(e) => setTexto(e.target.value.toUpperCase())} placeholder="LIMPIAR" />
          </label>
        </div>
      </Hoja>
    </section>
  )
}
