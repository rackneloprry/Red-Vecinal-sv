/**
 * Páginas públicas de Política de Privacidad (/privacidad) y Condiciones del
 * Servicio (/terminos). Google las exige para publicar "Continuar con Google".
 * Texto en lenguaje sencillo; conviene que un abogado lo revise.
 */
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

export const CONTACTO = 'alex3427al@gmail.com'
const ACTUALIZADO = '26 de diciembre de 2026'

export function Pagina({ titulo, children }) {
  return (
    <div className="min-h-dvh bg-stone-50">
      <header className="sticky top-0 z-10 bg-vecinal-800 text-white">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          <Link to="/cuenta" aria-label="Volver" className="rounded-full p-1 hover:bg-white/10"><ArrowLeft className="h-5 w-5" /></Link>
          <h1 className="text-lg font-extrabold">{titulo}</h1>
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6 text-[15px] leading-relaxed text-stone-700">
        <p className="text-xs text-stone-500">Última actualización: {ACTUALIZADO}</p>
        {children}
        <p className="border-t border-stone-200 pt-4 text-sm">¿Dudas? Escribinos a <a className="font-semibold text-vecinal-700 underline" href={`mailto:${CONTACTO}`}>{CONTACTO}</a>.</p>
        <p className="text-sm"><Link className="text-vecinal-700 underline" to="/privacidad">Privacidad</Link> · <Link className="text-vecinal-700 underline" to="/terminos">Condiciones</Link> · <Link className="text-vecinal-700 underline" to="/">Inicio</Link></p>
      </main>
    </div>
  )
}

const H = ({ children }) => <h2 className="pt-2 text-base font-extrabold text-stone-900">{children}</h2>
const L = ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>

export function Privacidad() {
  return (
    <Pagina titulo="Política de Privacidad">
      <p>Red Vecinal es una aplicación que conecta a vecinos, comercios, repartidores, vendedores ambulantes y proveedores de vecindarios de El Salvador. Aquí explicamos qué datos guardamos, para qué y qué podés hacer con ellos.</p>

      <H>Qué datos guardamos</H>
      <L>
        <li><b>Cuenta:</b> tu correo electrónico. Si entrás con Google, recibimos de Google solo tu nombre, tu correo y tu foto de perfil. No accedemos a tus contactos, correos, archivos ni a nada más de tu cuenta de Google.</li>
        <li><b>Pedidos y turnos:</b> tu nombre, teléfono, la dirección que escribís, el punto que marcás en el mapa y lo que pedís o reservás.</li>
        <li><b>Ubicación:</b> solo cuando tocás "Usar mi ubicación", "Estoy aquí" o "Estoy en mi casa", para ubicar tu dirección. No seguimos tu ubicación en segundo plano.</li>
        <li><b>Zona aproximada por tu conexión:</b> al abrir la bienvenida, nuestro proveedor de alojamiento (Vercel) estima la ciudad o zona de tu conexión a internet para sugerirte municipios cercanos. No te pedimos permiso de ubicación para esto, en este paso no guardamos tu dirección IP y la sugerencia puede ser imprecisa.</li>
        <li><b>Visitas:</b> cada vez que se abre la app sumamos totales por día: visitas nuevas y de quienes vuelven, país y ciudad aproximados, tipo de aparato y de dónde se llegó (por ejemplo, Facebook o una invitación). Para no contarte dos veces el mismo día usamos un código que se borra con la primera visita del día siguiente. Los totales no dicen quién entró.</li>
        <li><b>Registro de seguridad de tu sesión:</b> nuestro proveedor de acceso (Supabase) guarda la dirección IP y el tipo de navegador de cada sesión para proteger las cuentas. Usamos el tipo de navegador para separar los robots en las estadísticas; no usamos la IP para eso.</li>
        <li><b>En tu teléfono:</b> la app guarda lo necesario para mantener tu sesión, tu dirección y tu carrito. No usamos cookies de publicidad.</li>
        <li><b>Negocios, repartidores y proveedores:</b> datos del negocio (nombre, horario, productos, fotos) y, para verificar identidad, el número de DUI, fotos del DUI y una selfie.</li>
        <li><b>Negocios registrados en persona (censo):</b> nombre del negocio, teléfono, ubicación, nombre del dueño y los últimos 4 dígitos de su DUI, con su consentimiento.</li>
        <li><b>Fiado:</b> los montos que un comercio anota a nombre de un cliente.</li>
      </L>

      <H>Para qué los usamos</H>
      <L>
        <li>Para que tu pedido llegue: el comercio y el repartidor ven tu nombre, teléfono y dirección solo mientras atienden tu pedido.</li>
        <li>Para evitar suplantaciones y fraudes, verificando la identidad de quienes venden o reparten.</li>
        <li>Para que el coordinador de la Red pueda aprobar negocios y resolver problemas.</li>
        <li>Para hacer estadísticas de la Red (cuánta gente entra y desde dónde, qué se vende, en qué zonas y horarios, por qué se cancelan pedidos). Antes separamos los datos de las personas: los informes no llevan nombres, teléfonos ni direcciones, y no mostramos grupos de menos de 5 clientes.</li>
      </L>
      <p><b>No vendemos tus datos</b> ni los usamos para publicidad dirigida.</p>

      <H>Datos de identidad (DUI)</H>
      <p>Las fotos del DUI y la selfie se guardan en un espacio privado que solo puede abrir el coordinador. Después de revisarlas, se borran y el número completo de DUI se elimina; solo guardamos una huella cifrada del número para detectar si se usa en varias cuentas, y los últimos dígitos.</p>

      <H>Con quién se comparten</H>
      <p>Usamos servicios de terceros que procesan los datos por cuenta nuestra: Supabase (base de datos y acceso), Vercel (alojamiento de la página), Google (inicio de sesión, si lo elegís), OpenStreetMap/Nominatim (mapas y búsqueda de direcciones; la lista de vecindarios de El Salvador viene de © colaboradores de OpenStreetMap, con licencia ODbL) y Resend (correos de confirmación). Solo compartiremos datos con autoridades si la ley lo exige.</p>

      <H>Uso de datos de Google</H>
      <p>El uso que Red Vecinal hace de la información recibida de las API de Google se ajusta a la Política de Datos del Usuario de los Servicios de API de Google, incluidos los requisitos de uso limitado. Solo usamos tu nombre, correo y foto para crear e identificar tu cuenta.</p>

      <H>Cuánto tiempo los guardamos</H>
      <p>Mientras tengas tu cuenta. Los pedidos se conservan como historial para vos y para el comercio. Si borrás tu cuenta, eliminamos tus datos personales, salvo lo que debamos guardar por ley.</p>

      <H>Tus derechos</H>
      <p>Podés borrar tu cuenta vos mismo desde <b>Mi cuenta › Eliminar mi cuenta</b>, o seguir los pasos en <Link className="font-semibold text-vecinal-700 underline" to="/eliminar-cuenta">red-vecinal.online/eliminar-cuenta</Link>. También podés pedir ver, corregir o borrar tus datos escribiendo al correo de abajo. Respondemos en un plazo razonable.</p>

      <H>Menores de edad</H>
      <p>Para crear una cuenta, registrar un negocio o repartir tenés que ser mayor de 18 años.</p>

      <H>Cambios</H>
      <p>Si cambiamos esta política, actualizaremos la fecha de arriba y avisaremos en la app cuando el cambio sea importante.</p>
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
