/**
 * El negocio invita a su gente a Red Vecinal: clientes, proveedores y repartidores.
 * Para cada uno: mensaje listo (se puede cambiar), compartir por WhatsApp o copiar el
 * enlace y, para clientes, un cartel con código QR para poner en el mostrador.
 * Arriba, cuántos llegaron por su enlace.
 */
import { useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import { Users, Truck, Bike, Store, MessageCircle, Copy, Share2, Download, UserPlus } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { rpc } from '../lib/supabase.js'
import { useConsulta } from '../hooks/useConsulta.js'
import { enlaceInvitacion, mensajeInvitacion } from '../lib/invitacion.js'
import { Boton, Segmentado, inputClase, cx } from '../components/ui.jsx'

const PARA = [
  { id: 'cliente', n: 'Clientes', i: Users, txt: 'Que te pidan desde el teléfono. Tu negocio les queda en sus tiendas favoritas.' },
  { id: 'proveedor', n: 'Proveedores', i: Truck, txt: 'Que tus proveedores estén en la Red para pedirles mercadería desde aquí.' },
  { id: 'repartidor', n: 'Repartidores', i: Bike, txt: 'Alguien de confianza que reparta tus pedidos en el barrio.' },
  { id: 'comercio', n: 'Negocios', i: Store, txt: '¿Conocés a alguien que vende algo o hace un trabajo? Invitalo a ofrecerlo en la Red, aunque ya use la app para comprar. Cuenta cuando registra su negocio.' },
]

/** Cartel para imprimir o mandar: nombre del negocio, QR y cómo usarlo. */
async function hacerCartel(nombre, enlace) {
  const qr = await QRCode.toDataURL(enlace, { width: 700, margin: 1, errorCorrectionLevel: 'M' })
  const c = document.createElement('canvas'); c.width = 1080; c.height = 1500
  const x = c.getContext('2d')
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height)
  x.fillStyle = '#047857'; x.fillRect(0, 0, c.width, 230)
  x.fillStyle = '#ffffff'; x.textAlign = 'center'
  x.font = 'bold 64px "Nunito Variable", Arial, sans-serif'; x.fillText('Pedí desde tu teléfono', 540, 110)
  x.font = '44px "Nunito Variable", Arial, sans-serif'; x.fillText('Red Vecinal', 540, 180)
  x.fillStyle = '#1c1917'; x.font = 'bold 72px "Nunito Variable", Arial, sans-serif'
  const t = nombre.length > 24 ? `${nombre.slice(0, 23)}…` : nombre
  x.fillText(t, 540, 340)
  const img = new Image(); img.src = qr
  await new Promise((r) => { img.onload = r })
  x.drawImage(img, 190, 400, 700, 700)
  x.fillStyle = '#44403c'; x.font = '46px "Nunito Variable", Arial, sans-serif'
  x.fillText('Abrí la cámara y apuntá al código', 540, 1210)
  x.fillText('Mirá lo que hay, pedí y te lo llevan', 540, 1275)
  x.fillText('o pasás a traerlo.', 540, 1340)
  return new Promise((r) => c.toBlob(r, 'image/png'))
}

