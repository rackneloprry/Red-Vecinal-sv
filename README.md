# Red Vecinal 🏘️

PWA mobile-first de economía hiperlocal para colonias de El Salvador. Arranca con
**Col. 10 de Octubre (1ª y 2ª Etapa)**, **El Cenizal** y **Urb. 10 de Octubre**.

Sin datos falsos y sin WhatsApp: pedidos, citas, inventario, despachos, mensajes y
cambios de estado ocurren dentro de la app, sobre **Supabase** (PostgreSQL, Auth,
Storage y Realtime).

**Stack:** React 18 · Vite 5 · Tailwind CSS 3 · Lucide Icons · React Router · Supabase JS v2.

---

## Qué hace

| Módulo | Ruta | Quién |
|---|---|---|
| **Vecino**: Comida y Diario, Barrio y Servicios, Venta de Garaje, Rutas Hoy | `/` | Cualquiera, sin crear cuenta |
| **Mis pedidos y turnos** en vivo | `/mis-pedidos` | Cualquiera |
| **Mi cuenta**: entrar, registrarse, registrar negocio, reclamar un negocio censado (código + DUI), ser repartidor o ambulante, verificar identidad | `/cuenta` | Cualquiera |
| **Mi Libreta de Fiado**: saldo, crédito disponible e historial | `/mis-pedidos?vista=libreta` | Vecino con cuenta |
| **Modo Mostrador**: pedidos, inventario, turnos, **fiado**, **comprar** (proveedores al por mayor), números y ajustes | `/mostrador` | Dueño de un comercio aprobado |
| **Modo Repartidor**: cola por pasaje | `/repartidor` | Rol `repartidor` |
| **Mi ruta de ambulante**: solicitudes de parada en vivo | `/ambulante` | Dueño de una ruta aprobada |
| **Modo Proveedor**: solicitudes de tiendas, demanda de su zona y ofertas por volumen | `/proveedor` | Dueño de un proveedor aprobado |
| **Mis avisos**: avisos para las colonias (perifoneo, promociones, eventos) | `/anunciante` | Dueño de un anunciante aprobado (módulo activable) |
| **Modo Censo**: registrar negocios en persona, cola sin señal, recomendaciones de vecinos | `/censo` | Rol `censista` (con colonias asignadas) o `admin` |
| **Panel de Coordinador**: aprobaciones, identidad (DUI), censo, proveedores, anuncios | `/admin` | Rol `admin` |

### Reglas clave (todas validadas en el servidor)
- **Consumo local primero.** Por defecto se ven solo los comercios de la colonia del vecino. Si no hay resultados, o el vecino activa *Ver colonias vecinas*, aparecen las colonias colindantes con su etiqueta. Tarifas planas por zona: **$0.35** dentro de la misma zona (la 1ª y la 2ª Etapa de la 10 de Octubre son una sola zona, unidas por el túnel) y **$0.75** a otra colonia. Tiempo de reparto: +8 min local, +15 min a otra colonia.
- **ETA honesta.**
  - `eta_recoger = tiempo_base + ceil(pedidos_activos × min_por_pedido) + ajuste_fila` (+10 *Con fila*, +20 *Muy lleno*).
  - `eta_domicilio = eta_recoger + reparto` (+8 misma colonia, +12 entre etapas, +18 inter-colonia).
- **RPC `crear_pedido_con_stock`.** Descuenta el stock de forma atómica, sin sobreventa. Usa los precios de la base de datos, aplica las reglas de envío gratis y el candado `envio_gratis_solo_local`. Calcula `costo_envio_cliente` y `subsidio_envio_comercio`, asigna `quien_reparte` y el vuelto, y genera el `codigo_retiro`.
- **Citas sin traslapes.** La RPC `agendar_cita` usa un candado por negocio y día. Las horas ocupadas se ocultan en vivo mediante `agenda_ocupada`, una tabla pública sin datos personales.
- **Fiado (libreta de crédito).** El comercio activa *Acepto fiado a clientes aprobados* y el vecino con cuenta pide *crédito de confianza*. El comercio aprueba con un límite y una frecuencia de pago (semanal, quincenal, mensual o libre).
  - `crear_pedido_con_stock` acepta `metodo_pago = 'fiado'` solo si la libreta está **activa** y `saldo + total ≤ límite`. Si no, rechaza con un mensaje que dice exactamente cuánto falta.
  - Al pagar con fiado se carga el saldo, se registra el movimiento con el desglose y, si reparte la Red, la tarifa queda en `envio_liquidable_comercio`: el repartidor nunca cobra al cliente.
  - `registrar_movimiento_fiado` apunta **compras presenciales** (con o sin respetar el límite) y **abonos** (en efectivo o transferencia, sin bajar de $0).
  - Si se cancela un pedido fiado, el cargo se anula solo.
