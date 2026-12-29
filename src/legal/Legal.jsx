/**
 * Páginas públicas de Política de Privacidad (/privacidad) y Condiciones del
 * Servicio (/terminos). Google las exige para publicar "Continuar con Google".
 * Texto en lenguaje sencillo; conviene que un abogado lo revise.
 */
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { CONTACTO, DIRECCION, POLITICA_FECHA } from './datos.js'

const Correo = () => <a className="font-semibold text-vecinal-700 underline" href={`mailto:${CONTACTO}`}>{CONTACTO}</a>


export function Pagina({ titulo, children, fecha = POLITICA_FECHA }) {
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
        <li><b>Datos transaccionales:</b> pedidos, reservas, créditos otorgados por comercios, comunicaciones, notas de voz, fotografías y reportes.</li>
        <li><b>Datos de verificación:</b> Documento Único de Identidad (DUI) y fotografía de comercios, repartidores y proveedores, previo consentimiento expreso.</li>
        <li><b>Datos técnicos y de navegación:</b> dirección IP, navegador, zona aproximada, procedencia de la visita y ubicación indicada por el usuario.</li>
      </L>

      <H>3. Finalidades del tratamiento</H>
      <L>
        <li>Prestación, administración, cobro y mejora de los servicios.</li>
        <li>Verificación de identidad, prevención de fraudes y gestión de reclamaciones.</li>
        <li>Detección automática de contenido prohibido en los textos y las imágenes. Las imágenes se analizan en el dispositivo del usuario.</li>
        <li>Presentación de contenidos, avisos, promociones y recomendaciones en función de la zona y de la actividad del usuario en la plataforma.</li>
        <li>Análisis interno del uso de la plataforma y de las interacciones entre sus usuarios.</li>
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
        <li><b>Fotografías enviadas en los chats:</b> hasta 30 días posteriores a la finalización del pedido o servicio.</li>
        <li><b>Mensajes eliminados o editados por su autor:</b> 7 días, con el único fin de atender posibles reportes.</li>
        <li><b>Datos vinculados a reclamaciones o denuncias:</b> hasta su resolución. Cuando un usuario reporta una conversación, el equipo de Red Vecinal accede a sus últimos mensajes con el único fin de resolver el reporte.</li>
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
    <Pagina titulo="Condiciones del Servicio" fecha={POLITICA_FECHA}>
      <p>Las presentes Condiciones regulan el acceso y uso de Red Vecinal. El uso de la plataforma implica su aceptación.</p>

      <H>1. Naturaleza del servicio</H>
      <p>Red Vecinal es una plataforma tecnológica de intermediación que facilita el contacto entre usuarios, comercios, repartidores, vendedores ambulantes y proveedores (en adelante, «Oferentes»). <b>Red Vecinal no es propietaria, fabricante, distribuidora ni vendedora de los productos, ni prestadora de los servicios ofrecidos por los Oferentes</b>, y no es parte de los contratos celebrados entre estos y los usuarios.</p>

      <H>2. Cuenta de usuario</H>
      <L>
        <li>Determinadas funciones requieren una cuenta. El usuario deberá proporcionar información veraz y custodiar sus credenciales.</li>
        <li>La condición de Oferente está reservada a personas mayores de 18 años, previa verificación de identidad.</li>
      </L>

      <H>3. Pedidos, reservas y pagos</H>
      <L>
        <li>Los precios, la disponibilidad y los tiempos de atención son determinados por cada Oferente.</li>
        <li>El pago se efectúa directamente al Oferente. Red Vecinal no procesa ni custodia pagos.</li>
        <li>El crédito otorgado por un comercio constituye un acuerdo exclusivo entre este y su cliente. La plataforma se limita a su registro.</li>
        <li>La cancelación extemporánea de pedidos o reservas podrá generar los cargos informados por el comercio en la aplicación.</li>
      </L>

      <H>4. Obligaciones de los Oferentes</H>
      <p>Cada Oferente es el único responsable de los productos y servicios que ofrece y declara que:</p>
      <L>
        <li>Cuenta con los permisos, registros y autorizaciones exigidos por la ley.</li>
        <li>Sus productos y servicios son lícitos y cumplen la normativa sanitaria, tributaria, de propiedad intelectual y de protección al consumidor.</li>
        <li>La información, los precios y las imágenes que publica son veraces.</li>
        <li>Atenderá las garantías, devoluciones y reclamaciones que correspondan.</li>
      </L>

      <H>5. Productos y conductas prohibidos</H>
      <L>
        <li>Medicamentos de cualquier tipo, con o sin prescripción médica.</li>
        <li>Armas, municiones, explosivos, drogas y sustancias controladas.</li>
        <li>Contenido o servicios de carácter sexual, en textos, imágenes, mensajes o notas de voz.</li>
        <li>Productos robados, falsificados, de contrabando, vencidos, adulterados o sin el registro exigido.</li>
        <li>Cualquier otro producto o servicio cuya comercialización esté prohibida o restringida por la ley.</li>
        <li>La suplantación de identidad, los pedidos falsos, el acoso y toda acción que afecte el funcionamiento de la plataforma.</li>
      </L>

      <H>6. Medidas ante incumplimientos</H>
      <p>Red Vecinal podrá retirar publicaciones, suspender o cancelar cuentas, conservar la información pertinente y comunicar los hechos a las autoridades competentes. Podrá aplicar filtros automáticos a los textos e imágenes para detectar contenido prohibido. Red Vecinal no realiza una revisión previa de la totalidad de las publicaciones.</p>

      <H>7. Limitación de responsabilidad</H>
      <L>
        <li>En la medida permitida por la ley, Red Vecinal no será responsable por la legalidad, calidad, seguridad, entrega o garantía de los productos y servicios de los Oferentes, ni por los daños derivados de su adquisición o uso.</li>
        <li>La plataforma se ofrece según su disponibilidad, sin garantía de funcionamiento ininterrumpido o libre de errores.</li>
        <li>Ninguna disposición de estas Condiciones excluye responsabilidades ni derechos del consumidor que sean irrenunciables conforme a la ley.</li>
      </L>

      <H>8. Indemnidad</H>
      <p>El Oferente responderá ante Red Vecinal por las sanciones, reclamaciones, daños y gastos que se originen en el incumplimiento de estas Condiciones o de la ley por parte de dicho Oferente.</p>

      <H>9. Reclamaciones y denuncias</H>
      <p>Los usuarios pueden presentar reclamaciones o denunciar publicaciones, de forma gratuita y permanente, mediante la opción «Reportar un problema» de la aplicación o en <Correo />.</p>

      <H>10. Protección de datos</H>
      <p>El tratamiento de datos personales se rige por la <Link className="font-semibold text-vecinal-700 underline" to="/privacidad">Política de Privacidad</Link>.</p>

      <H>11. Legislación aplicable</H>
      <p>Estas Condiciones se rigen por las leyes de la República de El Salvador.</p>

      <H>12. Modificaciones</H>
      <p>Toda modificación será publicada en esta sección. Las modificaciones relevantes serán notificadas en la aplicación.</p>
    </Pagina>
  )
}
