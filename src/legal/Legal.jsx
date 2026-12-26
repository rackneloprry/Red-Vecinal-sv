/**
 * Páginas públicas de Política de Privacidad (/privacidad) y Condiciones del
 * Servicio (/terminos). Google las exige para publicar "Continuar con Google".
 * Texto en lenguaje sencillo; conviene que un abogado lo revise.
 */
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { CONTACTO, DIRECCION, POLITICA_FECHA } from './datos.js'

const Correo = () => <a className="font-semibold text-vecinal-700 underline" href={`mailto:${CONTACTO}`}>{CONTACTO}</a>

const ACTUALIZADO = '16 de diciembre de 2026' // Condiciones del Servicio

export function Pagina({ titulo, children, fecha = ACTUALIZADO }) {
  return (
    <div className="min-h-dvh bg-stone-50">
      <header className="sticky top-0 z-10 bg-vecinal-800 text-white">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <Link to="/cuenta" aria-label="Volver" className="rounded-full p-1 hover:bg-white/10"><ArrowLeft className="h-5 w-5" /></Link>
          <h1 className="text-lg font-extrabold">{titulo}</h1>
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6 text-[15px] leading-relaxed text-stone-700">
        <p className="text-xs text-stone-500">Última actualización: {fecha}</p>
        {children}
        <p className="border-t border-stone-200 pt-4 text-sm">Consultas: <a className="font-semibold text-vecinal-700 underline" href={`mailto:${CONTACTO}`}>{CONTACTO}</a>.</p>
        <p className="text-sm"><Link className="text-vecinal-700 underline" to="/privacidad">Privacidad</Link> · <Link className="text-vecinal-700 underline" to="/terminos">Condiciones</Link> · <Link className="text-vecinal-700 underline" to="/">Inicio</Link></p>
      </main>
    </div>
  )
}

const H = ({ children }) => <h2 className="pt-2 text-base font-extrabold text-stone-900">{children}</h2>
const L = ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>

export function Privacidad() {
  return (
    <Pagina titulo="Política de Privacidad" fecha={POLITICA_FECHA}>
      <p><b>Red Vecinal conecta a personas, comercios y repartidores de un mismo vecindario. Esta política explica qué datos utilizamos, con qué fines y cómo puede controlarlos.</b></p>

      <H>Datos que utilizamos</H>
      <p><b>Datos que usted proporciona.</b> Nombre, correo electrónico, teléfono, dirección y foto de perfil. Si vende o realiza entregas, también los datos de su negocio, su DUI y su fotografía, con su consentimiento expreso.</p>
      <p><b>Datos generados por el uso del servicio.</b> Pedidos, reservas, créditos otorgados por comercios, mensajes, notas de voz y reportes.</p>
      <p><b>Datos del dispositivo.</b> Dirección IP, navegador, zona aproximada, procedencia de la visita y la ubicación que usted indique.</p>

      <H>Cómo utilizamos los datos</H>
      <L>
        <li><b>Prestar el servicio:</b> gestionar cuentas, pedidos, entregas y cobros.</li>
        <li><b>Proteger a los usuarios:</b> verificar identidades, prevenir fraudes y resolver reclamos.</li>
        <li><b>Mostrar contenido relevante:</b> negocios, avisos y promociones de su zona.</li>
        <li><b>Mejorar y desarrollar el servicio:</b> elaborar estadísticas que no identifican a ninguna persona y que podemos compartir o comercializar.</li>
      </L>
      <p>Tratamos los datos con su consentimiento, para prestar el servicio solicitado o para cumplir obligaciones legales.</p>

      <H>Con quién compartimos los datos</H>
      <L>
        <li><b>Comercios y repartidores</b> que atienden su pedido.</li>
        <li><b>Proveedores tecnológicos:</b> Supabase, Vercel, Google, OpenStreetMap y Resend. Los datos se transfieren a servidores ubicados en Estados Unidos y se almacenan en ellos.</li>
        <li><b>Autoridades competentes</b>, cuando la ley lo permita o lo exija.</li>
      </L>
      <p>El uso de datos de Google cumple la Política de Datos del Usuario de los Servicios de API de Google, incluidos los requisitos de uso limitado.</p>

      <H>Conservación de los datos</H>
      <p>Conservamos los datos mientras la cuenta esté activa. Las imágenes de verificación se conservan durante 90 días. El nombre y el número de DUI se conservan hasta 12 meses después del cierre de la cuenta. Si existe un reclamo o una denuncia, los datos se conservan hasta su resolución. Los pedidos finalizados se conservan sin datos personales tras el cierre de la cuenta.</p>

      <H>Sus derechos</H>
      <p>Usted puede acceder a sus datos, rectificarlos, eliminarlos, solicitar su portabilidad, limitar su uso, oponerse a su tratamiento o revocar su consentimiento. Para ello, escriba a <Correo />. Responderemos en un plazo máximo de 20 días hábiles. También puede <Link className="font-semibold text-vecinal-700 underline" to="/eliminar-cuenta">eliminar su cuenta</Link> desde la aplicación.</p>

      <H>Seguridad</H>
      <p>Aplicamos medidas técnicas y organizativas para proteger la información. La aplicación guarda en el dispositivo los datos necesarios para su funcionamiento.</p>

      <H>Edad mínima</H>
      <p>Para crear una cuenta es necesario ser mayor de 18 años.</p>

      <H>Cambios en esta política</H>
      <p>Publicaremos aquí cualquier modificación y notificaremos en la aplicación los cambios importantes.</p>

      <H>Contacto</H>
      <p>Red Vecinal{DIRECCION && `, ${DIRECCION}`}. <Correo /></p>
    </Pagina>
  )
}