export default function Invitar({ comercio }) {
  const { avisar } = useApp()
  const [para, setPara] = useState('cliente')
  const enlace = comercio.codigo_invitacion ? enlaceInvitacion(comercio.codigo_invitacion, para) : null
  const base = useMemo(() => (enlace ? mensajeInvitacion(comercio.nombre, para, enlace) : ''), [comercio.nombre, para, enlace])
  const [mensaje, setMensaje] = useState(base)
  useEffect(() => setMensaje(base), [base])
  const [qr, setQr] = useState(null)
  useEffect(() => {
    if (!enlace || para !== 'cliente') { setQr(null); return }
    QRCode.toDataURL(enlace, { width: 360, margin: 1 }).then(setQr).catch(() => setQr(null))
  }, [enlace, para])
  const conteo = useConsulta(() => rpc('mis_invitados', { p_comercio: comercio.id }), [comercio.id], { tablas: [{ tabla: 'invitaciones_aceptadas', filtro: `comercio_id=eq.${comercio.id}` }] })
  const n = (tipo) => conteo.data?.find((r) => r.tipo === tipo) ?? { total: 0, semana: 0 }

  if (!enlace) return <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">Tu enlace de invitación estará listo en un momento. Volvé a abrir esta sección.</p>

  const copiar = async () => { try { await navigator.clipboard.writeText(enlace); avisar('Enlace copiado') } catch { avisar('No se pudo copiar', 'error') } }
  const compartir = async () => { try { await navigator.share({ text: mensaje }) } catch { /* canceló */ } }
  const cartel = async () => {
    try {
      const blob = await hacerCartel(comercio.nombre, enlace)
      const archivo = new File([blob], `cartel-${comercio.codigo_invitacion}.png`, { type: 'image/png' })
      if (navigator.canShare?.({ files: [archivo] })) { await navigator.share({ files: [archivo], text: `Cartel de ${comercio.nombre}` }); return }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = archivo.name; a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    } catch (e) { if (e?.name !== 'AbortError') avisar('No se pudo hacer el cartel', 'error') }
  }
  const actual = PARA.find((p) => p.id === para)

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <p className="flex items-center gap-2 text-lg font-black"><UserPlus className="h-5 w-5 text-vecinal-700" /> Invitá a tu gente</p>
        <p className="mt-1 text-sm text-stone-600">Mientras más vecinos, proveedores y repartidores estén en la Red, más fácil vender.</p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-center">
          {PARA.map((p) => (
            <div key={p.id} className="rounded-xl bg-stone-50 p-2 ring-1 ring-stone-200">
              <p className="text-2xl font-black text-stone-900">{n(p.id).total}</p>
              <p className="text-xs font-semibold text-stone-600">{p.n.toLowerCase()}</p>
              {n(p.id).total > 0 && <p className="text-[11px] text-stone-500">{n(p.id).nuevos ?? n(p.id).total} nuevos · {n(p.id).total - (n(p.id).nuevos ?? n(p.id).total)} ya usaban la app</p>}
              {n(p.id).semana > 0 && <p className="text-[11px] font-bold text-vecinal-700">+{n(p.id).semana} esta semana</p>}
            </div>
          ))}
        </div>
      </div>

      <Segmentado className="w-full flex-wrap [&>button]:flex-1 [&>button]:justify-center [&>button]:py-2.5 [&>button]:text-sm" valor={para} onChange={setPara} opciones={PARA.map((p) => ({ id: p.id, nombre: p.n, icono: p.i }))} />

      <div className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
        <p className="flex items-center gap-2 font-bold"><actual.i className="h-5 w-5 text-vecinal-700" /> Invitar {actual.n.toLowerCase()}</p>
        <p className="text-sm text-stone-600">{actual.txt}</p>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-stone-700">Mensaje (lo podés cambiar)</span>
          <textarea className={cx(inputClase, 'min-h-[110px] text-sm')} value={mensaje} onChange={(e) => setMensaje(e.target.value)} maxLength={600} />
        </label>
        <a href={`https://wa.me/?text=${encodeURIComponent(mensaje)}`} target="_blank" rel="noreferrer"
          className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-lg font-black text-white">
          <MessageCircle className="h-5 w-5" /> Mandar por WhatsApp
        </a>
        <div className="grid grid-cols-2 gap-2">
          <Boton variante="contorno" onClick={copiar}><Copy className="h-4 w-4" /> Copiar enlace</Boton>
          {typeof navigator !== 'undefined' && navigator.share
            ? <Boton variante="contorno" onClick={compartir}><Share2 className="h-4 w-4" /> Otras apps</Boton>
            : <span />}
        </div>
        <p className="break-all rounded-xl bg-stone-50 p-2 text-xs text-stone-500">{enlace}</p>
      </div>

      {para === 'cliente' && qr && (
        <div className="flex items-center gap-4 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
          <img src={qr} alt="Código QR de tu negocio" className="h-28 w-28 rounded-lg ring-1 ring-stone-200" />
          <div className="min-w-0 flex-1">
            <p className="font-bold">Cartel para tu mostrador</p>
            <p className="mt-0.5 text-sm text-stone-600">Imprimilo o pegalo donde lo vean: lo escanean con la cámara y te pueden pedir.</p>
            <Boton tamano="sm" className="mt-2" onClick={cartel}><Download className="h-4 w-4" /> Descargar cartel</Boton>
          </div>
        </div>
      )}
    </div>
  )
}
