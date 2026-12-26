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
      <p>La presente Política establece las condiciones aplicables al tratamiento de los datos personales de los usuarios de Red Vecinal, de conformidad con la Ley para la Protección de Datos Personales de la República de El Salvador.</p>

      <H>1. Responsable del tratamiento</H>
      <p>Red Vecinal{DIRECCION && `, con domicilio en ${DIRECCION}`}. Medio de contacto: <Correo />.</p>

      <H>2. Categorías de datos objeto de tratamiento</H>
      <L>
        <li><b>Datos identificativos y de contacto:</b> nombre, correo electrónico, teléfono, dirección e imagen de perfil.</li>
        <li><b>Datos transaccionales:</b> pedidos, reservas, créditos otorgados por comercios, comunicaciones, notas de voz y reportes.</li>
        <li><b>Datos de verificación:</b> Documento Único de Identidad (DUI) y fotografía de comercios, repartidores y proveedores, previo consentimiento expreso.</li>
        <li><b>Datos técnicos y de navegación:</b> dirección IP, navegador, zona aproximada, procedencia de la visita y ubicación indicada por el usuario.</li>
      </L>

      <H>3. Finalidades del tratamiento</H>
      <L>
        <li>Prestación, administración, cobro y mejora de los servicios.</li>
        <li>Verificación de identidad, prevención de fraudes y gestión de reclamaciones.</li>
        <li>Presentación de contenidos, avisos, promociones y recomendaciones en función de la zona y de la actividad del usuario en la plataforma.</li>
        <li>Elaboración de información estadística disociada, que no permite identificar a sus titulares y que podrá ser compartida o comercializada.</li>
      </L>

      <H>4. Base jurídica</H>
      <p>El tratamiento se fundamenta en el consentimiento del titular, en la ejecución de los servicios solicitados y en el cumplimiento de obligaciones legales.</p>

      <H>5. Destinatarios y transferencia internacional</H>
      <p>Los datos podrán ser comunicados, en la medida necesaria, a los comercios y repartidores que intervengan en la prestación del servicio; a las autoridades competentes, cuando la ley lo permita o lo exija; y a los proveedores tecnológicos Supabase, Vercel, Google, OpenStreetMap y Resend. Los datos son objeto de transferencia internacional y se almacenan en servidores ubicados en Estados Unidos.</p>
      <p>El uso de la información obtenida de las API de Google se ajusta a la Política de Datos del Usuario de los Servicios de API de Google, incluidos los requisitos de uso limitado.</p>

      <H>6. Plazos de conservación</H>
      <L>
        <li><b>Datos de la cuenta:</b> durante la vigencia de la cuenta.</li>
        <li><b>Imágenes de verificación:</b> 90 días.</li>
        <li><b>Nombre y número de DUI verificados:</b> hasta 12 meses posteriores al cierre de la cuenta.</li>
        <li><b>Datos vinculados a reclamaciones o denuncias:</b> hasta su resolución.</li>
        <li><b>Pedidos finalizados:</b> se conservan de forma disociada tras el cierre de la cuenta.</li>
      </L>

      <H>7. Derechos del titular</H>
      <p>El titular podrá ejercer los derechos de acceso, rectificación, cancelación, oposición, portabilidad, olvido y limitación, así como revocar su consentimiento, mediante solicitud dirigida a <Correo />. La solicitud será atendida en un plazo máximo de 20 días hábiles. La revocación y la <Link className="font-semibold text-vecinal-700 underline" to="/eliminar-cuenta">eliminación de la cuenta</Link> también pueden realizarse desde la aplicación.</p>

      <H>8. Medidas de seguridad y almacenamiento local</H>
      <p>Red Vecinal aplica medidas técnicas y organizativas para la protección de los datos. La aplicación almacena en el dispositivo del usuario la información necesaria para su funcionamiento.</p>

      <H>9. Capacidad legal</H>
      <p>La creación de una cuenta está reservada a personas mayores de 18 años.</p>

      <H>10. Modificaciones</H>
      <p>Toda modificación de la presente Política será publicada en esta sección. Las modificaciones relevantes serán notificadas en la aplicación.</p>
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
