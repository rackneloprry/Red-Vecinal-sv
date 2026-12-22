/**
 * Registro (o edición) de proveedor: distribuidoras y marcas que le venden a
 * las tiendas. Queda pendiente hasta que el coordinador lo apruebe.
 */
import { useState } from 'react'
import { Truck } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { DIAS_CORTOS } from '../lib/formato.js'
import { CATEGORIAS_PROVEEDOR } from '../lib/negocio.js'
import { Hoja, Boton, Campo, inputClase, SubirFoto, ErrorCaja, cx } from '../components/ui.jsx'
import AvisoBorrador from '../components/AvisoBorrador.jsx'
import { useBorrador, useEstadoBorrador } from '../hooks/useBorrador.js'
import VerificarIdentidad, { useMiVerificacion } from '../components/VerificarIdentidad.jsx'
import { PreguntaVentaCasas, casasInicial, casasValido, guardarCasas } from './VentaCasas.jsx'

export default function RegistrarProveedor({ inicial, onCerrar, onListo }) {
  const { sesion, perfil, colonias, avisar } = useApp()
  const editando = Boolean(inicial?.id)
  const borrador = useEstadoBorrador('proveedor', { activo: !editando }) // si se sale sin querer, lo llenado no se pierde
  const [f, setF] = useBorrador('proveedor', 'f', {
    nombre: inicial?.nombre ?? '', contacto: inicial?.contacto ?? perfil?.nombre ?? '', telefono: inicial?.telefono ?? perfil?.telefono ?? '',
    categoria: inicial?.categoria ?? 'bebidas', productos: inicial?.productos ?? '', pedido_minimo: inicial?.pedido_minimo ?? '',
    condiciones: inicial?.condiciones ?? '', descripcion: inicial?.descripcion ?? '',
  }, { activo: !editando })
  const [cols, setCols] = useBorrador('proveedor', 'cols', inicial?.colonias ?? [], { activo: !editando })
  const [dias, setDias] = useBorrador('proveedor', 'dias', inicial?.dias_visita ?? [], { activo: !editando })
  const [logo, setLogo] = useBorrador('proveedor', 'logo', inicial?.logo_url ?? null, { activo: !editando })
  // ¿También vende de casa en casa? (agua, gas, pan…) — solo al registrarse; después se cambia en su panel
  const [casas, setCasas] = useBorrador('proveedor', 'casas', casasInicial(inicial?.categoria ?? 'bebidas'), { activo: !editando })
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)
  const [verificar, setVerificar] = useState(null)
  const identidad = useMiVerificacion()
  const set = (k) => (e) => {
    const v = e.target.value
    setF((x) => ({ ...x, [k]: v }))
    // Al elegir la categoría, se sugiere qué le vendería a las casas (si no lo cambió)
    if (k === 'categoria' && !casas.oficio.trim()) setCasas((c) => ({ ...c, oficio: casasInicial(v).oficio }))
  }
  const alternar = (lista, setLista, v) => setLista(lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v])
  const valido = f.nombre.trim().length >= 2 && f.telefono.trim().length >= 7 && cols.length > 0 && (editando || casasValido(casas))

  const guardar = async () => {
    setGuardando(true); setError(null)
    const datos = {
      nombre: f.nombre.trim(), contacto: f.contacto.trim() || null, telefono: f.telefono.trim(), categoria: f.categoria,
      productos: f.productos.trim() || null, pedido_minimo: f.pedido_minimo.trim() || null, condiciones: f.condiciones.trim() || null,
      descripcion: f.descripcion.trim() || null, colonias: cols, dias_visita: [...dias].sort(), logo_url: logo,
    }
    try {
      if (editando) {
        await q(supabase.from('proveedores').update(datos).eq('id', inicial.id))
        avisar('Datos actualizados')
      } else {
        const nuevo = await q(supabase.from('proveedores').insert({ ...datos, owner_id: sesion.user.id }).select('id').single())
        if (casas.si) await guardarCasas(nuevo.id, casas)
        avisar('Enviado. El coordinador revisará tu registro.')
        borrador.borrar()
        if (!identidad.verificada && !identidad.pendiente) { setVerificar(nuevo.id); return }
      }
      borrador.borrar()
      onListo()
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }

  return (
    <Hoja abierta onCerrar={onCerrar} titulo={editando ? 'Datos del proveedor' : 'Vendo al por mayor a tiendas'}
      pie={<Boton tamano="lg" className="w-full" disabled={!valido} cargando={guardando} onClick={guardar}><Truck className="h-5 w-5" /> {editando ? 'Guardar cambios' : 'Enviar a revisión'}</Boton>}>
      <div className="space-y-4">
        <AvisoBorrador estado={borrador} />
        {!editando && (
          <div className="space-y-2 rounded-2xl bg-sky-50 p-3 text-sm text-sky-900 ring-1 ring-sky-200">
            <p><b>Esto es para distribuidores y mayoristas que le VENDEN a tiendas.</b> Las tiendas de la Red van a ver tus datos, pedirte visitas y cotizaciones, y vas a ver cuánto piden en total en tu zona.</p>
            <p className="text-xs">¿Tenés una tienda y querés <b>comprar</b> al por mayor? Registrá tu negocio en Mi cuenta y usá la pestaña <b>Comprar</b> del Mostrador.</p>
          </div>
        )}
        <Campo etiqueta="Empresa o distribuidora"><input className={inputClase} value={f.nombre} onChange={set('nombre')} maxLength={80} placeholder="Ej. Distribuidora El Sol" /></Campo>
        <div className="grid grid-cols-2 gap-2">
          <Campo etiqueta="Persona de contacto"><input className={inputClase} value={f.contacto} onChange={set('contacto')} maxLength={60} /></Campo>
          <Campo etiqueta="Teléfono"><input className={inputClase} inputMode="tel" value={f.telefono} onChange={set('telefono')} maxLength={20} placeholder="7XXX-XXXX" /></Campo>
        </div>
        <Campo etiqueta="¿Qué vendés?">
          <select className={inputClase} value={f.categoria} onChange={set('categoria')}>
            {Object.entries(CATEGORIAS_PROVEEDOR).map(([id, c]) => <option key={id} value={id}>{c.emoji} {c.nombre}</option>)}
          </select>
        </Campo>
        <Campo etiqueta="Productos principales" ayuda="Lo que más le ofrecés a las tiendas.">
          <textarea className={cx(inputClase, 'min-h-[60px]')} value={f.productos} onChange={set('productos')} maxLength={500} placeholder="Agua en bolsa, gaseosas 2.5 L, jugos…" />
        </Campo>
        <div>
          <span className="mb-1 block text-sm font-semibold text-stone-700">Vecindarios que atendés</span>
          <div className="grid grid-cols-2 gap-2">
            {colonias.map((c) => <button key={c.id} type="button" onClick={() => alternar(cols, setCols, c.id)} className={cx('rounded-xl border-2 px-2 py-2 text-xs font-semibold', cols.includes(c.id) ? 'border-vecinal-600 bg-vecinal-50' : 'border-stone-200')}>{c.nombre}</button>)}
          </div>
        </div>
        <div>
          <span className="mb-1 block text-sm font-semibold text-stone-700">Días que pasás por la zona</span>
          <div className="flex gap-1">{DIAS_CORTOS.map((d, i) => <button key={d} type="button" onClick={() => alternar(dias, setDias, i)} className={cx('h-10 flex-1 rounded-lg text-xs font-bold', dias.includes(i) ? 'bg-vecinal-600 text-white' : 'bg-stone-100 text-stone-600')}>{d}</button>)}</div>
        </div>
        {!editando && <PreguntaVentaCasas valor={casas} onCambio={setCasas} />}
        <div className="grid grid-cols-2 gap-2">
          <Campo etiqueta="Pedido mínimo"><input className={inputClase} value={f.pedido_minimo} onChange={set('pedido_minimo')} maxLength={80} placeholder="Ej. $25 o 5 fardos" /></Campo>
          <Campo etiqueta="Condiciones"><input className={inputClase} value={f.condiciones} onChange={set('condiciones')} maxLength={200} placeholder="Crédito 8 días, entrega gratis" /></Campo>
        </div>
        <Campo etiqueta="Descripción (opcional)"><textarea className={cx(inputClase, 'min-h-[60px]')} value={f.descripcion} onChange={set('descripcion')} maxLength={500} /></Campo>
        <div><span className="mb-1 block text-sm font-semibold text-stone-700">Logo (opcional)</span><SubirFoto compacto valor={logo} onChange={setLogo} carpeta="proveedores" /></div>
        {!editando && !identidad.verificada && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200">Al enviar te vamos a pedir tu DUI (número, fotos y una selfie) para confirmar tu identidad.</p>}
        <ErrorCaja error={error} />
      </div>
      {verificar && <VerificarIdentidad motivo="proveedor" referencia={verificar} onCerrar={() => { setVerificar(null); onListo() }} onListo={() => { setVerificar(null); onListo() }} />}
    </Hoja>
  )
}