- **Imágenes comprimidas en el navegador.** Máximo 800 px, WebP (o JPEG) con calidad 0.7, antes de subirlas al bucket `imagenes-red`.

---

## 1. Crear el proyecto en Supabase

1. Entrá a [supabase.com](https://supabase.com) → **New project**. Elegí la región más cercana (por ejemplo `us-east-1`).
2. **Authentication → Sign In / Providers**:
   - **Allow anonymous sign-ins: ON.** Es lo que permite pedir sin crear cuenta.
   - **Email**: activado. Dejá *Confirm email* en ON.
   - **Google** (opcional): creá un *OAuth Client ID* de tipo *Web* en [Google Cloud Console](https://console.cloud.google.com/apis/credentials). Agregá como *Authorized redirect URI* `https://TU-PROYECTO.supabase.co/auth/v1/callback` y pegá el Client ID y el Secret en Supabase.
   - **Allow manual linking: ON** (opcional). Así, cuando un invitado entra con Google, conserva sus pedidos.
3. **Authentication → URL Configuration**:
   - **Site URL**: `https://tu-app.vercel.app`.
   - **Redirect URLs**: `https://tu-app.vercel.app/**` y `http://localhost:5173/**`.
4. **Recomendado para producción**: en **Authentication → Attack Protection**, activá un CAPTCHA (Turnstile o hCaptcha) para frenar abusos de las sesiones anónimas.

## 2. Ejecutar el SQL (una sola vez)

1. Abrí **SQL Editor → New query**.
2. Pegá todo `supabase/schema.sql` y presioná **Run**.

El script crea todo esto, y se puede volver a ejecutar sin romper nada:
- Las 16 tablas, con las 4 colonias base precargadas (sin comercios de ejemplo).
- Las funciones RPC, los triggers y las políticas RLS por rol.
- Las tablas del fiado (`cuentas_fiado` y `movimientos_fiado`): solo lectura desde la app, y todo cambio pasa por RPC.
- El bucket público `imagenes-red`: máximo 1 MB por archivo, WebP o JPEG, y cada usuario solo escribe en su propia carpeta.
- Realtime en `pedidos`, `comercios`, `citas`, `rutas_ambulantes`, `agenda_ocupada`, `solicitudes_parada`, `productos_servicios`, `venta_garaje` y `mensajes_garaje`.

### Actualizar un proyecto que ya existe
- **Instalación nueva:** con `schema.sql` alcanza, porque ya trae todo.
- **Proyecto existente:** ejecutá, en orden, las migraciones de `supabase/migraciones/` que todavía no aplicaste. Todas se pueden re-ejecutar sin riesgo:
  - `001_fiado.sql`: módulo de fiado.
  - `002_endurecer_seguridad.sql`: `search_path` fijo y RPC cerradas para quien no tiene sesión.
  - `003_proveedores_anunciantes.sql`: proveedores, ofertas, solicitudes de visita, anunciantes, avisos y el interruptor `anunciantes_activos`.
  - `004_direccion_identidad_censo.sql`: dirección libre con punto del mapa, verificación de identidad con DUI (bucket privado `identidad`), censo de negocios con código de reclamo, rol `censista` y recomendaciones.
  - `005_listas_preguntas.sql`: listas de compra con comparación de precios entre tiendas, “mi tienda de siempre”, preguntas a tiendas (“¿Tenés Maseca?”, suena en el mostrador) y “lo más pedido a esta hora”.
  - `006_cancelar_cambiar_pedidos.sql`: cancelar con motivo (quién y por qué), el vecino cambia su pedido mientras está “Recibido” o pide un cambio/cancelación después, y la tienda regresa un pedido un paso.
  - `007_editar_traspasar_pedidos.sql`: la tienda edita el pedido (quita o baja cantidades) y, al cancelar, lo ofrece a tiendas cercanas; el vecino elige cuál lo hace.
  - `008_tarifas_taxonomia_oficios_demo.sql`: tarifas $0.35/$0.75 por zona (`colonias.zona_tarifa`) y calles reales por colonia; taxonomía de 15 categorías y 71 subcategorías (`categorias`, `subcategorias`, `comercio_subcategorias`, enum `flujo_tipo`) con los negocios existentes pasados a los nuevos tipos; agenda por días para oficios (`agenda_oficios` con nota privada, `dias_laborales`, `tarifa_referencia`, `telefono_contacto`, RPC `agenda_publica`); marca `es_demo` y `limpiar_datos_demo()`.
  - `009_favoritos_cuenta.sql`: los negocios marcados con el corazón se guardan en la cuenta (`perfiles.favoritos`), para que vuelvan al entrar en otro teléfono.
  - `010_colonias_pais.sql`: colonias de todo El Salvador. Tabla `distritos` (262 distritos, 44 municipios, 14 departamentos), coordenadas y búsqueda en `colonias`, envío por distancia (≤1.5 km $0.35, más lejos $0.75, sin envío a más de 5 km; las 4 colonias originales siguen con sus zonas), RPC `buscar_colonias`, `colonias_cerca`, `distritos_cerca`, `colonias_de_distrito` y `sugerir_colonia` (“No aparece mi colonia”, 5 por día por cuenta).
  - `011_vecindario.sql`: los mensajes que ve la gente dicen “vecindario” en lugar de “colonia” (mucha gente vive en una residencial o un barrio). Las tablas no cambian.
  - `012_rubros_faciles.sql`: categoría “Regalos, juguetes y variedades” (peluches, regalos, manualidades, bazar) y “Otro tipo de negocio”, donde el dueño escribe con sus palabras qué vende (`comercios.rubro_texto`).
  - `013_limites_oficiales.sql` (solo datos): cada colonia en su distrito según los límites municipales oficiales (CNR, publicados en github.com/eaguilarjz/elsalvador), centro de cada distrito en su cabecera, nombres completos, y 10 de Octubre / El Cenizal en su ubicación real (los negocios demo se mueven con ellas).
  - `014_reportes.sql`: “Reportar un problema” (tabla `reportes` con datos técnicos y captura opcional en el bucket privado `identidad`) y el número de WhatsApp de ayuda (`config_red.soporte_whatsapp`, lo cambia el coordinador).
  - `015_nombre_al_conectar.sql`: quien empezó sin cuenta y después entró con Google ya no queda “Sin nombre”; en el panel, si falta, se muestra el nombre del DUI (sin copiarlo al perfil).
  - `016_invitaciones.sql`: los negocios invitan a clientes, proveedores y repartidores con su enlace (`comercios.codigo_invitacion`); quién llegó queda en `invitaciones_aceptadas` y el cliente invitado tiene el negocio en sus favoritos.
  - `017_invitar_negocios.sql`: invitar a otros a registrar su negocio (cuenta cuando lo registran), cada negocio recibe el crédito de su propio enlace y se separan los nuevos de quienes ya usaban la app.
  - `018_proveedor_vende_a_casas.sql`: proveedores que además venden de casa en casa (agua, gas, pan…). Se activa con una pregunta en su registro o desde su panel, reusa sus datos, no pide aval y se aprueba junto con el proveedor. Nueva categoría “Agua purificada”.
  - `019_empleados.sql`: empleados de un negocio. El dueño los invita con un enlace (`/equipo?e=CODIGO`, una sola vez, vence en 14 días); atienden pedidos, preguntas, traspasos y turnos, abren o cierran y ponen la fila desde su teléfono. Inventario y precios solo con permiso. No ven fiado, compras, números ni datos del negocio. También: los pedidos de todos los negocios abiertos de una persona suenan en el Mostrador.
  - `020_vecinos_invitan.sql`: cada vecino tiene su enlace personal (`/?v=CODIGO`) para invitar a otro vecino o a un negocio que conoce; ve cuántos llegaron. Quien abre el enlace solo ve el primer nombre y el vecindario de quien invita.
  - `021_alquileres.sql`: categoría Alquileres. Casas, cuartos/mesones, locales y cocheras se publican por unidad (foto, precio al mes/semana/día/noche, disponible o alquilado) y el vecino contacta directo. Camiones, herramientas y trajes funcionan por días como los oficios. También: viajes en microbús, compras al mercado por encargo, tortas y licuados. Arreglo: el empleado con permiso de inventario puede usar los botones de stock.
  - `022_perfil_resenas.sql`: perfil del negocio como en Google (foto grande, horario por día con “Abierto · cierra a las…”, lo especial, contacto para pedidos grandes, enlace `/negocio/ID`) y reseñas de 1 a 5 estrellas: solo con cuenta, una por persona, nunca del dueño ni sus empleados, marca “Compró por la app”, el dueño responde, se pueden reportar y el coordinador las oculta. También: buscar negocios lejanos por nombre, aviso claro cuando un negocio aún no publica nada y fotos que se agrandan.
  - Sin migración: modo oscuro (sigue al teléfono o se elige en Mi cuenta; colores en `src/index.css` bajo `.oscuro`) y panel grande de “Te escucho…” al usar el micrófono.
  - `023_resenas_privadas.sql`: las estrellas siempre son públicas, pero los comentarios solo los ven los coordinadores hasta que se habiliten desde Admin → Reseñas (para todos, para cada negocio o para un negocio en particular).
  - `024_resenas_interruptor.sql`: interruptor general “Reseñas y estrellas” (empieza apagado). Apagado: nadie ve estrellas ni reseñas ni puede calificar; las existentes se guardan.
  - `025_chat_pedido.sql`: chat dentro del pedido (vecino, negocio con sus empleados y repartidor), con respuestas rápidas y notas de voz (bucket privado `audios`). Se cierra 2 horas después de entregado o cancelado y queda para leer; el coordinador puede revisarlo. El teléfono del vecino sale de `pedidos` (queda en `pedido_contactos`, sin acceso directo) y “Llamar” solo funciona con el pedido activo (`telefono_en_pedido`).
  - `026_avisos_push.sql`: avisos con la app cerrada (Web Push). Hay que desplegar la función `supabase/functions/avisar` (`supabase functions deploy avisar`). Las llaves VAPID se crean solas la primera vez y la privada queda en `claves_push`, que solo lee el servidor: no hay que pegar ninguna llave en ningún lado. En iPhone los avisos funcionan solo con la app instalada (iOS 16.4 o más).
  - `027_cambios_con_permiso.sql`: nadie cambia un pedido sin permiso del vecino. El negocio (dueño o empleados) solo **propone** quitar o bajar cantidades; el vecino acepta, rechaza o lo cambia él mismo, y con la propuesta sin responder el pedido no sale ni se entrega. El vecino cambia su pedido él solo mientras está “Recibido” y dentro de `minutos_cambio_cliente` (10 por defecto, se ajusta en Admin › Reportes); después necesita que el negocio lo autorice. Solo el coordinador cambia pedidos directo. El chat guarda desde qué lado escribe cada uno (una misma cuenta puede ser vecino y dueño).
  - `028_penalizaciones.sql`: multa por cancelar tarde, proporcional al daño. Solo cuenta lo que el negocio ya preparaba (productos marcados “se prepara al momento o a la medida”; por defecto en comida preparada, confección, piñatas, etc.); lo de estante no genera multa. En camino se suma el envío. Turnos confirmados: con menos de 24 h o el mismo día. Cada negocio fija sus porcentajes en Ajustes sin pasar los topes de la red (25 % / 50 % / 30 % / 50 %). La multa queda como deuda con ese negocio (al fiado se carga a la libreta) y bloquea nuevos pedidos y turnos con él hasta que la marque pagada o la perdone. El negocio ve en cada pedido nuevo si el vecino canceló tarde antes.
  - `029_anticipos.sql`: anticipos protegidos **sin custodia** (Red Vecinal no guarda el dinero; el vecino le paga directo al negocio). Solo negocios activos con el dueño verificado con DUI y sin devoluciones vencidas ni reclamos abiertos. Tope `anticipo_max_pct` (30 %) y `anticipo_max_monto` ($50), ajustables en Admin › Anticipos. Solo con el pedido en “Recibido”; el vecino puede no aceptarlo. Al entregar se descuenta de lo que se cobra; si se cancela, el negocio tiene 48 h para devolverlo (si el vecino canceló tarde, primero se cobra la multa del anticipo). Reclamos de ambos lados; el coordinador decide y puede pausar al negocio. La custodia real queda pendiente de la revisión legal y de un proveedor de pagos.
  - `030_eliminar_cuenta.sql`: “Eliminar mi cuenta” (lo exigen Google Play y App Store). Los vínculos a `perfiles` que impedían borrar pasan a `on delete set null`. No se puede borrar con pedidos o turnos en curso, anticipos sin resolver, multas pendientes o saldo de fiado. Los pedidos terminados quedan para el negocio sin nombre, teléfono ni dirección; los negocios con ventas quedan pausados y sin dueño. Hay que desplegar `supabase/functions/eliminar-cuenta`, que borra las fotos del DUI y el usuario. Página pública: `/eliminar-cuenta` (es el enlace que pide Google Play).
  - `031_inteligencia.sql`: pestaña Inteligencia del coordinador (`admin_panorama`, `admin_ficha_negocio`) y cortes con huella SHA-256 (`cortes_estadisticos`, sin edición). Solo datos agregados: los desgloses con menos de 5 clientes distintos se ocultan. No incluye fiado.
  - `032_accesos.sql`: desde dónde entra la gente (`registrar_visita`, `admin_accesos`): totales por día de visitas nuevas y recurrentes, país, ciudad aproximada, aparato y procedencia, sin IP y con los robots aparte. Para medir una publicación, compartí el enlace con `?utm_source=whatsapp` (o `facebook`, `instagram`, `tiktok`).
  - `033_autorizaciones_identidad.sql`: autorización de datos e identidad (`autorizaciones`), archivo de identidad con DUI cifrado en Vault, plazos (imágenes 90 días; nombre y DUI 12 meses tras cerrar la cuenta; con reclamo abierto, hasta resolverlo), expediente para la autoridad y registro de accesos. Después: `supabase functions deploy limpiar-identidad --no-verify-jwt` y ejecutar `supabase/cron_identidad.sql`. Contacto y fecha de la política: `src/legal/datos.js`.
  - `034_red.sql`: mapa de la Red (`admin_red`): relaciones entre zonas, comercios, productos, ambulantes e invitaciones; cada relación exige 3 clientes distintos (los cortes, 5).
  - `035_recorridos_fiado_medicamentos.sql`: recorridos por usuario con código mensual y registro de consultas (interno), fiado en totales desde 5 personas y bloqueo de medicamentos en el inventario.
  - `036_disponible_ahora.sql`: anuncios "Disponible ahora", "Apartar" con ambulantes, "Avisame" y ventas por turnos en Inteligencia. Volver a desplegar: `supabase functions deploy avisar`. Para deshacerla: `supabase/revertir/036_revertir.sql`.
  - `037_comprobantes_privados.sql`: los comprobantes de transferencia van a un espacio privado (`comprobantes`). Volver a desplegar: `supabase functions deploy eliminar-cuenta`.
  - `038_notificaciones.sql`: bandeja de notificaciones por negocio (`/notificaciones`). Volver a desplegar: `supabase functions deploy avisar`.
  - `039_citas.sql`: los mensajes de la base dicen “cita” en vez de “turno”.
  - `040_trabajos.sql`: el vecino publica lo que necesita y los oficios dan precio, piden ir a ver o se escriben por chat. Volver a desplegar: `supabase functions deploy avisar` y `eliminar-cuenta`.
  - `041_pedir_dias.sql`: el vecino pide días a un oficio; él aprueba y a los demás les propone los siguientes. Volver a desplegar: `supabase functions deploy avisar`.
  - `042_dias_sueltos.sql`: los días pedidos se guardan uno por uno (seguidos o salteados). Volver a desplegar: `supabase functions deploy avisar`.
  - `043_fotos_solicitud.sql`: fotos privadas al pedir días. Volver a desplegar: `supabase functions deploy eliminar-cuenta`.
  - `044_chat_dias.sql`: chat en la solicitud de días y notas de voz en los chats con maestros. Volver a desplegar: `supabase functions deploy avisar` y `eliminar-cuenta`.
  - `045_permiso_telefono.sql`: el teléfono del vecino no se muestra; el negocio lo pide y el vecino lo autoriza. Queda registrado.
  - `046_telefono_negocio.sql`: el teléfono de registro del negocio es privado; el público es `telefono_contacto`, si el dueño quiere.
  - `047_servicios_grupos.sql`: servicios por grupos y precios inventados en los negocios de ejemplo de oficios.
  - `048_contactar_llamadas.sql`: preguntar a un oficio, chat cuando responde y llamadas dentro de la app (sin grabar). Función `llamada-red`; para que conecte con datos móviles necesita los secretos `CLOUDFLARE_TURN_ID` y `CLOUDFLARE_TURN_TOKEN`.
  - `049_recibe_preguntas.sql`: el vecino elige a qué tiendas preguntar (hasta 15) y cada tienda decide si recibe preguntas (`comercios.recibe_preguntas`).
  - `050_reagendar_cita.sql`: el vecino pide otra hora para su cita; si ya estaba confirmada, no se mueve hasta que el negocio acepte.
  - `051_trabajos_hechos.sql`: hasta 10 fotos de trabajos terminados en el perfil de un oficio (`comercios.fotos_trabajos`).
  - `052_apelar_resenas.sql`: solo califica quien ya recibió un pedido, una cita o un trabajo por la app; el negocio apela una reseña y el coordinador decide si se queda.
  - `053_seguridad.sql`: datos bancarios fuera del catálogo, tope de pedidos y citas por hora, sin listado de fotos públicas y limpieza de visitas vacías (60 días).
  - `054_contenido_prohibido.sql`: filtro de palabras (las claras no se publican; las dudosas le quedan al coordinador para revisar). El filtro de fotos corre en el teléfono (`src/lib/revisarFoto.js`).
  - `055_reportar_y_fotos.sql`: reportar publicaciones, negocios y chats (3 cuentas ocultan la publicación), fotos en los chats con trato y suspender cuentas. Las fotos vencidas las borra la función `limpiar-identidad`.
  - `056_borrar_notificaciones.sql`: cada persona borra sus propias notificaciones.
  - `057_editar_borrar_mensajes.sql`: editar (15 min) y borrar mensajes propios en todos los chats; la copia de lo borrado dura 7 días, solo para reportes.
- **Lista de colonias:** después de `schema.sql` o de la 010, ejecutá `supabase/datos/colonias_sv.sql` (unas 5,500 colonias, caseríos y pueblos de OpenStreetMap, © colaboradores de OpenStreetMap, licencia ODbL). Se puede re-ejecutar: no duplica ni pisa colonias.
- También podés volver a ejecutar `schema.sql` completo. Tampoco borra datos.

### Datos demo (opcional)

Para probar la app con negocios de mentira antes de invitar a vecinos reales. El orden exacto es:

1. `supabase/schema.sql` (o las migraciones hasta la 010) y `supabase/datos/colonias_sv.sql`.
2. Crear el primer `admin` (paso 3): el seed le asigna los negocios demo.
3. `supabase/seed_demo.sql`: 17 negocios (7 en la 1ª Etapa, 6 en la 2ª y 4 en colonias vecinas), con productos, turnos, agenda de oficios, 3 artículos de garaje, 2 vendedores ambulantes y compras consolidadas. Todo lleva `es_demo = true` y la insignia **DEMO** en la app. Se puede re-ejecutar: primero borra lo demo anterior.
4. `supabase/limpiar_demo.sql` cuando quieras salir en vivo. También está en *Panel de Coordinador → Datos demo → Limpiar datos demo* (pide escribir `LIMPIAR`). Borra los negocios demo y todo lo hecho con ellos; no toca colonias, categorías ni cuentas de personas.

## 3. Crear el primer usuario `admin`

1. Corré la app (paso 4) o abrí la versión desplegada. Entrá a **Mi cuenta → Crear cuenta** con tu correo y confirmalo desde el enlace que te llega.
2. En **SQL Editor**, ejecutá:
   ```sql
   update public.perfiles set rol = 'admin'
    where id = (select id from auth.users where email = 'tu-correo@ejemplo.com');
   ```
3. Recargá la app: en **Mi cuenta** aparece **Panel de Coordinador**. Desde ahí aprobás comercios, repartidores y rutas, y das el rol `admin` a otras personas sin volver a tocar SQL.

## 4. Correr en tu computadora

Requisitos: Node.js 18 o superior.

```bash
cp .env.example .env      # completá VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY
npm install
npm run dev               # http://localhost:5173 (y la IP de tu red para probar en el celular)
```

Las llaves están en Supabase → **Project Settings → API**. Usá la *anon / publishable key*, **nunca** la `service_role`.

Otros comandos:

```bash
npm run build     # compila a dist/
npm run preview   # sirve el build con el Service Worker activo
npm run lint      # ESLint
npm run test:db   # prueba schema.sql, RLS y RPCs en un PostgreSQL embebido (PGlite)
```

## 5. Desplegar en Vercel

1. En [vercel.com/new](https://vercel.com/new), importá el repositorio `red-vecinal-sv`. Vercel detecta Vite solo (Build: `npm run build`, Output: `dist`).
2. En **Settings → Environment Variables**, agregá `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` para *Production* y *Preview*.
3. Presioná **Deploy**. `vercel.json` ya reescribe todas las rutas (`/mostrador`, `/admin`, etc.) a `index.html` y evita que se cachee el `sw.js`.
4. Volvé a Supabase → **URL Configuration** y poné la URL definitiva de Vercel.

Para instalarla como app: en Android, Chrome → menú ⋮ → **Instalar app**. En iPhone, Safari → Compartir → **Agregar a inicio**.

---

## Puesta en marcha con los vecinos (día uno)

1. **Coordinador**: crea su cuenta y la convierte en `admin` (paso 3).
2. **Comercios**: cada dueño entra a *Mi cuenta → Registrar mi negocio*. El coordinador lo aprueba en *Panel → Comercios* y el dueño ve **Modo Mostrador**. Ahí carga productos (con foto, stock, combos), métodos de pago y reglas de envío.
3. **Repartidores**: *Mi cuenta → Quiero ser repartidor*. El coordinador los aprueba en *Panel → Personas*.
4. **Ambulantes**: *Mi cuenta → Registrar mi ruta*, indicando quién los avala. El coordinador verifica el aval y aprueba en *Panel → Rutas*.
5. **Vecinos**: abren el link, eligen su colonia, pasaje y casa, y piden. No necesitan cuenta, salvo para publicar en Venta de Garaje.

## Roles y permisos

| Rol (`perfiles.rol`) | Puede |
|---|---|
| `cliente` | Pedir, agendar, solicitar paradas y chatear. Con cuenta real: publicar en garaje y registrar un negocio o una ruta |
| `comercio` | Lo anterior + gestionar **sus** comercios, pedidos, inventario, agenda, **libretas de fiado** y compras en bloque |
| `repartidor` | Ver y tomar **solo** pedidos `domicilio` + `repartidor_red`, y marcarlos en camino o entregados |
| `admin` | Todo, incluyendo aprobaciones, roles y exportar compras |

- **Cambios de rol y aprobaciones.** Un usuario no puede cambiar su propio `rol`, `estado` ni la aprobación de su negocio o ruta. Los triggers lo revierten, y solo el admin (vía RPC) o el SQL Editor pueden hacerlo.
- **Pedidos y citas.** Se crean y cambian **solo** por RPC, con transiciones válidas por rol.
- **Fiado.** El vecino solo ve sus libretas; el comercio solo las de su negocio. Nadie puede cambiar un saldo directamente.
- **Proveedores.** Solo los comercios aprobados ven el directorio y las ofertas. Las solicitudes de visita se crean y responden por RPC (la tienda solo puede cancelar; el proveedor acepta, rechaza o marca atendida). El proveedor ve la demanda sumada de su zona **sin** saber qué tienda pidió qué.
- **Anunciantes.** Vienen **apagados**. El coordinador los activa en *Admin → Anuncios*. Apagado, nadie ve avisos ni puede registrarse como anunciante, pero lo creado se conserva. Cada aviso entra en revisión, vuelve a revisión si el anunciante lo edita, dura máximo 31 días y vence solo. Los vecinos ven la marca, nunca el teléfono del anunciante.
- **Dirección.** Un solo cuadro de texto libre + pin en el mapa (OpenStreetMap). La búsqueda se limita a San Marcos, así “10 de Octubre” nunca cae en la de Soyapango. El GPS es opcional. Pedidos, turnos y paradas guardan `lat`/`lng`, y el repartidor tiene “Abrir en el mapa”.
- **Identidad (DUI).** Para aprobar un negocio registrado por su dueño, un proveedor o un repartidor, la base exige una verificación aprobada: número con dígito verificador, foto del frente, reverso y selfie. Las fotos van al bucket **privado** `identidad` (solo el coordinador las lee). Al decidir, se borran el número completo y las fotos; queda el DUI enmascarado y un hash para detectar el mismo DUI en dos cuentas. Los negocios y proveedores aprobados antes de este cambio quedan exentos (`requiere_verificacion = false`).
- **Censo.** El censista registra el negocio en persona: ve el DUI del dueño y anota solo los últimos 4 dígitos, con el permiso del dueño. El negocio **no aparece** en la app hasta pasar por tres pasos: el coordinador aprueba el registro, el dueño lo reclama con su código + nombre + DUI (los últimos 4 dígitos deben coincidir, con máximo 5 intentos) y el coordinador aprueba el reclamo. Los datos del dueño solo los ven su censista y el coordinador.
- **Privacidad.** Garaje muestra solo la colonia. Los chats los ven solo comprador y vendedor. La dirección del pedido la ven el negocio y el repartidor asignado.

## Seguridad y límites conocidos

- **Comprobantes de pago.** Bucket privado `comprobantes`: los abren quien pagó, el negocio de ese pedido y el coordinador, con direcciones que vencen en 10 minutos.
- **Avisos.** Las alertas (sonido, voz, vibración) funcionan mientras la app está abierta. Las notificaciones push con la app cerrada no están incluidas. Para eso se necesita Web Push con VAPID y una Edge Function.
- **Lectura por voz.** Usa `speechSynthesis` y depende de que el teléfono tenga una voz en español instalada.
- **Pantalla encendida.** `wakeLock` funciona en Chrome Android y en Safari desde iOS 16.4.
- **Hora.** La app asume la hora de El Salvador (UTC−6, sin horario de verano).

## Estructura

```
red-vecinal-sv/
├── supabase/
│   ├── schema.sql                 # Todo el backend: tablas, RLS, RPC, storage, realtime
│   ├── migraciones/               # Cambios incrementales para proyectos ya instalados
│   ├── seed_demo.sql              # Negocios demo (es_demo = true)
│   ├── limpiar_demo.sql           # Borra todo lo demo
│   └── pruebas/                   # npm run test:db (PGlite + simulación de auth/storage)
├── public/                        # manifest, service worker, íconos
├── vercel.json
└── src/
    ├── App.jsx                    # Rutas y guardias por rol (modos cargados bajo demanda)
    ├── context/AppContext.jsx     # Sesión anónima/real, perfil, colonias, ubicación, carrito
    ├── hooks/useConsulta.js       # Consultas + Realtime + resincronización al volver
    ├── lib/
    │   ├── supabase.js            # Cliente y helpers q()/rpc()
    │   ├── negocio.js             # Tarifas, ETA, envío gratis (espejo de las reglas del servidor)
    │   ├── imagen.js              # Compresión en el navegador + subida a Storage
    │   ├── alertas.js             # Timbre, voz, wakeLock, copiar
    │   └── formato.js             # Moneda, fechas y horas de El Salvador
    ├── components/ui.jsx          # Botones, hojas, chips, subir foto, etiquetas
    ├── vecino/                    # 4 pestañas, checkout, citas, garaje+chat, rutas, mis pedidos, fiado
    ├── cuenta/                    # Acceso (correo/Google), roles y solicitudes
    ├── mostrador/                 # KDS, inventario, agenda, libreta de fiado, ajustes, números, compras
    ├── repartidor/                # Cola por pasaje y liquidación
    ├── ambulante/                 # Ruta en vivo y solicitudes de parada
    ├── censo/                     # Modo Censo (registro en campo, cola sin señal)
    ├── proveedor/                 # Registro, solicitudes, demanda y ofertas
    ├── anunciante/                # Registro y avisos para las colonias
    └── admin/                     # Aprobaciones, interruptor de anunciantes, monitoreo y exportación
```