export function Terminos() {
  return (
    <Pagina titulo="Condiciones del Servicio">
      <p>Al usar Red Vecinal aceptás estas condiciones. Si no estás de acuerdo, no uses la app.</p>

      <H>Qué es Red Vecinal</H>
      <p>Una plataforma que pone en contacto a vecinos con comercios, repartidores, vendedores ambulantes y proveedores de la zona. <b>Red Vecinal no vende productos ni presta los servicios</b>: cada comercio, repartidor o proveedor es responsable de lo que ofrece, de sus precios, de la calidad, del cobro y de la entrega.</p>

      <H>Tu cuenta</H>
      <L>
        <li>Podés pedir sin cuenta; para algunas funciones necesitás una.</li>
        <li>Tenés que dar datos verdaderos y cuidar el acceso a tu cuenta.</li>
        <li>Para registrar un negocio, ser repartidor o proveedor tenés que ser mayor de 18 años y verificar tu identidad.</li>
      </L>

      <H>Pedidos, turnos y pagos</H>
      <L>
        <li>Los precios y el tiempo de espera los pone cada comercio y pueden cambiar.</li>
        <li>El pago se hace directamente al comercio o al repartidor, como acuerden. Red Vecinal no procesa pagos.</li>
        <li>El fiado es un acuerdo entre el comercio y su cliente; la app solo sirve para anotarlo.</li>
        <li>Si reservás un turno y no podés ir, cancelalo para que otra persona lo pueda usar.</li>
      </L>

      <H>Lo que no está permitido</H>
      <L>
        <li>Hacerse pasar por otra persona o negocio, o reclamar un negocio ajeno.</li>
        <li>Publicar productos ilegales, robados, armas, drogas o contenido ofensivo.</li>
        <li>Hacer pedidos falsos, acosar a otros usuarios o intentar dañar la app.</li>
      </L>
      <p>El coordinador puede pausar o cerrar cuentas y retirar publicaciones que no cumplan estas reglas.</p>

      <H>Responsabilidad</H>
      <p>La app se ofrece "tal como está". Hacemos lo posible para que funcione bien, pero no garantizamos que esté siempre disponible ni sin errores, y no respondemos por los productos, servicios o tratos entre usuarios.</p>

      <H>Privacidad</H>
      <p>Cómo tratamos tus datos está explicado en la <Link className="font-semibold text-vecinal-700 underline" to="/privacidad">Política de Privacidad</Link>.</p>

      <H>Ley aplicable</H>
      <p>Estas condiciones se rigen por las leyes de la República de El Salvador.</p>

      <H>Cambios</H>
      <p>Podemos actualizar estas condiciones. Si seguís usando la app después de un cambio, se entiende que lo aceptás.</p>
    </Pagina>
  )
}
