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
| **Mis pedidos y citas** en vivo | `/mis-pedidos` | Cualquiera |
| **Mi cuenta**: entrar, registrarse, registrar negocio, ser repartidor o ambulante | `/cuenta` | Cualquiera |
| **Mi Libreta de Fiado**: saldo, crédito disponible e historial | `/mis-pedidos?vista=libreta` | Vecino con cuenta |
| **Modo Mostrador**: pedidos, inventario, agenda, **fiado**, **surtir** (proveedores), números y ajustes | `/mostrador` | Dueño de un comercio aprobado |
| **Modo Repartidor**: cola por pasaje | `/repartidor` | Rol `repartidor` |
| **Mi ruta de ambulante**: solicitudes de parada en vivo | `/ambulante` | Dueño de una ruta aprobada |
| **Modo Proveedor**: solicitudes de tiendas, demanda de su zona y ofertas por volumen | `/proveedor` | Dueño de un proveedor aprobado |
| **Mis avisos**: avisos para las colonias (perifoneo, promociones, eventos) | `/anunciante` | Dueño de un anunciante aprobado (módulo activable) |
| **Panel de Coordinador** | `/admin` | Rol `admin` |

### Reglas clave (todas validadas en el servidor)
- **Consumo local primero.** Por defecto se ven solo los comercios de la colonia del vecino. Si no hay resultados, o el vecino activa *Ver colonias vecinas*, aparecen las colonias colindantes con su etiqueta. Tarifas: **$0.35** misma colonia, **$0.50** entre 1ª y 2ª etapa, **$0.75** inter-colonia.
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
- También podés volver a ejecutar `schema.sql` completo. Tampoco borra datos.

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
- **Privacidad.** Garaje muestra solo la colonia. Los chats los ven solo comprador y vendedor. La dirección del pedido la ven el negocio y el repartidor asignado.

## Seguridad y límites conocidos

- **Comprobantes de pago.** Están en un bucket público con rutas UUID imposibles de adivinar. Si querés máxima privacidad, mové la carpeta `comprobantes/` a un bucket privado con URLs firmadas.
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
    ├── proveedor/                 # Registro, solicitudes, demanda y ofertas
    ├── anunciante/                # Registro y avisos para las colonias
    └── admin/                     # Aprobaciones, interruptor de anunciantes, monitoreo y exportación
```
