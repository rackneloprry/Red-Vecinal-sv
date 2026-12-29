-- =============================================================================
-- RED VECINAL · Esquema de producción para Supabase
-- Ejecutar UNA vez en: Supabase → SQL Editor → New query → pegar todo → Run.
-- Es re-ejecutable (usa IF NOT EXISTS / OR REPLACE / ON CONFLICT).
--
-- Contenido:
--   1. Extensiones y utilidades
--   2. Colonias (precarga de las 4 colonias base)
--   3. Perfiles y roles (cliente, comercio, repartidor, admin)
--   4. Comercios y productos/servicios (stock, combos, envío gratis)
--   5. Pedidos + RPC atómica crear_pedido_con_stock y flujo de estados
--   6. Citas (disponibilidad, agenda ocupada en vivo, RPC agendar_cita)
--   7. Venta de garaje + mensajería interna
--   8. Rutas ambulantes + solicitudes de parada
--   9. Compras consolidadas
--   9b. Fiado (libreta de crédito digital)
--   9c. Proveedores y anunciantes (interruptor anunciantes_activos)
--   9d. Verificación de identidad (DUI), censo de negocios y recomendaciones
--   9e. Listas de compra, preguntas a tiendas y "lo más pedido"
--   9f. Cancelar, regresar y cambiar pedidos
--   9g. La tienda edita el pedido y traspaso a otras tiendas
--   9h. Taxonomía oficial, agenda de oficios y datos demo
--  10. Administración (aprobaciones y roles)
--  11. Storage (bucket imagenes-red)
--  12. Realtime
-- =============================================================================

-- gen_random_uuid() viene incluido en PostgreSQL 13+ (Supabase usa 15+).

-- =============================================================================
-- 1. UTILIDADES
-- =============================================================================
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Cuenta "real" = sesión iniciada que NO es anónima (los vecinos navegan con
-- sesión anónima de Supabase para poder pedir sin registrarse).
create or replace function public.es_cuenta_real() returns boolean
language sql stable as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

-- Lee una coordenada del payload y la acepta solo si cae dentro de El Salvador (004)
create or replace function public.coord(p jsonb, k text) returns numeric
language sql immutable set search_path = public as $$
  select case
    when k = 'lat' and (p ->> k) ~ '^-?[0-9]+(\.[0-9]+)?$' and (p ->> k)::numeric between 13.0 and 14.5 then round((p ->> k)::numeric, 6)
    when k = 'lng' and (p ->> k) ~ '^-?[0-9]+(\.[0-9]+)?$' and (p ->> k)::numeric between -90.2 and -87.6 then round((p ->> k)::numeric, 6)
  end
$$;

-- =============================================================================
-- 2. COLONIAS
-- =============================================================================
create table if not exists public.colonias (
  id        text primary key,
  nombre    text not null,
  corto     text not null,
  etiqueta  text not null,
  grupo     text not null,           -- mismo grupo = "entre etapas"
  pasajes   text[] not null default '{}',
  vecinas   text[] not null default '{}',
  orden     int not null default 0
);
-- 008: zona de tarifa. Misma zona = $0.35 (la 1ª y 2ª Etapa se conectan por el túnel bajo
-- Calle Cinco desde Calle Principal: son una sola zona); otra colonia = $0.75.
alter table public.colonias add column if not exists zona_tarifa text;

insert into public.colonias (id, nombre, corto, etiqueta, grupo, pasajes, vecinas, orden, zona_tarifa) values
  ('c10-1', 'Col. 10 de Octubre - 1ª Etapa', '10 de Octubre 1ª Etapa', '1ª Etapa', 'col10',
   array['Calle Principal','Pasaje 1 (Calle Principal)','Pasaje 2 (Calle Principal)','Pasaje 3 (Calle Principal)','Pasaje 4 (Calle Principal)',
         'Pasaje 5 (Calle Principal)','Pasaje 6 (Calle Principal)','Calle B Oriente','Pasaje 1 (Calle B Oriente)','Pasaje 2 (Calle B Oriente)',
         'Acceso Carretera a Zacatecoluca'],
   array['c10-2','cenizal','urb10'], 1, '10-de-octubre'),
  ('c10-2', 'Col. 10 de Octubre - 2ª Etapa', '10 de Octubre 2ª Etapa', '2ª Etapa', 'col10',
   array['Calle C','Avenida Central','Zona Redondel','Túnel / Entrada Calle Principal'],
   array['c10-1','cenizal','urb10'], 2, '10-de-octubre'),
  ('cenizal', 'El Cenizal', 'El Cenizal', 'El Cenizal', 'cenizal',
   array['Avenida Cenizal','Pasaje 1 (Av. Cenizal)','Pasaje 2 (Av. Cenizal)','Pasaje 3 (Av. Cenizal)'],
   array['c10-1','c10-2','urb10'], 3, 'el-cenizal'),
  ('urb10', 'Urb. 10 de Octubre', 'Urb. 10 de Octubre', 'Urb. 10 de Oct.', 'urb10',
   array[]::text[],
   array['c10-1','c10-2','cenizal'], 4, 'urb-10-de-octubre')
on conflict (id) do update set
  nombre = excluded.nombre, corto = excluded.corto, etiqueta = excluded.etiqueta, grupo = excluded.grupo,
  pasajes = excluded.pasajes, vecinas = excluded.vecinas, orden = excluded.orden, zona_tarifa = excluded.zona_tarifa;
update public.colonias set zona_tarifa = id where zona_tarifa is null;
alter table public.colonias alter column zona_tarifa set not null;

-- Anillo de proximidad entre dos colonias: local (misma zona de tarifa) | inter (otra colonia).
-- (El valor 'etapa' ya no se usa: la 1ª y 2ª Etapa son la misma zona.)
create or replace function public.anillo_entre(p_cliente text, p_comercio text) returns text
language sql stable as $$
  select case
    when p_cliente = p_comercio then 'local'
    when (select zona_tarifa from public.colonias where id = p_cliente) = (select zona_tarifa from public.colonias where id = p_comercio) then 'local'
    else 'inter'
  end
$$;

-- Solo dos tarifas: $0.35 misma zona, $0.75 otra colonia
create or replace function public.tarifa_envio(p_anillo text) returns numeric
language sql immutable as $$
  select case when p_anillo in ('local','etapa') then 0.35 else 0.75 end::numeric
$$;

create or replace function public.minutos_reparto(p_anillo text) returns int
language sql immutable as $$
  select case when p_anillo in ('local','etapa') then 8 else 15 end
$$;

-- =============================================================================
-- 3. PERFILES Y ROLES
-- =============================================================================
create table if not exists public.perfiles (
  id             uuid primary key references auth.users(id) on delete cascade,
  nombre         text,
  telefono       text,
  rol            text not null default 'cliente' check (rol in ('cliente','comercio','repartidor','admin','censista')),
  estado         text not null default 'activo' check (estado in ('activo','pausado')),
  solicitud_rol  text check (solicitud_rol in ('repartidor')),
  colonia_id     text references public.colonias(id),
  pasaje         text,
  casa           text,
  referencia     text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- 004: rol censista, colonias asignadas para censar y punto del mapa del vecino
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('cliente','comercio','repartidor','admin','censista'));
alter table public.perfiles add column if not exists colonias_censo text[] not null default '{}';
alter table public.perfiles add column if not exists lat numeric(9,6);
alter table public.perfiles add column if not exists lng numeric(9,6);

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and rol = 'admin' and estado = 'activo')
$$;

create or replace function public.es_repartidor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and rol in ('repartidor','admin') and estado = 'activo')
$$;

-- Censista activo de esa colonia (o de cualquiera si p_colonia es null). El admin siempre cuenta.
create or replace function public.es_censista(p_colonia text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and estado = 'activo'
     and (rol = 'admin' or (rol = 'censista' and (p_colonia is null or p_colonia = any (colonias_censo)))))
$$;

-- Perfil automático para cada usuario nuevo (incluye sesiones anónimas)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, nombre)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'nombre', new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

insert into public.perfiles (id) select id from auth.users on conflict (id) do nothing;

-- Un usuario no puede cambiarse su propio rol/estado (solo admin o el SQL Editor)
create or replace function public.proteger_perfil() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    new.rol := old.rol;
    new.estado := old.estado;
    new.colonias_censo := old.colonias_censo;
  end if;
  return new;
end $$;

drop trigger if exists perfiles_proteger on public.perfiles;
create trigger perfiles_proteger before update on public.perfiles
for each row execute function public.proteger_perfil();
drop trigger if exists perfiles_updated on public.perfiles;
create trigger perfiles_updated before update on public.perfiles
for each row execute function public.set_updated_at();

-- =============================================================================
-- 4. COMERCIOS Y PRODUCTOS
-- =============================================================================
create table if not exists public.comercios (
  id                        uuid primary key default gen_random_uuid(),
  owner_id                  uuid not null references public.perfiles(id) on delete cascade,
  nombre                    text not null check (char_length(nombre) between 3 and 80),
  descripcion               text,
  telefono                  text,
  logo_url                  text,
  colonia_id                text not null references public.colonias(id),
  pasaje                    text not null,
  casa                      text,
  categoria                 text not null check (categoria in ('comida','servicios')),
  subcategoria              text not null,   -- slug de public.subcategorias (ver 9h)
  estado_aprobacion         text not null default 'pendiente' check (estado_aprobacion in ('pendiente','activo','pausado')),
  estado_tienda             text not null default 'cerrado' check (estado_tienda in ('abierto','tanda','preventa','agotado','cerrado')),
  preventa_horario          text default '11:00 AM - 12:30 PM',
  horario                   text,
  -- ETA honesta
  tiempo_base_min           int not null default 10 check (tiempo_base_min between 0 and 240),
  min_por_pedido            numeric(4,1) not null default 2 check (min_por_pedido between 0 and 60),
  nivel_fila                text not null default 'normal' check (nivel_fila in ('normal','fila','lleno')),
  pedidos_activos           int not null default 0,          -- mantenido por trigger
  -- Entregas
  acepta_domicilio          boolean not null default true,
  acepta_retiro             boolean not null default true,
  tiene_reparto_propio      boolean not null default false,
  envio_gratis_siempre      boolean not null default false,
  envio_gratis_minimo       numeric(10,2) check (envio_gratis_minimo is null or envio_gratis_minimo > 0),
  envio_gratis_solo_local   boolean not null default true,   -- candado que protege el margen
  -- Pagos
  acepta_efectivo           boolean not null default true,
  acepta_transferencia      boolean not null default false,
  datos_transferencia       text,                            -- cuenta bancaria / Chivo / Nequi
  acepta_fiado              boolean not null default false,  -- libreta de crédito para clientes aprobados
  -- Agenda de citas
  agenda_activa             boolean not null default false,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
-- Migración para proyectos creados antes del módulo de fiado
alter table public.comercios add column if not exists acepta_fiado boolean not null default false;
-- 004: negocios del censo (sin dueño hasta que lo reclame), verificación de identidad y punto del mapa
alter table public.comercios alter column owner_id drop not null;
alter table public.comercios add column if not exists origen text not null default 'registro';
alter table public.comercios drop constraint if exists comercios_origen_check;
alter table public.comercios add constraint comercios_origen_check check (origen in ('registro','censo'));
alter table public.comercios add column if not exists requiere_verificacion boolean not null default false;
alter table public.comercios alter column requiere_verificacion set default true;
alter table public.comercios add column if not exists lat numeric(9,6);
alter table public.comercios add column if not exists lng numeric(9,6);
alter table public.comercios drop constraint if exists comercios_estado_aprobacion_check;
alter table public.comercios add constraint comercios_estado_aprobacion_check check (estado_aprobacion in
  ('pendiente','activo','pausado','censo_revision','esperando_dueno','reclamo_revision','rechazado'));

create index if not exists comercios_colonia_idx on public.comercios (colonia_id, categoria, subcategoria) where estado_aprobacion = 'activo';
create index if not exists comercios_owner_idx on public.comercios (owner_id);

create or replace function public.es_dueno_comercio(p_comercio uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.comercios where id = p_comercio and owner_id = auth.uid())
$$;

create or replace function public.proteger_comercio() returns trigger
language plpgsql as $$
begin
  -- red.rpc = '1' solo lo activan las funciones del servidor (reclamo, censo) dentro de su transacción
  if auth.uid() is not null and not public.es_admin() and coalesce(current_setting('red.rpc', true), '') <> '1' then
    new.estado_aprobacion := old.estado_aprobacion;
    new.owner_id := old.owner_id;
    new.origen := old.origen;
    new.requiere_verificacion := old.requiere_verificacion;
  end if;
  return new;
end $$;

drop trigger if exists comercios_proteger on public.comercios;
create trigger comercios_proteger before update on public.comercios
for each row execute function public.proteger_comercio();
drop trigger if exists comercios_updated on public.comercios;
create trigger comercios_updated before update on public.comercios
for each row execute function public.set_updated_at();

create table if not exists public.productos_servicios (
  id                    uuid primary key default gen_random_uuid(),
  comercio_id           uuid not null references public.comercios(id) on delete cascade,
  nombre                text not null check (char_length(nombre) between 2 and 100),
  descripcion           text,
  precio                numeric(10,2) not null check (precio >= 0),
  tipo                  text not null default 'producto' check (tipo in ('producto','servicio')),
  duracion_min          int check (duracion_min is null or duracion_min between 5 and 480),
  imagen_url            text,
  stock                 int check (stock is null or stock >= 0),   -- NULL = ilimitado
  es_combo              boolean not null default false,
  incluye_envio_gratis  boolean not null default false,
  activo                boolean not null default true,
  orden                 int not null default 0,
  created_at            timestamptz not null default now()
);
create index if not exists productos_comercio_idx on public.productos_servicios (comercio_id, orden);

-- =============================================================================
-- 5. PEDIDOS
-- =============================================================================
create table if not exists public.pedidos (
  id                       uuid primary key default gen_random_uuid(),
  comercio_id              uuid not null references public.comercios(id),
  cliente_id               uuid not null references public.perfiles(id),
  cliente_nombre           text,
  cliente_telefono         text,
  colonia_id               text not null references public.colonias(id),
  pasaje                   text not null,
  casa                     text not null,
  referencia               text,
  tipo_entrega             text not null check (tipo_entrega in ('domicilio','retiro')),
  momento                  text not null default 'asap' check (momento in ('asap','programado')),
  hora_programada          timestamptz,
  codigo_retiro            text not null,
  estado                   text not null default 'recibido'
                           check (estado in ('recibido','preparando','listo','en_camino','entregado','cancelado')),
  anillo                   text not null check (anillo in ('local','etapa','inter')),
  tarifa_envio_base        numeric(10,2) not null default 0,
  costo_envio_cliente      numeric(10,2) not null default 0,
  subsidio_envio_comercio  numeric(10,2) not null default 0,
  quien_reparte            text not null check (quien_reparte in ('repartidor_red','comercio_propio','cliente_retira')),
  repartidor_id            uuid references public.perfiles(id),
  repartidor_nombre        text,
  subtotal                 numeric(10,2) not null,
  total                    numeric(10,2) not null,
  metodo_pago              text not null,
  paga_con                 numeric(10,2),
  vuelto                   numeric(10,2),
  comprobante_url          text,
  pago_verificado          boolean not null default false,
  envio_liquidable_comercio numeric(10,2) not null default 0,  -- tarifa que el comercio paga al repartidor (transferencia/fiado)
  eta_minutos              int,
  eta_listo_at             timestamptz,
  eta_entrega_at           timestamptz,
  nota                     text,
  motivo_cancelacion       text,
  preparando_at            timestamptz,
  listo_at                 timestamptz,
  en_camino_at             timestamptz,
  entregado_at             timestamptz,
  cancelado_at             timestamptz,
  created_at               timestamptz not null default now(),
  constraint programado_tiene_hora check (momento = 'asap' or hora_programada is not null)
);
-- Migración: métodos de pago con fiado y liquidación de envío
alter table public.pedidos add column if not exists envio_liquidable_comercio numeric(10,2) not null default 0;
alter table public.pedidos drop constraint if exists pedidos_metodo_pago_check;
alter table public.pedidos add constraint pedidos_metodo_pago_check check (metodo_pago in ('efectivo','transferencia','fiado'));
-- 004: dirección escrita libre (la casa es opcional) + punto del mapa
alter table public.pedidos alter column casa drop not null;
alter table public.pedidos add column if not exists lat numeric(9,6);
alter table public.pedidos add column if not exists lng numeric(9,6);
-- 006: quién canceló, pedidos de cambio/cancelación del cliente y modificaciones
alter table public.pedidos add column if not exists cancelado_por text;
alter table public.pedidos drop constraint if exists pedidos_cancelado_por_check;
alter table public.pedidos add constraint pedidos_cancelado_por_check check (cancelado_por is null or cancelado_por in ('cliente','comercio','repartidor','admin'));
alter table public.pedidos add column if not exists solicitud_cliente text;
alter table public.pedidos drop constraint if exists pedidos_solicitud_cliente_check;
alter table public.pedidos add constraint pedidos_solicitud_cliente_check check (solicitud_cliente is null or solicitud_cliente in ('cancelar','cambiar'));
alter table public.pedidos add column if not exists solicitud_motivo text;
alter table public.pedidos add column if not exists solicitud_at timestamptz;
alter table public.pedidos add column if not exists solicitud_respuesta text;
alter table public.pedidos add column if not exists veces_modificado int not null default 0;
alter table public.pedidos add column if not exists modificado_at timestamptz;
alter table public.pedidos add column if not exists ultimo_cambio text;

create index if not exists pedidos_comercio_idx on public.pedidos (comercio_id, created_at desc);
create index if not exists pedidos_cliente_idx on public.pedidos (cliente_id, created_at desc);
create index if not exists pedidos_reparto_idx on public.pedidos (estado) where quien_reparte = 'repartidor_red';

create table if not exists public.pedido_items (
  id               uuid primary key default gen_random_uuid(),
  pedido_id        uuid not null references public.pedidos(id) on delete cascade,
  producto_id      uuid references public.productos_servicios(id) on delete set null,
  nombre           text not null,
  precio_unitario  numeric(10,2) not null,
  cantidad         int not null check (cantidad > 0),
  subtotal         numeric(10,2) not null
);
create index if not exists pedido_items_pedido_idx on public.pedido_items (pedido_id);

-- ---------------------------------------------------------------------------
-- FIADO: tablas (se definen aquí porque crear_pedido_con_stock las usa)
-- Las RPC del fiado están en la sección 9b.
-- ---------------------------------------------------------------------------
create table if not exists public.cuentas_fiado (
  id                uuid primary key default gen_random_uuid(),
  comercio_id       uuid not null references public.comercios(id) on delete cascade,
  cliente_id        uuid not null references public.perfiles(id) on delete cascade,
  -- Copia de los datos del vecino al solicitar (el comercio no puede leer perfiles ajenos)
  cliente_nombre    text,
  cliente_telefono  text,
  colonia_id        text references public.colonias(id),
  pasaje            text,
  casa              text,
  mensaje_cliente   text check (char_length(mensaje_cliente) <= 300),
  limite_credito    numeric(10,2) not null default 0 check (limite_credito >= 0),
  saldo_actual      numeric(10,2) not null default 0 check (saldo_actual >= 0),
  estado            text not null default 'pendiente' check (estado in ('pendiente','activo','pausado','rechazado')),
  frecuencia_pago   text not null default 'libre' check (frecuencia_pago in ('semanal','quincenal','mensual','libre')),
  notas_comercio    text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint cuenta_unica_por_comercio unique (comercio_id, cliente_id)
);
create index if not exists cuentas_fiado_cliente_idx on public.cuentas_fiado (cliente_id);

create table if not exists public.movimientos_fiado (
  id                uuid primary key default gen_random_uuid(),
  cuenta_fiado_id   uuid not null references public.cuentas_fiado(id) on delete cascade,
  pedido_id         uuid references public.pedidos(id) on delete set null,
  tipo              text not null check (tipo in ('cargo_pedido','cargo_manual','abono','anulacion')),
  monto             numeric(10,2) not null check (monto > 0),
  metodo_abono      text check (metodo_abono in ('efectivo','transferencia')),
  descripcion       text,
  saldo_resultante  numeric(10,2) not null,
  registrado_por    uuid references public.perfiles(id),
  created_at        timestamptz not null default now(),
  constraint metodo_solo_en_abono check ((tipo = 'abono') = (metodo_abono is not null))
);
create index if not exists movimientos_fiado_cuenta_idx on public.movimientos_fiado (cuenta_fiado_id, created_at desc);

drop trigger if exists cuentas_fiado_updated on public.cuentas_fiado;
create trigger cuentas_fiado_updated before update on public.cuentas_fiado
for each row execute function public.set_updated_at();

-- Mantiene comercios.pedidos_activos (alimenta la ETA honesta que ven los vecinos)
create or replace function public.recalcular_carga() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_comercio uuid := coalesce(new.comercio_id, old.comercio_id);
begin
  update public.comercios c set pedidos_activos = (
    select count(*) from public.pedidos p
    where p.comercio_id = v_comercio
      and p.estado in ('recibido','preparando')
      and (p.momento = 'asap' or p.hora_programada <= now() + interval '30 minutes')
  ) where c.id = v_comercio;
  return null;
end $$;

drop trigger if exists pedidos_carga on public.pedidos;
create trigger pedidos_carga after insert or update of estado on public.pedidos
for each row execute function public.recalcular_carga();

-- ---------------------------------------------------------------------------
-- RPC: crear_pedido_con_stock
-- Valida todo en servidor: precios, stock (sin sobreventa), reglas de envío
-- gratis, candado envio_gratis_solo_local, quién reparte, vuelto y ETA.
-- payload = {
--   comercio_id, tipo_entrega: 'domicilio'|'retiro', momento: 'asap'|'programado',
--   hora_programada?, colonia_id, pasaje, casa, referencia?, cliente_nombre?,
--   cliente_telefono?, metodo_pago: 'efectivo'|'transferencia'|'fiado', paga_con?,
--   comprobante_url?, nota?, items: [{producto_id, cantidad}]
-- }
-- ---------------------------------------------------------------------------
create or replace function public.crear_pedido_con_stock(payload jsonb) returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_uid          uuid := auth.uid();
  v_com          public.comercios;
  v_tipo         text := payload ->> 'tipo_entrega';
  v_momento      text := coalesce(payload ->> 'momento', 'asap');
  v_hora         timestamptz := nullif(payload ->> 'hora_programada', '')::timestamptz;
  v_colonia      text := payload ->> 'colonia_id';
  v_metodo       text := payload ->> 'metodo_pago';
  v_paga_con     numeric := nullif(payload ->> 'paga_con', '')::numeric;
  v_item         jsonb;
  v_prod         public.productos_servicios;
  v_cant         int;
  v_subtotal     numeric := 0;
  v_hay_combo_gratis boolean := false;
  v_anillo       text;
  v_tarifa       numeric := 0;
  v_gratis       boolean := false;
  v_costo        numeric := 0;
  v_subsidio     numeric := 0;
  v_quien        text;
  v_total        numeric;
  v_eta_recoger  int;
  v_eta          int;
  v_listo_at     timestamptz;
  v_codigo       text;
  v_pedido       public.pedidos;
  v_lineas       jsonb := '[]'::jsonb;
  v_cuenta       public.cuentas_fiado;
  v_disponible   numeric;
  v_detalle      text;
begin
  if v_uid is null then raise exception 'Necesitás una sesión para pedir'; end if;
  if v_tipo not in ('domicilio','retiro') then raise exception 'Tipo de entrega inválido'; end if;
  if v_momento not in ('asap','programado') then raise exception 'Momento inválido'; end if;
  if v_metodo not in ('efectivo','transferencia','fiado') then raise exception 'Método de pago inválido'; end if;
  if coalesce(trim(payload ->> 'pasaje'), '') = '' then
    raise exception 'Falta tu dirección';
  end if;
  if not exists (select 1 from colonias where id = v_colonia) then raise exception 'Colonia inválida'; end if;
  if jsonb_typeof(payload -> 'items') <> 'array' or jsonb_array_length(payload -> 'items') = 0 then
    raise exception 'El pedido no tiene productos';
  end if;

  select * into v_com from comercios where id = (payload ->> 'comercio_id')::uuid;
  if not found or v_com.estado_aprobacion <> 'activo' then raise exception 'Comercio no disponible'; end if;
  if v_momento = 'asap' and v_com.estado_tienda in ('cerrado','agotado') then
    raise exception '% está % ahora. Podés programar tu pedido.', v_com.nombre, v_com.estado_tienda;
  end if;
  if v_momento = 'programado' and (v_hora is null or v_hora < now() + interval '15 minutes') then
    raise exception 'La hora programada debe ser al menos 15 minutos después de ahora';
  end if;
  if v_tipo = 'domicilio' and not v_com.acepta_domicilio then raise exception 'Este comercio no hace envíos a domicilio'; end if;
  if v_tipo = 'retiro' and not v_com.acepta_retiro then raise exception 'Este comercio no acepta retiro en local'; end if;
  if v_metodo = 'efectivo' and not v_com.acepta_efectivo then raise exception 'Este comercio no acepta efectivo'; end if;
  if v_metodo = 'transferencia' and not v_com.acepta_transferencia then raise exception 'Este comercio no acepta transferencias'; end if;
  if v_metodo = 'fiado' then
    if not public.es_cuenta_real() then raise exception 'Iniciá sesión para pagar con fiado'; end if;
    if not v_com.acepta_fiado then raise exception 'Este comercio ya no está dando fiado'; end if;
    -- Bloquea la cuenta: dos pedidos simultáneos no pueden pasarse del límite
    select * into v_cuenta from cuentas_fiado where comercio_id = v_com.id and cliente_id = v_uid for update;
    if not found or v_cuenta.estado <> 'activo' then
      raise exception 'No tenés crédito activo con %', v_com.nombre;
    end if;
  end if;

  -- Productos: bloqueo de fila + descuento atómico de stock (sin sobreventa)
  for v_item in select * from jsonb_array_elements(payload -> 'items') loop
    v_cant := (v_item ->> 'cantidad')::int;
    if v_cant is null or v_cant < 1 or v_cant > 99 then raise exception 'Cantidad inválida'; end if;

    select * into v_prod from productos_servicios
     where id = (v_item ->> 'producto_id')::uuid and comercio_id = v_com.id
     for update;
    if not found or not v_prod.activo or v_prod.tipo <> 'producto' then
      raise exception 'Un producto ya no está disponible';
    end if;
    if v_prod.stock is not null then
      if v_prod.stock < v_cant then
        raise exception 'Solo quedan % de "%"', v_prod.stock, v_prod.nombre;
      end if;
      update productos_servicios set stock = stock - v_cant where id = v_prod.id;
    end if;

    v_subtotal := v_subtotal + v_prod.precio * v_cant;
    if v_prod.incluye_envio_gratis then v_hay_combo_gratis := true; end if;
    v_lineas := v_lineas || jsonb_build_object('producto_id', v_prod.id, 'nombre', v_prod.nombre,
                  'precio', v_prod.precio, 'cantidad', v_cant);
  end loop;

  -- Envío y reglas de envío gratis (validadas aquí, nunca en el cliente)
  v_anillo := anillo_entre(v_colonia, v_com.colonia_id);
  if v_tipo = 'domicilio' then
    v_tarifa := tarifa_envio(v_anillo);
    v_gratis := (v_com.envio_gratis_siempre
                 or (v_com.envio_gratis_minimo is not null and v_subtotal >= v_com.envio_gratis_minimo)
                 or v_hay_combo_gratis)
                and (not v_com.envio_gratis_solo_local or v_anillo = 'local');
    if v_gratis then v_costo := 0; v_subsidio := v_tarifa; else v_costo := v_tarifa; v_subsidio := 0; end if;
    v_quien := case when v_com.tiene_reparto_propio then 'comercio_propio' else 'repartidor_red' end;
  else
    v_quien := 'cliente_retira';
  end if;

  v_total := v_subtotal + v_costo;

  if v_metodo = 'efectivo' and v_paga_con is not null and v_paga_con < v_total then
    raise exception 'El monto con que pagás ($%) es menor al total ($%)', v_paga_con, v_total;
  end if;
  if v_metodo = 'transferencia' and coalesce(payload ->> 'comprobante_url', '') = '' then
    raise exception 'Subí la foto del comprobante de transferencia';
  end if;
  if v_metodo = 'fiado' then
    v_disponible := v_cuenta.limite_credito - v_cuenta.saldo_actual;
    if v_total > v_disponible then
      raise exception 'Tu crédito disponible es $% y el pedido es $%. Te faltan $% (podés pagar con otro método).',
        to_char(greatest(v_disponible, 0), 'FM999990.00'), to_char(v_total, 'FM999990.00'), to_char(v_total - greatest(v_disponible, 0), 'FM999990.00');
    end if;
  end if;

  -- ETA honesta: tiempo base + cola real + ajuste manual de fila (+ reparto)
  v_eta_recoger := v_com.tiempo_base_min
                   + ceil(v_com.pedidos_activos * v_com.min_por_pedido)::int
                   + case v_com.nivel_fila when 'fila' then 10 when 'lleno' then 20 else 0 end;
  v_eta := v_eta_recoger + case when v_tipo = 'domicilio' then minutos_reparto(v_anillo) else 0 end;
  v_listo_at := case when v_momento = 'programado'
                     then v_hora - make_interval(mins => case when v_tipo = 'domicilio' then minutos_reparto(v_anillo) else 0 end)
                     else now() + make_interval(mins => v_eta_recoger) end;

  -- Código de retiro de 4 caracteres fáciles de dictar (sin 0/O, 1/I/L, 5/S, 2/Z, 8/B)
  select string_agg(substr('ACDEFGHJKMNPQRTUVWXY34679', 1 + floor(random() * 25)::int, 1), '')
    into v_codigo from generate_series(1, 4);

  insert into pedidos (
    comercio_id, cliente_id, cliente_nombre, cliente_telefono, colonia_id, pasaje, casa, referencia, lat, lng,
    tipo_entrega, momento, hora_programada, codigo_retiro, anillo, tarifa_envio_base, costo_envio_cliente,
    subsidio_envio_comercio, quien_reparte, subtotal, total, metodo_pago, paga_con, vuelto,
    comprobante_url, envio_liquidable_comercio, eta_minutos, eta_listo_at, eta_entrega_at, nota
  ) values (
    v_com.id, v_uid, nullif(trim(payload ->> 'cliente_nombre'), ''), nullif(trim(payload ->> 'cliente_telefono'), ''),
    v_colonia, left(trim(payload ->> 'pasaje'), 200), nullif(trim(payload ->> 'casa'), ''), nullif(trim(payload ->> 'referencia'), ''),
    public.coord(payload, 'lat'), public.coord(payload, 'lng'),
    v_tipo, v_momento, case when v_momento = 'programado' then v_hora end, v_codigo, v_anillo, v_tarifa, v_costo,
    v_subsidio, v_quien, v_subtotal, v_total, v_metodo,
    case when v_metodo = 'efectivo' then v_paga_con end,
    case when v_metodo = 'efectivo' and v_paga_con is not null then v_paga_con - v_total end,
    case when v_metodo = 'transferencia' then nullif(payload ->> 'comprobante_url', '') end,
    -- Si el cliente no paga en efectivo al repartidor, el comercio le liquida la tarifa
    case when v_quien = 'repartidor_red' and v_metodo in ('transferencia','fiado') then v_tarifa else 0 end,
    v_eta, v_listo_at,
    case when v_tipo = 'domicilio' then v_listo_at + make_interval(mins => minutos_reparto(v_anillo)) else v_listo_at end,
    nullif(trim(payload ->> 'nota'), '')
  ) returning * into v_pedido;

  insert into pedido_items (pedido_id, producto_id, nombre, precio_unitario, cantidad, subtotal)
  select v_pedido.id, (l ->> 'producto_id')::uuid, l ->> 'nombre', (l ->> 'precio')::numeric,
         (l ->> 'cantidad')::int, (l ->> 'precio')::numeric * (l ->> 'cantidad')::int
  from jsonb_array_elements(v_lineas) l;

  -- Fiado: carga el total a la libreta con el desglose del pedido
  if v_metodo = 'fiado' then
    select string_agg((l ->> 'cantidad') || '× ' || (l ->> 'nombre'), ', ') into v_detalle from jsonb_array_elements(v_lineas) l;
    update cuentas_fiado set saldo_actual = saldo_actual + v_total where id = v_cuenta.id
      returning * into v_cuenta;
    insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
    values (v_cuenta.id, v_pedido.id, 'cargo_pedido', v_total,
            'Pedido #' || v_codigo || ': ' || v_detalle ||
            case when v_costo > 0 then ' + envío $' || to_char(v_costo, 'FM990.00') else '' end,
            v_cuenta.saldo_actual, v_uid);
  end if;

  -- Guarda la dirección en el perfil para autocompletar la próxima vez
  update perfiles set colonia_id = v_colonia, pasaje = left(trim(payload ->> 'pasaje'), 200), casa = nullif(trim(payload ->> 'casa'), ''),
         lat = coalesce(public.coord(payload, 'lat'), lat), lng = coalesce(public.coord(payload, 'lng'), lng),
         referencia = coalesce(nullif(trim(payload ->> 'referencia'), ''), referencia),
         nombre = coalesce(nombre, nullif(trim(payload ->> 'cliente_nombre'), ''))
   where id = v_uid;

  return v_pedido;
end $$;

-- ---------------------------------------------------------------------------
-- RPC: actualizar_estado_pedido (transiciones válidas por rol)
-- ---------------------------------------------------------------------------
create or replace function public.actualizar_estado_pedido(p_pedido uuid, p_estado text, p_motivo text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p       public.pedidos;
  v_uid     uuid := auth.uid();
  v_dueno   boolean;
  v_admin   boolean := public.es_admin();
  v_rep     boolean;
  v_ok      boolean := false;
  v_cuenta_id uuid;
  v_saldo   numeric;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado in ('entregado','cancelado') then raise exception 'El pedido ya está cerrado'; end if;

  v_dueno := exists (select 1 from comercios where id = v_p.comercio_id and owner_id = v_uid);
  v_rep := v_p.quien_reparte = 'repartidor_red' and v_p.repartidor_id = v_uid;

  v_ok := v_admin or case p_estado
    when 'preparando' then v_dueno and v_p.estado = 'recibido'
    when 'listo'      then v_dueno and v_p.estado in ('recibido','preparando')
    when 'en_camino'  then v_p.estado = 'listo' and (
                             (v_dueno and v_p.quien_reparte = 'comercio_propio') or v_rep)
    when 'entregado'  then (v_dueno and v_p.quien_reparte = 'cliente_retira' and v_p.estado = 'listo')
                        or (v_dueno and v_p.quien_reparte = 'comercio_propio' and v_p.estado = 'en_camino')
                        or (v_rep and v_p.estado = 'en_camino')
    when 'cancelado'  then v_dueno or (v_p.cliente_id = v_uid and v_p.estado = 'recibido')
    else false
  end;
  if not v_ok then
    if p_estado = 'cancelado' and v_p.cliente_id = v_uid then
      raise exception 'El negocio ya empezó tu pedido. Pedile que lo cancele desde "Pedir un cambio o cancelar".';
    end if;
    raise exception 'No podés cambiar este pedido a "%"', p_estado;
  end if;
  -- 006: el negocio siempre dice por qué cancela (el vecino lo ve)
  if p_estado = 'cancelado' and (v_dueno or v_admin) and v_p.cliente_id <> v_uid and char_length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Contale al vecino por qué cancelás';
  end if;

  if p_estado = 'cancelado' then
    -- Devuelve el stock reservado
    update productos_servicios ps set stock = ps.stock + i.cantidad
      from pedido_items i
     where i.pedido_id = v_p.id and i.producto_id = ps.id and ps.stock is not null;
    -- Si era fiado, se anula el cargo en la libreta
    if v_p.metodo_pago = 'fiado' then
      update cuentas_fiado set saldo_actual = greatest(saldo_actual - v_p.total, 0)
       where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id
      returning id, saldo_actual into v_cuenta_id, v_saldo;
      if v_cuenta_id is not null then
        insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
        values (v_cuenta_id, v_p.id, 'anulacion', v_p.total, 'Pedido #' || v_p.codigo_retiro || ' cancelado: se anula el cargo', v_saldo, v_uid);
      end if;
    end if;
  end if;

  update pedidos set
    estado = p_estado,
    preparando_at = case when p_estado = 'preparando' then now() else preparando_at end,
    listo_at      = case when p_estado = 'listo' then now() else listo_at end,
    en_camino_at  = case when p_estado = 'en_camino' then now() else en_camino_at end,
    entregado_at  = case when p_estado = 'entregado' then now() else entregado_at end,
    cancelado_at  = case when p_estado = 'cancelado' then now() else cancelado_at end,
    motivo_cancelacion = case when p_estado = 'cancelado' then left(nullif(trim(p_motivo), ''), 300) else motivo_cancelacion end,
    cancelado_por = case when p_estado <> 'cancelado' then cancelado_por
                         when v_p.cliente_id = v_uid then 'cliente'
                         when v_dueno then 'comercio' when v_rep then 'repartidor' else 'admin' end,
    solicitud_cliente = case when p_estado in ('cancelado','entregado','en_camino') then null else solicitud_cliente end,
    eta_entrega_at = case
      when p_estado = 'listo' and tipo_entrega = 'domicilio' then now() + make_interval(mins => minutos_reparto(anillo))
      when p_estado = 'listo' then now()
      when p_estado = 'en_camino' then now() + make_interval(mins => minutos_reparto(anillo))
      else eta_entrega_at end
  where id = v_p.id
  returning * into v_p;
  return v_p;
end $$;

-- Repartidor de la red toma una entrega (atómico: nadie más puede tomarla)
create or replace function public.tomar_entrega(p_pedido uuid) returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  if not public.es_repartidor() then raise exception 'Solo repartidores activos'; end if;
  update pedidos set repartidor_id = auth.uid(),
         repartidor_nombre = coalesce((select nombre from perfiles where id = auth.uid()), 'Repartidor del barrio')
   where id = p_pedido and repartidor_id is null and quien_reparte = 'repartidor_red'
     and tipo_entrega = 'domicilio' and estado in ('recibido','preparando','listo')
  returning * into v_p;
  if not found then raise exception 'Otro repartidor ya tomó esta entrega'; end if;
  return v_p;
end $$;

create or replace function public.soltar_entrega(p_pedido uuid) returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  update pedidos set repartidor_id = null, repartidor_nombre = null
   where id = p_pedido and repartidor_id = auth.uid() and estado in ('recibido','preparando','listo')
  returning * into v_p;
  if not found then raise exception 'No podés soltar esta entrega'; end if;
  return v_p;
end $$;

create or replace function public.marcar_pago_verificado(p_pedido uuid, p_ok boolean) returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  update pedidos p set pago_verificado = p_ok
   where p.id = p_pedido and (public.es_admin() or exists (select 1 from comercios c where c.id = p.comercio_id and c.owner_id = auth.uid()))
  returning * into v_p;
  if not found then raise exception 'Sin permiso'; end if;
  return v_p;
end $$;

-- Inventario: +10, +25, agotado o ilimitado (atómico)
create or replace function public.ajustar_stock(p_producto uuid, p_modo text, p_cantidad int default 0)
returns public.productos_servicios
language plpgsql security definer set search_path = public as $$
declare v_r public.productos_servicios;
begin
  update productos_servicios ps set stock = case p_modo
      when 'sumar' then greatest(coalesce(ps.stock, 0) + p_cantidad, 0)
      when 'fijar' then greatest(p_cantidad, 0)
      when 'agotado' then 0
      when 'ilimitado' then null
      else ps.stock end
   where ps.id = p_producto
     and (public.es_admin() or exists (select 1 from comercios c where c.id = ps.comercio_id and c.owner_id = auth.uid()))
  returning * into v_r;
  if not found then raise exception 'Sin permiso o producto inexistente'; end if;
  return v_r;
end $$;

-- =============================================================================
-- 6. CITAS
-- =============================================================================
create table if not exists public.disponibilidad_servicios (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  dia_semana   smallint not null check (dia_semana between 0 and 6),   -- 0 = domingo
  hora_inicio  time not null,
  hora_fin     time not null,
  modalidades  text[] not null default '{en_local}',
  activo       boolean not null default true,
  constraint bloque_valido check (hora_fin > hora_inicio),
  constraint modalidades_validas check (modalidades <@ array['en_local','a_domicilio'] and cardinality(modalidades) > 0)
);
create index if not exists disponibilidad_comercio_idx on public.disponibilidad_servicios (comercio_id, dia_semana);

create table if not exists public.citas (
  id                uuid primary key default gen_random_uuid(),
  comercio_id       uuid not null references public.comercios(id) on delete cascade,
  servicio_id       uuid references public.productos_servicios(id) on delete set null,
  servicio_nombre   text not null,
  cliente_id        uuid not null references public.perfiles(id),
  cliente_nombre    text,
  cliente_telefono  text,
  fecha             date not null,
  hora_inicio       time not null,
  hora_fin          time not null,
  modalidad         text not null check (modalidad in ('en_local','a_domicilio')),
  colonia_id        text references public.colonias(id),
  pasaje            text,
  casa              text,
  referencia        text,
  precio            numeric(10,2) not null,
  nota              text,
  estado            text not null default 'pendiente'
                    check (estado in ('pendiente','confirmada','en_atencion','completada','cancelada')),
  cancelada_por     text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
alter table public.citas add column if not exists lat numeric(9,6);
alter table public.citas add column if not exists lng numeric(9,6);
create index if not exists citas_comercio_fecha_idx on public.citas (comercio_id, fecha);
create index if not exists citas_cliente_idx on public.citas (cliente_id, fecha desc);

-- Horas ocupadas públicas (sin datos personales) para ocultarlas en vivo
create table if not exists public.agenda_ocupada (
  cita_id      uuid primary key references public.citas(id) on delete cascade,
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  fecha        date not null,
  hora_inicio  time not null,
  hora_fin     time not null
);
create index if not exists agenda_ocupada_idx on public.agenda_ocupada (comercio_id, fecha);

create or replace function public.sincronizar_agenda() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado in ('pendiente','confirmada','en_atencion') then
    insert into agenda_ocupada (cita_id, comercio_id, fecha, hora_inicio, hora_fin)
    values (new.id, new.comercio_id, new.fecha, new.hora_inicio, new.hora_fin)
    on conflict (cita_id) do update set fecha = excluded.fecha, hora_inicio = excluded.hora_inicio, hora_fin = excluded.hora_fin;
  else
    delete from agenda_ocupada where cita_id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists citas_agenda on public.citas;
create trigger citas_agenda after insert or update on public.citas
for each row execute function public.sincronizar_agenda();
drop trigger if exists citas_updated on public.citas;
create trigger citas_updated before update on public.citas
for each row execute function public.set_updated_at();

-- payload = { servicio_id, fecha 'YYYY-MM-DD', hora_inicio 'HH:MM', modalidad,
--             cliente_nombre?, cliente_telefono?, colonia_id?, pasaje?, casa?, referencia?, nota? }
create or replace function public.agendar_cita(payload jsonb) returns public.citas
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_serv    public.productos_servicios;
  v_com     public.comercios;
  v_fecha   date := (payload ->> 'fecha')::date;
  v_inicio  time := (payload ->> 'hora_inicio')::time;
  v_fin     time;
  v_mod     text := payload ->> 'modalidad';
  v_cita    public.citas;
begin
  if v_uid is null then raise exception 'Necesitás una sesión para agendar'; end if;
  select * into v_serv from productos_servicios where id = (payload ->> 'servicio_id')::uuid and activo and tipo = 'servicio';
  if not found then raise exception 'Servicio no disponible'; end if;
  select * into v_com from comercios where id = v_serv.comercio_id;
  if v_com.estado_aprobacion <> 'activo' or not v_com.agenda_activa then raise exception 'Este negocio no tiene agenda abierta'; end if;
  if v_mod not in ('en_local','a_domicilio') then raise exception 'Modalidad inválida'; end if;
  if v_mod = 'a_domicilio' and coalesce(trim(payload ->> 'pasaje'), '') = '' then
    raise exception 'Para servicio a domicilio necesitamos tu dirección';
  end if;

  v_fin := v_inicio + make_interval(mins => coalesce(v_serv.duracion_min, 30));
  if v_fin <= v_inicio then raise exception 'El servicio no cabe en ese día'; end if;
  if ((v_fecha + v_inicio) at time zone 'America/El_Salvador') < now() + interval '15 minutes' then
    raise exception 'Elegí una hora futura';
  end if;
  if v_fecha > current_date + 60 then raise exception 'Solo se agenda hasta 60 días adelante'; end if;

  if not exists (
    select 1 from disponibilidad_servicios d
     where d.comercio_id = v_com.id and d.activo
       and d.dia_semana = extract(dow from v_fecha)::int
       and v_inicio >= d.hora_inicio and v_fin <= d.hora_fin
       and v_mod = any (d.modalidades)
  ) then
    raise exception 'Ese horario no está disponible';
  end if;

  -- Candado por negocio y día: evita dos citas simultáneas en el mismo bloque
  perform pg_advisory_xact_lock(hashtextextended(v_com.id::text || v_fecha::text, 0));
  if exists (
    select 1 from agenda_ocupada a
     where a.comercio_id = v_com.id and a.fecha = v_fecha
       and a.hora_inicio < v_fin and a.hora_fin > v_inicio
  ) then
    raise exception 'Alguien acaba de reservar ese horario. Elegí otro.';
  end if;

  insert into citas (comercio_id, servicio_id, servicio_nombre, cliente_id, cliente_nombre, cliente_telefono,
                     fecha, hora_inicio, hora_fin, modalidad, colonia_id, pasaje, casa, referencia, lat, lng, precio, nota)
  values (v_com.id, v_serv.id, v_serv.nombre, v_uid, nullif(trim(payload ->> 'cliente_nombre'), ''),
          nullif(trim(payload ->> 'cliente_telefono'), ''), v_fecha, v_inicio, v_fin, v_mod,
          nullif(payload ->> 'colonia_id', ''), nullif(trim(payload ->> 'pasaje'), ''), nullif(trim(payload ->> 'casa'), ''),
          nullif(trim(payload ->> 'referencia'), ''), public.coord(payload, 'lat'), public.coord(payload, 'lng'),
          v_serv.precio, nullif(trim(payload ->> 'nota'), ''))
  returning * into v_cita;
  return v_cita;
end $$;

create or replace function public.actualizar_estado_cita(p_cita uuid, p_estado text) returns public.citas
language plpgsql security definer set search_path = public as $$
declare
  v_c     public.citas;
  v_dueno boolean;
  v_ok    boolean;
begin
  select * into v_c from citas where id = p_cita for update;
  if not found then raise exception 'Cita no encontrada'; end if;
  if v_c.estado in ('completada','cancelada') then raise exception 'La cita ya está cerrada'; end if;
  v_dueno := exists (select 1 from comercios where id = v_c.comercio_id and owner_id = auth.uid()) or public.es_admin();

  v_ok := case p_estado
    when 'confirmada'  then v_dueno and v_c.estado = 'pendiente'
    when 'en_atencion' then v_dueno and v_c.estado in ('pendiente','confirmada')
    when 'completada'  then v_dueno and v_c.estado in ('confirmada','en_atencion')
    when 'cancelada'   then v_dueno or (v_c.cliente_id = auth.uid() and v_c.estado in ('pendiente','confirmada'))
    else false end;
  if not v_ok then raise exception 'No podés cambiar esta cita a "%"', p_estado; end if;

  update citas set estado = p_estado,
         cancelada_por = case when p_estado = 'cancelada' then case when v_dueno then 'comercio' else 'cliente' end end
   where id = p_cita returning * into v_c;
  return v_c;
end $$;

-- =============================================================================
-- 7. VENTA DE GARAJE + MENSAJERÍA
-- =============================================================================
create table if not exists public.venta_garaje (
  id               uuid primary key default gen_random_uuid(),
  vendedor_id      uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  vendedor_alias   text not null check (char_length(vendedor_alias) between 2 and 40),
  titulo           text not null check (char_length(titulo) between 3 and 80),
  descripcion      text check (char_length(descripcion) <= 500),
  categoria        text not null check (categoria in ('muebles','hogar','herramientas','ropa','electronica','otros')),
  estado_articulo  text,
  precio           numeric(10,2) check (precio is null or precio > 0),
  acepta_cambio    boolean not null default false,
  colonia_id       text not null references public.colonias(id),   -- solo colonia/etapa (privacidad)
  fotos            text[] not null default '{}',
  estado           text not null default 'activo' check (estado in ('activo','vendido','pausado')),
  created_at       timestamptz not null default now(),
  constraint precio_o_cambio check (precio is not null or acepta_cambio),
  constraint max_fotos check (cardinality(fotos) <= 4)
);
create index if not exists garaje_colonia_idx on public.venta_garaje (colonia_id, created_at desc) where estado = 'activo';

create table if not exists public.mensajes_garaje (
  id              uuid primary key default gen_random_uuid(),
  articulo_id     uuid not null references public.venta_garaje(id) on delete cascade,
  comprador_id    uuid not null references public.perfiles(id) on delete cascade,  -- identifica la conversación
  remitente_id    uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  remitente_alias text,
  texto           text not null check (char_length(texto) between 1 and 600),
  leido           boolean not null default false,
  created_at      timestamptz not null default now()
);
create index if not exists mensajes_conv_idx on public.mensajes_garaje (articulo_id, comprador_id, created_at);

create or replace function public.es_vendedor_articulo(p_articulo uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.venta_garaje where id = p_articulo and vendedor_id = auth.uid())
$$;

-- =============================================================================
-- 8. RUTAS AMBULANTES + SOLICITUDES DE PARADA
-- =============================================================================
create table if not exists public.rutas_ambulantes (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  nombre             text not null,
  oficio             text not null,
  descripcion        text,
  foto_url           text,
  avalado_por        text not null,          -- comercio o vecino que da el aval
  colonias           text[] not null check (cardinality(colonias) > 0),
  dias               smallint[] not null default '{1,2,3,4,5,6}',
  hora_inicio        time not null,
  hora_fin           time not null,
  paradas            text[] not null default '{}',
  estado_aprobacion  text not null default 'pendiente' check (estado_aprobacion in ('pendiente','activo','pausado')),
  en_ruta            boolean not null default false,   -- interruptor en vivo del ambulante
  parada_actual      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint horario_ruta check (hora_fin > hora_inicio)
);
create index if not exists rutas_colonias_idx on public.rutas_ambulantes using gin (colonias);

create or replace function public.proteger_ruta() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    new.estado_aprobacion := old.estado_aprobacion;
    new.owner_id := old.owner_id;
    new.avalado_por := old.avalado_por;   -- el aval lo valida el coordinador
  end if;
  return new;
end $$;

drop trigger if exists rutas_proteger on public.rutas_ambulantes;
create trigger rutas_proteger before update on public.rutas_ambulantes
for each row execute function public.proteger_ruta();
drop trigger if exists rutas_updated on public.rutas_ambulantes;
create trigger rutas_updated before update on public.rutas_ambulantes
for each row execute function public.set_updated_at();

create table if not exists public.solicitudes_parada (
  id              uuid primary key default gen_random_uuid(),
  ruta_id         uuid not null references public.rutas_ambulantes(id) on delete cascade,
  cliente_id      uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  cliente_nombre  text,
  colonia_id      text not null references public.colonias(id),
  pasaje          text not null,
  casa            text,
  nota            text check (char_length(nota) <= 300),
  estado          text not null default 'pendiente' check (estado in ('pendiente','aceptada','atendida','rechazada','cancelada')),
  created_at      timestamptz not null default now()
);
alter table public.solicitudes_parada add column if not exists lat numeric(9,6);
alter table public.solicitudes_parada add column if not exists lng numeric(9,6);
create index if not exists solicitudes_ruta_idx on public.solicitudes_parada (ruta_id, created_at desc);

create or replace function public.es_dueno_ruta(p_ruta uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.rutas_ambulantes where id = p_ruta and owner_id = auth.uid())
$$;

-- =============================================================================
-- 9. COMPRAS CONSOLIDADAS
-- =============================================================================
create table if not exists public.compras_consolidadas (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  colonia_id   text not null references public.colonias(id),
  insumo       text not null check (char_length(insumo) between 2 and 80),
  unidad       text not null,
  cantidad     int not null check (cantidad > 0),
  estado       text not null default 'pendiente' check (estado in ('pendiente','enviado','comprado')),
  created_at   timestamptz not null default now()
);
create index if not exists compras_pend_idx on public.compras_consolidadas (colonia_id, insumo) where estado = 'pendiente';

-- Demanda agrupada de toda la red (solo comercios activos y admin)
create or replace function public.demanda_consolidada()
returns table (grupo text, colonia_id text, insumo text, unidad text, total bigint, tiendas bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.es_admin() or exists (select 1 from comercios where owner_id = auth.uid() and estado_aprobacion = 'activo')) then
    raise exception 'Solo comercios activos';
  end if;
  return query
    select col.grupo, cc.colonia_id, lower(trim(cc.insumo)) as insumo, cc.unidad,
           sum(cc.cantidad)::bigint, count(distinct cc.comercio_id)::bigint
      from compras_consolidadas cc join colonias col on col.id = cc.colonia_id
     where cc.estado = 'pendiente'
     group by col.grupo, cc.colonia_id, lower(trim(cc.insumo)), cc.unidad
     order by col.grupo, sum(cc.cantidad) desc;
end $$;

-- =============================================================================
-- 9b. FIADO (libreta de crédito digital)
-- Las cuentas y movimientos se crean y cambian SOLO por estas RPC.
-- =============================================================================

-- El vecino (con cuenta iniciada) pide crédito de confianza a un comercio
create or replace function public.solicitar_fiado(p_comercio uuid, p_mensaje text default null)
returns public.cuentas_fiado
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_per  public.perfiles;
  v_com  public.comercios;
  v_c    public.cuentas_fiado;
begin
  if not public.es_cuenta_real() then raise exception 'Iniciá sesión para solicitar crédito'; end if;
  select * into v_com from comercios where id = p_comercio;
  if not found or v_com.estado_aprobacion <> 'activo' or not v_com.acepta_fiado then
    raise exception 'Este comercio no está dando fiado';
  end if;
  if v_com.owner_id = v_uid then raise exception 'No podés pedirte fiado a vos mismo'; end if;
  select * into v_per from perfiles where id = v_uid;

  select * into v_c from cuentas_fiado where comercio_id = p_comercio and cliente_id = v_uid for update;
  if found then
    if v_c.estado = 'rechazado' and v_c.updated_at < now() - interval '7 days' then
      update cuentas_fiado set estado = 'pendiente', mensaje_cliente = nullif(trim(p_mensaje), '')
       where id = v_c.id returning * into v_c;
      return v_c;
    end if;
    raise exception '%', case v_c.estado
      when 'pendiente' then 'Tu solicitud ya está en revisión'
      when 'rechazado' then 'Tu solicitud fue rechazada. Podés volver a intentarlo en unos días.'
      else 'Ya tenés una libreta con este comercio' end;
  end if;

  insert into cuentas_fiado (comercio_id, cliente_id, cliente_nombre, cliente_telefono, colonia_id, pasaje, casa, mensaje_cliente)
  values (p_comercio, v_uid, v_per.nombre, v_per.telefono, v_per.colonia_id, v_per.pasaje, v_per.casa, nullif(trim(p_mensaje), ''))
  returning * into v_c;
  return v_c;
end $$;

-- El comercio aprueba, rechaza, pausa, reactiva o cambia el límite
create or replace function public.gestionar_cuenta_fiado(
  p_cuenta uuid, p_estado text, p_limite numeric default null, p_frecuencia text default null, p_notas text default null)
returns public.cuentas_fiado
language plpgsql security definer set search_path = public as $$
declare v_c public.cuentas_fiado;
begin
  select * into v_c from cuentas_fiado where id = p_cuenta for update;
  if not found then raise exception 'Cuenta no encontrada'; end if;
  if not (public.es_admin() or exists (select 1 from comercios where id = v_c.comercio_id and owner_id = auth.uid())) then
    raise exception 'Sin permiso';
  end if;
  if p_estado not in ('activo','pausado','rechazado') then raise exception 'Estado inválido'; end if;
  if p_estado = 'rechazado' and v_c.estado <> 'pendiente' then raise exception 'Solo se rechazan solicitudes pendientes. Usá Pausar.'; end if;
  if p_estado = 'activo' and coalesce(p_limite, v_c.limite_credito) <= 0 then raise exception 'Asigná un límite de crédito mayor a $0'; end if;
  if p_limite is not null and p_limite < 0 then raise exception 'Límite inválido'; end if;

  update cuentas_fiado set
    estado = p_estado,
    limite_credito = coalesce(p_limite, limite_credito),
    frecuencia_pago = coalesce(nullif(p_frecuencia, ''), frecuencia_pago),
    notas_comercio = coalesce(p_notas, notas_comercio)
  where id = p_cuenta returning * into v_c;
  return v_c;
end $$;

-- Cargo manual (compra presencial) o abono, en una sola transacción
create or replace function public.registrar_movimiento_fiado(
  p_cuenta uuid, p_tipo text, p_monto numeric, p_metodo text default null,
  p_descripcion text default null, p_validar_limite boolean default true)
returns public.movimientos_fiado
language plpgsql security definer set search_path = public as $$
declare
  v_c       public.cuentas_fiado;
  v_monto   numeric := round(p_monto, 2);
  v_desc    text := nullif(trim(p_descripcion), '');
  v_m       public.movimientos_fiado;
begin
  if p_tipo not in ('cargo_manual','abono') then raise exception 'Tipo de movimiento inválido'; end if;
  if v_monto is null or v_monto <= 0 then raise exception 'El monto debe ser mayor a $0'; end if;

  select * into v_c from cuentas_fiado where id = p_cuenta for update;
  if not found then raise exception 'Cuenta no encontrada'; end if;
  if not (public.es_admin() or exists (select 1 from comercios where id = v_c.comercio_id and owner_id = auth.uid())) then
    raise exception 'Sin permiso';
  end if;

  if p_tipo = 'cargo_manual' then
    if v_c.estado <> 'activo' then raise exception 'La libreta no está activa'; end if;
    if p_validar_limite and v_c.saldo_actual + v_monto > v_c.limite_credito then
      raise exception 'Supera el límite: disponible $%', to_char(v_c.limite_credito - v_c.saldo_actual, 'FM999990.00');
    end if;
    update cuentas_fiado set saldo_actual = saldo_actual + v_monto where id = v_c.id returning * into v_c;
  else
    if coalesce(p_metodo, '') not in ('efectivo','transferencia') then raise exception 'Indicá si el abono fue en efectivo o transferencia'; end if;
    if v_c.saldo_actual <= 0 then raise exception 'Esta libreta no tiene saldo pendiente'; end if;
    if v_monto > v_c.saldo_actual then
      v_desc := coalesce(v_desc || ' · ', '') || 'Ajustado al saldo (entregó $' || to_char(v_monto, 'FM999990.00') || ')';
      v_monto := v_c.saldo_actual;
    end if;
    update cuentas_fiado set saldo_actual = saldo_actual - v_monto where id = v_c.id returning * into v_c;
  end if;

  insert into movimientos_fiado (cuenta_fiado_id, tipo, monto, metodo_abono, descripcion, saldo_resultante, registrado_por)
  values (v_c.id, p_tipo, v_monto, case when p_tipo = 'abono' then p_metodo end, v_desc, v_c.saldo_actual, auth.uid())
  returning * into v_m;
  return v_m;
end $$;

-- =============================================================================
-- 10. ADMINISTRACIÓN
-- =============================================================================
create or replace function public.admin_estado_comercio(p_comercio uuid, p_estado text) returns public.comercios
language plpgsql security definer set search_path = public as $$
declare v_c public.comercios;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into v_c from comercios where id = p_comercio;
  if not found then raise exception 'Comercio no encontrado'; end if;
  if p_estado not in ('pendiente','activo','pausado') then raise exception 'Estado inválido'; end if;
  if p_estado = 'activo' then
    if v_c.owner_id is null then raise exception 'Este negocio todavía no tiene dueño. Debe reclamarlo con su código.'; end if;
    if v_c.estado_aprobacion in ('censo_revision','esperando_dueno','reclamo_revision','rechazado') then
      raise exception 'Este negocio viene del censo: se activa al aprobar el reclamo del dueño';
    end if;
    if v_c.requiere_verificacion and not public.persona_verificada(v_c.owner_id, false) then
      raise exception 'Falta verificar la identidad (DUI) del dueño. Revisala en la pestaña Identidad.';
    end if;
  end if;
  update comercios set estado_aprobacion = p_estado where id = p_comercio returning * into v_c;
  if p_estado = 'activo' then
    update perfiles set rol = 'comercio' where id = v_c.owner_id and rol = 'cliente';
  end if;
  return v_c;
end $$;

create or replace function public.admin_estado_ruta(p_ruta uuid, p_estado text, p_avalado_por text default null)
returns public.rutas_ambulantes
language plpgsql security definer set search_path = public as $$
declare v_r public.rutas_ambulantes;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  update rutas_ambulantes set estado_aprobacion = p_estado,
         avalado_por = coalesce(nullif(trim(p_avalado_por), ''), avalado_por),
         en_ruta = case when p_estado = 'activo' then en_ruta else false end
   where id = p_ruta returning * into v_r;
  return v_r;
end $$;

create or replace function public.admin_rol_perfil(p_perfil uuid, p_rol text, p_estado text default 'activo')
returns public.perfiles
language plpgsql security definer set search_path = public as $$
declare v_p public.perfiles;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_perfil = auth.uid() and p_rol <> 'admin' then raise exception 'No podés quitarte el rol de admin a vos mismo'; end if;
  if p_rol = 'repartidor' and not exists (select 1 from perfiles where id = p_perfil and rol = 'repartidor')
     and not public.persona_verificada(p_perfil, true) then
    raise exception 'Falta verificar la identidad (DUI con fotos) de esta persona. Revisala en la pestaña Identidad.';
  end if;
  update perfiles set rol = p_rol, estado = p_estado, solicitud_rol = null,
         colonias_censo = case when p_rol = 'censista' then colonias_censo else '{}' end
   where id = p_perfil returning * into v_p;
  return v_p;
end $$;

-- Correo de perfiles para el panel de admin (auth.users no es visible desde el cliente)
create or replace function public.admin_perfiles()
returns table (id uuid, email text, nombre text, telefono text, rol text, estado text, solicitud_rol text, colonia_id text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  return query
    select p.id, u.email::text, p.nombre, p.telefono, p.rol, p.estado, p.solicitud_rol, p.colonia_id, p.created_at
      from perfiles p join auth.users u on u.id = p.id
     where coalesce(u.is_anonymous, false) = false
     order by (p.solicitud_rol is not null) desc, p.created_at desc;
end $$;

-- =============================================================================
-- ROW LEVEL SECURITY
-- =============================================================================
alter table public.colonias                 enable row level security;
alter table public.perfiles                 enable row level security;
alter table public.comercios                enable row level security;
alter table public.productos_servicios      enable row level security;
alter table public.pedidos                  enable row level security;
alter table public.pedido_items             enable row level security;
alter table public.disponibilidad_servicios enable row level security;
alter table public.citas                    enable row level security;
alter table public.agenda_ocupada           enable row level security;
alter table public.venta_garaje             enable row level security;
alter table public.mensajes_garaje          enable row level security;
alter table public.rutas_ambulantes         enable row level security;
alter table public.solicitudes_parada       enable row level security;
alter table public.compras_consolidadas     enable row level security;
alter table public.cuentas_fiado            enable row level security;
alter table public.movimientos_fiado        enable row level security;

-- Limpia políticas previas para poder re-ejecutar el script
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' and tablename in (
    'colonias','perfiles','comercios','productos_servicios','pedidos','pedido_items','disponibilidad_servicios',
    'citas','agenda_ocupada','venta_garaje','mensajes_garaje','rutas_ambulantes','solicitudes_parada','compras_consolidadas',
    'cuentas_fiado','movimientos_fiado')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- Colonias: lectura pública
create policy colonias_leer on public.colonias for select using (true);

-- Perfiles: cada quien el suyo; admin todos; dueños ven el nombre de sus clientes vía pedidos (ya copiado en pedidos)
create policy perfiles_leer on public.perfiles for select using (id = auth.uid() or public.es_admin());
create policy perfiles_editar on public.perfiles for update using (id = auth.uid() or public.es_admin()) with check (id = auth.uid() or public.es_admin());

-- Comercios
create policy comercios_leer on public.comercios for select
  using (estado_aprobacion = 'activo' or owner_id = auth.uid() or public.es_admin()
         or (origen = 'censo' and public.es_censista(colonia_id)));
create policy comercios_crear on public.comercios for insert
  with check (owner_id = auth.uid() and public.es_cuenta_real() and estado_aprobacion = 'pendiente');
create policy comercios_editar on public.comercios for update
  using (owner_id = auth.uid() or public.es_admin()) with check (owner_id = auth.uid() or public.es_admin());
create policy comercios_borrar on public.comercios for delete using (public.es_admin());

-- Productos y servicios
create policy productos_leer on public.productos_servicios for select
  using (exists (select 1 from public.comercios c where c.id = comercio_id));
create policy productos_crear on public.productos_servicios for insert
  with check (public.es_dueno_comercio(comercio_id) or public.es_admin());
create policy productos_editar on public.productos_servicios for update
  using (public.es_dueno_comercio(comercio_id) or public.es_admin());
create policy productos_borrar on public.productos_servicios for delete
  using (public.es_dueno_comercio(comercio_id) or public.es_admin());

-- Pedidos: se crean y cambian SOLO por RPC. Lectura por cliente, dueño, repartidor de la red o admin.
create policy pedidos_leer on public.pedidos for select using (
  cliente_id = auth.uid()
  or public.es_dueno_comercio(comercio_id)
  or public.es_admin()
  or (public.es_repartidor() and quien_reparte = 'repartidor_red' and tipo_entrega = 'domicilio'
      and (repartidor_id is null or repartidor_id = auth.uid()))
);
create policy pedido_items_leer on public.pedido_items for select
  using (exists (select 1 from public.pedidos p where p.id = pedido_id));

-- Disponibilidad: pública; edita el dueño
create policy disp_leer on public.disponibilidad_servicios for select using (true);
create policy disp_crear on public.disponibilidad_servicios for insert with check (public.es_dueno_comercio(comercio_id) or public.es_admin());
create policy disp_editar on public.disponibilidad_servicios for update using (public.es_dueno_comercio(comercio_id) or public.es_admin());
create policy disp_borrar on public.disponibilidad_servicios for delete using (public.es_dueno_comercio(comercio_id) or public.es_admin());

-- Citas: se crean y cambian por RPC
create policy citas_leer on public.citas for select
  using (cliente_id = auth.uid() or public.es_dueno_comercio(comercio_id) or public.es_admin());
create policy agenda_ocupada_leer on public.agenda_ocupada for select using (true);

-- Venta de garaje
create policy garaje_leer on public.venta_garaje for select
  using (estado in ('activo','vendido') or vendedor_id = auth.uid() or public.es_admin());
create policy garaje_crear on public.venta_garaje for insert
  with check (vendedor_id = auth.uid() and public.es_cuenta_real());
create policy garaje_editar on public.venta_garaje for update
  using (vendedor_id = auth.uid() or public.es_admin());
create policy garaje_borrar on public.venta_garaje for delete
  using (vendedor_id = auth.uid() or public.es_admin());

-- Mensajes: solo comprador y vendedor de esa conversación
create policy mensajes_leer on public.mensajes_garaje for select
  using (comprador_id = auth.uid() or public.es_vendedor_articulo(articulo_id) or public.es_admin());
create policy mensajes_crear on public.mensajes_garaje for insert with check (
  remitente_id = auth.uid()
  and (
    (comprador_id = auth.uid() and not public.es_vendedor_articulo(articulo_id))
    or (public.es_vendedor_articulo(articulo_id) and comprador_id <> auth.uid())
  )
);
create policy mensajes_marcar on public.mensajes_garaje for update
  using (comprador_id = auth.uid() or public.es_vendedor_articulo(articulo_id));

-- Rutas ambulantes
create policy rutas_leer on public.rutas_ambulantes for select
  using (estado_aprobacion = 'activo' or owner_id = auth.uid() or public.es_admin());
create policy rutas_crear on public.rutas_ambulantes for insert
  with check (owner_id = auth.uid() and public.es_cuenta_real() and estado_aprobacion = 'pendiente');
create policy rutas_editar on public.rutas_ambulantes for update
  using (owner_id = auth.uid() or public.es_admin());

-- Solicitudes de parada
create policy paradas_leer on public.solicitudes_parada for select
  using (cliente_id = auth.uid() or public.es_dueno_ruta(ruta_id) or public.es_admin());
create policy paradas_crear on public.solicitudes_parada for insert with check (
  cliente_id = auth.uid()
  and exists (select 1 from public.rutas_ambulantes r where r.id = ruta_id and r.estado_aprobacion = 'activo')
);
create policy paradas_editar on public.solicitudes_parada for update
  using (cliente_id = auth.uid() or public.es_dueno_ruta(ruta_id) or public.es_admin());

-- Compras consolidadas
create policy compras_leer on public.compras_consolidadas for select
  using (public.es_dueno_comercio(comercio_id) or public.es_admin());
create policy compras_crear on public.compras_consolidadas for insert
  with check (public.es_dueno_comercio(comercio_id) and estado = 'pendiente'
              and colonia_id = (select c.colonia_id from public.comercios c where c.id = comercio_id));
create policy compras_borrar on public.compras_consolidadas for delete
  using ((public.es_dueno_comercio(comercio_id) and estado = 'pendiente') or public.es_admin());
create policy compras_editar on public.compras_consolidadas for update using (public.es_admin());

-- Fiado: solo lectura desde el cliente (todo cambio pasa por RPC).
-- El vecino ve solo sus libretas; el comercio solo las de su negocio.
create policy fiado_cuentas_leer on public.cuentas_fiado for select
  using (cliente_id = auth.uid() or public.es_dueno_comercio(comercio_id) or public.es_admin());
create policy fiado_movimientos_leer on public.movimientos_fiado for select
  using (exists (select 1 from public.cuentas_fiado c where c.id = cuenta_fiado_id));

-- Permisos de ejecución de RPC solo para sesiones (anónimas o reales)
revoke execute on function public.crear_pedido_con_stock(jsonb) from anon, public;
revoke execute on function public.agendar_cita(jsonb) from anon, public;
revoke execute on function public.solicitar_fiado(uuid, text) from anon, public;
revoke execute on function public.gestionar_cuenta_fiado(uuid, text, numeric, text, text) from anon, public;
revoke execute on function public.registrar_movimiento_fiado(uuid, text, numeric, text, text, boolean) from anon, public;
grant execute on function public.solicitar_fiado(uuid, text) to authenticated;
grant execute on function public.gestionar_cuenta_fiado(uuid, text, numeric, text, text) to authenticated;
grant execute on function public.registrar_movimiento_fiado(uuid, text, numeric, text, text, boolean) to authenticated;
grant execute on function public.crear_pedido_con_stock(jsonb) to authenticated;
grant execute on function public.agendar_cita(jsonb) to authenticated;

-- Endurecimiento (Security Advisor)

-- 1) search_path fijo en funciones auxiliares
alter function public.anillo_entre(text, text) set search_path = public;
alter function public.tarifa_envio(text) set search_path = public;
alter function public.minutos_reparto(text) set search_path = public;
alter function public.es_cuenta_real() set search_path = public;
alter function public.set_updated_at() set search_path = public;
alter function public.proteger_perfil() set search_path = public;
alter function public.proteger_comercio() set search_path = public;
alter function public.proteger_ruta() set search_path = public;

-- 2) Las RPC de acciones solo para sesiones (invitado anónimo de Supabase o cuenta real).
--    Las funciones es_admin(), es_dueno_comercio(), etc. se dejan ejecutables porque
--    las usan las políticas RLS al leer el catálogo.
do $$
declare f text;
begin
  foreach f in array array[
    'public.actualizar_estado_cita(uuid, text)',
    'public.actualizar_estado_pedido(uuid, text, text)',
    'public.admin_estado_comercio(uuid, text)',
    'public.admin_estado_ruta(uuid, text, text)',
    'public.admin_perfiles()',
    'public.admin_rol_perfil(uuid, text, text)',
    'public.ajustar_stock(uuid, text, integer)',
    'public.demanda_consolidada()',
    'public.marcar_pago_verificado(uuid, boolean)',
    'public.soltar_entrega(uuid)',
    'public.tomar_entrega(uuid)'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  -- 3) Funciones de trigger: nadie las llama por la API
  foreach f in array array['public.handle_new_user()', 'public.recalcular_carga()', 'public.sincronizar_agenda()'] loop
    execute format('revoke execute on function %s from anon, authenticated, public', f);
  end loop;
end $$;

-- =============================================================================
-- 9c. PROVEEDORES Y ANUNCIANTES  (migración 003, re-ejecutable)
--
-- Proveedores: distribuidoras y marcas que le venden a las tiendas.
--   · Solo los comercios aprobados ven el directorio y las ofertas.
--   · La tienda pide visita o cotización (RPC pedir_visita_proveedor).
--   · El proveedor ve la demanda sumada de su zona (sin nombres de tiendas)
--     y publica ofertas por volumen.
-- Anunciantes: marcas que le hablan al vecino (perifoneo, promociones).
--   · Todo queda apagado hasta que el coordinador active el interruptor
--     config_red.anunciantes_activos desde el panel Admin.
--   · Cada aviso pasa por aprobación y vence solo.
-- =============================================================================

-- ---------- Interruptores de la red ----------
create table if not exists public.config_red (
  clave       text primary key,
  valor       jsonb not null,
  updated_at  timestamptz not null default now()
);
insert into public.config_red (clave, valor) values ('anunciantes_activos', 'false')
on conflict (clave) do nothing;

create or replace function public.config_bool(p_clave text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (valor #>> '{}')::boolean from config_red where clave = p_clave), false)
$$;

create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos') then raise exception 'Ajuste desconocido'; end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;

create or replace function public.es_comercio_activo() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.comercios where owner_id = auth.uid() and estado_aprobacion = 'activo')
$$;

-- ---------- Proveedores ----------
create table if not exists public.proveedores (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  nombre             text not null check (char_length(nombre) between 2 and 80),
  contacto           text check (char_length(contacto) <= 60),
  telefono           text not null check (char_length(telefono) between 7 and 20),
  categoria          text not null check (categoria in ('bebidas','abarrotes','boquitas','lacteos','panaderia','carnes','verduras','limpieza','gas','desechables','otros')),
  descripcion        text check (char_length(descripcion) <= 500),
  productos          text check (char_length(productos) <= 500),
  colonias           text[] not null check (cardinality(colonias) > 0),
  dias_visita        smallint[] not null default '{}',
  pedido_minimo      text check (char_length(pedido_minimo) <= 80),
  condiciones        text check (char_length(condiciones) <= 200),
  logo_url           text,
  estado_aprobacion  text not null default 'pendiente' check (estado_aprobacion in ('pendiente','activo','pausado')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
-- Los proveedores ya registrados antes de la verificación quedan exentos; los nuevos la necesitan
alter table public.proveedores add column if not exists requiere_verificacion boolean not null default false;
alter table public.proveedores alter column requiere_verificacion set default true;
create index if not exists proveedores_owner_idx on public.proveedores (owner_id);
create index if not exists proveedores_colonias_idx on public.proveedores using gin (colonias);

create or replace function public.es_dueno_proveedor(p_proveedor uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.proveedores where id = p_proveedor and owner_id = auth.uid())
$$;
create or replace function public.es_proveedor_aprobado(p_proveedor uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.proveedores where id = p_proveedor and owner_id = auth.uid() and estado_aprobacion = 'activo')
$$;

create or replace function public.proteger_proveedor() returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    new.estado_aprobacion := old.estado_aprobacion;
    new.owner_id := old.owner_id;
    new.requiere_verificacion := old.requiere_verificacion;
  end if;
  return new;
end $$;
drop trigger if exists proveedores_proteger on public.proveedores;
create trigger proveedores_proteger before update on public.proveedores
for each row execute function public.proteger_proveedor();
drop trigger if exists proveedores_updated on public.proveedores;
create trigger proveedores_updated before update on public.proveedores
for each row execute function public.set_updated_at();

-- Tienda → proveedor: pedir visita o cotización
create table if not exists public.solicitudes_proveedor (
  id            uuid primary key default gen_random_uuid(),
  proveedor_id  uuid not null references public.proveedores(id) on delete cascade,
  comercio_id   uuid not null references public.comercios(id) on delete cascade,
  tipo          text not null default 'visita' check (tipo in ('visita','cotizacion')),
  mensaje       text not null check (char_length(mensaje) between 2 and 500),
  estado        text not null default 'pendiente' check (estado in ('pendiente','aceptada','atendida','rechazada','cancelada')),
  respuesta     text check (char_length(respuesta) <= 300),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists solic_prov_idx on public.solicitudes_proveedor (proveedor_id, created_at desc);
create index if not exists solic_com_idx on public.solicitudes_proveedor (comercio_id, created_at desc);
drop trigger if exists solic_prov_updated on public.solicitudes_proveedor;
create trigger solic_prov_updated before update on public.solicitudes_proveedor
for each row execute function public.set_updated_at();

create or replace function public.pedir_visita_proveedor(p_proveedor uuid, p_comercio uuid, p_tipo text, p_mensaje text)
returns public.solicitudes_proveedor
language plpgsql security definer set search_path = public as $$
declare v public.solicitudes_proveedor;
begin
  if not exists (select 1 from comercios where id = p_comercio and owner_id = auth.uid() and estado_aprobacion = 'activo') then
    raise exception 'Solo el dueño de un comercio aprobado puede escribirle a proveedores';
  end if;
  if not exists (select 1 from proveedores where id = p_proveedor and estado_aprobacion = 'activo') then
    raise exception 'Ese proveedor no está disponible';
  end if;
  if coalesce(p_tipo, '') not in ('visita','cotizacion') then raise exception 'Tipo de solicitud inválido'; end if;
  if char_length(trim(coalesce(p_mensaje, ''))) < 2 then raise exception 'Escribí qué necesitás'; end if;
  if exists (select 1 from solicitudes_proveedor where proveedor_id = p_proveedor and comercio_id = p_comercio and estado = 'pendiente') then
    raise exception 'Ya tenés una solicitud pendiente con este proveedor. Esperá su respuesta.';
  end if;
  insert into solicitudes_proveedor (proveedor_id, comercio_id, tipo, mensaje)
  values (p_proveedor, p_comercio, p_tipo, left(trim(p_mensaje), 500))
  returning * into v;
  return v;
end $$;

create or replace function public.responder_solicitud_proveedor(p_solicitud uuid, p_estado text, p_respuesta text default null)
returns public.solicitudes_proveedor
language plpgsql security definer set search_path = public as $$
declare s public.solicitudes_proveedor;
begin
  select * into s from solicitudes_proveedor where id = p_solicitud for update;
  if not found then raise exception 'Solicitud no encontrada'; end if;
  if s.estado in ('atendida','rechazada','cancelada') then raise exception 'Esta solicitud ya está cerrada'; end if;

  if public.es_admin() then
    null;
  elsif public.es_dueno_proveedor(s.proveedor_id) then
    if p_estado not in ('aceptada','atendida','rechazada') then raise exception 'Estado no permitido'; end if;
  elsif public.es_dueno_comercio(s.comercio_id) then
    if p_estado <> 'cancelada' then raise exception 'Solo podés cancelar tu solicitud'; end if;
  else
    raise exception 'No tenés permiso';
  end if;

  update solicitudes_proveedor
     set estado = p_estado,
         respuesta = coalesce(nullif(left(trim(p_respuesta), 300), ''), respuesta)
   where id = p_solicitud returning * into s;
  return s;
end $$;

-- Ofertas por volumen (ligadas a la demanda de compras consolidadas)
create table if not exists public.ofertas_proveedor (
  id             uuid primary key default gen_random_uuid(),
  proveedor_id   uuid not null references public.proveedores(id) on delete cascade,
  insumo         text not null check (char_length(insumo) between 2 and 80),
  unidad         text not null check (char_length(unidad) between 1 and 30),
  precio         numeric(10,2) not null check (precio > 0),
  minimo         int not null default 1 check (minimo > 0),
  vigente_hasta  date,
  nota           text check (char_length(nota) <= 200),
  activa         boolean not null default true,
  created_at     timestamptz not null default now()
);
create index if not exists ofertas_prov_idx on public.ofertas_proveedor (proveedor_id);

-- Demanda pendiente sumada en las colonias que cubre el proveedor (sin nombres de tiendas)
create or replace function public.demanda_para_proveedor()
returns table (colonia_id text, insumo text, unidad text, total bigint, tiendas bigint)
language plpgsql stable security definer set search_path = public as $$
declare v_cols text[];
begin
  if public.es_admin() then
    select array_agg(c.id) into v_cols from colonias c;
  else
    select array_agg(distinct x) into v_cols
      from proveedores p cross join lateral unnest(p.colonias) x
     where p.owner_id = auth.uid() and p.estado_aprobacion = 'activo';
  end if;
  if v_cols is null then raise exception 'Solo proveedores aprobados'; end if;
  return query
    select cc.colonia_id, lower(trim(cc.insumo)), cc.unidad, sum(cc.cantidad)::bigint, count(distinct cc.comercio_id)::bigint
      from compras_consolidadas cc
     where cc.estado = 'pendiente' and cc.colonia_id = any(v_cols)
     group by cc.colonia_id, lower(trim(cc.insumo)), cc.unidad
     order by sum(cc.cantidad) desc;
end $$;

-- ---------- Anunciantes y avisos de la colonia ----------
create table if not exists public.anunciantes (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  marca              text not null check (char_length(marca) between 2 and 60),
  contacto           text check (char_length(contacto) <= 60),
  telefono           text not null check (char_length(telefono) between 7 and 20),
  rubro              text check (char_length(rubro) <= 60),
  logo_url           text,
  estado_aprobacion  text not null default 'pendiente' check (estado_aprobacion in ('pendiente','activo','pausado')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists anunciantes_owner_idx on public.anunciantes (owner_id);

create or replace function public.es_dueno_anunciante(p_anunciante uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.anunciantes where id = p_anunciante and owner_id = auth.uid())
$$;
create or replace function public.es_anunciante_aprobado(p_anunciante uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.anunciantes where id = p_anunciante and owner_id = auth.uid() and estado_aprobacion = 'activo')
$$;

create or replace function public.proteger_anunciante() returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    new.estado_aprobacion := old.estado_aprobacion;
    new.owner_id := old.owner_id;
  end if;
  return new;
end $$;
drop trigger if exists anunciantes_proteger on public.anunciantes;
create trigger anunciantes_proteger before update on public.anunciantes
for each row execute function public.proteger_anunciante();
drop trigger if exists anunciantes_updated on public.anunciantes;
create trigger anunciantes_updated before update on public.anunciantes
for each row execute function public.set_updated_at();

create table if not exists public.avisos (
  id            uuid primary key default gen_random_uuid(),
  anunciante_id uuid not null references public.anunciantes(id) on delete cascade,
  marca         text not null default '',          -- copia pública del nombre (el teléfono no se expone)
  tipo          text not null default 'perifoneo' check (tipo in ('perifoneo','promocion','evento','servicio')),
  titulo        text not null check (char_length(titulo) between 3 and 80),
  texto         text check (char_length(texto) <= 280),
  lugar         text check (char_length(lugar) <= 120),
  colonias      text[] not null check (cardinality(colonias) > 0),
  inicia_at     timestamptz not null,
  termina_at    timestamptz not null,
  imagen_url    text,
  estado        text not null default 'pendiente' check (estado in ('pendiente','aprobado','rechazado','pausado')),
  motivo        text check (char_length(motivo) <= 200),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint avisos_fechas check (termina_at > inicia_at and termina_at - inicia_at <= interval '31 days')
);
create index if not exists avisos_vigentes_idx on public.avisos (termina_at) where estado = 'aprobado';
create index if not exists avisos_colonias_idx on public.avisos using gin (colonias);

-- El anunciante no se aprueba solo: al editar el contenido vuelve a revisión;
-- solo puede pausar su aviso o mandarlo de nuevo a revisión.
create or replace function public.proteger_aviso() returns trigger
language plpgsql set search_path = public as $$
begin
  new.marca := coalesce((select a.marca from anunciantes a where a.id = new.anunciante_id), '');
  if auth.uid() is null or public.es_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new.estado := 'pendiente';
    new.motivo := null;
    return new;
  end if;
  new.anunciante_id := old.anunciante_id;
  if (new.titulo, new.texto, new.lugar, new.colonias, new.inicia_at, new.termina_at, new.imagen_url, new.tipo)
     is distinct from (old.titulo, old.texto, old.lugar, old.colonias, old.inicia_at, old.termina_at, old.imagen_url, old.tipo) then
    new.estado := 'pendiente';
    new.motivo := null;
  elsif new.estado is distinct from old.estado
        and not (new.estado = 'pausado' or (old.estado = 'pausado' and new.estado = 'pendiente')) then
    new.estado := old.estado;
  end if;
  if new.motivo is distinct from old.motivo and new.estado <> 'pendiente' then new.motivo := old.motivo; end if;
  return new;
end $$;
drop trigger if exists avisos_proteger on public.avisos;
create trigger avisos_proteger before insert or update on public.avisos
for each row execute function public.proteger_aviso();
drop trigger if exists avisos_updated on public.avisos;
create trigger avisos_updated before update on public.avisos
for each row execute function public.set_updated_at();

-- ---------- Administración ----------
create or replace function public.admin_estado_proveedor(p_proveedor uuid, p_estado text) returns public.proveedores
language plpgsql security definer set search_path = public as $$
declare v public.proveedores;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into v from proveedores where id = p_proveedor;
  if not found then raise exception 'Proveedor no encontrado'; end if;
  if p_estado = 'activo' and v.requiere_verificacion and not public.persona_verificada(v.owner_id, true) then
    raise exception 'Falta verificar la identidad (DUI con fotos) del proveedor. Revisala en la pestaña Identidad.';
  end if;
  update proveedores set estado_aprobacion = p_estado where id = p_proveedor returning * into v;
  return v;
end $$;

create or replace function public.admin_estado_anunciante(p_anunciante uuid, p_estado text) returns public.anunciantes
language plpgsql security definer set search_path = public as $$
declare v public.anunciantes;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  update anunciantes set estado_aprobacion = p_estado where id = p_anunciante returning * into v;
  if p_estado <> 'activo' then update avisos set estado = 'pausado' where anunciante_id = p_anunciante and estado = 'aprobado'; end if;
  return v;
end $$;

create or replace function public.admin_estado_aviso(p_aviso uuid, p_estado text, p_motivo text default null) returns public.avisos
language plpgsql security definer set search_path = public as $$
declare v public.avisos;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_estado not in ('aprobado','rechazado','pausado','pendiente') then raise exception 'Estado inválido'; end if;
  update avisos set estado = p_estado, motivo = case when p_estado = 'rechazado' then nullif(left(trim(p_motivo), 200), '') else null end
   where id = p_aviso returning * into v;
  return v;
end $$;

-- ---------- RLS ----------
alter table public.config_red             enable row level security;
alter table public.proveedores            enable row level security;
alter table public.solicitudes_proveedor  enable row level security;
alter table public.ofertas_proveedor      enable row level security;
alter table public.anunciantes            enable row level security;
alter table public.avisos                 enable row level security;

do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' and tablename in (
    'config_red','proveedores','solicitudes_proveedor','ofertas_proveedor','anunciantes','avisos')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

create policy config_leer on public.config_red for select using (true);

-- Directorio de proveedores: solo comercios aprobados (y el dueño / admin)
create policy proveedores_leer on public.proveedores for select
  using ((estado_aprobacion = 'activo' and public.es_comercio_activo()) or owner_id = auth.uid() or public.es_admin());
create policy proveedores_crear on public.proveedores for insert
  with check (owner_id = auth.uid() and public.es_cuenta_real() and estado_aprobacion = 'pendiente');
create policy proveedores_editar on public.proveedores for update
  using (owner_id = auth.uid() or public.es_admin()) with check (owner_id = auth.uid() or public.es_admin());
create policy proveedores_borrar on public.proveedores for delete using (public.es_admin());

-- Solicitudes: se crean y cambian solo por RPC
create policy solic_prov_leer on public.solicitudes_proveedor for select
  using (public.es_dueno_comercio(comercio_id) or public.es_dueno_proveedor(proveedor_id) or public.es_admin());

create policy ofertas_leer on public.ofertas_proveedor for select using (
  public.es_dueno_proveedor(proveedor_id) or public.es_admin()
  or (public.es_comercio_activo() and exists (select 1 from public.proveedores p where p.id = proveedor_id and p.estado_aprobacion = 'activo'))
);
create policy ofertas_crear on public.ofertas_proveedor for insert with check (public.es_proveedor_aprobado(proveedor_id));
create policy ofertas_editar on public.ofertas_proveedor for update
  using (public.es_proveedor_aprobado(proveedor_id) or public.es_admin()) with check (public.es_proveedor_aprobado(proveedor_id) or public.es_admin());
create policy ofertas_borrar on public.ofertas_proveedor for delete using (public.es_dueno_proveedor(proveedor_id) or public.es_admin());

-- Anunciantes: privados (dueño y admin). Solo se registran con el módulo activado.
create policy anunciantes_leer on public.anunciantes for select using (owner_id = auth.uid() or public.es_admin());
create policy anunciantes_crear on public.anunciantes for insert
  with check (owner_id = auth.uid() and public.es_cuenta_real() and estado_aprobacion = 'pendiente' and public.config_bool('anunciantes_activos'));
create policy anunciantes_editar on public.anunciantes for update
  using (owner_id = auth.uid() or public.es_admin()) with check (owner_id = auth.uid() or public.es_admin());
create policy anunciantes_borrar on public.anunciantes for delete using (public.es_admin());

-- Avisos: los vecinos ven solo los aprobados y vigentes, y solo con el módulo activado
create policy avisos_leer on public.avisos for select using (
  (estado = 'aprobado' and termina_at > now() and public.config_bool('anunciantes_activos'))
  or public.es_dueno_anunciante(anunciante_id) or public.es_admin()
);
create policy avisos_crear on public.avisos for insert
  with check (public.es_anunciante_aprobado(anunciante_id) and public.config_bool('anunciantes_activos'));
create policy avisos_editar on public.avisos for update
  using (public.es_dueno_anunciante(anunciante_id) or public.es_admin())
  with check (public.es_dueno_anunciante(anunciante_id) or public.es_admin());
create policy avisos_borrar on public.avisos for delete using (public.es_dueno_anunciante(anunciante_id) or public.es_admin());

-- ---------- Permisos de RPC ----------
do $$
declare f text;
begin
  foreach f in array array[
    'public.admin_config(text, jsonb)',
    'public.pedir_visita_proveedor(uuid, uuid, text, text)',
    'public.responder_solicitud_proveedor(uuid, text, text)',
    'public.demanda_para_proveedor()',
    'public.admin_estado_proveedor(uuid, text)',
    'public.admin_estado_anunciante(uuid, text)',
    'public.admin_estado_aviso(uuid, text, text)'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.proteger_proveedor()', 'public.proteger_anunciante()', 'public.proteger_aviso()'] loop
    execute format('revoke execute on function %s from anon, authenticated, public', f);
  end loop;
end $$;

-- ---------- Realtime ----------
do $$
declare t text;
begin
  foreach t in array array['config_red','proveedores','solicitudes_proveedor','ofertas_proveedor','anunciantes','avisos'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
-- ============================ FIN 9c =========================================

-- =============================================================================
-- 9d. VERIFICACIÓN DE IDENTIDAD (DUI), CENSO DE NEGOCIOS Y RECOMENDACIONES
--
-- Verificación: el número de DUI se valida con su dígito verificador. Las fotos
--   (frente, reverso y selfie) van a un bucket PRIVADO que solo lee el
--   coordinador, y el DUI completo y las fotos se borran al decidir.
--   Quedan solo el DUI enmascarado y un hash para detectar cuentas duplicadas.
-- Censo: un censista registra el negocio en persona (sin dueño). Pasa por
--   revisión del coordinador, espera a que el dueño lo reclame con su código +
--   nombre + DUI (cuyos últimos 4 dígitos vio el censista), y el coordinador
--   aprueba el reclamo. Recién ahí el negocio aparece en la app.
-- =============================================================================

-- ---------- DUI ----------
create or replace function public.dui_valido(p text) returns boolean
language plpgsql immutable set search_path = public as $$
declare
  d text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g');
  s int := 0;
begin
  if length(d) <> 9 or d = '000000000' then return false; end if;
  for i in 1..8 loop
    s := s + substr(d, i, 1)::int * (10 - i);   -- pesos 9..2
  end loop;
  return (10 - s % 10) % 10 = substr(d, 9, 1)::int;
end $$;

create table if not exists public.verificaciones_identidad (
  id              uuid primary key default gen_random_uuid(),
  perfil_id       uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  motivo          text not null check (motivo in ('comercio','proveedor','repartidor','reclamo')),
  referencia_id   uuid,
  nombre_completo text not null check (char_length(nombre_completo) between 3 and 100),
  dui             text check (dui ~ '^[0-9]{9}$'),        -- se borra al decidir
  dui_mascara     text not null,
  dui_hash        text not null,
  foto_frente     text,                                     -- rutas en el bucket privado "identidad"
  foto_reverso    text,
  selfie          text,
  alerta          text,
  estado          text not null default 'pendiente' check (estado in ('pendiente','aprobada','rechazada')),
  motivo_rechazo  text check (char_length(motivo_rechazo) <= 200),
  revisado_por    uuid references public.perfiles(id),
  revisado_at     timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists verif_perfil_idx on public.verificaciones_identidad (perfil_id, estado);
create index if not exists verif_pend_idx on public.verificaciones_identidad (created_at) where estado = 'pendiente';

-- ¿La persona tiene una verificación aprobada? con_fotos exige DUI + fotos + selfie.
create or replace function public.persona_verificada(p_perfil uuid, p_con_fotos boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from verificaciones_identidad v
                  where v.perfil_id = p_perfil and v.estado = 'aprobada'
                    and (not p_con_fotos or v.motivo in ('comercio','proveedor','repartidor')))
$$;

create or replace function public.mascara_dui(d text) returns text
language sql immutable set search_path = public as $$
  select left(d, 4) || '••••-' || right(d, 1)
$$;

create or replace function public.hash_dui(d text) returns text
language sql immutable set search_path = public as $$
  select md5('red-vecinal-dui:' || d)
$$;

create or replace function public.enviar_verificacion(p_motivo text, p_referencia uuid, p_nombre text, p_dui text,
                                                      p_frente text, p_reverso text, p_selfie text)
returns public.verificaciones_identidad
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  d text := regexp_replace(coalesce(p_dui, ''), '[^0-9]', '', 'g');
  v public.verificaciones_identidad;
  v_alerta text;
begin
  if not public.es_cuenta_real() then raise exception 'Necesitás una cuenta para verificar tu identidad'; end if;
  if p_motivo not in ('comercio','proveedor','repartidor') then raise exception 'Motivo inválido'; end if;
  if char_length(trim(coalesce(p_nombre, ''))) < 3 then raise exception 'Escribí tu nombre completo como aparece en el DUI'; end if;
  if not public.dui_valido(d) then raise exception 'Ese número de DUI no es válido. Revisá los 9 dígitos.'; end if;
  if coalesce(p_frente, '') = '' or coalesce(p_reverso, '') = '' or coalesce(p_selfie, '') = '' then
    raise exception 'Faltan fotos: frente, reverso y una selfie sosteniendo tu DUI';
  end if;
  if not (p_frente like v_uid::text || '/%' and p_reverso like v_uid::text || '/%' and p_selfie like v_uid::text || '/%') then
    raise exception 'Fotos inválidas';
  end if;
  if p_motivo = 'comercio' and p_referencia is not null and not public.es_dueno_comercio(p_referencia) then raise exception 'Sin permiso'; end if;
  if p_motivo = 'proveedor' and p_referencia is not null and not public.es_dueno_proveedor(p_referencia) then raise exception 'Sin permiso'; end if;
  if exists (select 1 from verificaciones_identidad where perfil_id = v_uid and estado = 'pendiente' and motivo <> 'reclamo') then
    raise exception 'Ya enviaste tu verificación. Está en revisión.';
  end if;
  if exists (select 1 from verificaciones_identidad where dui_hash = public.hash_dui(d) and perfil_id <> v_uid and estado = 'aprobada') then
    v_alerta := 'Este DUI ya fue verificado en otra cuenta';
  end if;
  insert into verificaciones_identidad (perfil_id, motivo, referencia_id, nombre_completo, dui, dui_mascara, dui_hash,
                                        foto_frente, foto_reverso, selfie, alerta)
  values (v_uid, p_motivo, p_referencia, trim(p_nombre), d, public.mascara_dui(d), public.hash_dui(d),
          p_frente, p_reverso, p_selfie, v_alerta)
  returning * into v;
  return v;
end $$;

-- Decide una verificación (no de reclamo). Borra el DUI completo y devuelve las rutas de las fotos
-- para que el panel las elimine del bucket privado.
create or replace function public.admin_verificacion(p_id uuid, p_aprobar boolean, p_motivo text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.verificaciones_identidad;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into v from verificaciones_identidad where id = p_id for update;
  if not found then raise exception 'Verificación no encontrada'; end if;
  if v.motivo = 'reclamo' then raise exception 'Los reclamos de negocios se deciden en la pestaña Censo'; end if;
  if v.estado <> 'pendiente' then raise exception 'Esta verificación ya fue decidida'; end if;
  update verificaciones_identidad
     set estado = case when p_aprobar then 'aprobada' else 'rechazada' end,
         motivo_rechazo = case when p_aprobar then null else nullif(left(trim(p_motivo), 200), '') end,
         dui = null, foto_frente = null, foto_reverso = null, selfie = null,
         revisado_por = auth.uid(), revisado_at = now()
   where id = p_id;
  return jsonb_build_object('fotos', jsonb_build_array(v.foto_frente, v.foto_reverso, v.selfie));
end $$;

-- ---------- Censo ----------
create table if not exists public.censo_registros (
  comercio_id       uuid primary key references public.comercios(id) on delete cascade,
  censado_por       uuid not null references public.perfiles(id),
  dueno_nombre      text not null check (char_length(dueno_nombre) between 3 and 80),
  dui_ultimos4      text not null check (dui_ultimos4 ~ '^[0-9]{4}$'),
  dui_visto         boolean not null check (dui_visto),
  consentimiento    boolean not null check (consentimiento),
  codigo_reclamo    text not null unique,
  intentos_reclamo  int not null default 0,
  censista_lat      numeric(9,6),
  censista_lng      numeric(9,6),
  notas             text check (char_length(notas) <= 300),
  motivo_rechazo    text check (char_length(motivo_rechazo) <= 200),
  revisado_por      uuid references public.perfiles(id),
  revisado_at       timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists censo_censista_idx on public.censo_registros (censado_por, created_at desc);

-- Posibles duplicados: mismo teléfono, o otro negocio a menos de 25 m
create or replace function public.censo_duplicados(p_telefono text, p_lat numeric, p_lng numeric)
returns table (id uuid, nombre text, estado_aprobacion text, colonia_id text, pasaje text, distancia_m int, mismo_telefono boolean)
language plpgsql stable security definer set search_path = public as $$
declare tel text := right(regexp_replace(coalesce(p_telefono, ''), '[^0-9]', '', 'g'), 8);
begin
  if not public.es_censista() then raise exception 'Solo censistas'; end if;
  return query
    select c.id, c.nombre, c.estado_aprobacion, c.colonia_id, c.pasaje,
           case when c.lat is not null and p_lat is not null then
             round(sqrt(power((c.lng - p_lng) * 111320 * cos(radians(p_lat)), 2) + power((c.lat - p_lat) * 110540, 2)))::int end,
           (length(tel) = 8 and right(regexp_replace(coalesce(c.telefono, ''), '[^0-9]', '', 'g'), 8) = tel)
      from comercios c
     where c.estado_aprobacion <> 'rechazado'
       and ((length(tel) = 8 and right(regexp_replace(coalesce(c.telefono, ''), '[^0-9]', '', 'g'), 8) = tel)
         or (c.lat is not null and p_lat is not null and p_lng is not null
             and sqrt(power((c.lng - p_lng) * 111320 * cos(radians(p_lat)), 2) + power((c.lat - p_lat) * 110540, 2)) < 25))
     limit 5;
end $$;

-- payload = { nombre, subcategoria, colonia_id, direccion, telefono, horario?, descripcion?, foto_url?,
--             lat?, lng?, censista_lat?, censista_lng?, dueno_nombre, dui_ultimos4, dui_visto, consentimiento,
--             notas?, productos: [{ nombre, precio }] }
create or replace function public.censo_registrar(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_col   text := payload ->> 'colonia_id';
  v_sub   text := payload ->> 'subcategoria';
  v_cat   text;
  v_com   public.comercios;
  v_cod   text;
  v_pref  text;
  v_item  jsonb;
  v_orden int := 0;
begin
  if not public.es_censista(v_col) then raise exception 'No tenés asignado este vecindario para censar'; end if;
  if char_length(trim(coalesce(payload ->> 'nombre', ''))) < 3 then raise exception 'Falta el nombre del negocio'; end if;
  if char_length(trim(coalesce(payload ->> 'direccion', ''))) < 3 then raise exception 'Falta la dirección'; end if;
  if char_length(regexp_replace(coalesce(payload ->> 'telefono', ''), '[^0-9]', '', 'g')) < 8 then raise exception 'Falta el teléfono del negocio'; end if;
  if char_length(trim(coalesce(payload ->> 'dueno_nombre', ''))) < 3 then raise exception 'Falta el nombre del dueño'; end if;
  if coalesce(payload ->> 'dui_ultimos4', '') !~ '^[0-9]{4}$' then raise exception 'Anotá los últimos 4 dígitos del DUI del dueño'; end if;
  if coalesce((payload ->> 'dui_visto')::boolean, false) is not true then raise exception 'Tenés que ver el DUI del dueño en persona'; end if;
  if coalesce((payload ->> 'consentimiento')::boolean, false) is not true then raise exception 'Falta el permiso del dueño para aparecer en Red Vecinal'; end if;
  select case when c.pestana_app = 'comida_diario' then 'comida' else 'servicios' end into v_cat
    from public.subcategorias sc join public.categorias c on c.id = sc.categoria_id where sc.slug = v_sub and sc.activa;
  if v_cat is null then raise exception 'Elegí el tipo de negocio'; end if;

  insert into comercios (owner_id, nombre, descripcion, telefono, logo_url, colonia_id, pasaje, categoria, subcategoria,
                         horario, estado_aprobacion, estado_tienda, origen, requiere_verificacion, lat, lng, rubro_texto)
  values (null, left(trim(payload ->> 'nombre'), 80), nullif(left(trim(payload ->> 'descripcion'), 300), ''),
          trim(payload ->> 'telefono'), nullif(payload ->> 'foto_url', ''), v_col, left(trim(payload ->> 'direccion'), 200),
          v_cat, v_sub, nullif(left(trim(payload ->> 'horario'), 80), ''), 'censo_revision', 'cerrado', 'censo', false,
          public.coord(payload, 'lat'), public.coord(payload, 'lng'),
          nullif(left(trim(coalesce(payload ->> 'rubro_texto', '')), 60), ''))
  returning * into v_com;

  if jsonb_typeof(payload -> 'productos') = 'array' then
    for v_item in select * from jsonb_array_elements(payload -> 'productos') limit 30 loop
      if char_length(trim(coalesce(v_item ->> 'nombre', ''))) >= 2 and coalesce(v_item ->> 'precio', '') ~ '^[0-9]+(\.[0-9]{1,2})?$' then
        insert into productos_servicios (comercio_id, nombre, precio, tipo, duracion_min, orden)
        values (v_com.id, left(trim(v_item ->> 'nombre'), 80), (v_item ->> 'precio')::numeric,
                case when v_cat = 'comida' then 'producto' else 'servicio' end,
                case when v_cat = 'comida' then null else 30 end, v_orden);
        v_orden := v_orden + 1;
      end if;
    end loop;
  end if;

  -- Código para el dueño: 4 letras del nombre + 4 dígitos (TORT-4821)
  v_pref := upper(left(regexp_replace(translate(lower(v_com.nombre), 'áéíóúüñ', 'aeiouun'), '[^a-z]', '', 'g'), 4));
  if char_length(v_pref) < 3 then v_pref := 'RED'; end if;
  loop
    v_cod := v_pref || '-' || lpad((floor(random() * 10000))::int::text, 4, '0');
    exit when not exists (select 1 from censo_registros where codigo_reclamo = v_cod);
  end loop;

  insert into censo_registros (comercio_id, censado_por, dueno_nombre, dui_ultimos4, dui_visto, consentimiento,
                               codigo_reclamo, censista_lat, censista_lng, notas)
  values (v_com.id, v_uid, left(trim(payload ->> 'dueno_nombre'), 80), payload ->> 'dui_ultimos4', true, true,
          v_cod, public.coord(jsonb_build_object('lat', payload -> 'censista_lat'), 'lat'),
          public.coord(jsonb_build_object('lng', payload -> 'censista_lng'), 'lng'), nullif(left(trim(payload ->> 'notas'), 300), ''));

  return jsonb_build_object('comercio_id', v_com.id, 'codigo', v_cod, 'nombre', v_com.nombre);
end $$;

-- El censista corrige su registro mientras el dueño no lo reclame (vuelve a revisión)
create or replace function public.censo_corregir(p_comercio uuid, payload jsonb) returns public.comercios
language plpgsql security definer set search_path = public as $$
declare v_c public.comercios;
begin
  select c.* into v_c from comercios c join censo_registros r on r.comercio_id = c.id
   where c.id = p_comercio and (r.censado_por = auth.uid() or public.es_admin());
  if not found then raise exception 'No podés corregir este registro'; end if;
  if v_c.estado_aprobacion not in ('censo_revision','esperando_dueno','rechazado') then
    raise exception 'El dueño ya reclamó este negocio; los cambios los hace él';
  end if;
  perform set_config('red.rpc', '1', true);
  update comercios set
    nombre = coalesce(nullif(left(trim(payload ->> 'nombre'), 80), ''), nombre),
    telefono = coalesce(nullif(trim(payload ->> 'telefono'), ''), telefono),
    pasaje = coalesce(nullif(left(trim(payload ->> 'direccion'), 200), ''), pasaje),
    horario = coalesce(nullif(left(trim(payload ->> 'horario'), 80), ''), horario),
    descripcion = coalesce(nullif(left(trim(payload ->> 'descripcion'), 300), ''), descripcion),
    logo_url = coalesce(nullif(payload ->> 'foto_url', ''), logo_url),
    lat = coalesce(public.coord(payload, 'lat'), lat), lng = coalesce(public.coord(payload, 'lng'), lng),
    estado_aprobacion = 'censo_revision'
  where id = p_comercio returning * into v_c;
  perform set_config('red.rpc', '', true);
  update censo_registros set motivo_rechazo = null where comercio_id = p_comercio;
  return v_c;
end $$;

create or replace function public.admin_censo_revisar(p_comercio uuid, p_aprobar boolean, p_motivo text default null)
returns public.comercios
language plpgsql security definer set search_path = public as $$
declare v_c public.comercios;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  update comercios set estado_aprobacion = case when p_aprobar then 'esperando_dueno' else 'rechazado' end
   where id = p_comercio and origen = 'censo' and estado_aprobacion = 'censo_revision' returning * into v_c;
  if not found then raise exception 'Este registro no está en revisión'; end if;
  update censo_registros set revisado_por = auth.uid(), revisado_at = now(),
         motivo_rechazo = case when p_aprobar then null else nullif(left(trim(p_motivo), 200), '') end
   where comercio_id = p_comercio;
  return v_c;
end $$;

-- El dueño reclama su negocio. Devuelve { ok, error?, comercio? }: no lanza excepción en un
-- intento fallido para que el contador de intentos quede guardado (5 como máximo).
create or replace function public.reclamar_negocio(p_codigo text, p_nombre text, p_dui text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  d text := regexp_replace(coalesce(p_dui, ''), '[^0-9]', '', 'g');
  r public.censo_registros;
  v_c public.comercios;
begin
  if not public.es_cuenta_real() then return jsonb_build_object('ok', false, 'error', 'Necesitás una cuenta para reclamar tu negocio'); end if;
  select cr.* into r from censo_registros cr join comercios c on c.id = cr.comercio_id
   where upper(trim(cr.codigo_reclamo)) = upper(trim(coalesce(p_codigo, ''))) and c.estado_aprobacion = 'esperando_dueno'
   for update of cr;
  if not found then return jsonb_build_object('ok', false, 'error', 'Ese código no existe o ese negocio no está esperando reclamo'); end if;
  if r.intentos_reclamo >= 5 then return jsonb_build_object('ok', false, 'error', 'Demasiados intentos con este código. Contactá al coordinador.'); end if;
  if char_length(trim(coalesce(p_nombre, ''))) < 3 or not public.dui_valido(d) or right(d, 4) <> r.dui_ultimos4 then
    update censo_registros set intentos_reclamo = intentos_reclamo + 1 where comercio_id = r.comercio_id;
    return jsonb_build_object('ok', false, 'error',
      case when not public.dui_valido(d) then 'Ese número de DUI no es válido. Revisá los 9 dígitos.'
           else 'Los datos no coinciden con el registro del censo.' end
      || ' Te quedan ' || (4 - r.intentos_reclamo) || ' intentos.');
  end if;
  perform set_config('red.rpc', '1', true);
  update comercios set owner_id = v_uid, estado_aprobacion = 'reclamo_revision' where id = r.comercio_id returning * into v_c;
  perform set_config('red.rpc', '', true);
  insert into verificaciones_identidad (perfil_id, motivo, referencia_id, nombre_completo, dui, dui_mascara, dui_hash, alerta)
  values (v_uid, 'reclamo', r.comercio_id, left(trim(p_nombre), 100), d, public.mascara_dui(d), public.hash_dui(d),
          case when exists (select 1 from verificaciones_identidad x where x.dui_hash = public.hash_dui(d) and x.perfil_id <> v_uid and x.estado = 'aprobada')
               then 'Este DUI ya fue verificado en otra cuenta' end);
  return jsonb_build_object('ok', true, 'comercio', v_c.nombre);
end $$;

create or replace function public.admin_reclamo(p_comercio uuid, p_aprobar boolean, p_motivo text default null)
returns public.comercios
language plpgsql security definer set search_path = public as $$
declare v_c public.comercios;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into v_c from comercios where id = p_comercio and estado_aprobacion = 'reclamo_revision' for update;
  if not found then raise exception 'Este negocio no tiene un reclamo pendiente'; end if;
  update verificaciones_identidad
     set estado = case when p_aprobar then 'aprobada' else 'rechazada' end,
         motivo_rechazo = case when p_aprobar then null else nullif(left(trim(p_motivo), 200), '') end,
         dui = null, revisado_por = auth.uid(), revisado_at = now()
   where motivo = 'reclamo' and referencia_id = p_comercio and perfil_id = v_c.owner_id and estado = 'pendiente';
  if p_aprobar then
    update comercios set estado_aprobacion = 'activo' where id = p_comercio returning * into v_c;
    update perfiles set rol = 'comercio' where id = v_c.owner_id and rol = 'cliente';
  else
    update comercios set estado_aprobacion = 'esperando_dueno', owner_id = null where id = p_comercio returning * into v_c;
  end if;
  return v_c;
end $$;

create or replace function public.admin_censista(p_perfil uuid, p_colonias text[]) returns public.perfiles
language plpgsql security definer set search_path = public as $$
declare v public.perfiles;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if exists (select 1 from unnest(coalesce(p_colonias, '{}')) c where c not in (select id from colonias)) then raise exception 'Colonia inválida'; end if;
  update perfiles set rol = case when coalesce(cardinality(p_colonias), 0) = 0 then 'cliente' else 'censista' end,
         colonias_censo = coalesce(p_colonias, '{}'), estado = 'activo'
   where id = p_perfil and rol in ('cliente','censista') returning * into v;
  if not found then raise exception 'Solo se puede hacer censista a un vecino sin otro rol'; end if;
  return v;
end $$;

-- ---------- Recomendaciones de los vecinos ("Recomendá un negocio") ----------
create table if not exists public.recomendaciones_negocio (
  id               uuid primary key default gen_random_uuid(),
  recomendado_por  uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  nombre           text not null check (char_length(nombre) between 2 and 80),
  colonia_id       text not null references public.colonias(id),
  referencia       text check (char_length(referencia) <= 200),
  telefono         text check (char_length(telefono) <= 20),
  estado           text not null default 'por_visitar' check (estado in ('por_visitar','visitado','descartado')),
  created_at       timestamptz not null default now()
);
create index if not exists recom_colonia_idx on public.recomendaciones_negocio (colonia_id, estado);

-- ---------- RLS ----------
alter table public.verificaciones_identidad enable row level security;
alter table public.censo_registros          enable row level security;
alter table public.recomendaciones_negocio  enable row level security;

do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public'
            and tablename in ('verificaciones_identidad','censo_registros','recomendaciones_negocio') loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- Verificaciones: la persona ve las suyas y el coordinador todas; se escriben solo por RPC
create policy verif_leer on public.verificaciones_identidad for select using (perfil_id = auth.uid() or public.es_admin());
-- Censo: el censista ve sus registros, el coordinador todos; se escriben solo por RPC
create policy censo_leer on public.censo_registros for select using (censado_por = auth.uid() or public.es_admin());

create policy recom_crear on public.recomendaciones_negocio for insert with check (
  recomendado_por = auth.uid() and estado = 'por_visitar'
  and (select count(*) from public.recomendaciones_negocio x where x.recomendado_por = auth.uid() and x.created_at > now() - interval '1 day') < 10
);
create policy recom_leer on public.recomendaciones_negocio for select
  using (recomendado_por = auth.uid() or public.es_censista(colonia_id));
create policy recom_editar on public.recomendaciones_negocio for update
  using (public.es_censista(colonia_id)) with check (public.es_censista(colonia_id));

-- ---------- Bucket privado para fotos de DUI ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('identidad', 'identidad', false, 2097152, array['image/webp','image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/webp','image/jpeg'];

drop policy if exists "identidad_subir" on storage.objects;
drop policy if exists "identidad_leer" on storage.objects;
drop policy if exists "identidad_borrar" on storage.objects;
create policy "identidad_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'identidad' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "identidad_leer" on storage.objects for select to authenticated
  using (bucket_id = 'identidad' and public.es_admin());
create policy "identidad_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'identidad' and public.es_admin());

-- ---------- Permisos de RPC ----------
do $$
declare f text;
begin
  foreach f in array array[
    'public.enviar_verificacion(text, uuid, text, text, text, text, text)',
    'public.admin_verificacion(uuid, boolean, text)',
    'public.censo_duplicados(text, numeric, numeric)',
    'public.censo_registrar(jsonb)',
    'public.censo_corregir(uuid, jsonb)',
    'public.admin_censo_revisar(uuid, boolean, text)',
    'public.reclamar_negocio(text, text, text)',
    'public.admin_reclamo(uuid, boolean, text)',
    'public.admin_censista(uuid, text[])'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------- Realtime ----------
do $$
declare t text;
begin
  foreach t in array array['verificaciones_identidad','censo_registros','recomendaciones_negocio'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
-- ============================ FIN 9d =========================================

-- =============================================================================
-- 9e. LISTAS DE COMPRA, PREGUNTAS A TIENDAS Y "LO MÁS PEDIDO"  (migración 005, re-ejecutable)
--   · listas_compra: el espacio personal del vecino para armar listas y compararlas
--     entre negocios (la comparación se hace en el teléfono con el catálogo público).
--   · perfiles.tienda_favorita: "mi tienda de siempre" (va primero al comparar).
--   · preguntas_tienda / respuestas_pregunta: "¿Tenés Maseca?" a una tienda o a las
--     cercanas. Suena en el mostrador; la tienda responde Sí/No con precio y puede
--     agregarlo a su catálogo con un toque.
--   · mas_pedidos(hora) y mis_frecuentes(): para mostrar primero lo que se pide a esa
--     hora y lo que cada vecino pide siempre. Solo devuelven conteos.
-- =============================================================================

alter table public.perfiles add column if not exists tienda_favorita uuid references public.comercios(id) on delete set null;
-- 009: negocios marcados con el corazón (vuelven al entrar con la cuenta en otro teléfono)
alter table public.perfiles add column if not exists favoritos uuid[] not null default '{}';
alter table public.perfiles drop constraint if exists perfiles_favoritos_max;
alter table public.perfiles add constraint perfiles_favoritos_max check (cardinality(favoritos) <= 100);

create table if not exists public.listas_compra (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nombre      text not null check (char_length(trim(nombre)) between 1 and 40),
  -- [{ "texto": "huevos", "cantidad": 12 }]
  items       jsonb not null default '[]'::jsonb
              check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 60 and octet_length(items::text) <= 8000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists listas_compra_owner_idx on public.listas_compra (owner_id, updated_at desc);

drop trigger if exists listas_compra_updated on public.listas_compra;
create trigger listas_compra_updated before update on public.listas_compra
for each row execute function public.set_updated_at();

-- El dueño no se puede cambiar
create or replace function public.proteger_lista() returns trigger
language plpgsql set search_path = public as $$
begin
  new.owner_id := old.owner_id;
  return new;
end $$;
drop trigger if exists listas_compra_proteger on public.listas_compra;
create trigger listas_compra_proteger before update on public.listas_compra
for each row execute function public.proteger_lista();

-- Máximo 20 listas por persona
create or replace function public.limite_listas() returns trigger
language plpgsql set search_path = public as $$
begin
  if (select count(*) from public.listas_compra where owner_id = new.owner_id) >= 20 then
    raise exception 'Llegaste al máximo de 20 listas. Borrá alguna para crear otra.';
  end if;
  return new;
end $$;
drop trigger if exists listas_compra_limite on public.listas_compra;
create trigger listas_compra_limite before insert on public.listas_compra
for each row execute function public.limite_listas();

-- ---------- Preguntas a tiendas ----------
create table if not exists public.preguntas_tienda (
  id              uuid primary key default gen_random_uuid(),
  cliente_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  cliente_nombre  text check (char_length(cliente_nombre) <= 40),
  colonia_id      text not null references public.colonias(id),
  texto           text not null check (char_length(trim(texto)) between 2 and 200),
  comercios       uuid[] not null check (cardinality(comercios) between 1 and 15),
  created_at      timestamptz not null default now(),
  expira_at       timestamptz not null default now() + interval '3 hours'
);
create index if not exists preguntas_cliente_idx on public.preguntas_tienda (cliente_id, created_at desc);
create index if not exists preguntas_comercios_idx on public.preguntas_tienda using gin (comercios);

create table if not exists public.respuestas_pregunta (
  pregunta_id  uuid not null references public.preguntas_tienda(id) on delete cascade,
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  tiene        boolean not null,
  precio       numeric(10,2) check (precio is null or (precio >= 0 and precio <= 9999)),
  nota         text check (char_length(nota) <= 120),
  producto_id  uuid references public.productos_servicios(id) on delete set null,
  created_at   timestamptz not null default now(),
  primary key (pregunta_id, comercio_id)
);

-- ¿Alguno de los comercios de la pregunta es mío?
create or replace function public.pregunta_es_para_mi(p_comercios uuid[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.comercios c where c.id = any (p_comercios) and c.owner_id = auth.uid())
$$;

-- El vecino pregunta a una tienda o a varias. Devuelve el id de la pregunta.
create or replace function public.preguntar_tiendas(p_texto text, p_comercios uuid[], p_colonia text, p_nombre text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Abrí la app de nuevo para continuar'; end if;
  if char_length(trim(coalesce(p_texto, ''))) < 2 then raise exception 'Escribí qué estás buscando'; end if;
  if char_length(p_texto) > 200 then raise exception 'La pregunta es muy larga (máximo 200 letras)'; end if;
  if not exists (select 1 from public.colonias where id = p_colonia) then raise exception 'Colonia no válida'; end if;
  if (select count(*) from public.preguntas_tienda where cliente_id = auth.uid() and created_at > now() - interval '1 hour') >= 15 then
    raise exception 'Hiciste muchas preguntas seguidas. Esperá un rato y probá de nuevo.';
  end if;
  select array_agg(distinct c.id) into v_ids
    from public.comercios c
   where c.id = any (coalesce(p_comercios, '{}')) and c.estado_aprobacion = 'activo' and c.owner_id is not null;
  if coalesce(cardinality(v_ids), 0) = 0 then raise exception 'No hay tiendas activas a quién preguntar'; end if;
  if cardinality(v_ids) > 15 then v_ids := v_ids[1:15]; end if;
  insert into public.preguntas_tienda (cliente_id, cliente_nombre, colonia_id, texto, comercios)
  values (auth.uid(), nullif(left(trim(coalesce(p_nombre, '')), 40), ''), p_colonia, trim(p_texto), v_ids)
  returning id into v_id;
  return v_id;
end $$;

-- La tienda responde. Si tiene y da precio, puede agregarlo a su catálogo en el mismo paso.
create or replace function public.responder_pregunta(p_pregunta uuid, p_comercio uuid, p_tiene boolean,
  p_precio numeric default null, p_nota text default null, p_agregar_nombre text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_preg public.preguntas_tienda;
  v_prod uuid;
begin
  if not public.es_dueno_comercio(p_comercio) then raise exception 'Solo el dueño del negocio puede responder'; end if;
  select * into v_preg from public.preguntas_tienda where id = p_pregunta;
  if not found or not (p_comercio = any (v_preg.comercios)) then raise exception 'Esta pregunta no es para tu negocio'; end if;
  if v_preg.expira_at < now() then raise exception 'La pregunta ya venció'; end if;
  if p_precio is not null and (p_precio < 0 or p_precio > 9999) then raise exception 'Precio no válido'; end if;
  if p_tiene and p_precio is not null and char_length(trim(coalesce(p_agregar_nombre, ''))) >= 2 then
    insert into public.productos_servicios (comercio_id, nombre, precio, tipo, orden)
    values (p_comercio, left(trim(p_agregar_nombre), 100), round(p_precio, 2), 'producto', 999)
    returning id into v_prod;
  end if;
  insert into public.respuestas_pregunta (pregunta_id, comercio_id, tiene, precio, nota, producto_id)
  values (p_pregunta, p_comercio, p_tiene, case when p_tiene then round(p_precio, 2) end, nullif(left(trim(coalesce(p_nota, '')), 120), ''), v_prod)
  on conflict (pregunta_id, comercio_id) do update
    set tiene = excluded.tiene, precio = excluded.precio, nota = excluded.nota,
        producto_id = coalesce(excluded.producto_id, public.respuestas_pregunta.producto_id), created_at = now();
  return jsonb_build_object('producto_id', v_prod);
end $$;

-- ---------- "Lo más pedido" ----------
-- Productos más pedidos en la Red en una franja de ±2 horas (hora de El Salvador), últimos 60 días.
create or replace function public.mas_pedidos(p_hora int)
returns table (producto_id uuid, veces bigint)
language sql stable security definer set search_path = public as $$
  select i.producto_id, count(distinct p.id) as veces
    from public.pedido_items i
    join public.pedidos p on p.id = i.pedido_id
   where i.producto_id is not null
     and p.estado <> 'cancelado'
     and p.created_at > now() - interval '60 days'
     and least(abs(extract(hour from p.created_at at time zone 'America/El_Salvador')::int - p_hora),
               24 - abs(extract(hour from p.created_at at time zone 'America/El_Salvador')::int - p_hora)) <= 2
   group by i.producto_id
   order by veces desc
   limit 300
$$;

-- Lo que este vecino pide seguido (últimos 120 días)
create or replace function public.mis_frecuentes()
returns table (producto_id uuid, veces bigint, ultima timestamptz)
language sql stable security definer set search_path = public as $$
  select i.producto_id, count(distinct p.id), max(p.created_at)
    from public.pedido_items i
    join public.pedidos p on p.id = i.pedido_id
   where p.cliente_id = auth.uid() and i.producto_id is not null
     and p.estado <> 'cancelado' and p.created_at > now() - interval '120 days'
   group by i.producto_id
   order by 2 desc, 3 desc
   limit 100
$$;

-- ---------- RLS ----------
alter table public.listas_compra enable row level security;
alter table public.preguntas_tienda enable row level security;
alter table public.respuestas_pregunta enable row level security;

drop policy if exists listas_leer on public.listas_compra;
drop policy if exists listas_crear on public.listas_compra;
drop policy if exists listas_editar on public.listas_compra;
drop policy if exists listas_borrar on public.listas_compra;
create policy listas_leer on public.listas_compra for select using (owner_id = auth.uid());
create policy listas_crear on public.listas_compra for insert with check (owner_id = auth.uid());
create policy listas_editar on public.listas_compra for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy listas_borrar on public.listas_compra for delete using (owner_id = auth.uid());

-- Preguntas: las ve quien pregunta, las tiendas a las que se preguntó y el admin. Se crean solo por RPC.
drop policy if exists preguntas_leer on public.preguntas_tienda;
drop policy if exists preguntas_borrar on public.preguntas_tienda;
create policy preguntas_leer on public.preguntas_tienda for select
  using (cliente_id = auth.uid() or public.pregunta_es_para_mi(comercios) or public.es_admin());
create policy preguntas_borrar on public.preguntas_tienda for delete using (cliente_id = auth.uid() or public.es_admin());

-- Respuestas: las ve quien preguntó, la tienda que respondió y el admin. Se crean solo por RPC.
drop policy if exists respuestas_leer on public.respuestas_pregunta;
create policy respuestas_leer on public.respuestas_pregunta for select using (
  public.es_dueno_comercio(comercio_id) or public.es_admin()
  or exists (select 1 from public.preguntas_tienda pt where pt.id = pregunta_id and pt.cliente_id = auth.uid())
);

revoke all on public.listas_compra, public.preguntas_tienda, public.respuestas_pregunta from anon;
grant select, insert, update, delete on public.listas_compra to authenticated;
grant select, delete on public.preguntas_tienda to authenticated;
grant select on public.respuestas_pregunta to authenticated;

-- ---------- Permisos de RPC ----------
do $$
declare f text;
begin
  foreach f in array array[
    'public.preguntar_tiendas(text, uuid[], text, text)',
    'public.responder_pregunta(uuid, uuid, boolean, numeric, text, text)',
    'public.mas_pedidos(int)',
    'public.mis_frecuentes()',
    'public.pregunta_es_para_mi(uuid[])'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------- Realtime ----------
do $$
declare t text;
begin
  foreach t in array array['listas_compra','preguntas_tienda','respuestas_pregunta'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
-- ============================ FIN 9e =========================================

-- =============================================================================
-- 9f. CANCELAR, REGRESAR Y CAMBIAR PEDIDOS  (migración 006, re-ejecutable)
--   · El vecino cancela solo mientras el pedido está "recibido"; después pide al negocio
--     que lo cancele o que le deje cambiarlo (solicitud_cliente), con su motivo.
--   · El vecino cambia los productos de su pedido mientras está "recibido"
--     (stock, envío gratis y fiado se recalculan en el servidor).
--   · El negocio regresa un pedido un paso (listo → preparando → recibido) para
--     corregir algo, y responde las solicitudes del vecino.
-- =============================================================================

-- El vecino pide cancelar o cambiar un pedido que el negocio ya empezó
create or replace function public.solicitar_cambio_pedido(p_pedido uuid, p_tipo text, p_motivo text)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  if p_tipo not in ('cancelar','cambiar') then raise exception 'Solicitud no válida'; end if;
  if char_length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Contale al negocio qué necesitás'; end if;
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or v_p.cliente_id <> auth.uid() then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado = 'recibido' then raise exception 'Tu pedido todavía no empezó: podés cambiarlo o cancelarlo vos mismo'; end if;
  if v_p.estado not in ('preparando','listo') then raise exception 'Tu pedido ya va en camino o está cerrado'; end if;
  update pedidos set solicitud_cliente = p_tipo, solicitud_motivo = left(trim(p_motivo), 200),
         solicitud_at = now(), solicitud_respuesta = null
   where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- El negocio regresa el pedido un paso para corregir algo
create or replace function public.revertir_estado_pedido(p_pedido uuid, p_motivo text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p public.pedidos;
  v_nuevo text;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.es_dueno_comercio(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede regresar el pedido'; end if;
  v_nuevo := case v_p.estado when 'preparando' then 'recibido' when 'listo' then 'preparando' end;
  if v_nuevo is null then raise exception 'Este pedido ya no se puede regresar (ya salió o está cerrado)'; end if;
  update pedidos set estado = v_nuevo,
         preparando_at = case when v_nuevo = 'recibido' then null else preparando_at end,
         listo_at = null,
         ultimo_cambio = left('El negocio lo regresó a "' || case v_nuevo when 'recibido' then 'Recibido' else 'En preparación' end || '"'
                         || coalesce(': ' || nullif(trim(p_motivo), ''), ''), 300),
         modificado_at = now()
   where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- El negocio responde la solicitud del vecino
create or replace function public.responder_solicitud_pedido(p_pedido uuid, p_aceptar boolean, p_respuesta text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.es_dueno_comercio(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede responder'; end if;
  if v_p.solicitud_cliente is null then raise exception 'Este pedido no tiene solicitudes pendientes'; end if;
  if not p_aceptar then
    update pedidos set solicitud_cliente = null,
           solicitud_respuesta = left(coalesce(nullif(trim(p_respuesta), ''), 'El negocio no pudo aceptarlo'), 200)
     where id = v_p.id returning * into v_p;
    return v_p;
  end if;
  if v_p.solicitud_cliente = 'cancelar' then
    perform public.actualizar_estado_pedido(v_p.id, 'cancelado', 'Cancelado a pedido del cliente: ' || coalesce(v_p.solicitud_motivo, ''));
    update pedidos set cancelado_por = 'cliente', solicitud_cliente = null where id = v_p.id returning * into v_p;
  else
    if v_p.estado not in ('preparando','listo') then raise exception 'El pedido ya no se puede cambiar'; end if;
    update pedidos set estado = 'recibido', preparando_at = null, listo_at = null, solicitud_cliente = null,
           solicitud_respuesta = left(coalesce(nullif(trim(p_respuesta), ''), 'Listo, ya podés cambiar tu pedido'), 200),
           ultimo_cambio = 'El negocio aceptó que el cliente cambie el pedido', modificado_at = now()
     where id = v_p.id returning * into v_p;
  end if;
  return v_p;
end $$;

-- El vecino cambia los productos de su pedido mientras está "recibido"
create or replace function public.modificar_pedido(p_pedido uuid, p_items jsonb)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p        public.pedidos;
  v_com      public.comercios;
  v_item     jsonb;
  v_prod     public.productos_servicios;
  v_cant     int;
  v_subtotal numeric := 0;
  v_combo    boolean := false;
  v_lineas   jsonb := '[]'::jsonb;
  v_gratis   boolean := false;
  v_costo    numeric := 0;
  v_subsidio numeric := 0;
  v_total    numeric;
  v_cuenta   public.cuentas_fiado;
  v_delta    numeric;
  v_detalle  text;
  v_paga     numeric;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or v_p.cliente_id <> auth.uid() then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado <> 'recibido' then
    raise exception 'El negocio ya empezó tu pedido. Pedile un cambio desde "Pedir un cambio o cancelar".';
  end if;
  if v_p.veces_modificado >= 5 then raise exception 'Ya cambiaste este pedido 5 veces. Si necesitás otra cosa, cancelalo y hacé uno nuevo.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no puede quedar vacío. Si ya no lo querés, cancelalo.';
  end if;
  if jsonb_array_length(p_items) > 40 then raise exception 'Demasiados productos'; end if;
  select * into v_com from comercios where id = v_p.comercio_id;

  -- Devuelve el stock del pedido anterior
  update productos_servicios ps set stock = ps.stock + i.cantidad
    from pedido_items i
   where i.pedido_id = v_p.id and i.producto_id = ps.id and ps.stock is not null;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_cant := (v_item ->> 'cantidad')::int;
    if v_cant is null or v_cant < 1 or v_cant > 99 then raise exception 'Cantidad inválida'; end if;
    select * into v_prod from productos_servicios
     where id = (v_item ->> 'producto_id')::uuid and comercio_id = v_com.id for update;
    if not found or not v_prod.activo or v_prod.tipo <> 'producto' then raise exception 'Un producto ya no está disponible'; end if;
    if v_prod.stock is not null then
      if v_prod.stock < v_cant then raise exception 'Solo quedan % de "%"', v_prod.stock, v_prod.nombre; end if;
      update productos_servicios set stock = stock - v_cant where id = v_prod.id;
    end if;
    v_subtotal := v_subtotal + v_prod.precio * v_cant;
    if v_prod.incluye_envio_gratis then v_combo := true; end if;
    v_lineas := v_lineas || jsonb_build_object('producto_id', v_prod.id, 'nombre', v_prod.nombre, 'precio', v_prod.precio, 'cantidad', v_cant);
  end loop;

  -- Envío gratis: mismas reglas que al crear el pedido
  if v_p.tipo_entrega = 'domicilio' then
    v_gratis := (v_com.envio_gratis_siempre
                 or (v_com.envio_gratis_minimo is not null and v_subtotal >= v_com.envio_gratis_minimo)
                 or v_combo)
                and (not v_com.envio_gratis_solo_local or v_p.anillo = 'local');
    if v_gratis then v_costo := 0; v_subsidio := v_p.tarifa_envio_base; else v_costo := v_p.tarifa_envio_base; v_subsidio := 0; end if;
  end if;
  v_total := v_subtotal + v_costo;
  select string_agg((l ->> 'cantidad') || '× ' || (l ->> 'nombre'), ', ') into v_detalle from jsonb_array_elements(v_lineas) l;

  -- Fiado: ajusta la libreta por la diferencia
  v_delta := v_total - v_p.total;
  if v_p.metodo_pago = 'fiado' and v_delta <> 0 then
    select * into v_cuenta from cuentas_fiado where comercio_id = v_com.id and cliente_id = v_p.cliente_id for update;
    if not found then raise exception 'No se encontró tu cuenta de fiado'; end if;
    if v_delta > 0 and v_delta > v_cuenta.limite_credito - v_cuenta.saldo_actual then
      raise exception 'Con el cambio te pasás de tu crédito disponible ($%). Quitá algo o cancelá y pagá con otro método.',
        to_char(greatest(v_cuenta.limite_credito - v_cuenta.saldo_actual, 0), 'FM999990.00');
    end if;
    update cuentas_fiado set saldo_actual = greatest(saldo_actual + v_delta, 0) where id = v_cuenta.id returning * into v_cuenta;
    insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
    values (v_cuenta.id, v_p.id, case when v_delta > 0 then 'cargo_pedido' else 'anulacion' end, abs(v_delta),
            'Pedido #' || v_p.codigo_retiro || ' cambiado: ' || v_detalle, v_cuenta.saldo_actual, auth.uid());
  end if;

  delete from pedido_items where pedido_id = v_p.id;
  insert into pedido_items (pedido_id, producto_id, nombre, precio_unitario, cantidad, subtotal)
  select v_p.id, (l ->> 'producto_id')::uuid, l ->> 'nombre', (l ->> 'precio')::numeric,
         (l ->> 'cantidad')::int, (l ->> 'precio')::numeric * (l ->> 'cantidad')::int
    from jsonb_array_elements(v_lineas) l;

  v_paga := case when v_p.metodo_pago = 'efectivo' and v_p.paga_con >= v_total then v_p.paga_con end;
  update pedidos set
    subtotal = v_subtotal, total = v_total, costo_envio_cliente = v_costo, subsidio_envio_comercio = v_subsidio,
    paga_con = v_paga, vuelto = case when v_paga is not null then v_paga - v_total end,
    pago_verificado = case when metodo_pago = 'transferencia' and v_total <> v_p.total then false else pago_verificado end,
    veces_modificado = veces_modificado + 1, modificado_at = now(), solicitud_cliente = null,
    ultimo_cambio = left('El cliente cambió el pedido: ' || v_detalle ||
                    case when v_p.metodo_pago = 'transferencia' and v_total > v_p.total
                         then ' (el total subió $' || to_char(v_total - v_p.total, 'FM990.00') || ': cobrale la diferencia)' else '' end, 300)
  where id = v_p.id returning * into v_p;
  return v_p;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.solicitar_cambio_pedido(uuid, text, text)',
    'public.revertir_estado_pedido(uuid, text)',
    'public.responder_solicitud_pedido(uuid, boolean, text)',
    'public.modificar_pedido(uuid, jsonb)'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
-- ============================ FIN 9f =========================================

-- =============================================================================
-- 9g. LA TIENDA EDITA EL PEDIDO Y TRASPASO A OTRAS TIENDAS  (migración 007, re-ejecutable)
--   · comercio_editar_pedido: la tienda quita productos o baja cantidades (nunca sube
--     el total sin permiso del vecino). Stock, fiado y vuelto se recalculan.
--   · Traspaso: cuando una tienda cancela, puede ofrecer el pedido a tiendas cercanas.
--     Las que lo pueden hacer dan su precio; el vecino elige una y se crea el pedido
--     nuevo en esa tienda (suena en su mostrador). Antes de aceptar, la tienda candidata
--     solo ve los productos y la colonia, no la dirección ni el teléfono.
-- =============================================================================

alter table public.pedidos add column if not exists buscando_otra_tienda boolean not null default false;
alter table public.pedidos add column if not exists traspasado_a uuid references public.pedidos(id) on delete set null;
alter table public.pedidos add column if not exists traspasado_de uuid references public.pedidos(id) on delete set null;

-- La tienda quita productos o baja cantidades. p_items: [{ "id": <pedido_items.id>, "cantidad": n }] (0 = quitar)
create or replace function public.comercio_editar_pedido(p_pedido uuid, p_items jsonb, p_motivo text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p        public.pedidos;
  v_it       public.pedido_items;
  v_nueva    int;
  v_quitado  text := '';
  v_subtotal numeric;
  v_total    numeric;
  v_delta    numeric;
  v_cuenta   public.cuentas_fiado;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.es_dueno_comercio(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede editar el pedido'; end if;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Este pedido ya salió o está cerrado'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Cambios no válidos'; end if;

  for v_it in select * from pedido_items where pedido_id = v_p.id for update loop
    select (x ->> 'cantidad')::int into v_nueva from jsonb_array_elements(p_items) x where (x ->> 'id')::uuid = v_it.id;
    if v_nueva is null or v_nueva = v_it.cantidad then continue; end if;
    if v_nueva < 0 or v_nueva > v_it.cantidad then raise exception 'Solo podés quitar productos o bajar cantidades. Para agregar, que el vecino cambie su pedido.'; end if;
    -- Devuelve al inventario lo que se quita
    if v_it.producto_id is not null then
      update productos_servicios set stock = stock + (v_it.cantidad - v_nueva) where id = v_it.producto_id and stock is not null;
    end if;
    v_quitado := v_quitado || case when v_quitado = '' then '' else ', ' end ||
                 case when v_nueva = 0 then 'sin ' || v_it.nombre else v_nueva || '× ' || v_it.nombre || ' (eran ' || v_it.cantidad || ')' end;
    if v_nueva = 0 then delete from pedido_items where id = v_it.id;
    else update pedido_items set cantidad = v_nueva, subtotal = precio_unitario * v_nueva where id = v_it.id; end if;
  end loop;

  if v_quitado = '' then raise exception 'No cambiaste nada'; end if;
  if not exists (select 1 from pedido_items where pedido_id = v_p.id) then
    raise exception 'Si no queda ningún producto, mejor cancelá el pedido';
  end if;

  select coalesce(sum(subtotal), 0) into v_subtotal from pedido_items where pedido_id = v_p.id;
  v_total := v_subtotal + v_p.costo_envio_cliente;   -- el envío nunca sube
  v_delta := v_total - v_p.total;                     -- siempre <= 0

  if v_p.metodo_pago = 'fiado' and v_delta < 0 then
    select * into v_cuenta from cuentas_fiado where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id for update;
    if found then
      update cuentas_fiado set saldo_actual = greatest(saldo_actual + v_delta, 0) where id = v_cuenta.id returning * into v_cuenta;
      insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
      values (v_cuenta.id, v_p.id, 'anulacion', abs(v_delta), 'Pedido #' || v_p.codigo_retiro || ': el negocio quitó ' || v_quitado, v_cuenta.saldo_actual, auth.uid());
    end if;
  end if;

  update pedidos set subtotal = v_subtotal, total = v_total,
         vuelto = case when metodo_pago = 'efectivo' and paga_con is not null then paga_con - v_total else vuelto end,
         modificado_at = now(),
         ultimo_cambio = left('El negocio cambió tu pedido: ' || v_quitado || coalesce(' — ' || nullif(trim(p_motivo), ''), '') ||
                         case when metodo_pago = 'transferencia' and v_delta < 0 then ' (te devuelve $' || to_char(-v_delta, 'FM990.00') || ')' else '' end, 300)
   where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- ---------- Traspaso a otras tiendas ----------
create table if not exists public.ofertas_traspaso (
  id            uuid primary key default gen_random_uuid(),
  pedido_id     uuid not null references public.pedidos(id) on delete cascade,
  comercio_id   uuid not null references public.comercios(id) on delete cascade,
  estado        text not null default 'pendiente' check (estado in ('pendiente','acepta','rechaza','elegida','cerrada')),
  total         numeric(10,2) check (total is null or (total > 0 and total <= 9999)),
  nota          text check (char_length(nota) <= 120),
  created_at    timestamptz not null default now(),
  respondida_at timestamptz,
  expira_at     timestamptz not null default now() + interval '30 minutes',
  unique (pedido_id, comercio_id)
);
create index if not exists ofertas_traspaso_comercio_idx on public.ofertas_traspaso (comercio_id, created_at desc);

-- La tienda que canceló ofrece el pedido a las tiendas cercanas (hasta 8). Devuelve a cuántas.
create or replace function public.ofrecer_pedido_a_otras(p_pedido uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_p public.pedidos;
  v_n int;
  v_vecinas text[];
  v_grupo text;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.es_dueno_comercio(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo la tienda del pedido puede ofrecerlo'; end if;
  select coalesce(vecinas, '{}'), grupo into v_vecinas, v_grupo from colonias where id = v_p.colonia_id;
  if v_p.estado <> 'cancelado' then raise exception 'Primero cancelá el pedido'; end if;
  if v_p.traspasado_a is not null then raise exception 'Este pedido ya pasó a otra tienda'; end if;

  insert into ofertas_traspaso (pedido_id, comercio_id)
  select v_p.id, c.id
    from comercios c
   where c.id <> v_p.comercio_id and c.estado_aprobacion = 'activo' and c.owner_id is not null
     and c.categoria = 'comida' and c.estado_tienda <> 'cerrado'
     and (c.colonia_id = v_p.colonia_id
          or (select grupo from colonias where id = c.colonia_id) = v_grupo
          or c.colonia_id = any (v_vecinas))
     and (v_p.tipo_entrega = 'retiro' or c.acepta_domicilio)
   order by case anillo_entre(v_p.colonia_id, c.colonia_id) when 'local' then 0 when 'etapa' then 1 else 2 end,
            (c.subcategoria = (select subcategoria from comercios where id = v_p.comercio_id)) desc
   limit 8
  on conflict (pedido_id, comercio_id) do nothing;
  get diagnostics v_n = row_count;
  update pedidos set buscando_otra_tienda = v_n > 0 where id = v_p.id;
  return v_n;
end $$;

-- Lo que ve la tienda candidata: productos, colonia y tipo de entrega (sin dirección ni teléfono)
create or replace function public.traspasos_para_mi(p_comercio uuid)
returns table (oferta_id uuid, estado text, total numeric, nota text, created_at timestamptz, expira_at timestamptz,
               colonia_id text, tipo_entrega text, items jsonb, subtotal_original numeric)
language sql stable security definer set search_path = public as $$
  select o.id, o.estado, o.total, o.nota, o.created_at, o.expira_at, p.colonia_id, p.tipo_entrega,
         coalesce((select jsonb_agg(jsonb_build_object('nombre', i.nombre, 'cantidad', i.cantidad)) from pedido_items i where i.pedido_id = p.id), '[]'::jsonb),
         p.subtotal
    from ofertas_traspaso o join pedidos p on p.id = o.pedido_id
   where o.comercio_id = p_comercio and public.es_dueno_comercio(p_comercio)
     and o.estado in ('pendiente','acepta') and o.expira_at > now() and p.traspasado_a is null
   order by o.created_at desc
$$;

-- La tienda candidata responde: "lo puedo hacer por $X" o "no puedo"
create or replace function public.responder_traspaso(p_oferta uuid, p_acepta boolean, p_total numeric default null, p_nota text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.ofertas_traspaso;
begin
  select * into v_o from ofertas_traspaso where id = p_oferta for update;
  if not found or not public.es_dueno_comercio(v_o.comercio_id) then raise exception 'Oferta no encontrada'; end if;
  if v_o.estado not in ('pendiente','acepta') or v_o.expira_at < now() then raise exception 'Este pedido ya no está disponible'; end if;
  if p_acepta and (p_total is null or p_total <= 0 or p_total > 9999) then raise exception 'Escribí cuánto le cobrarías'; end if;
  update ofertas_traspaso set estado = case when p_acepta then 'acepta' else 'rechaza' end,
         total = case when p_acepta then round(p_total, 2) end,
         nota = nullif(left(trim(coalesce(p_nota, '')), 120), ''), respondida_at = now()
   where id = v_o.id;
end $$;

-- El vecino elige una tienda: se crea el pedido nuevo allí (pago en efectivo al recibir)
create or replace function public.elegir_traspaso(p_oferta uuid) returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_o      public.ofertas_traspaso;
  v_p      public.pedidos;
  v_com    public.comercios;
  v_anillo text;
  v_tarifa numeric := 0;
  v_quien  text;
  v_eta    int;
  v_codigo text;
  v_factor numeric;
  v_nuevo  public.pedidos;
begin
  select * into v_o from ofertas_traspaso where id = p_oferta for update;
  if not found then raise exception 'Oferta no encontrada'; end if;
  select * into v_p from pedidos where id = v_o.pedido_id for update;
  if v_p.cliente_id <> auth.uid() then raise exception 'Oferta no encontrada'; end if;
  if v_p.traspasado_a is not null then raise exception 'Ya elegiste otra tienda para este pedido'; end if;
  if v_o.estado <> 'acepta' or v_o.expira_at < now() then raise exception 'Esa tienda ya no lo puede tomar. Elegí otra.'; end if;
  select * into v_com from comercios where id = v_o.comercio_id;
  if v_com.estado_aprobacion <> 'activo' then raise exception 'Esa tienda ya no está disponible'; end if;

  v_anillo := anillo_entre(v_p.colonia_id, v_com.colonia_id);
  if v_p.tipo_entrega = 'domicilio' then
    v_tarifa := tarifa_envio(v_anillo);
    v_quien := case when v_com.tiene_reparto_propio then 'comercio_propio' else 'repartidor_red' end;
  else v_quien := 'cliente_retira'; end if;
  v_eta := v_com.tiempo_base_min + ceil(v_com.pedidos_activos * v_com.min_por_pedido)::int
           + case v_com.nivel_fila when 'fila' then 10 when 'lleno' then 20 else 0 end;
  select string_agg(substr('ACDEFGHJKMNPQRTUVWXY34679', 1 + floor(random() * 25)::int, 1), '') into v_codigo from generate_series(1, 4);

  insert into pedidos (comercio_id, cliente_id, cliente_nombre, cliente_telefono, colonia_id, pasaje, casa, referencia, lat, lng,
    tipo_entrega, momento, codigo_retiro, anillo, tarifa_envio_base, costo_envio_cliente, subsidio_envio_comercio, quien_reparte,
    subtotal, total, metodo_pago, envio_liquidable_comercio, eta_minutos, eta_listo_at, eta_entrega_at, nota, traspasado_de)
  values (v_com.id, v_p.cliente_id, v_p.cliente_nombre, v_p.cliente_telefono, v_p.colonia_id, v_p.pasaje, v_p.casa, v_p.referencia, v_p.lat, v_p.lng,
    v_p.tipo_entrega, 'asap', v_codigo, v_anillo, v_tarifa, v_tarifa, 0, v_quien,
    v_o.total, v_o.total + v_tarifa, 'efectivo', 0,
    v_eta + case when v_p.tipo_entrega = 'domicilio' then minutos_reparto(v_anillo) else 0 end,
    now() + make_interval(mins => v_eta),
    now() + make_interval(mins => v_eta + case when v_p.tipo_entrega = 'domicilio' then minutos_reparto(v_anillo) else 0 end),
    left('Pedido traspasado: otra tienda no lo pudo atender. Se paga en efectivo al recibir.' ||
         case when v_p.metodo_pago = 'transferencia' then ' (La transferencia anterior la devuelve la otra tienda.)' else '' end ||
         coalesce(' Nota del cliente: ' || v_p.nota, '') || coalesce(' Tu nota: ' || v_o.nota, ''), 500),
    v_p.id)
  returning * into v_nuevo;

  -- Mismos productos; los precios se ajustan al total que dio la tienda
  v_factor := case when v_p.subtotal > 0 then v_o.total / v_p.subtotal else 1 end;
  insert into pedido_items (pedido_id, producto_id, nombre, precio_unitario, cantidad, subtotal)
  select v_nuevo.id, null, i.nombre, round(i.precio_unitario * v_factor, 2), i.cantidad, round(i.precio_unitario * v_factor, 2) * i.cantidad
    from pedido_items i where i.pedido_id = v_p.id;

  update ofertas_traspaso set estado = case when id = v_o.id then 'elegida' else 'cerrada' end where pedido_id = v_p.id;
  update pedidos set traspasado_a = v_nuevo.id, buscando_otra_tienda = false where id = v_p.id;
  return v_nuevo;
end $$;

alter table public.ofertas_traspaso enable row level security;
drop policy if exists traspaso_leer on public.ofertas_traspaso;
create policy traspaso_leer on public.ofertas_traspaso for select using (
  public.es_dueno_comercio(comercio_id) or public.es_admin()
  or exists (select 1 from public.pedidos p where p.id = pedido_id and p.cliente_id = auth.uid())
);
revoke all on public.ofertas_traspaso from anon;
grant select on public.ofertas_traspaso to authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.comercio_editar_pedido(uuid, jsonb, text)',
    'public.ofrecer_pedido_a_otras(uuid)',
    'public.traspasos_para_mi(uuid)',
    'public.responder_traspaso(uuid, boolean, numeric, text)',
    'public.elegir_traspaso(uuid)'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ofertas_traspaso') then
    alter publication supabase_realtime add table public.ofertas_traspaso;
  end if;
end $$;
-- ============================ FIN 9g =========================================

-- =============================================================================
-- 9h. TAXONOMÍA OFICIAL, AGENDA DE OFICIOS Y DATOS DEMO  (migración 008, re-ejecutable)
--   · 15 categorías y 71 subcategorías (San Marcos, San Salvador Sur). comercios.subcategoria
--     guarda la subcategoría principal (slug); comercio_subcategorias permite varias.
--   · Oficios por obra (flujo cotizacion_servicio): días laborales, tarifa de referencia,
--     teléfono y agenda de días ocupados. La nota privada nunca se expone al público.
--   · es_demo en las tablas operativas + limpiar_datos_demo() (solo admin).
-- =============================================================================

do $$ begin
  if not exists (select 1 from pg_type where typname = 'flujo_tipo' and typnamespace = 'public'::regnamespace) then
    create type public.flujo_tipo as enum ('carrito_productos','agenda_citas','cotizacion_servicio','encargo');
  end if;
end $$;

create table if not exists public.categorias (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  nombre      text not null,
  icono       text not null default 'store',
  pestana_app text not null check (pestana_app in ('comida_diario','barrio_servicios','venta_garaje','rutas_hoy')),
  orden       int not null default 0,
  activa      boolean not null default true
);

create table if not exists public.subcategorias (
  id           uuid primary key default gen_random_uuid(),
  categoria_id uuid not null references public.categorias(id) on delete cascade,
  slug         text not null unique,
  nombre       text not null,
  icono        text not null default 'store',
  flujo        public.flujo_tipo not null default 'carrito_productos',
  modalidades  text[] not null default '{}',
  cobro        text not null default 'precio_fijo' check (cobro in ('precio_fijo','cotizacion','mixto')),
  orden        int not null default 0,
  activa       boolean not null default true
);

insert into public.categorias (slug, nombre, icono, pestana_app, orden) values
  ('alimentos', 'Comida y panadería', 'utensils', 'comida_diario', 1),
  ('tienda', 'Tienda y abarrotes del hogar', 'store', 'comida_diario', 2),
  ('libreria', 'Librería, impresiones y trámites', 'printer', 'barrio_servicios', 3),
  ('ropa', 'Ropa, calzado y accesorios', 'shirt', 'barrio_servicios', 4),
  ('oficios', 'Oficios y reparaciones del hogar', 'hammer', 'barrio_servicios', 5),
  ('domesticos', 'Limpieza y servicios domésticos', 'brush', 'barrio_servicios', 6),
  ('costura', 'Costura y confección', 'scissors', 'barrio_servicios', 7),
  ('educacion', 'Tutorías y clases', 'graduation-cap', 'barrio_servicios', 8),
  ('belleza', 'Belleza y cuidado personal', 'sparkles', 'barrio_servicios', 9),
  ('vehiculos', 'Carwash y limpieza vehicular', 'car', 'barrio_servicios', 10),
  ('mascotas', 'Mascotas', 'paw-print', 'barrio_servicios', 11),
  ('eventos', 'Fiestas y eventos', 'party-popper', 'barrio_servicios', 12),
  ('fletes', 'Fletes y mandados', 'truck', 'barrio_servicios', 13),
  ('ambulantes', 'Vendedores y servicios que pasan', 'megaphone', 'rutas_hoy', 14),
  ('circular', 'Ventas de garaje y artículos usados', 'tag', 'venta_garaje', 15)
on conflict (slug) do update set nombre = excluded.nombre, icono = excluded.icono, pestana_app = excluded.pestana_app, orden = excluded.orden, activa = true;

insert into public.subcategorias (categoria_id, slug, nombre, icono, flujo, modalidades, cobro, orden)
select c.id, v.slug, v.nombre, v.icono, v.flujo::public.flujo_tipo, v.modalidades, v.cobro, v.orden
  from (values
  ('alimentos', 'tortilleria-molino', 'Tortillería y molino de nixtamal', 'wheat', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('alimentos', 'pupuseria', 'Pupusería', 'flame', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('alimentos', 'comida-casera', 'Comida casera y almuerzos', 'chef-hat', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'mixto', 3),
  ('alimentos', 'antojitos', 'Antojitos típicos', 'sandwich', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 4),
  ('alimentos', 'tamales', 'Tamales por encargo', 'package', 'encargo', array['por_encargo','retiro_local','a_domicilio']::text[], 'precio_fijo', 5),
  ('alimentos', 'pan-de-la-tarde', 'Pan francés y pan dulce', 'croissant', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 6),
  ('alimentos', 'reposteria', 'Pasteles y repostería', 'cake', 'encargo', array['por_encargo','retiro_local','a_domicilio']::text[], 'cotizacion', 7),
  ('alimentos', 'refrescos-hielo', 'Frescos, minutas, charamuscas y hielo', 'cup-soda', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 8),
  ('tienda', 'tienda', 'Tienda', 'shopping-basket', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('tienda', 'frutas-verduras', 'Frutas y verduras', 'apple', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('tienda', 'pollo-huevos-carnes', 'Pollo, huevos y embutidos caseros', 'egg', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 3),
  ('tienda', 'agua-purificada', 'Agua purificada', 'droplets', 'carrito_productos', array['a_domicilio','retiro_local']::text[], 'precio_fijo', 4),
  ('tienda', 'gas-propano', 'Cilindros de gas', 'flame-kindling', 'carrito_productos', array['a_domicilio']::text[], 'precio_fijo', 5),
  ('tienda', 'limpieza-granel', 'Productos de limpieza a granel', 'spray-can', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 6),
  ('tienda', 'recargas-pagos', 'Recargas y pago de servicios', 'smartphone', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 7),
  ('libreria', 'libreria-escolar', 'Librería escolar', 'book-open', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('libreria', 'impresiones', 'Impresiones y fotocopias', 'printer', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 2),
  ('libreria', 'tramites-digitales', 'Trámites digitales', 'file-text', 'encargo', array['retiro_local','por_encargo']::text[], 'precio_fijo', 3),
  ('libreria', 'diseno-eventos', 'Diseño e impresión para eventos', 'palette', 'encargo', array['por_encargo','retiro_local']::text[], 'cotizacion', 4),
  ('ropa', 'ropa-americana', 'Ropa americana (paca seleccionada)', 'shirt', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('ropa', 'ropa-nueva-catalogo', 'Ropa nueva y por catálogo', 'tags', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 2),
  ('ropa', 'uniformes', 'Uniformes escolares', 'graduation-cap', 'encargo', array['por_encargo','retiro_local']::text[], 'precio_fijo', 3),
  ('ropa', 'calzado', 'Calzado', 'footprints', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 4),
  ('ropa', 'accesorios', 'Accesorios y bisutería', 'gem', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 5),
  ('ropa', 'cosmeticos', 'Cosméticos y perfumes', 'sparkles', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 6),
  ('oficios', 'albanileria', 'Albañilería', 'brick-wall', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 1),
  ('oficios', 'fontaneria', 'Fontanería', 'wrench', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 2),
  ('oficios', 'electricidad', 'Electricista residencial', 'plug-zap', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 3),
  ('oficios', 'pintura', 'Pintura de casas', 'paint-roller', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 4),
  ('oficios', 'jardineria', 'Jardinería y chapoda', 'trees', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 5),
  ('oficios', 'reparacion-electrodomesticos', 'Reparación de electrodomésticos', 'tv', 'cotizacion_servicio', array['visita_tecnica','retiro_local']::text[], 'cotizacion', 6),
  ('oficios', 'reparacion-celulares', 'Reparación de celulares y computadoras', 'smartphone', 'cotizacion_servicio', array['retiro_local','visita_tecnica']::text[], 'cotizacion', 7),
  ('oficios', 'manitas', 'Instalaciones menores (todero)', 'drill', 'cotizacion_servicio', array['visita_tecnica']::text[], 'mixto', 8),
  ('domesticos', 'limpieza-casas', 'Limpieza de casas por día', 'brush', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 1),
  ('domesticos', 'lavado-planchado', 'Lavado y planchado de ropa', 'washing-machine', 'encargo', array['a_domicilio','por_encargo']::text[], 'precio_fijo', 2),
  ('domesticos', 'lavado-muebles', 'Lavado de muebles y colchones', 'sofa', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 3),
  ('domesticos', 'cuido-ninos', 'Cuido de niños', 'baby', 'agenda_citas', array['a_domicilio','cita_local']::text[], 'precio_fijo', 4),
  ('domesticos', 'cuido-adultos', 'Acompañamiento de adultos mayores', 'heart-handshake', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 5),
  ('costura', 'arreglos-ropa', 'Arreglos de ropa', 'scissors', 'encargo', array['por_encargo']::text[], 'precio_fijo', 1),
  ('costura', 'confeccion', 'Confección a la medida', 'ruler', 'cotizacion_servicio', array['por_encargo','cita_local']::text[], 'cotizacion', 2),
  ('costura', 'bordado-sublimado', 'Bordado y sublimado', 'stamp', 'encargo', array['por_encargo']::text[], 'mixto', 3),
  ('educacion', 'refuerzo-escolar', 'Refuerzo escolar', 'pencil', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('educacion', 'clases-particulares', 'Clases particulares', 'book-open-check', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('educacion', 'clases-habilidades', 'Música, computación y manualidades', 'music', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 3),
  ('belleza', 'barberia', 'Barbería', 'scissors', 'agenda_citas', array['cita_local','retiro_local']::text[], 'precio_fijo', 1),
  ('belleza', 'salon-casero', 'Salón de belleza casero', 'wand-sparkles', 'agenda_citas', array['cita_local']::text[], 'mixto', 2),
  ('belleza', 'cortes-domicilio', 'Cortes a domicilio', 'house', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 3),
  ('belleza', 'unas', 'Uñas', 'hand', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 4),
  ('belleza', 'pestanas-cejas', 'Pestañas y cejas', 'eye', 'agenda_citas', array['cita_local']::text[], 'precio_fijo', 5),
  ('belleza', 'maquillaje-peinado', 'Maquillaje y peinado para eventos', 'brush', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 6),
  ('belleza', 'masajes', 'Masajes', 'hand-heart', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 7),
  ('vehiculos', 'carwash-local', 'Carwash de colonia', 'car', 'agenda_citas', array['retiro_local','cita_local']::text[], 'precio_fijo', 1),
  ('vehiculos', 'carwash-domicilio', 'Lavado y detallado a domicilio', 'spray-can', 'agenda_citas', array['a_domicilio']::text[], 'mixto', 2),
  ('mascotas', 'paseo-cuido', 'Paseo y cuido de mascotas', 'dog', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 1),
  ('mascotas', 'bano-corte', 'Baño y corte de mascotas', 'bath', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('mascotas', 'concentrado-accesorios', 'Concentrado y accesorios', 'bone', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 3),
  ('eventos', 'alquiler-mobiliario', 'Alquiler de sillas, mesas y toldos', 'armchair', 'cotizacion_servicio', array['a_domicilio']::text[], 'cotizacion', 1),
  ('eventos', 'pinatas', 'Piñatas y dulceros', 'gift', 'encargo', array['por_encargo','retiro_local']::text[], 'cotizacion', 2),
  ('eventos', 'decoracion', 'Decoración con globos', 'party-popper', 'cotizacion_servicio', array['visita_tecnica','por_encargo']::text[], 'cotizacion', 3),
  ('eventos', 'animacion-sonido', 'Sonido, inflables y animación', 'speaker', 'cotizacion_servicio', array['a_domicilio']::text[], 'cotizacion', 4),
  ('fletes', 'fletes-mudanzas', 'Fletes y mudanzas en pick-up', 'truck', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 1),
  ('fletes', 'mandaditos', 'Mandaditos en moto', 'bike', 'encargo', array['a_domicilio']::text[], 'precio_fijo', 2),
  ('fletes', 'transporte-escolar', 'Transporte escolar', 'bus', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 3),
  ('ambulantes', 'zapatero', 'Reparación de calzado', 'footprints', 'encargo', array['a_domicilio','por_encargo']::text[], 'precio_fijo', 1),
  ('ambulantes', 'afilador', 'Afilador', 'pocket-knife', 'encargo', array['a_domicilio']::text[], 'precio_fijo', 2),
  ('ambulantes', 'muebles-hamacas', 'Muebles y hamacas en pick-up', 'sofa', 'carrito_productos', array['a_domicilio']::text[], 'precio_fijo', 3),
  ('ambulantes', 'plantas-tierra', 'Plantas, tierra negra y abono', 'sprout', 'carrito_productos', array['a_domicilio']::text[], 'precio_fijo', 4),
  ('ambulantes', 'chatarra-reciclaje', 'Compra de chatarra y reciclaje', 'recycle', 'encargo', array['a_domicilio']::text[], 'cotizacion', 5),
  ('circular', 'venta-garaje', 'Ventas de garaje', 'tag', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 1),
  ('circular', 'articulos-usados', 'Artículos usados entre vecinos', 'package-open', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('circular', 'regalo-trueque', 'Regalo y trueque', 'repeat', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 3)
  ) as v(cat, slug, nombre, icono, flujo, modalidades, cobro, orden)
  join public.categorias c on c.slug = v.cat
on conflict (slug) do update set categoria_id = excluded.categoria_id, nombre = excluded.nombre, icono = excluded.icono,
  flujo = excluded.flujo, modalidades = excluded.modalidades, cobro = excluded.cobro, orden = excluded.orden, activa = true;

-- Por seguridad: no existe "encomiendas"; y "tienda de esquina" ahora es "Tienda"
update public.comercios set subcategoria = 'tienda' where subcategoria = 'tienda-esquina';
delete from public.subcategorias where slug in ('encomiendas','tienda-esquina');

-- Negocios existentes: subcategorías viejas → nuevas
alter table public.comercios drop constraint if exists comercios_subcategoria_check;
update public.comercios set subcategoria = case subcategoria
    when 'tortillas' then 'tortilleria-molino' when 'pan_tarde' then 'pan-de-la-tarde' when 'tienditas' then 'tienda'
    when 'pupuserias' then 'pupuseria' when 'comida_preparada' then 'comida-casera' when 'ropa' then 'ropa-nueva-catalogo'
    when 'costura' then 'arreglos-ropa' when 'pasteles' then 'reposteria' else subcategoria end
 where subcategoria in ('tortillas','pan_tarde','tienditas','pupuserias','comida_preparada','ropa','costura','pasteles');
update public.comercios set subcategoria = 'tienda' where subcategoria not in (select slug from public.subcategorias);
alter table public.comercios drop constraint if exists comercios_subcategoria_fk;
alter table public.comercios add constraint comercios_subcategoria_fk foreign key (subcategoria) references public.subcategorias(slug) on update cascade;

-- Un negocio puede tener varias subcategorías (ej. tienda + recargas + agua)
create table if not exists public.comercio_subcategorias (
  comercio_id     uuid not null references public.comercios(id) on delete cascade,
  subcategoria_id uuid not null references public.subcategorias(id) on delete cascade,
  es_principal    boolean not null default false,
  primary key (comercio_id, subcategoria_id)
);

-- La pestaña (comida/servicios) sale de la subcategoría principal; y la principal queda en la tabla puente
create or replace function public.sincronizar_subcategoria() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_pest text;
begin
  select c.pestana_app into v_pest from subcategorias sc join categorias c on c.id = sc.categoria_id where sc.slug = new.subcategoria;
  if v_pest is null then raise exception 'Tipo de negocio no válido'; end if;
  new.categoria := case when v_pest = 'comida_diario' then 'comida' else 'servicios' end;
  return new;
end $$;
drop trigger if exists comercios_subcategoria on public.comercios;
create trigger comercios_subcategoria before insert or update of subcategoria on public.comercios
for each row execute function public.sincronizar_subcategoria();

create or replace function public.subcategoria_principal() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sub uuid;
begin
  select id into v_sub from subcategorias where slug = new.subcategoria;
  update comercio_subcategorias set es_principal = false where comercio_id = new.id and subcategoria_id <> v_sub and es_principal;
  insert into comercio_subcategorias (comercio_id, subcategoria_id, es_principal) values (new.id, v_sub, true)
  on conflict (comercio_id, subcategoria_id) do update set es_principal = true;
  return null;
end $$;
drop trigger if exists comercios_subcategoria_puente on public.comercios;
create trigger comercios_subcategoria_puente after insert or update of subcategoria on public.comercios
for each row execute function public.subcategoria_principal();

update public.comercios set categoria = case when (select c.pestana_app from public.subcategorias sc join public.categorias c on c.id = sc.categoria_id where sc.slug = comercios.subcategoria) = 'comida_diario' then 'comida' else 'servicios' end;
insert into public.comercio_subcategorias (comercio_id, subcategoria_id, es_principal)
select co.id, sc.id, true from public.comercios co join public.subcategorias sc on sc.slug = co.subcategoria
on conflict (comercio_id, subcategoria_id) do update set es_principal = true;

alter table public.categorias enable row level security;
alter table public.subcategorias enable row level security;
alter table public.comercio_subcategorias enable row level security;
drop policy if exists categorias_leer on public.categorias;
drop policy if exists categorias_admin on public.categorias;
create policy categorias_leer on public.categorias for select using (activa or public.es_admin());
create policy categorias_admin on public.categorias for all using (public.es_admin()) with check (public.es_admin());
drop policy if exists subcategorias_leer on public.subcategorias;
drop policy if exists subcategorias_admin on public.subcategorias;
create policy subcategorias_leer on public.subcategorias for select using (activa or public.es_admin());
create policy subcategorias_admin on public.subcategorias for all using (public.es_admin()) with check (public.es_admin());
drop policy if exists comsub_leer on public.comercio_subcategorias;
drop policy if exists comsub_dueno on public.comercio_subcategorias;
create policy comsub_leer on public.comercio_subcategorias for select using (true);
create policy comsub_dueno on public.comercio_subcategorias for all
  using (public.es_dueno_comercio(comercio_id) or public.es_admin()) with check (public.es_dueno_comercio(comercio_id) or public.es_admin());
grant select on public.categorias, public.subcategorias, public.comercio_subcategorias to anon, authenticated;
grant insert, update, delete on public.categorias, public.subcategorias, public.comercio_subcategorias to authenticated;

-- ---------- Oficios: agenda por días ----------
alter table public.comercios add column if not exists dias_laborales int[] not null default '{1,2,3,4,5,6}';
alter table public.comercios add column if not exists tarifa_referencia text;
alter table public.comercios add column if not exists telefono_contacto text;
alter table public.comercios drop constraint if exists comercios_tarifa_referencia_check;
alter table public.comercios add constraint comercios_tarifa_referencia_check check (tarifa_referencia is null or char_length(tarifa_referencia) <= 60);
alter table public.comercios drop constraint if exists comercios_dias_laborales_check;
alter table public.comercios add constraint comercios_dias_laborales_check check (dias_laborales <@ array[0,1,2,3,4,5,6]);

create table if not exists public.agenda_oficios (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  fecha        date not null,
  estado       text not null default 'ocupado' check (estado in ('ocupado','disponible_extra')),
  nota_privada text check (char_length(nota_privada) <= 200),
  es_demo      boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (comercio_id, fecha)
);
alter table public.agenda_oficios enable row level security;
drop policy if exists agenda_oficios_dueno on public.agenda_oficios;
create policy agenda_oficios_dueno on public.agenda_oficios for all
  using (public.es_dueno_comercio(comercio_id) or public.es_admin()) with check (public.es_dueno_comercio(comercio_id) or public.es_admin());
revoke all on public.agenda_oficios from anon;
grant select, insert, update, delete on public.agenda_oficios to authenticated;

-- Lo que ve el vecino: solo fecha y estado (nunca la nota privada)
create or replace function public.agenda_publica(p_comercios uuid[], p_desde date default current_date, p_dias int default 30)
returns table (comercio_id uuid, fecha date, estado text)
language sql stable security definer set search_path = public as $$
  select a.comercio_id, a.fecha, a.estado
    from agenda_oficios a join comercios c on c.id = a.comercio_id
   where a.comercio_id = any (p_comercios) and c.estado_aprobacion = 'activo'
     and a.fecha between p_desde and p_desde + least(greatest(p_dias, 1), 90)
$$;
revoke execute on function public.agenda_publica(uuid[], date, int) from public;
grant execute on function public.agenda_publica(uuid[], date, int) to anon, authenticated;

-- ---------- Datos demo ----------
alter table public.comercios            add column if not exists es_demo boolean not null default false;
alter table public.productos_servicios  add column if not exists es_demo boolean not null default false;
alter table public.pedidos              add column if not exists es_demo boolean not null default false;
alter table public.citas                add column if not exists es_demo boolean not null default false;
alter table public.cuentas_fiado        add column if not exists es_demo boolean not null default false;
alter table public.venta_garaje         add column if not exists es_demo boolean not null default false;
alter table public.rutas_ambulantes     add column if not exists es_demo boolean not null default false;
alter table public.compras_consolidadas add column if not exists es_demo boolean not null default false;
alter table public.comercios alter column owner_id drop not null;

-- Solo el admin (o el SQL Editor) marca algo como demo
create or replace function public.proteger_es_demo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    new.es_demo := case when tg_op = 'UPDATE' then old.es_demo else false end;
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['comercios','venta_garaje','rutas_ambulantes','productos_servicios'] loop
    execute format('drop trigger if exists %I_es_demo on public.%I', t, t);
    execute format('create trigger %I_es_demo before insert or update of es_demo on public.%I for each row execute function public.proteger_es_demo()', t, t);
  end loop;
end $$;

-- Borra TODO lo demo (y lo que vecinos reales hicieron con negocios demo) sin tocar
-- colonias, categorías, subcategorías ni perfiles. Solo admin (o el SQL Editor).
create or replace function public.limpiar_datos_demo() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  r jsonb := '{}'::jsonb;
  n int;
begin
  if auth.uid() is not null and not public.es_admin() then raise exception 'Solo el coordinador puede limpiar los datos demo'; end if;
  select coalesce(array_agg(id), '{}') into v_ids from comercios where es_demo;

  delete from pedidos where es_demo or comercio_id = any (v_ids);              get diagnostics n = row_count; r := r || jsonb_build_object('pedidos', n);
  delete from citas where es_demo or comercio_id = any (v_ids);                get diagnostics n = row_count; r := r || jsonb_build_object('citas', n);
  delete from cuentas_fiado where es_demo or comercio_id = any (v_ids);        get diagnostics n = row_count; r := r || jsonb_build_object('cuentas_fiado', n);
  delete from agenda_oficios where es_demo or comercio_id = any (v_ids);       get diagnostics n = row_count; r := r || jsonb_build_object('agenda_oficios', n);
  delete from compras_consolidadas where es_demo or comercio_id = any (v_ids); get diagnostics n = row_count; r := r || jsonb_build_object('compras', n);
  delete from preguntas_tienda where comercios <@ v_ids and cardinality(comercios) > 0;
  update preguntas_tienda set comercios = array(select x from unnest(comercios) x where not x = any (v_ids))
   where comercios && v_ids;
  delete from productos_servicios where es_demo or comercio_id = any (v_ids);  get diagnostics n = row_count; r := r || jsonb_build_object('productos', n);
  delete from venta_garaje where es_demo;                                       get diagnostics n = row_count; r := r || jsonb_build_object('venta_garaje', n);
  delete from rutas_ambulantes where es_demo;                                   get diagnostics n = row_count; r := r || jsonb_build_object('rutas', n);
  delete from comercios where es_demo;                                          get diagnostics n = row_count; r := r || jsonb_build_object('comercios', n);
  return r;
end $$;
-- Las funciones de trigger no se llaman por RPC (los triggers igual se disparan)
revoke execute on function public.proteger_es_demo(), public.sincronizar_subcategoria(), public.subcategoria_principal() from public, anon, authenticated;
revoke execute on function public.limpiar_datos_demo() from anon, public;
grant execute on function public.limpiar_datos_demo() to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'agenda_oficios') then
    alter publication supabase_realtime add table public.agenda_oficios;
  end if;
end $$;
-- ============================ FIN 9h =========================================

-- =============================================================================
-- 11. STORAGE: bucket imagenes-red
-- Rutas: {auth.uid()}/{carpeta}/{archivo}.webp  (cada usuario solo escribe en su carpeta)
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imagenes-red', 'imagenes-red', true, 1048576, array['image/webp','image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = array['image/webp','image/jpeg'];

drop policy if exists "imagenes_red_leer" on storage.objects;
drop policy if exists "imagenes_red_subir" on storage.objects;
drop policy if exists "imagenes_red_borrar" on storage.objects;
create policy "imagenes_red_leer" on storage.objects for select using (bucket_id = 'imagenes-red');
create policy "imagenes_red_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'imagenes-red' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "imagenes_red_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'imagenes-red' and (storage.foldername(name))[1] = auth.uid()::text);

-- =============================================================================
-- 12. REALTIME
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array['pedidos','comercios','citas','agenda_ocupada','rutas_ambulantes','solicitudes_parada',
                           'productos_servicios','venta_garaje','mensajes_garaje','cuentas_fiado','movimientos_fiado'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- =============================================================================
-- LISTO. Siguiente paso: crear tu usuario y convertirlo en admin (ver README):
--   update public.perfiles set rol = 'admin'
--    where id = (select id from auth.users where email = 'tu-correo@ejemplo.com');
-- =============================================================================

-- =============================================================================
-- 9i · COLONIAS DE TODO EL PAÍS (ver migración 010)
-- Migración 010 · Colonias de todo El Salvador. Re-ejecutable.
--   · distritos: los 262 distritos (antiguos municipios) con su municipio (44) y
--     departamento (14), y un punto central. Fuente: catálogo de Hacienda (códigos) y
--     geoBoundaries (puntos).
--   · colonias: además de las 4 de la Red, colonias/residenciales/barrios/caseríos de
--     OpenStreetMap (© colaboradores de OpenStreetMap, ODbL) y las que sugieren los vecinos.
--     servicio = true cuando la colonia ya tiene negocios en Red Vecinal (la app solo
--     descarga esas al abrir; las demás se buscan con buscar_colonias()).
--   · Envío: misma colonia o misma zona de tarifa, o a menos de 1.5 km → $0.35; más lejos
--     → $0.75; a más de 5 km el negocio no hace envío a domicilio (sí se puede pasar a traer).
-- Los datos (distritos y colonias) se cargan aparte con supabase/datos/colonias_sv.sql.
-- =============================================================================

create table if not exists public.distritos (
  id           text primary key,                 -- 'sv' + depto + municipio + distrito (códigos de Hacienda)
  nombre       text not null,
  municipio    text not null,
  departamento text not null,
  lat          numeric(9,6),
  lng          numeric(9,6)
);
alter table public.distritos enable row level security;
drop policy if exists distritos_leer on public.distritos;
create policy distritos_leer on public.distritos for select using (true);
grant select on public.distritos to anon, authenticated;

alter table public.colonias add column if not exists distrito_id text references public.distritos(id);
alter table public.colonias add column if not exists lat numeric(9,6);
alter table public.colonias add column if not exists lng numeric(9,6);
alter table public.colonias add column if not exists tipo text not null default 'colonia';
alter table public.colonias add column if not exists fuente text not null default 'red';
alter table public.colonias add column if not exists servicio boolean not null default false;
alter table public.colonias add column if not exists busqueda text not null default '';
alter table public.colonias add column if not exists creada_por uuid references auth.users(id) on delete set null;
alter table public.colonias add column if not exists created_at timestamptz not null default now();
alter table public.colonias drop constraint if exists colonias_fuente_check;
alter table public.colonias add constraint colonias_fuente_check check (fuente in ('red','osm','vecino'));
alter table public.colonias drop constraint if exists colonias_tipo_check;
alter table public.colonias add constraint colonias_tipo_check check (tipo in ('colonia','caserío','pueblo','ciudad'));
create index if not exists colonias_distrito_idx on public.colonias (distrito_id);
create index if not exists colonias_servicio_idx on public.colonias (servicio) where servicio;

-- Texto para buscar: minúsculas, sin tildes, solo letras y números
create or replace function public.normalizar_busqueda(t text) returns text
language sql immutable set search_path = public as $$
  select trim(regexp_replace(lower(translate(coalesce(t, ''), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun')), '[^a-z0-9]+', ' ', 'g'))
$$;

create or replace function public.colonia_busqueda() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_d public.distritos;
begin
  select * into v_d from distritos where id = new.distrito_id;
  new.busqueda := normalizar_busqueda(concat_ws(' ', new.nombre, v_d.nombre, v_d.municipio, v_d.departamento));
  return new;
end $$;
drop trigger if exists colonias_busqueda on public.colonias;
create trigger colonias_busqueda before insert or update of nombre, distrito_id on public.colonias
for each row execute function public.colonia_busqueda();
revoke execute on function public.colonia_busqueda() from public, anon, authenticated;

-- Las 4 colonias de la Red: San Marcos (San Salvador Sur)
insert into public.distritos (id, nombre, municipio, departamento, lat, lng)
values ('sv062412', 'San Marcos', 'San Salvador Sur', 'San Salvador', 13.662620, -89.205380)
on conflict (id) do nothing;
update public.colonias set distrito_id = 'sv062412', servicio = true, fuente = 'red', tipo = 'colonia',
  lat = coalesce(lat, case id when 'c10-1' then 13.654200 when 'c10-2' then 13.652200 when 'cenizal' then 13.656700 when 'urb10' then 13.650700 end),
  lng = coalesce(lng, case id when 'c10-1' then -89.168000 when 'c10-2' then -89.168300 when 'cenizal' then -89.170100 when 'urb10' then -89.166300 end)
 where id in ('c10-1','c10-2','cenizal','urb10');

-- Distancia aproximada en metros (suficiente para colonias)
create or replace function public.metros_entre(lat1 numeric, lng1 numeric, lat2 numeric, lng2 numeric) returns numeric
language sql immutable set search_path = public as $$
  select case when lat1 is null or lat2 is null then null else
    round(111320 * sqrt(power(lat2 - lat1, 2) + power((lng2 - lng1) * cos(radians((lat1 + lat2) / 2)), 2))) end
$$;

create or replace function public.metros_entre_colonias(a text, b text) returns numeric
language sql stable set search_path = public as $$
  select public.metros_entre(x.lat, x.lng, y.lat, y.lng) from colonias x, colonias y where x.id = a and y.id = b
$$;

-- Anillo: local = misma colonia, misma zona de tarifa o (fuera de las 4 colonias originales) a menos de 1.5 km; inter = más lejos
create or replace function public.anillo_entre(p_cliente text, p_comercio text) returns text
language sql stable set search_path = public as $$
  select case
    when p_cliente = p_comercio then 'local'
    when (select zona_tarifa from colonias where id = p_cliente) = (select zona_tarifa from colonias where id = p_comercio) then 'local'
    -- Entre las colonias originales de la Red se respetan sus zonas; la distancia aplica a las demás
    when (select bool_and(fuente = 'red') from colonias where id in (p_cliente, p_comercio)) then 'inter'
    when coalesce(public.metros_entre_colonias(p_cliente, p_comercio), 1e9) <= 1500 then 'local'
    else 'inter'
  end
$$;

-- A más de 5 km no hay envío a domicilio
create or replace function public.validar_distancia_envio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo_entrega = 'domicilio'
     and coalesce(metros_entre_colonias(new.colonia_id, (select colonia_id from comercios where id = new.comercio_id)), 0) > 5000 then
    raise exception 'Este negocio no hace envíos hasta tu vecindario. Podés pasar a traerlo.';
  end if;
  return new;
end $$;
drop trigger if exists pedidos_distancia_envio on public.pedidos;
create trigger pedidos_distancia_envio before insert on public.pedidos
for each row execute function public.validar_distancia_envio();
revoke execute on function public.validar_distancia_envio() from public, anon, authenticated;

-- Cuando un negocio se registra en una colonia, esa colonia pasa a "con servicio"
create or replace function public.marcar_colonia_servicio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update colonias set servicio = true where id = new.colonia_id and not servicio;
  return null;
end $$;
drop trigger if exists comercios_colonia_servicio on public.comercios;
create trigger comercios_colonia_servicio after insert or update of colonia_id on public.comercios
for each row execute function public.marcar_colonia_servicio();
revoke execute on function public.marcar_colonia_servicio() from public, anon, authenticated;
update public.colonias set servicio = true where id in (select distinct colonia_id from public.comercios) and not servicio;

-- Buscar colonias por nombre (todas las palabras), con las de servicio y las más cercanas primero
create or replace function public.buscar_colonias(p_texto text, p_lat numeric default null, p_lng numeric default null, p_limite int default 20)
returns table (id text, nombre text, tipo text, servicio boolean, lat numeric, lng numeric, distrito_id text,
               distrito text, municipio text, departamento text, metros numeric)
language sql stable security definer set search_path = public as $$
  with q as (select array_remove(string_to_array(normalizar_busqueda(p_texto), ' '), '') as p)
  select c.id, c.nombre, c.tipo, c.servicio, c.lat, c.lng, c.distrito_id, d.nombre, d.municipio, d.departamento,
         metros_entre(p_lat, p_lng, c.lat, c.lng)
    from colonias c left join distritos d on d.id = c.distrito_id, q
   where cardinality(q.p) > 0 and char_length(array_to_string(q.p, '')) >= 2
     and not exists (select 1 from unnest(q.p) w where position(w in c.busqueda) = 0)
   order by c.servicio desc,
            (position(q.p[1] in normalizar_busqueda(c.nombre)) = 0),
            metros_entre(p_lat, p_lng, c.lat, c.lng) nulls last,
            char_length(c.nombre)
   limit least(greatest(coalesce(p_limite, 20), 1), 50)
$$;

-- Lo más cercano a un punto (GPS o ubicación aproximada por internet)
create or replace function public.colonias_cerca(p_lat numeric, p_lng numeric, p_limite int default 10)
returns table (id text, nombre text, tipo text, servicio boolean, lat numeric, lng numeric, distrito_id text,
               distrito text, municipio text, departamento text, metros numeric)
language sql stable security definer set search_path = public as $$
  select c.id, c.nombre, c.tipo, c.servicio, c.lat, c.lng, c.distrito_id, d.nombre, d.municipio, d.departamento,
         metros_entre(p_lat, p_lng, c.lat, c.lng) as m
    from colonias c left join distritos d on d.id = c.distrito_id
   where c.lat between p_lat - 0.08 and p_lat + 0.08 and c.lng between p_lng - 0.08 and p_lng + 0.08
   order by m
   limit least(greatest(coalesce(p_limite, 10), 1), 30)
$$;

create or replace function public.distritos_cerca(p_lat numeric, p_lng numeric, p_limite int default 8)
returns table (id text, nombre text, municipio text, departamento text, metros numeric)
language sql stable security definer set search_path = public as $$
  select d.id, d.nombre, d.municipio, d.departamento, metros_entre(p_lat, p_lng, d.lat, d.lng) as m
    from distritos d where d.lat is not null order by m limit least(greatest(coalesce(p_limite, 8), 1), 20)
$$;

create or replace function public.colonias_de_distrito(p_distrito text)
returns table (id text, nombre text, tipo text, servicio boolean, lat numeric, lng numeric)
language sql stable security definer set search_path = public as $$
  select c.id, c.nombre, c.tipo, c.servicio, c.lat, c.lng from colonias c
   where c.distrito_id = p_distrito
   order by c.servicio desc, (c.tipo = 'colonia') desc, c.nombre
   limit 300
$$;

-- "No aparece mi colonia": el vecino la agrega (queda marcada como sugerida por un vecino)
create or replace function public.sugerir_colonia(p_nombre text, p_distrito text, p_lat numeric default null, p_lng numeric default null)
returns public.colonias
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_nombre text := left(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), 80);
  v_col public.colonias;
  v_d public.distritos;
begin
  if v_uid is null then raise exception 'Necesitás una sesión para agregar tu vecindario'; end if;
  if char_length(v_nombre) < 3 then raise exception 'Escribí el nombre de tu residencial, colonia o barrio'; end if;
  select * into v_d from distritos where id = p_distrito;
  if not found then raise exception 'Elegí el distrito o municipio'; end if;
  if (select count(*) from colonias where creada_por = v_uid and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Ya agregaste varios vecindarios hoy. Probá mañana.';
  end if;
  -- Si ya existe con el mismo nombre en ese distrito, se usa esa
  select * into v_col from colonias where distrito_id = p_distrito and normalizar_busqueda(nombre) = normalizar_busqueda(v_nombre) limit 1;
  if found then return v_col; end if;
  insert into colonias (id, nombre, corto, etiqueta, grupo, orden, zona_tarifa, distrito_id, lat, lng, tipo, fuente, creada_por)
  values ('v-' || substr(md5(random()::text || clock_timestamp()::text), 1, 10), v_nombre, v_nombre, v_nombre, 'vecino', 1000,
          'v-' || substr(md5(v_nombre || p_distrito), 1, 10), p_distrito,
          coalesce(p_lat, v_d.lat), coalesce(p_lng, v_d.lng), 'colonia', 'vecino', v_uid)
  returning * into v_col;
  return v_col;
end $$;

revoke execute on function public.buscar_colonias(text, numeric, numeric, int), public.colonias_cerca(numeric, numeric, int),
  public.distritos_cerca(numeric, numeric, int), public.colonias_de_distrito(text), public.sugerir_colonia(text, text, numeric, numeric) from public;
grant execute on function public.buscar_colonias(text, numeric, numeric, int), public.colonias_cerca(numeric, numeric, int),
  public.distritos_cerca(numeric, numeric, int), public.colonias_de_distrito(text) to anon, authenticated;
revoke execute on function public.sugerir_colonia(text, text, numeric, numeric) from anon;
grant execute on function public.sugerir_colonia(text, text, numeric, numeric) to authenticated;

-- =============================================================================
-- 9j · RUBROS MÁS FÁCILES (migración 012)
-- =============================================================================
-- =============================================================================

alter table public.comercios add column if not exists rubro_texto text;
alter table public.comercios drop constraint if exists comercios_rubro_texto_check;
alter table public.comercios add constraint comercios_rubro_texto_check check (rubro_texto is null or char_length(rubro_texto) between 2 and 60);

insert into public.categorias (slug, nombre, icono, pestana_app, orden) values
  ('regalos', 'Regalos, juguetes y variedades', 'gift', 'barrio_servicios', 12),
  ('otros', 'Otro tipo de negocio', 'store', 'barrio_servicios', 99)
on conflict (slug) do update set nombre = excluded.nombre, icono = excluded.icono, pestana_app = excluded.pestana_app, orden = excluded.orden, activa = true;

insert into public.subcategorias (categoria_id, slug, nombre, icono, flujo, modalidades, cobro, orden)
select c.id, v.slug, v.nombre, v.icono, v.flujo::public.flujo_tipo, v.modalidades, v.cobro, v.orden
  from (values
  ('regalos', 'peluches-juguetes', 'Peluches y juguetes', 'gift', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 1),
  ('regalos', 'regalos-detalles', 'Regalos, detalles y arreglos', 'gift', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 2),
  ('regalos', 'manualidades-artesanias', 'Manualidades y artesanías', 'palette', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 3),
  ('regalos', 'variedades-bazar', 'Variedades y bazar', 'package-open', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 4),
  ('otros', 'otros-productos', 'Vendo otros productos', 'store', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('otros', 'otros-servicios', 'Ofrezco otro servicio', 'hand', 'encargo', array['a_domicilio','retiro_local','por_encargo']::text[], 'mixto', 2)
  ) as v(cat, slug, nombre, icono, flujo, modalidades, cobro, orden)
  join public.categorias c on c.slug = v.cat
on conflict (slug) do update set categoria_id = excluded.categoria_id, nombre = excluded.nombre, icono = excluded.icono, flujo = excluded.flujo,
  modalidades = excluded.modalidades, cobro = excluded.cobro, orden = excluded.orden, activa = true;

-- =============================================================================
-- 9k · REPORTAR UN PROBLEMA (migración 014)
-- =============================================================================
create table if not exists public.reportes (
  id          uuid primary key default gen_random_uuid(),
  perfil_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tipo        text not null check (tipo in ('se_cerro','camara','no_encuentro','pedido','otro')),
  mensaje     text check (mensaje is null or char_length(mensaje) <= 1000),
  captura     text check (captura is null or char_length(captura) <= 300),
  contexto    jsonb not null default '{}'::jsonb check (pg_column_size(contexto) <= 16000),
  estado      text not null default 'nuevo' check (estado in ('nuevo','visto','resuelto')),
  nota_admin  text check (nota_admin is null or char_length(nota_admin) <= 500),
  created_at  timestamptz not null default now()
);
create index if not exists reportes_estado_idx on public.reportes (estado, created_at desc);
alter table public.reportes enable row level security;
drop policy if exists reportes_crear on public.reportes;
drop policy if exists reportes_leer on public.reportes;
drop policy if exists reportes_admin on public.reportes;
create policy reportes_crear on public.reportes for insert to authenticated with check (perfil_id = (select auth.uid()) and estado = 'nuevo' and nota_admin is null);
create policy reportes_leer on public.reportes for select to authenticated using (perfil_id = (select auth.uid()) or public.es_admin());
create policy reportes_admin on public.reportes for update to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update on public.reportes to authenticated;

-- Máximo 10 reportes por día por persona (evita abusos)
create or replace function public.limite_reportes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from reportes where perfil_id = new.perfil_id and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Ya nos mandaste varios reportes hoy. Los estamos revisando.';
  end if;
  if new.captura is not null and new.captura not like new.perfil_id::text || '/reportes/%' then
    raise exception 'Captura no válida';
  end if;
  return new;
end $$;
drop trigger if exists reportes_limite on public.reportes;
create trigger reportes_limite before insert on public.reportes for each row execute function public.limite_reportes();
revoke execute on function public.limite_reportes() from public, anon, authenticated;

-- El coordinador también puede guardar el número de WhatsApp de ayuda
create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos', 'soporte_whatsapp') then raise exception 'Ajuste desconocido'; end if;
  if p_clave = 'soporte_whatsapp' and not (p_valor = 'null'::jsonb or (jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '^[0-9]{8,15}$')) then
    raise exception 'Escribí el número con código de país, solo números (ej. 50370000000)';
  end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;

-- =============================================================================
-- 9l · NOMBRE AL CONECTAR GOOGLE (migración 015)
-- =============================================================================

create or replace function public.nombre_de_cuenta(meta jsonb) returns text
language sql immutable set search_path = public as $$
  select nullif(left(trim(coalesce(meta ->> 'nombre', meta ->> 'full_name', meta ->> 'name', '')), 80), '')
$$;

create or replace function public.completar_nombre_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.nombre_de_cuenta(new.raw_user_meta_data) is not null then
    update public.perfiles set nombre = public.nombre_de_cuenta(new.raw_user_meta_data)
     where id = new.id and nullif(trim(coalesce(nombre, '')), '') is null;
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_nombre on auth.users;
create trigger on_auth_user_nombre after update of raw_user_meta_data on auth.users
for each row execute function public.completar_nombre_perfil();
revoke execute on function public.completar_nombre_perfil() from public, anon, authenticated;

-- Los que ya quedaron sin nombre
update public.perfiles p set nombre = public.nombre_de_cuenta(u.raw_user_meta_data)
  from auth.users u
 where u.id = p.id and nullif(trim(coalesce(p.nombre, '')), '') is null and public.nombre_de_cuenta(u.raw_user_meta_data) is not null;

-- Panel del coordinador: si falta el nombre, el del DUI (más reciente)
create or replace function public.admin_perfiles()
returns table (id uuid, email text, nombre text, telefono text, rol text, estado text, solicitud_rol text, colonia_id text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  return query
    select p.id, u.email::text,
           coalesce(nullif(trim(p.nombre), ''), public.nombre_de_cuenta(u.raw_user_meta_data),
                    (select v.nombre_completo from verificaciones_identidad v where v.perfil_id = p.id order by v.created_at desc limit 1)),
           p.telefono, p.rol, p.estado, p.solicitud_rol, p.colonia_id, p.created_at
      from perfiles p join auth.users u on u.id = p.id
     where coalesce(u.is_anonymous, false) = false
     order by (p.solicitud_rol is not null) desc, p.created_at desc;
end $$;

-- =============================================================================
-- 9m · INVITACIONES (migración 016)
-- =============================================================================
alter table public.comercios add column if not exists codigo_invitacion text;
create unique index if not exists comercios_codigo_invitacion_idx on public.comercios (codigo_invitacion);

create or replace function public.nuevo_codigo_invitacion() returns text
language plpgsql volatile set search_path = public as $$
declare c text;
begin
  loop
    -- Sin letras que se confunden (0/O, 1/I/L)
    c := (select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + floor(random() * 31)::int, 1), '') from generate_series(1, 6));
    exit when not exists (select 1 from comercios where codigo_invitacion = c);
  end loop;
  return c;
end $$;

create or replace function public.comercio_codigo_invitacion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.codigo_invitacion is null then new.codigo_invitacion := public.nuevo_codigo_invitacion(); end if;
  return new;
end $$;
drop trigger if exists comercios_codigo_invitacion on public.comercios;
create trigger comercios_codigo_invitacion before insert or update of codigo_invitacion on public.comercios
for each row execute function public.comercio_codigo_invitacion();
revoke execute on function public.comercio_codigo_invitacion() from public, anon, authenticated;
update public.comercios set codigo_invitacion = public.nuevo_codigo_invitacion() where codigo_invitacion is null;

create table if not exists public.invitaciones_aceptadas (
  id          uuid primary key default gen_random_uuid(),
  comercio_id uuid not null references public.comercios(id) on delete cascade,
  perfil_id   uuid not null references auth.users(id) on delete cascade,
  tipo        text not null check (tipo in ('cliente','proveedor','repartidor')),
  created_at  timestamptz not null default now(),
  unique (perfil_id, tipo)
);
create index if not exists invitaciones_comercio_idx on public.invitaciones_aceptadas (comercio_id, tipo);
alter table public.invitaciones_aceptadas enable row level security;
drop policy if exists invitaciones_leer on public.invitaciones_aceptadas;
create policy invitaciones_leer on public.invitaciones_aceptadas for select to authenticated
  using (perfil_id = (select auth.uid()) or public.es_admin()
         or exists (select 1 from comercios c where c.id = comercio_id and c.owner_id = (select auth.uid())));
revoke insert, update, delete on public.invitaciones_aceptadas from anon, authenticated;
grant select on public.invitaciones_aceptadas to authenticated;

-- Datos públicos del negocio que invita (solo negocios aprobados)
create or replace function public.info_invitacion(p_codigo text)
returns table (comercio_id uuid, nombre text, colonia_id text, logo_url text, subcategoria text, rubro_texto text)
language sql stable security definer set search_path = public as $$
  select c.id, c.nombre, c.colonia_id, c.logo_url, c.subcategoria, c.rubro_texto
    from comercios c
   where c.codigo_invitacion = upper(trim(p_codigo)) and c.estado_aprobacion = 'activo'
$$;

create or replace function public.aceptar_invitacion(p_codigo text, p_tipo text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_com public.comercios;
begin
  if v_uid is null then raise exception 'Necesitás una sesión'; end if;
  if p_tipo not in ('cliente','proveedor','repartidor') then raise exception 'Invitación no válida'; end if;
  select * into v_com from comercios where codigo_invitacion = upper(trim(p_codigo)) and estado_aprobacion = 'activo';
  if not found then return null; end if;
  if v_com.owner_id = v_uid then return v_com.id; end if;  -- el dueño probando su propio enlace
  -- Proveedor y repartidor: solo con cuenta (no sesión de invitado)
  if p_tipo <> 'cliente' and coalesce((select is_anonymous from auth.users where id = v_uid), true) then return v_com.id; end if;
  insert into invitaciones_aceptadas (comercio_id, perfil_id, tipo) values (v_com.id, v_uid, p_tipo)
  on conflict (perfil_id, tipo) do nothing;
  if p_tipo = 'cliente' then
    update perfiles set favoritos = array_append(favoritos, v_com.id)
     where id = v_uid and not (v_com.id = any(favoritos)) and cardinality(favoritos) < 100;
  end if;
  return v_com.id;
end $$;

drop function if exists public.mis_invitados(uuid);
create function public.mis_invitados(p_comercio uuid)
returns table (tipo text, total int, semana int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from comercios where id = p_comercio and owner_id = auth.uid()) and not public.es_admin() then
    raise exception 'Solo el dueño del negocio';
  end if;
  return query
    select t.tipo, coalesce(count(i.id), 0)::int, coalesce(count(i.id) filter (where i.created_at > now() - interval '7 days'), 0)::int
      from (values ('cliente'), ('proveedor'), ('repartidor')) t(tipo)
      left join invitaciones_aceptadas i on i.tipo = t.tipo and i.comercio_id = p_comercio
     group by t.tipo;
end $$;

revoke execute on function public.info_invitacion(text), public.aceptar_invitacion(text, text), public.mis_invitados(uuid), public.nuevo_codigo_invitacion() from public;
grant execute on function public.info_invitacion(text) to anon, authenticated;
grant execute on function public.aceptar_invitacion(text, text), public.mis_invitados(uuid) to authenticated;
revoke execute on function public.aceptar_invitacion(text, text), public.mis_invitados(uuid) from anon;
revoke execute on function public.nuevo_codigo_invitacion() from anon, authenticated;

-- =============================================================================
-- 9n · INVITAR NEGOCIOS (migración 017)
-- =============================================================================

alter table public.invitaciones_aceptadas add column if not exists ya_usuario boolean not null default false;
alter table public.invitaciones_aceptadas drop constraint if exists invitaciones_aceptadas_tipo_check;
alter table public.invitaciones_aceptadas add constraint invitaciones_aceptadas_tipo_check check (tipo in ('cliente','proveedor','repartidor','comercio'));
alter table public.invitaciones_aceptadas drop constraint if exists invitaciones_aceptadas_perfil_id_tipo_key;
create unique index if not exists invitaciones_unica_idx on public.invitaciones_aceptadas (perfil_id, tipo, comercio_id);

create or replace function public.aceptar_invitacion(p_codigo text, p_tipo text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_com public.comercios; v_usuario auth.users;
begin
  if v_uid is null then raise exception 'Necesitás una sesión'; end if;
  if p_tipo not in ('cliente','proveedor','repartidor','comercio') then raise exception 'Invitación no válida'; end if;
  select * into v_com from comercios where codigo_invitacion = upper(trim(p_codigo)) and estado_aprobacion = 'activo';
  if not found then return null; end if;
  if v_com.owner_id = v_uid then return v_com.id; end if;  -- el dueño probando su propio enlace
  select * into v_usuario from auth.users where id = v_uid;
  -- Proveedor, repartidor y negocio: solo con cuenta. Negocio: cuando ya registró uno.
  if p_tipo <> 'cliente' and coalesce(v_usuario.is_anonymous, true) then return v_com.id; end if;
  -- Negocio: cuenta si lo registró hace poco (después de recibir la invitación), no si ya lo tenía
  if p_tipo = 'comercio' and not exists (select 1 from comercios where owner_id = v_uid and id <> v_com.id and created_at > now() - interval '2 days') then return v_com.id; end if;
  insert into invitaciones_aceptadas (comercio_id, perfil_id, tipo, ya_usuario)
  values (v_com.id, v_uid, p_tipo, v_usuario.created_at < now() - interval '1 day')
  on conflict (perfil_id, tipo, comercio_id) do nothing;
  if p_tipo = 'cliente' then
    update perfiles set favoritos = array_append(favoritos, v_com.id)
     where id = v_uid and not (v_com.id = any(favoritos)) and cardinality(favoritos) < 100;
  end if;
  return v_com.id;
end $$;

drop function if exists public.mis_invitados(uuid);
create function public.mis_invitados(p_comercio uuid)
returns table (tipo text, total int, semana int, nuevos int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from comercios where id = p_comercio and owner_id = auth.uid()) and not public.es_admin() then
    raise exception 'Solo el dueño del negocio';
  end if;
  return query
    select t.tipo, count(i.id)::int,
           (count(i.id) filter (where i.created_at > now() - interval '7 days'))::int,
           (count(i.id) filter (where not i.ya_usuario))::int
      from (values ('cliente'), ('proveedor'), ('repartidor'), ('comercio')) t(tipo)
      left join invitaciones_aceptadas i on i.tipo = t.tipo and i.comercio_id = p_comercio
     group by t.tipo;
end $$;
revoke execute on function public.mis_invitados(uuid) from public, anon;
grant execute on function public.mis_invitados(uuid) to authenticated;

-- =============================================================================
-- 9o · PROVEEDOR QUE TAMBIÉN VENDE A LAS CASAS (migración 018)
-- =============================================================================

alter table public.rutas_ambulantes add column if not exists proveedor_id uuid references public.proveedores(id) on delete cascade;
create unique index if not exists rutas_proveedor_idx on public.rutas_ambulantes (proveedor_id) where proveedor_id is not null;

do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.proveedores'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%categoria%';
  if c is not null then execute format('alter table public.proveedores drop constraint %I', c); end if;
end $$;
alter table public.proveedores add constraint proveedores_categoria_check
  check (categoria in ('bebidas','agua','abarrotes','boquitas','lacteos','panaderia','carnes','verduras','limpieza','gas','desechables','otros'));

-- Activar / cambiar / quitar la venta a las casas de un proveedor (solo su dueño)
create or replace function public.ruta_de_proveedor(p_proveedor uuid, p_activa boolean, p_oficio text default null,
  p_hora_inicio time default null, p_hora_fin time default null, p_paradas text[] default '{}')
returns public.rutas_ambulantes
language plpgsql security definer set search_path = public as $$
declare v_p public.proveedores; v_r public.rutas_ambulantes;
begin
  select * into v_p from proveedores where id = p_proveedor and owner_id = auth.uid();
  if not found then raise exception 'Solo el dueño del proveedor'; end if;
  if not p_activa then
    delete from rutas_ambulantes where proveedor_id = v_p.id returning * into v_r;
    return v_r;
  end if;
  if char_length(trim(coalesce(p_oficio, ''))) < 3 then raise exception 'Escribí qué le vendés a las casas'; end if;
  if p_hora_inicio is null or p_hora_fin is null or p_hora_fin <= p_hora_inicio then raise exception 'Revisá las horas en que pasás'; end if;
  insert into rutas_ambulantes (owner_id, proveedor_id, nombre, oficio, descripcion, foto_url, avalado_por, colonias, dias,
                                hora_inicio, hora_fin, paradas, estado_aprobacion)
  values (v_p.owner_id, v_p.id, v_p.nombre, left(trim(p_oficio), 60), v_p.descripcion, v_p.logo_url, 'Proveedor verificado',
          v_p.colonias, case when cardinality(v_p.dias_visita) > 0 then v_p.dias_visita else '{1,2,3,4,5,6}'::smallint[] end,
          p_hora_inicio, p_hora_fin, coalesce((select array_agg(left(trim(x), 60)) from unnest(p_paradas[1:8]) x where trim(x) <> ''), '{}'),
          case when v_p.estado_aprobacion = 'activo' then 'activo' else 'pendiente' end)
  on conflict (proveedor_id) where proveedor_id is not null do update
    set oficio = excluded.oficio, hora_inicio = excluded.hora_inicio, hora_fin = excluded.hora_fin, paradas = excluded.paradas
  returning * into v_r;
  return v_r;
end $$;
revoke execute on function public.ruta_de_proveedor(uuid, boolean, text, time, time, text[]) from public, anon;
grant execute on function public.ruta_de_proveedor(uuid, boolean, text, time, time, text[]) to authenticated;

-- Lo que cambia en el proveedor (aprobación, nombre, logo, vecindarios, días) pasa a su ruta
create or replace function public.sincronizar_ruta_proveedor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update rutas_ambulantes set
    estado_aprobacion = case when new.estado_aprobacion = 'activo' then 'activo' when new.estado_aprobacion = 'pausado' then 'pausado' else 'pendiente' end,
    en_ruta = case when new.estado_aprobacion = 'activo' then en_ruta else false end,
    nombre = new.nombre, foto_url = new.logo_url, colonias = new.colonias,
    dias = case when cardinality(new.dias_visita) > 0 then new.dias_visita else dias end
  where proveedor_id = new.id;
  return null;
end $$;
drop trigger if exists proveedores_sincronizar_ruta on public.proveedores;
create trigger proveedores_sincronizar_ruta after update of estado_aprobacion, nombre, logo_url, colonias, dias_visita on public.proveedores
for each row execute function public.sincronizar_ruta_proveedor();
revoke execute on function public.sincronizar_ruta_proveedor() from public, anon, authenticated;

-- =============================================================================
-- 9p · EMPLEADOS DE UN NEGOCIO (migración 019)
-- =============================================================================

create table if not exists public.empleados_comercio (
  id               uuid primary key default gen_random_uuid(),
  comercio_id      uuid not null references public.comercios(id) on delete cascade,
  user_id          uuid references public.perfiles(id) on delete cascade,
  nombre           text not null check (char_length(trim(nombre)) between 2 and 60),
  codigo           text unique,
  puede_inventario boolean not null default false,
  estado           text not null default 'invitado' check (estado in ('invitado','activo')),
  invitado_por     uuid references public.perfiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  aceptado_at      timestamptz
);
create unique index if not exists empleados_unico_idx on public.empleados_comercio (comercio_id, user_id) where user_id is not null;
create index if not exists empleados_user_idx on public.empleados_comercio (user_id) where estado = 'activo';
alter table public.empleados_comercio enable row level security;
drop policy if exists empleados_leer on public.empleados_comercio;
create policy empleados_leer on public.empleados_comercio for select
  using (public.es_dueno_comercio(comercio_id) or user_id = auth.uid() or public.es_admin());
-- Sin insert/update/delete directos: todo pasa por las funciones de abajo.

-- ¿Puede atender este negocio? (dueño o empleado activo)
create or replace function public.puede_atender(p_comercio uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_dueno_comercio(p_comercio)
      or exists (select 1 from public.empleados_comercio e where e.comercio_id = p_comercio and e.user_id = auth.uid() and e.estado = 'activo')
$$;
-- ¿Puede tocar inventario y precios? (dueño o empleado con ese permiso)
create or replace function public.puede_inventario(p_comercio uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_dueno_comercio(p_comercio)
      or exists (select 1 from public.empleados_comercio e where e.comercio_id = p_comercio and e.user_id = auth.uid() and e.estado = 'activo' and e.puede_inventario)
$$;

create or replace function public.pregunta_es_para_mi(p_comercios uuid[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.comercios c where c.id = any (p_comercios) and c.owner_id = auth.uid())
      or exists (select 1 from public.empleados_comercio e where e.comercio_id = any (p_comercios) and e.user_id = auth.uid() and e.estado = 'activo')
$$;

-- Lecturas que necesita el empleado
drop policy if exists pedidos_leer on public.pedidos;
create policy pedidos_leer on public.pedidos for select using (
  cliente_id = auth.uid()
  or public.puede_atender(comercio_id)
  or public.es_admin()
  or (public.es_repartidor() and quien_reparte = 'repartidor_red' and tipo_entrega = 'domicilio'
      and (repartidor_id is null or repartidor_id = auth.uid()))
);
drop policy if exists citas_leer on public.citas;
create policy citas_leer on public.citas for select using (cliente_id = auth.uid() or public.puede_atender(comercio_id) or public.es_admin());
drop policy if exists traspaso_leer on public.ofertas_traspaso;
create policy traspaso_leer on public.ofertas_traspaso for select using (
  public.puede_atender(comercio_id) or public.es_admin()
  or exists (select 1 from public.pedidos p where p.id = pedido_id and p.cliente_id = auth.uid()));
drop policy if exists respuestas_leer on public.respuestas_pregunta;
create policy respuestas_leer on public.respuestas_pregunta for select using (
  public.puede_atender(comercio_id) or public.es_admin()
  or exists (select 1 from public.preguntas_tienda pt where pt.id = pregunta_id and pt.cliente_id = auth.uid()));
-- Horarios de turnos: el empleado puede bloquear o abrir espacios
drop policy if exists disp_crear on public.disponibilidad_servicios;
drop policy if exists disp_editar on public.disponibilidad_servicios;
drop policy if exists disp_borrar on public.disponibilidad_servicios;
create policy disp_crear on public.disponibilidad_servicios for insert with check (public.puede_atender(comercio_id) or public.es_admin());
create policy disp_editar on public.disponibilidad_servicios for update using (public.puede_atender(comercio_id) or public.es_admin());
create policy disp_borrar on public.disponibilidad_servicios for delete using (public.puede_atender(comercio_id) or public.es_admin());
-- Inventario y precios: solo con permiso
drop policy if exists productos_crear on public.productos_servicios;
drop policy if exists productos_editar on public.productos_servicios;
drop policy if exists productos_borrar on public.productos_servicios;
create policy productos_crear on public.productos_servicios for insert with check (public.puede_inventario(comercio_id) or public.es_admin());
create policy productos_editar on public.productos_servicios for update using (public.puede_inventario(comercio_id) or public.es_admin());
create policy productos_borrar on public.productos_servicios for delete using (public.puede_inventario(comercio_id) or public.es_admin());

-- Abrir/cerrar la tienda y la fila, sin poder tocar el resto de los datos del negocio
create or replace function public.estado_mostrador(p_comercio uuid, p_estado_tienda text default null, p_nivel_fila text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.puede_atender(p_comercio) then raise exception 'Solo quien atiende el negocio'; end if;
  update comercios set estado_tienda = coalesce(p_estado_tienda, estado_tienda), nivel_fila = coalesce(p_nivel_fila, nivel_fila) where id = p_comercio;
end $$;

-- Invitar (solo el dueño). Devuelve el código del enlace.
create or replace function public.invitar_empleado(p_comercio uuid, p_nombre text, p_inventario boolean default false)
returns public.empleados_comercio language plpgsql security definer set search_path = public as $$
declare v_cod text; v_e public.empleados_comercio;
begin
  if not public.es_dueno_comercio(p_comercio) then raise exception 'Solo el dueño del negocio'; end if;
  if char_length(trim(coalesce(p_nombre, ''))) < 2 then raise exception 'Escribí el nombre de la persona'; end if;
  if (select count(*) from empleados_comercio where comercio_id = p_comercio) >= 30 then raise exception 'Llegaste al máximo de 30 personas'; end if;
  loop
    v_cod := (select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + floor(random() * 31)::int, 1), '') from generate_series(1, 8));
    exit when not exists (select 1 from empleados_comercio where codigo = v_cod);
  end loop;
  insert into empleados_comercio (comercio_id, nombre, codigo, puede_inventario, invitado_por)
  values (p_comercio, left(trim(p_nombre), 60), v_cod, coalesce(p_inventario, false), auth.uid()) returning * into v_e;
  return v_e;
end $$;

-- Lo que ve quien abre el enlace (aunque todavía no tenga cuenta): solo el nombre del negocio
create or replace function public.info_empleo(p_codigo text)
returns table (negocio text, para text, vigente boolean) language sql stable security definer set search_path = public as $$
  select c.nombre, e.nombre, e.created_at > now() - interval '14 days'
    from empleados_comercio e join comercios c on c.id = e.comercio_id
   where e.codigo = upper(trim(p_codigo)) and e.estado = 'invitado'
$$;

create or replace function public.aceptar_empleo(p_codigo text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_e public.empleados_comercio;
begin
  if not public.es_cuenta_real() then raise exception 'Primero conectá tu cuenta de Google'; end if;
  select * into v_e from empleados_comercio where codigo = upper(trim(p_codigo)) and estado = 'invitado' for update;
  if not found then raise exception 'Este enlace ya se usó o el dueño lo quitó. Pedile uno nuevo.'; end if;
  if v_e.created_at <= now() - interval '14 days' then raise exception 'Este enlace venció. Pedile uno nuevo al dueño.'; end if;
  if public.es_dueno_comercio(v_e.comercio_id) then raise exception 'Este negocio ya es tuyo'; end if;
  if exists (select 1 from empleados_comercio where comercio_id = v_e.comercio_id and user_id = auth.uid()) then
    delete from empleados_comercio where id = v_e.id;          -- ya trabajaba ahí: el enlace sobra
    return v_e.comercio_id;
  end if;
  update empleados_comercio set user_id = auth.uid(), estado = 'activo', codigo = null, aceptado_at = now() where id = v_e.id;
  return v_e.comercio_id;
end $$;

-- Quitar a alguien (el dueño) o salirse (el mismo empleado)
create or replace function public.quitar_empleado(p_empleado uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from empleados_comercio e where e.id = p_empleado and (public.es_dueno_comercio(e.comercio_id) or e.user_id = auth.uid());
  if not found then raise exception 'No encontramos a esa persona'; end if;
end $$;

create or replace function public.permiso_inventario_empleado(p_empleado uuid, p_puede boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update empleados_comercio e set puede_inventario = p_puede where e.id = p_empleado and public.es_dueno_comercio(e.comercio_id);
  if not found then raise exception 'Solo el dueño del negocio'; end if;
end $$;

revoke execute on function public.estado_mostrador(uuid, text, text) from public, anon;
revoke execute on function public.invitar_empleado(uuid, text, boolean) from public, anon;
revoke execute on function public.aceptar_empleo(text) from public, anon;
revoke execute on function public.quitar_empleado(uuid) from public, anon;
revoke execute on function public.permiso_inventario_empleado(uuid, boolean) from public, anon;
grant execute on function public.estado_mostrador(uuid, text, text), public.invitar_empleado(uuid, text, boolean),
  public.aceptar_empleo(text), public.quitar_empleado(uuid), public.permiso_inventario_empleado(uuid, boolean) to authenticated;
grant execute on function public.info_empleo(text) to anon, authenticated;

-- Las acciones del Mostrador aceptan también al empleado (mismo código de antes; solo cambia
-- "es el dueño" por "puede atender")
CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido(p_pedido uuid, p_estado text, p_motivo text DEFAULT NULL::text)
 RETURNS pedidos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_p       public.pedidos;
  v_uid     uuid := auth.uid();
  v_dueno   boolean;
  v_admin   boolean := public.es_admin();
  v_rep     boolean;
  v_ok      boolean := false;
  v_cuenta_id uuid;
  v_saldo   numeric;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado in ('entregado','cancelado') then raise exception 'El pedido ya está cerrado'; end if;

  v_dueno := public.puede_atender(v_p.comercio_id);
  v_rep := v_p.quien_reparte = 'repartidor_red' and v_p.repartidor_id = v_uid;

  v_ok := v_admin or case p_estado
    when 'preparando' then v_dueno and v_p.estado = 'recibido'
    when 'listo'      then v_dueno and v_p.estado in ('recibido','preparando')
    when 'en_camino'  then v_p.estado = 'listo' and (
                             (v_dueno and v_p.quien_reparte = 'comercio_propio') or v_rep)
    when 'entregado'  then (v_dueno and v_p.quien_reparte = 'cliente_retira' and v_p.estado = 'listo')
                        or (v_dueno and v_p.quien_reparte = 'comercio_propio' and v_p.estado = 'en_camino')
                        or (v_rep and v_p.estado = 'en_camino')
    when 'cancelado'  then v_dueno or (v_p.cliente_id = v_uid and v_p.estado = 'recibido')
    else false
  end;
  if not v_ok then
    if p_estado = 'cancelado' and v_p.cliente_id = v_uid then
      raise exception 'El negocio ya empezó tu pedido. Pedile que lo cancele desde "Pedir un cambio o cancelar".';
    end if;
    raise exception 'No podés cambiar este pedido a "%"', p_estado;
  end if;
  if p_estado = 'cancelado' and (v_dueno or v_admin) and v_p.cliente_id <> v_uid and char_length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Contale al vecino por qué cancelás';
  end if;

  if p_estado = 'cancelado' then
    update productos_servicios ps set stock = ps.stock + i.cantidad
      from pedido_items i
     where i.pedido_id = v_p.id and i.producto_id = ps.id and ps.stock is not null;
    if v_p.metodo_pago = 'fiado' then
      update cuentas_fiado set saldo_actual = greatest(saldo_actual - v_p.total, 0)
       where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id
      returning id, saldo_actual into v_cuenta_id, v_saldo;
      if v_cuenta_id is not null then
        insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
        values (v_cuenta_id, v_p.id, 'anulacion', v_p.total, 'Pedido #' || v_p.codigo_retiro || ' cancelado: se anula el cargo', v_saldo, v_uid);
      end if;
    end if;
  end if;

  update pedidos set
    estado = p_estado,
    preparando_at = case when p_estado = 'preparando' then now() else preparando_at end,
    listo_at      = case when p_estado = 'listo' then now() else listo_at end,
    en_camino_at  = case when p_estado = 'en_camino' then now() else en_camino_at end,
    entregado_at  = case when p_estado = 'entregado' then now() else entregado_at end,
    cancelado_at  = case when p_estado = 'cancelado' then now() else cancelado_at end,
    motivo_cancelacion = case when p_estado = 'cancelado' then left(nullif(trim(p_motivo), ''), 300) else motivo_cancelacion end,
    cancelado_por = case when p_estado <> 'cancelado' then cancelado_por
                         when v_p.cliente_id = v_uid then 'cliente'
                         when v_dueno then 'comercio' when v_rep then 'repartidor' else 'admin' end,
    solicitud_cliente = case when p_estado in ('cancelado','entregado','en_camino') then null else solicitud_cliente end,
    eta_entrega_at = case
      when p_estado = 'listo' and tipo_entrega = 'domicilio' then now() + make_interval(mins => minutos_reparto(anillo))
      when p_estado = 'listo' then now()
      when p_estado = 'en_camino' then now() + make_interval(mins => minutos_reparto(anillo))
      else eta_entrega_at end
  where id = v_p.id
  returning * into v_p;
  return v_p;
end $function$;

CREATE OR REPLACE FUNCTION public.actualizar_estado_cita(p_cita uuid, p_estado text)
 RETURNS citas
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_c     public.citas;
  v_dueno boolean;
  v_ok    boolean;
begin
  select * into v_c from citas where id = p_cita for update;
  if not found then raise exception 'Cita no encontrada'; end if;
  if v_c.estado in ('completada','cancelada') then raise exception 'La cita ya está cerrada'; end if;
  v_dueno := public.puede_atender(v_c.comercio_id) or public.es_admin();

  v_ok := case p_estado
    when 'confirmada'  then v_dueno and v_c.estado = 'pendiente'
    when 'en_atencion' then v_dueno and v_c.estado in ('pendiente','confirmada')
    when 'completada'  then v_dueno and v_c.estado in ('confirmada','en_atencion')
    when 'cancelada'   then v_dueno or (v_c.cliente_id = auth.uid() and v_c.estado in ('pendiente','confirmada'))
    else false end;
  if not v_ok then raise exception 'No podés cambiar esta cita a "%"', p_estado; end if;

  update citas set estado = p_estado,
         cancelada_por = case when p_estado = 'cancelada' then case when v_dueno then 'comercio' else 'cliente' end end
   where id = p_cita returning * into v_c;
  return v_c;
end $function$;

CREATE OR REPLACE FUNCTION public.marcar_pago_verificado(p_pedido uuid, p_ok boolean)
 RETURNS pedidos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_p public.pedidos;
begin
  update pedidos p set pago_verificado = p_ok
   where p.id = p_pedido and (public.es_admin() or public.puede_atender(p.comercio_id))
  returning * into v_p;
  if not found then raise exception 'Sin permiso'; end if;
  return v_p;
end $function$;

CREATE OR REPLACE FUNCTION public.comercio_editar_pedido(p_pedido uuid, p_items jsonb, p_motivo text DEFAULT NULL::text)
 RETURNS pedidos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_p        public.pedidos;
  v_it       public.pedido_items;
  v_nueva    int;
  v_quitado  text := '';
  v_subtotal numeric;
  v_total    numeric;
  v_delta    numeric;
  v_cuenta   public.cuentas_fiado;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede editar el pedido'; end if;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Este pedido ya salió o está cerrado'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Cambios no válidos'; end if;

  for v_it in select * from pedido_items where pedido_id = v_p.id for update loop
    select (x ->> 'cantidad')::int into v_nueva from jsonb_array_elements(p_items) x where (x ->> 'id')::uuid = v_it.id;
    if v_nueva is null or v_nueva = v_it.cantidad then continue; end if;
    if v_nueva < 0 or v_nueva > v_it.cantidad then raise exception 'Solo podés quitar productos o bajar cantidades. Para agregar, que el vecino cambie su pedido.'; end if;
    if v_it.producto_id is not null then
      update productos_servicios set stock = stock + (v_it.cantidad - v_nueva) where id = v_it.producto_id and stock is not null;
    end if;
    v_quitado := v_quitado || case when v_quitado = '' then '' else ', ' end ||
                 case when v_nueva = 0 then 'sin ' || v_it.nombre else v_nueva || '× ' || v_it.nombre || ' (eran ' || v_it.cantidad || ')' end;
    if v_nueva = 0 then delete from pedido_items where id = v_it.id;
    else update pedido_items set cantidad = v_nueva, subtotal = precio_unitario * v_nueva where id = v_it.id; end if;
  end loop;

  if v_quitado = '' then raise exception 'No cambiaste nada'; end if;
  if not exists (select 1 from pedido_items where pedido_id = v_p.id) then
    raise exception 'Si no queda ningún producto, mejor cancelá el pedido';
  end if;

  select coalesce(sum(subtotal), 0) into v_subtotal from pedido_items where pedido_id = v_p.id;
  v_total := v_subtotal + v_p.costo_envio_cliente;
  v_delta := v_total - v_p.total;

  if v_p.metodo_pago = 'fiado' and v_delta < 0 then
    select * into v_cuenta from cuentas_fiado where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id for update;
    if found then
      update cuentas_fiado set saldo_actual = greatest(saldo_actual + v_delta, 0) where id = v_cuenta.id returning * into v_cuenta;
      insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
      values (v_cuenta.id, v_p.id, 'anulacion', abs(v_delta), 'Pedido #' || v_p.codigo_retiro || ': el negocio quitó ' || v_quitado, v_cuenta.saldo_actual, auth.uid());
    end if;
  end if;

  update pedidos set subtotal = v_subtotal, total = v_total,
         vuelto = case when metodo_pago = 'efectivo' and paga_con is not null then paga_con - v_total else vuelto end,
         modificado_at = now(),
         ultimo_cambio = left('El negocio cambió tu pedido: ' || v_quitado || coalesce(' — ' || nullif(trim(p_motivo), ''), '') ||
                         case when metodo_pago = 'transferencia' and v_delta < 0 then ' (te devuelve $' || to_char(-v_delta, 'FM990.00') || ')' else '' end, 300)
   where id = v_p.id returning * into v_p;
  return v_p;
end $function$;

CREATE OR REPLACE FUNCTION public.ofrecer_pedido_a_otras(p_pedido uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_p public.pedidos;
  v_n int;
  v_vecinas text[];
  v_grupo text;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo la tienda del pedido puede ofrecerlo'; end if;
  select coalesce(vecinas, '{}'), grupo into v_vecinas, v_grupo from colonias where id = v_p.colonia_id;
  if v_p.estado <> 'cancelado' then raise exception 'Primero cancelá el pedido'; end if;
  if v_p.traspasado_a is not null then raise exception 'Este pedido ya pasó a otra tienda'; end if;

  insert into ofertas_traspaso (pedido_id, comercio_id)
  select v_p.id, c.id
    from comercios c
   where c.id <> v_p.comercio_id and c.estado_aprobacion = 'activo' and c.owner_id is not null
     and c.categoria = 'comida' and c.estado_tienda <> 'cerrado'
     and (c.colonia_id = v_p.colonia_id
          or (select grupo from colonias where id = c.colonia_id) = v_grupo
          or c.colonia_id = any (v_vecinas))
     and (v_p.tipo_entrega = 'retiro' or c.acepta_domicilio)
   order by case anillo_entre(v_p.colonia_id, c.colonia_id) when 'local' then 0 when 'etapa' then 1 else 2 end,
            (c.subcategoria = (select subcategoria from comercios where id = v_p.comercio_id)) desc
   limit 8
  on conflict (pedido_id, comercio_id) do nothing;
  get diagnostics v_n = row_count;
  update pedidos set buscando_otra_tienda = v_n > 0 where id = v_p.id;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION public.responder_pregunta(p_pregunta uuid, p_comercio uuid, p_tiene boolean, p_precio numeric DEFAULT NULL::numeric, p_nota text DEFAULT NULL::text, p_agregar_nombre text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_preg public.preguntas_tienda;
  v_prod uuid;
begin
  if not public.puede_atender(p_comercio) then raise exception 'Solo el negocio puede responder'; end if;
  select * into v_preg from public.preguntas_tienda where id = p_pregunta;
  if not found or not (p_comercio = any (v_preg.comercios)) then raise exception 'Esta pregunta no es para tu negocio'; end if;
  if v_preg.expira_at < now() then raise exception 'La pregunta ya venció'; end if;
  if p_precio is not null and (p_precio < 0 or p_precio > 9999) then raise exception 'Precio no válido'; end if;
  -- Agregar el producto al inventario solo si quien responde puede tocar el inventario
  if p_tiene and p_precio is not null and char_length(trim(coalesce(p_agregar_nombre, ''))) >= 2 and public.puede_inventario(p_comercio) then
    insert into public.productos_servicios (comercio_id, nombre, precio, tipo, orden)
    values (p_comercio, left(trim(p_agregar_nombre), 100), round(p_precio, 2), 'producto', 999)
    returning id into v_prod;
  end if;
  insert into public.respuestas_pregunta (pregunta_id, comercio_id, tiene, precio, nota, producto_id)
  values (p_pregunta, p_comercio, p_tiene, case when p_tiene then round(p_precio, 2) end, nullif(left(trim(coalesce(p_nota, '')), 120), ''), v_prod)
  on conflict (pregunta_id, comercio_id) do update
    set tiene = excluded.tiene, precio = excluded.precio, nota = excluded.nota,
        producto_id = coalesce(excluded.producto_id, public.respuestas_pregunta.producto_id), created_at = now();
  return jsonb_build_object('producto_id', v_prod);
end $function$;

CREATE OR REPLACE FUNCTION public.responder_traspaso(p_oferta uuid, p_acepta boolean, p_total numeric DEFAULT NULL::numeric, p_nota text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_o public.ofertas_traspaso;
begin
  select * into v_o from ofertas_traspaso where id = p_oferta for update;
  if not found or not public.puede_atender(v_o.comercio_id) then raise exception 'Oferta no encontrada'; end if;
  if v_o.estado not in ('pendiente','acepta') or v_o.expira_at < now() then raise exception 'Este pedido ya no está disponible'; end if;
  if p_acepta and (p_total is null or p_total <= 0 or p_total > 9999) then raise exception 'Escribí cuánto le cobrarías'; end if;
  update ofertas_traspaso set estado = case when p_acepta then 'acepta' else 'rechaza' end,
         total = case when p_acepta then round(p_total, 2) end,
         nota = nullif(left(trim(coalesce(p_nota, '')), 120), ''), respondida_at = now()
   where id = v_o.id;
end $function$;

CREATE OR REPLACE FUNCTION public.traspasos_para_mi(p_comercio uuid)
 RETURNS TABLE(oferta_id uuid, estado text, total numeric, nota text, created_at timestamp with time zone, expira_at timestamp with time zone, colonia_id text, tipo_entrega text, items jsonb, subtotal_original numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.id, o.estado, o.total, o.nota, o.created_at, o.expira_at, p.colonia_id, p.tipo_entrega,
         coalesce((select jsonb_agg(jsonb_build_object('nombre', i.nombre, 'cantidad', i.cantidad)) from pedido_items i where i.pedido_id = p.id), '[]'::jsonb),
         p.subtotal
    from ofertas_traspaso o join pedidos p on p.id = o.pedido_id
   where o.comercio_id = p_comercio and public.puede_atender(p_comercio)
     and o.estado in ('pendiente','acepta') and o.expira_at > now() and p.traspasado_a is null
   order by o.created_at desc
$function$;

-- =============================================================================
-- 9q · LOS VECINOS TAMBIÉN INVITAN (migración 020)
-- =============================================================================
alter table public.perfiles add column if not exists codigo_invitacion text;
create unique index if not exists perfiles_codigo_invitacion_idx on public.perfiles (codigo_invitacion);

create table if not exists public.invitaciones_vecinos (
  id           uuid primary key default gen_random_uuid(),
  invitador_id uuid not null references public.perfiles(id) on delete cascade,
  perfil_id    uuid not null references public.perfiles(id) on delete cascade,
  tipo         text not null check (tipo in ('cliente','comercio')),
  ya_usuario   boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (perfil_id, tipo)
);
create index if not exists invitaciones_vecinos_invitador_idx on public.invitaciones_vecinos (invitador_id, tipo);
alter table public.invitaciones_vecinos enable row level security;
drop policy if exists invitaciones_vecinos_leer on public.invitaciones_vecinos;
create policy invitaciones_vecinos_leer on public.invitaciones_vecinos for select to authenticated
  using (invitador_id = (select auth.uid()) or perfil_id = (select auth.uid()) or public.es_admin());
revoke insert, update, delete on public.invitaciones_vecinos from anon, authenticated;

-- Mi código (se crea la primera vez)
create or replace function public.mi_codigo_invitacion() returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if auth.uid() is null then raise exception 'Necesitás una sesión'; end if;
  select codigo_invitacion into c from perfiles where id = auth.uid();
  if c is not null then return c; end if;
  loop
    c := (select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + floor(random() * 31)::int, 1), '') from generate_series(1, 7));
    exit when not exists (select 1 from perfiles where codigo_invitacion = c);
  end loop;
  update perfiles set codigo_invitacion = c where id = auth.uid();
  return c;
end $$;

-- Quien abre el enlace ve solo el primer nombre y el vecindario de quien invita
create or replace function public.info_invitacion_vecino(p_codigo text)
returns table (nombre text, colonia_id text)
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(split_part(trim(coalesce(p.nombre, '')), ' ', 1), ''), 'Un vecino'), p.colonia_id
    from perfiles p
   where p.codigo_invitacion = upper(trim(p_codigo)) and p.estado = 'activo'
$$;

create or replace function public.aceptar_invitacion_vecino(p_codigo text, p_tipo text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_inv uuid; v_usuario auth.users;
begin
  if v_uid is null then raise exception 'Necesitás una sesión'; end if;
  if p_tipo not in ('cliente','comercio') then raise exception 'Invitación no válida'; end if;
  select id into v_inv from perfiles where codigo_invitacion = upper(trim(p_codigo)) and estado = 'activo';
  if v_inv is null or v_inv = v_uid then return false; end if;   -- código malo o la persona probando su propio enlace
  select * into v_usuario from auth.users where id = v_uid;
  -- Negocio: solo con cuenta y si lo registró hace poco (después de recibir el enlace)
  if p_tipo = 'comercio' and (coalesce(v_usuario.is_anonymous, true)
      or not exists (select 1 from comercios where owner_id = v_uid and created_at > now() - interval '2 days')) then return false; end if;
  insert into invitaciones_vecinos (invitador_id, perfil_id, tipo, ya_usuario)
  values (v_inv, v_uid, p_tipo, v_usuario.created_at < now() - interval '1 day')
  on conflict (perfil_id, tipo) do nothing;
  return found;
end $$;

-- Cuántos llegaron por mi enlace
create or replace function public.mis_invitados_vecino()
returns table (tipo text, total int, nuevos int)
language sql stable security definer set search_path = public as $$
  select t.tipo, count(i.id)::int, (count(i.id) filter (where not i.ya_usuario))::int
    from (values ('cliente'), ('comercio')) t(tipo)
    left join invitaciones_vecinos i on i.tipo = t.tipo and i.invitador_id = auth.uid()
   group by t.tipo
$$;

revoke execute on function public.mi_codigo_invitacion(), public.info_invitacion_vecino(text),
  public.aceptar_invitacion_vecino(text, text), public.mis_invitados_vecino() from public;
grant execute on function public.info_invitacion_vecino(text) to anon, authenticated;
grant execute on function public.mi_codigo_invitacion(), public.aceptar_invitacion_vecino(text, text), public.mis_invitados_vecino() to authenticated;
revoke execute on function public.mi_codigo_invitacion(), public.aceptar_invitacion_vecino(text, text), public.mis_invitados_vecino() from anon;

-- =============================================================================
-- 9r · ALQUILERES Y OTROS RUBROS (migración 021)
-- =============================================================================

insert into public.categorias (slug, nombre, icono, pestana_app, orden) values
  ('alquileres', 'Alquileres', 'key-round', 'barrio_servicios', 13)
on conflict (slug) do update set nombre = excluded.nombre, icono = excluded.icono, pestana_app = excluded.pestana_app, orden = excluded.orden, activa = true;

insert into public.subcategorias (categoria_id, slug, nombre, icono, flujo, modalidades, cobro, orden)
select c.id, v.slug, v.nombre, v.icono, v.flujo::public.flujo_tipo, v.modalidades, v.cobro, v.orden
  from (values
  ('alquileres', 'alquiler-casas',        'Casas y apartamentos',               'house',          'encargo',             '{}'::text[], 'precio_fijo', 1),
  ('alquileres', 'alquiler-cuartos',      'Cuartos y mesones',                  'bed-double',     'encargo',             '{}'::text[], 'precio_fijo', 2),
  ('alquileres', 'alquiler-locales',      'Locales y bodegas',                  'warehouse',      'encargo',             '{}'::text[], 'precio_fijo', 3),
  ('alquileres', 'alquiler-cocheras',     'Cocheras y parqueo',                 'car-front',      'encargo',             '{}'::text[], 'precio_fijo', 4),
  ('alquileres', 'alquiler-vehiculos',    'Camiones, pick-up y microbuses',     'truck',          'cotizacion_servicio', array['a_domicilio']::text[], 'cotizacion', 5),
  ('alquileres', 'alquiler-herramientas', 'Herramientas y maquinaria',          'drill',          'cotizacion_servicio', array['retiro_local']::text[], 'cotizacion', 6),
  ('alquileres', 'alquiler-trajes',       'Trajes, vestidos y disfraces',       'shirt',          'cotizacion_servicio', array['retiro_local']::text[], 'cotizacion', 7),
  ('fletes',     'viajes-excursiones',    'Viajes y excursiones en microbús',   'bus',            'cotizacion_servicio', array['a_domicilio']::text[], 'cotizacion', 4),
  ('fletes',     'compras-mercado',       'Compras al mercado por encargo',     'shopping-basket','encargo',             array['a_domicilio']::text[], 'precio_fijo', 5),
  ('alimentos',  'tortas-licuados',       'Tortas, licuados y sorbetería',      'ice-cream-cone', 'carrito_productos',   array['retiro_local','a_domicilio']::text[], 'precio_fijo', 9)
  ) as v(cat, slug, nombre, icono, flujo, modalidades, cobro, orden)
  join public.categorias c on c.slug = v.cat
on conflict (slug) do update set categoria_id = excluded.categoria_id, nombre = excluded.nombre, icono = excluded.icono,
  flujo = excluded.flujo, modalidades = excluded.modalidades, cobro = excluded.cobro, orden = excluded.orden, activa = true;

alter table public.productos_servicios add column if not exists periodo text;
alter table public.productos_servicios drop constraint if exists productos_periodo_check;
alter table public.productos_servicios add constraint productos_periodo_check check (periodo is null or periodo in ('mes','semana','dia','noche'));

-- Arreglo de la 019: el empleado con permiso de inventario también usa +10 / Agotado / Disponible
create or replace function public.ajustar_stock(p_producto uuid, p_modo text, p_cantidad int default 0)
returns public.productos_servicios
language plpgsql security definer set search_path = public as $$
declare v_r public.productos_servicios;
begin
  update productos_servicios ps set stock = case p_modo
      when 'sumar' then greatest(coalesce(ps.stock, 0) + p_cantidad, 0)
      when 'fijar' then greatest(p_cantidad, 0)
      when 'agotado' then 0
      when 'ilimitado' then null
      else ps.stock end
   where ps.id = p_producto
     and (public.es_admin() or public.puede_inventario(ps.comercio_id))
  returning * into v_r;
  if not found then raise exception 'Sin permiso o producto inexistente'; end if;
  return v_r;
end $$;

-- =============================================================================
-- 9s · PERFIL DEL NEGOCIO Y RESEÑAS (migración 022)
-- =============================================================================

alter table public.comercios add column if not exists lo_especial text;
alter table public.comercios add column if not exists horario_semana jsonb;
alter table public.comercios add column if not exists telefono_mayoreo text;
alter table public.comercios add column if not exists nota_mayoreo text;
alter table public.comercios add column if not exists valoracion numeric(2,1);
alter table public.comercios add column if not exists num_resenas int not null default 0;
alter table public.comercios drop constraint if exists comercios_lo_especial_check;
alter table public.comercios add constraint comercios_lo_especial_check check (lo_especial is null or char_length(lo_especial) <= 160);
alter table public.comercios drop constraint if exists comercios_nota_mayoreo_check;
alter table public.comercios add constraint comercios_nota_mayoreo_check check (nota_mayoreo is null or char_length(nota_mayoreo) <= 200);
alter table public.comercios drop constraint if exists comercios_telefono_mayoreo_check;
alter table public.comercios add constraint comercios_telefono_mayoreo_check check (telefono_mayoreo is null or char_length(telefono_mayoreo) <= 20);
alter table public.comercios drop constraint if exists comercios_horario_semana_check;
alter table public.comercios add constraint comercios_horario_semana_check check (horario_semana is null or (jsonb_typeof(horario_semana) = 'array' and jsonb_array_length(horario_semana) = 7));

-- valoracion y num_resenas solo los cambia la base (al escribir/ocultar reseñas)
create or replace function public.proteger_valoracion() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('red.resenas', true), '') <> '1' then
    new.valoracion := old.valoracion;
    new.num_resenas := old.num_resenas;
  end if;
  return new;
end $$;
drop trigger if exists comercios_proteger_valoracion on public.comercios;
create trigger comercios_proteger_valoracion before update on public.comercios
for each row execute function public.proteger_valoracion();

create table if not exists public.resenas (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  autor_id     uuid not null references public.perfiles(id) on delete cascade,
  estrellas    smallint not null check (estrellas between 1 and 5),
  texto        text check (texto is null or char_length(texto) <= 500),
  verificada   boolean not null default false,
  respuesta    text check (respuesta is null or char_length(respuesta) <= 300),
  respuesta_at timestamptz,
  oculta       boolean not null default false,
  reportes     int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (comercio_id, autor_id)
);
create index if not exists resenas_comercio_idx on public.resenas (comercio_id, created_at desc) where not oculta;
alter table public.resenas enable row level security;
-- Sin acceso directo: se lee y escribe con las funciones de abajo (no se exponen datos del autor)
revoke all on public.resenas from anon, authenticated;

create or replace function public.recalcular_valoracion(p_comercio uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('red.resenas', '1', true);
  update comercios c set
    valoracion = (select round(avg(estrellas)::numeric, 1) from resenas r where r.comercio_id = c.id and not r.oculta),
    num_resenas = (select count(*) from resenas r where r.comercio_id = c.id and not r.oculta)
  where c.id = p_comercio;
  perform set_config('red.resenas', '', true);
end $$;
revoke execute on function public.recalcular_valoracion(uuid) from public, anon, authenticated;

-- Reseñas visibles de un negocio: primer nombre e inicial del autor, nada más
create or replace function public.resenas_de(p_comercio uuid)
returns table (id uuid, autor text, estrellas smallint, texto text, verificada boolean, respuesta text,
               respuesta_at timestamptz, created_at timestamptz, updated_at timestamptz, es_mia boolean)
language sql stable security definer set search_path = public as $$
  select r.id,
         coalesce(nullif(split_part(trim(coalesce(p.nombre, '')), ' ', 1), '') ||
                  coalesce(' ' || nullif(left(split_part(trim(coalesce(p.nombre, '')), ' ', 2), 1), '') || '.', ''), 'Vecino'),
         r.estrellas, r.texto, r.verificada, r.respuesta, r.respuesta_at, r.created_at, r.updated_at, r.autor_id = auth.uid()
    from resenas r join perfiles p on p.id = r.autor_id
   where r.comercio_id = p_comercio and (not r.oculta or r.autor_id = auth.uid())
   order by (r.autor_id = auth.uid()) desc, (r.texto is not null) desc, r.created_at desc
   limit 100
$$;

create or replace function public.escribir_resena(p_comercio uuid, p_estrellas int, p_texto text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_verif boolean;
begin
  if not public.es_cuenta_real() then raise exception 'Para dejar una reseña, entrá con tu cuenta de Google'; end if;
  if p_estrellas is null or p_estrellas not between 1 and 5 then raise exception 'Elegí de 1 a 5 estrellas'; end if;
  if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo') then raise exception 'Negocio no encontrado'; end if;
  if public.puede_atender(p_comercio) then raise exception 'No podés reseñar tu propio negocio'; end if;
  if (select count(*) from resenas where autor_id = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'Escribiste muchas reseñas hoy. Probá mañana.'; end if;
  v_verif := exists (select 1 from pedidos where comercio_id = p_comercio and cliente_id = v_uid and estado = 'entregado')
          or exists (select 1 from citas where comercio_id = p_comercio and cliente_id = v_uid and estado = 'completada');
  insert into resenas (comercio_id, autor_id, estrellas, texto, verificada)
  values (p_comercio, v_uid, p_estrellas, nullif(left(trim(coalesce(p_texto, '')), 500), ''), v_verif)
  on conflict (comercio_id, autor_id) do update
    set estrellas = excluded.estrellas, texto = excluded.texto, verificada = excluded.verificada, updated_at = now();
  perform public.recalcular_valoracion(p_comercio);
end $$;

create or replace function public.borrar_mi_resena(p_comercio uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from resenas where comercio_id = p_comercio and autor_id = auth.uid();
  perform public.recalcular_valoracion(p_comercio);
end $$;

-- El dueño responde (una respuesta por reseña, la puede cambiar o quitar)
create or replace function public.responder_resena(p_resena uuid, p_texto text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update resenas r set respuesta = nullif(left(trim(coalesce(p_texto, '')), 300), ''),
         respuesta_at = case when nullif(trim(coalesce(p_texto, '')), '') is null then null else now() end
   where r.id = p_resena and public.es_dueno_comercio(r.comercio_id);
  if not found then raise exception 'Solo el dueño del negocio responde'; end if;
end $$;

-- Reportar una reseña (ofensiva, falsa, con datos personales). Queda para el coordinador.
create or replace function public.reportar_resena(p_resena uuid, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_r public.resenas;
begin
  if auth.uid() is null then raise exception 'Necesitás una sesión'; end if;
  select * into v_r from resenas where id = p_resena;
  if not found then raise exception 'Reseña no encontrada'; end if;
  update resenas set reportes = reportes + 1 where id = p_resena;
  insert into reportes (perfil_id, tipo, mensaje, contexto)
  values (auth.uid(), 'otro', left('Reseña reportada: ' || coalesce(nullif(trim(p_motivo), ''), 'sin motivo'), 1000),
          jsonb_build_object('resena_id', v_r.id, 'comercio_id', v_r.comercio_id, 'estrellas', v_r.estrellas, 'texto', left(coalesce(v_r.texto, ''), 500)));
end $$;

-- El coordinador oculta o vuelve a mostrar una reseña
create or replace function public.admin_ocultar_resena(p_resena uuid, p_oculta boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_c uuid;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  update resenas set oculta = p_oculta where id = p_resena returning comercio_id into v_c;
  if v_c is null then raise exception 'Reseña no encontrada'; end if;
  perform public.recalcular_valoracion(v_c);
end $$;

revoke execute on function public.resenas_de(uuid), public.escribir_resena(uuid, int, text), public.borrar_mi_resena(uuid),
  public.responder_resena(uuid, text), public.reportar_resena(uuid, text), public.admin_ocultar_resena(uuid, boolean) from public;
grant execute on function public.resenas_de(uuid) to anon, authenticated;
grant execute on function public.escribir_resena(uuid, int, text), public.borrar_mi_resena(uuid), public.responder_resena(uuid, text),
  public.reportar_resena(uuid, text), public.admin_ocultar_resena(uuid, boolean) to authenticated;
revoke execute on function public.escribir_resena(uuid, int, text), public.borrar_mi_resena(uuid), public.responder_resena(uuid, text),
  public.reportar_resena(uuid, text), public.admin_ocultar_resena(uuid, boolean) from anon;

-- =============================================================================
-- 9t · COMENTARIOS DE RESEÑAS PRIVADOS (migración 023)
-- =============================================================================
insert into public.config_red (clave, valor) values ('resenas_publicas', 'false'), ('resenas_para_comercios', 'false')
on conflict (clave) do nothing;

alter table public.comercios add column if not exists resenas_visibles boolean not null default false;

-- valoracion/num_resenas los mantiene la base; resenas_visibles solo lo cambia el coordinador
create or replace function public.proteger_valoracion() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('red.resenas', true), '') <> '1' then
    new.valoracion := old.valoracion;
    new.num_resenas := old.num_resenas;
  end if;
  if new.resenas_visibles is distinct from old.resenas_visibles and not public.es_admin() then
    new.resenas_visibles := old.resenas_visibles;
  end if;
  return new;
end $$;

-- ¿Quien pregunta puede leer los comentarios de este negocio?
create or replace function public.comentarios_visibles(p_comercio uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_admin()
      or public.config_bool('resenas_publicas')
      or coalesce((select resenas_visibles from comercios where id = p_comercio), false)
      or (public.config_bool('resenas_para_comercios') and public.puede_atender(p_comercio))
$$;

-- Sin permiso, solo se devuelve la reseña propia
create or replace function public.resenas_de(p_comercio uuid)
returns table (id uuid, autor text, estrellas smallint, texto text, verificada boolean, respuesta text,
               respuesta_at timestamptz, created_at timestamptz, updated_at timestamptz, es_mia boolean)
language sql stable security definer set search_path = public as $$
  select r.id,
         coalesce(nullif(split_part(trim(coalesce(p.nombre, '')), ' ', 1), '') ||
                  coalesce(' ' || nullif(left(split_part(trim(coalesce(p.nombre, '')), ' ', 2), 1), '') || '.', ''), 'Vecino'),
         r.estrellas, r.texto, r.verificada, r.respuesta, r.respuesta_at, r.created_at, r.updated_at, r.autor_id = auth.uid()
    from resenas r join perfiles p on p.id = r.autor_id
   where r.comercio_id = p_comercio
     and (r.autor_id = auth.uid() or (not r.oculta and public.comentarios_visibles(p_comercio)))
   order by (r.autor_id = auth.uid()) desc, (r.texto is not null) desc, r.created_at desc
   limit 100
$$;

-- El dueño solo responde lo que puede leer
create or replace function public.responder_resena(p_resena uuid, p_texto text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update resenas r set respuesta = nullif(left(trim(coalesce(p_texto, '')), 300), ''),
         respuesta_at = case when nullif(trim(coalesce(p_texto, '')), '') is null then null else now() end
   where r.id = p_resena and public.es_dueno_comercio(r.comercio_id) and public.comentarios_visibles(r.comercio_id);
  if not found then raise exception 'Solo el dueño del negocio responde'; end if;
end $$;

-- Panel del coordinador: todas las reseñas con nombre completo y negocio
create or replace function public.admin_resenas(p_filtro text default 'todas', p_limite int default 200)
returns table (id uuid, comercio_id uuid, comercio text, resenas_visibles boolean, autor text, estrellas smallint, texto text,
               verificada boolean, oculta boolean, reportes int, respuesta text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  return query
    select r.id, c.id, c.nombre, c.resenas_visibles, coalesce(nullif(trim(p.nombre), ''), 'Sin nombre'), r.estrellas, r.texto,
           r.verificada, r.oculta, r.reportes, r.respuesta, r.created_at
      from resenas r join comercios c on c.id = r.comercio_id join perfiles p on p.id = r.autor_id
     where case p_filtro when 'reportadas' then r.reportes > 0 when 'ocultas' then r.oculta when 'con_texto' then r.texto is not null else true end
     order by r.created_at desc
     limit least(greatest(coalesce(p_limite, 200), 1), 500);
end $$;

create or replace function public.admin_resenas_negocio(p_comercio uuid, p_visibles boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  update comercios set resenas_visibles = p_visibles where id = p_comercio;
end $$;

-- Ajustes globales que puede cambiar el coordinador
create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos', 'soporte_whatsapp', 'resenas_publicas', 'resenas_para_comercios') then raise exception 'Ajuste desconocido'; end if;
  if p_clave = 'soporte_whatsapp' and not (p_valor = 'null'::jsonb or (jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '^[0-9]{8,15}$')) then
    raise exception 'Escribí el número con código de país, solo números (ej. 50370000000)';
  end if;
  if p_clave in ('resenas_publicas', 'resenas_para_comercios') and jsonb_typeof(p_valor) <> 'boolean' then raise exception 'Valor no válido'; end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;

revoke execute on function public.comentarios_visibles(uuid), public.admin_resenas(text, int), public.admin_resenas_negocio(uuid, boolean) from public;
grant execute on function public.comentarios_visibles(uuid) to anon, authenticated;
grant execute on function public.admin_resenas(text, int), public.admin_resenas_negocio(uuid, boolean) to authenticated;
revoke execute on function public.admin_resenas(text, int), public.admin_resenas_negocio(uuid, boolean) from anon;

-- =============================================================================
-- 9u · INTERRUPTOR GENERAL DE RESEÑAS (migración 024)
-- =============================================================================

insert into public.config_red (clave, valor) values ('resenas_activas', 'false')
on conflict (clave) do nothing;

create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos', 'soporte_whatsapp', 'resenas_publicas', 'resenas_para_comercios', 'resenas_activas') then raise exception 'Ajuste desconocido'; end if;
  if p_clave = 'soporte_whatsapp' and not (p_valor = 'null'::jsonb or (jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '^[0-9]{8,15}$')) then
    raise exception 'Escribí el número con código de país, solo números (ej. 50370000000)';
  end if;
  if p_clave in ('resenas_publicas', 'resenas_para_comercios', 'resenas_activas') and jsonb_typeof(p_valor) <> 'boolean' then raise exception 'Valor no válido'; end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;

-- Con las reseñas apagadas no se puede escribir ninguna
create or replace function public.escribir_resena(p_comercio uuid, p_estrellas int, p_texto text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_verif boolean;
begin
  if not public.config_bool('resenas_activas') then raise exception 'Las reseñas no están disponibles por ahora'; end if;
  if not public.es_cuenta_real() then raise exception 'Para dejar una reseña, entrá con tu cuenta de Google'; end if;
  if p_estrellas is null or p_estrellas not between 1 and 5 then raise exception 'Elegí de 1 a 5 estrellas'; end if;
  if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo') then raise exception 'Negocio no encontrado'; end if;
  if public.puede_atender(p_comercio) then raise exception 'No podés reseñar tu propio negocio'; end if;
  if (select count(*) from resenas where autor_id = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'Escribiste muchas reseñas hoy. Probá mañana.'; end if;
  v_verif := exists (select 1 from pedidos where comercio_id = p_comercio and cliente_id = v_uid and estado = 'entregado')
          or exists (select 1 from citas where comercio_id = p_comercio and cliente_id = v_uid and estado = 'completada');
  insert into resenas (comercio_id, autor_id, estrellas, texto, verificada)
  values (p_comercio, v_uid, p_estrellas, nullif(left(trim(coalesce(p_texto, '')), 500), ''), v_verif)
  on conflict (comercio_id, autor_id) do update
    set estrellas = excluded.estrellas, texto = excluded.texto, verificada = excluded.verificada, updated_at = now();
  perform public.recalcular_valoracion(p_comercio);
end $$;

-- =============================================================================
-- 9v · CHAT DEL PEDIDO Y TELÉFONOS OCULTOS (migración 025)
-- =============================================================================

-- ---------- Teléfonos fuera de pedidos ----------
create table if not exists public.pedido_contactos (
  pedido_id uuid primary key references public.pedidos(id) on delete cascade deferrable initially deferred,
  telefono  text not null
);
alter table public.pedido_contactos enable row level security;
revoke all on public.pedido_contactos from anon, authenticated;

create or replace function public.guardar_contacto_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_tel text := nullif(trim(coalesce(new.cliente_telefono, '')), '');
begin
  if tg_op = 'UPDATE' and v_tel is null then return new; end if;
  -- Pedido que pasa a otra tienda: se usa el último teléfono del mismo vecino
  if v_tel is null and new.cliente_id is not null then
    select pc.telefono into v_tel from pedido_contactos pc join pedidos p on p.id = pc.pedido_id
     where p.cliente_id = new.cliente_id order by p.created_at desc limit 1;
  end if;
  if v_tel is not null then
    insert into pedido_contactos (pedido_id, telefono) values (new.id, left(v_tel, 30))
    on conflict (pedido_id) do update set telefono = excluded.telefono;
  end if;
  new.cliente_telefono := null;
  return new;
end $$;
drop trigger if exists pedidos_guardar_contacto on public.pedidos;
create trigger pedidos_guardar_contacto before insert or update of cliente_telefono on public.pedidos
for each row execute function public.guardar_contacto_pedido();
revoke execute on function public.guardar_contacto_pedido() from public, anon, authenticated;

-- Los pedidos que ya existían
insert into public.pedido_contactos (pedido_id, telefono)
select id, left(trim(cliente_telefono), 30) from public.pedidos where nullif(trim(coalesce(cliente_telefono, '')), '') is not null
on conflict (pedido_id) do nothing;
update public.pedidos set cliente_telefono = null where cliente_telefono is not null;

-- ¿Participa en el pedido? (vecino, negocio, repartidor asignado o coordinador)
create or replace function public.es_participante_pedido(p_pedido uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from pedidos p where p.id = p_pedido
                  and (p.cliente_id = auth.uid() or p.repartidor_id = auth.uid() or public.puede_atender(p.comercio_id)))
      or public.es_admin()
$$;
create or replace function public.es_participante_pedido_txt(p_pedido text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_pedido ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then public.es_participante_pedido(p_pedido::uuid) else false end
$$;

-- Teléfonos para "Llamar", solo con el pedido activo
create or replace function public.telefono_en_pedido(p_pedido uuid)
returns table (quien text, nombre text, telefono text)
language plpgsql stable security definer set search_path = public as $$
declare v_p public.pedidos; v_c public.comercios;
begin
  select * into v_p from pedidos where id = p_pedido;
  if not found or v_p.estado in ('entregado','cancelado') then return; end if;
  select * into v_c from comercios where id = v_p.comercio_id;
  -- Negocio y repartidor ven el del vecino
  if public.puede_atender(v_p.comercio_id) or (v_p.repartidor_id = auth.uid() and v_p.estado in ('listo','en_camino')) then
    return query select 'cliente'::text, coalesce(v_p.cliente_nombre, 'Vecino'), pc.telefono from pedido_contactos pc where pc.pedido_id = v_p.id;
  end if;
  -- El vecino ve el del negocio y, si ya va en camino, el del repartidor
  if v_p.cliente_id = auth.uid() then
    return query select 'comercio'::text, v_c.nombre, coalesce(nullif(v_c.telefono_contacto, ''), v_c.telefono) where coalesce(nullif(v_c.telefono_contacto, ''), v_c.telefono) is not null;
    if v_p.repartidor_id is not null and v_p.estado in ('listo','en_camino') then
      return query select 'repartidor'::text, coalesce(v_p.repartidor_nombre, 'Repartidor'), pr.telefono from perfiles pr where pr.id = v_p.repartidor_id and pr.telefono is not null;
    end if;
  end if;
  -- El negocio también puede llamar al repartidor
  if public.puede_atender(v_p.comercio_id) and v_p.repartidor_id is not null then
    return query select 'repartidor'::text, coalesce(v_p.repartidor_nombre, 'Repartidor'), pr.telefono from perfiles pr where pr.id = v_p.repartidor_id and pr.telefono is not null;
  end if;
end $$;

-- ---------- Chat ----------
create table if not exists public.mensajes_pedido (
  id          uuid primary key default gen_random_uuid(),
  pedido_id   uuid not null references public.pedidos(id) on delete cascade,
  autor_id    uuid not null references public.perfiles(id) on delete cascade,
  rol         text not null check (rol in ('cliente','comercio','repartidor','coordinador')),
  autor       text,
  texto       text check (texto is null or char_length(texto) between 1 and 500),
  audio_path  text check (audio_path is null or char_length(audio_path) <= 200),
  duracion_s  smallint check (duracion_s is null or duracion_s between 1 and 120),
  created_at  timestamptz not null default now(),
  constraint mensaje_con_algo check (texto is not null or audio_path is not null)
);
create index if not exists mensajes_pedido_idx on public.mensajes_pedido (pedido_id, created_at);
alter table public.mensajes_pedido enable row level security;
drop policy if exists mensajes_pedido_leer on public.mensajes_pedido;
create policy mensajes_pedido_leer on public.mensajes_pedido for select using (public.es_participante_pedido(pedido_id));
revoke insert, update, delete on public.mensajes_pedido from anon, authenticated;

create table if not exists public.lecturas_pedido (
  pedido_id    uuid not null references public.pedidos(id) on delete cascade,
  perfil_id    uuid not null references public.perfiles(id) on delete cascade,
  leido_hasta  timestamptz not null default now(),
  primary key (pedido_id, perfil_id)
);
alter table public.lecturas_pedido enable row level security;
drop policy if exists lecturas_pedido_leer on public.lecturas_pedido;
create policy lecturas_pedido_leer on public.lecturas_pedido for select using (perfil_id = auth.uid());
revoke insert, update, delete on public.lecturas_pedido from anon, authenticated;

create or replace function public.chat_pedido_abierto(p_pedido uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from pedidos p where p.id = p_pedido
                  and (p.estado not in ('entregado','cancelado')
                       or coalesce(p.entregado_at, p.cancelado_at, p.created_at) > now() - interval '2 hours'))
$$;

create or replace function public.enviar_mensaje_pedido(p_pedido uuid, p_texto text default null, p_audio text default null, p_duracion int default null)
returns public.mensajes_pedido language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_rol text; v_m public.mensajes_pedido; v_nombre text;
begin
  select * into v_p from pedidos where id = p_pedido;
  if not found then raise exception 'Pedido no encontrado'; end if;
  v_rol := case when v_p.cliente_id = auth.uid() then 'cliente'
                when public.puede_atender(v_p.comercio_id) then 'comercio'
                when v_p.repartidor_id = auth.uid() then 'repartidor'
                when public.es_admin() then 'coordinador' end;
  if v_rol is null then raise exception 'Este pedido no es tuyo'; end if;
  if not public.chat_pedido_abierto(p_pedido) then raise exception 'Este pedido ya terminó: el chat quedó cerrado'; end if;
  if nullif(trim(coalesce(p_texto, '')), '') is null and p_audio is null then raise exception 'Escribí un mensaje'; end if;
  if p_audio is not null and p_audio !~ ('^' || p_pedido::text || '/[A-Za-z0-9._-]+$') then raise exception 'Audio no válido'; end if;
  if (select count(*) from mensajes_pedido where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Estás mandando muchos mensajes seguidos. Esperá un momento.';
  end if;
  v_nombre := case v_rol when 'comercio' then (select nombre from comercios where id = v_p.comercio_id)
                         when 'repartidor' then coalesce(v_p.repartidor_nombre, 'Repartidor')
                         when 'cliente' then coalesce(nullif(split_part(trim(coalesce(v_p.cliente_nombre, '')), ' ', 1), ''), 'Vecino')
                         else 'Red Vecinal' end;
  insert into mensajes_pedido (pedido_id, autor_id, rol, autor, texto, audio_path, duracion_s)
  values (p_pedido, auth.uid(), v_rol, v_nombre, nullif(left(trim(coalesce(p_texto, '')), 500), ''), p_audio, least(greatest(coalesce(p_duracion, 1), 1), 120))
  returning * into v_m;
  insert into lecturas_pedido (pedido_id, perfil_id, leido_hasta) values (p_pedido, auth.uid(), now())
  on conflict (pedido_id, perfil_id) do update set leido_hasta = now();
  return v_m;
end $$;

create or replace function public.marcar_chat_leido(p_pedido uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_participante_pedido(p_pedido) then return; end if;
  insert into lecturas_pedido (pedido_id, perfil_id, leido_hasta) values (p_pedido, auth.uid(), now())
  on conflict (pedido_id, perfil_id) do update set leido_hasta = now();
end $$;

-- Mensajes sin leer de mis pedidos de los últimos 2 días (para los globitos)
create or replace function public.chats_sin_leer()
returns table (pedido_id uuid, sin_leer int)
language sql stable security definer set search_path = public as $$
  select m.pedido_id, count(*)::int
    from mensajes_pedido m
    join pedidos p on p.id = m.pedido_id
    left join lecturas_pedido l on l.pedido_id = m.pedido_id and l.perfil_id = auth.uid()
   where m.autor_id <> auth.uid() and m.created_at > now() - interval '2 days'
     and (p.cliente_id = auth.uid() or p.repartidor_id = auth.uid() or public.puede_atender(p.comercio_id))
     and m.created_at > coalesce(l.leido_hasta, 'epoch'::timestamptz)
   group by m.pedido_id
$$;

revoke execute on function public.es_participante_pedido(uuid), public.es_participante_pedido_txt(text), public.telefono_en_pedido(uuid),
  public.chat_pedido_abierto(uuid), public.enviar_mensaje_pedido(uuid, text, text, int), public.marcar_chat_leido(uuid), public.chats_sin_leer() from public, anon;
grant execute on function public.es_participante_pedido(uuid), public.es_participante_pedido_txt(text), public.telefono_en_pedido(uuid),
  public.chat_pedido_abierto(uuid), public.enviar_mensaje_pedido(uuid, text, text, int), public.marcar_chat_leido(uuid), public.chats_sin_leer() to authenticated;

-- ---------- Notas de voz: bucket privado ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('audios', 'audios', false, 2097152, array['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/aac','audio/x-m4a'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/aac','audio/x-m4a'];
drop policy if exists "audios_subir" on storage.objects;
drop policy if exists "audios_leer" on storage.objects;
create policy "audios_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'audios' and public.es_participante_pedido_txt((storage.foldername(name))[1]));
create policy "audios_leer" on storage.objects for select to authenticated
  using (bucket_id = 'audios' and public.es_participante_pedido_txt((storage.foldername(name))[1]));

-- ---------- Realtime ----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_pedido') then
    alter publication supabase_realtime add table public.mensajes_pedido;
  end if;
end $$;

-- =============================================================================
-- 9w · AVISOS CON LA APP CERRADA (migración 026)
-- =============================================================================

create table if not exists public.claves_push (
  id          smallint primary key default 1 check (id = 1),
  publica     text not null,
  llaves_jwk  jsonb not null,
  created_at  timestamptz not null default now()
);
alter table public.claves_push enable row level security;
revoke all on public.claves_push from anon, authenticated;

create table if not exists public.suscripciones_push (
  endpoint    text primary key check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  perfil_id   uuid not null references public.perfiles(id) on delete cascade,
  p256dh      text not null check (char_length(p256dh) <= 200),
  auth        text not null check (char_length(auth) <= 100),
  created_at  timestamptz not null default now(),
  usada_at    timestamptz
);
create index if not exists suscripciones_push_perfil_idx on public.suscripciones_push (perfil_id);
alter table public.suscripciones_push enable row level security;
revoke all on public.suscripciones_push from anon, authenticated;

create table if not exists public.push_enviados (
  clave       text primary key,
  created_at  timestamptz not null default now()
);
alter table public.push_enviados enable row level security;
revoke all on public.push_enviados from anon, authenticated;

create or replace function public.clave_push_publica() returns text
language sql stable security definer set search_path = public as $$
  select publica from claves_push where id = 1
$$;

create or replace function public.guardar_suscripcion_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Iniciá sesión'; end if;
  -- Un teléfono = un buzón: si otra cuenta lo usaba, pasa a esta
  insert into suscripciones_push (endpoint, perfil_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set perfil_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth;
  -- Tope por persona (teléfonos viejos)
  delete from suscripciones_push where perfil_id = auth.uid() and endpoint not in
    (select endpoint from suscripciones_push where perfil_id = auth.uid() order by created_at desc limit 5);
end $$;

create or replace function public.borrar_suscripcion_push(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from suscripciones_push where endpoint = p_endpoint and perfil_id = auth.uid()
$$;

create or replace function public.tengo_avisos_push(p_endpoint text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from suscripciones_push where endpoint = p_endpoint and perfil_id = auth.uid())
$$;

revoke execute on function public.clave_push_publica(), public.guardar_suscripcion_push(text, text, text),
  public.borrar_suscripcion_push(text), public.tengo_avisos_push(text) from public, anon;
grant execute on function public.clave_push_publica(), public.guardar_suscripcion_push(text, text, text),
  public.borrar_suscripcion_push(text), public.tengo_avisos_push(text) to authenticated;

-- =============================================================================
-- 9x · CAMBIOS AL PEDIDO SOLO CON PERMISO DEL VECINO (migración 027)
-- =============================================================================

alter table public.pedidos add column if not exists propuesta_comercio jsonb;
alter table public.pedidos add column if not exists cambio_autorizado_hasta timestamptz;

insert into public.config_red (clave, valor) values ('minutos_cambio_cliente', '10')
on conflict (clave) do nothing;

create or replace function public.minutos_cambio_cliente() returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select case when jsonb_typeof(valor) = 'number' then (valor #>> '{}')::int end from config_red where clave = 'minutos_cambio_cliente'), 10)
$$;

-- ¿Hasta cuándo puede el vecino cambiar su pedido él solo?
create or replace function public.cambio_cliente_hasta(p public.pedidos) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when p.estado <> 'recibido' then null
              else greatest(p.created_at + make_interval(mins => public.minutos_cambio_cliente()), coalesce(p.cambio_autorizado_hasta, '-infinity'::timestamptz)) end
$$;

-- ---------- El vecino cambia su pedido (con tiempo máximo) ----------
create or replace function public.modificar_pedido(p_pedido uuid, p_items jsonb)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p        public.pedidos;
  v_com      public.comercios;
  v_item     jsonb;
  v_prod     public.productos_servicios;
  v_cant     int;
  v_subtotal numeric := 0;
  v_combo    boolean := false;
  v_lineas   jsonb := '[]'::jsonb;
  v_gratis   boolean := false;
  v_costo    numeric := 0;
  v_subsidio numeric := 0;
  v_total    numeric;
  v_cuenta   public.cuentas_fiado;
  v_delta    numeric;
  v_detalle  text;
  v_paga     numeric;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or not (v_p.cliente_id = auth.uid() or public.es_admin()) then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado <> 'recibido' then
    raise exception 'El negocio ya empezó tu pedido. Pedile un cambio desde "Pedir un cambio o cancelar".';
  end if;
  if not public.es_admin() and now() > public.cambio_cliente_hasta(v_p) then
    raise exception 'Ya pasó el tiempo para cambiar tu pedido. Pedile el cambio al negocio desde "Pedir un cambio o cancelar".';
  end if;
  if v_p.propuesta_comercio is not null then raise exception 'El negocio te propuso un cambio. Respondelo primero.'; end if;
  if v_p.veces_modificado >= 5 then raise exception 'Ya cambiaste este pedido 5 veces. Si necesitás otra cosa, cancelalo y hacé uno nuevo.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no puede quedar vacío. Si ya no lo querés, cancelalo.';
  end if;
  if jsonb_array_length(p_items) > 40 then raise exception 'Demasiados productos'; end if;
  select * into v_com from comercios where id = v_p.comercio_id;

  update productos_servicios ps set stock = ps.stock + i.cantidad
    from pedido_items i
   where i.pedido_id = v_p.id and i.producto_id = ps.id and ps.stock is not null;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_cant := (v_item ->> 'cantidad')::int;
    if v_cant is null or v_cant < 1 or v_cant > 99 then raise exception 'Cantidad inválida'; end if;
    select * into v_prod from productos_servicios
     where id = (v_item ->> 'producto_id')::uuid and comercio_id = v_com.id for update;
    if not found or not v_prod.activo or v_prod.tipo <> 'producto' then raise exception 'Un producto ya no está disponible'; end if;
    if v_prod.stock is not null then
      if v_prod.stock < v_cant then raise exception 'Solo quedan % de "%"', v_prod.stock, v_prod.nombre; end if;
      update productos_servicios set stock = stock - v_cant where id = v_prod.id;
    end if;
    v_subtotal := v_subtotal + v_prod.precio * v_cant;
    if v_prod.incluye_envio_gratis then v_combo := true; end if;
    v_lineas := v_lineas || jsonb_build_object('producto_id', v_prod.id, 'nombre', v_prod.nombre, 'precio', v_prod.precio, 'cantidad', v_cant);
  end loop;

  if v_p.tipo_entrega = 'domicilio' then
    v_gratis := (v_com.envio_gratis_siempre
                 or (v_com.envio_gratis_minimo is not null and v_subtotal >= v_com.envio_gratis_minimo)
                 or v_combo)
                and (not v_com.envio_gratis_solo_local or v_p.anillo = 'local');
    if v_gratis then v_costo := 0; v_subsidio := v_p.tarifa_envio_base; else v_costo := v_p.tarifa_envio_base; v_subsidio := 0; end if;
  end if;
  v_total := v_subtotal + v_costo;
  select string_agg((l ->> 'cantidad') || '× ' || (l ->> 'nombre'), ', ') into v_detalle from jsonb_array_elements(v_lineas) l;

  v_delta := v_total - v_p.total;
  if v_p.metodo_pago = 'fiado' and v_delta <> 0 then
    select * into v_cuenta from cuentas_fiado where comercio_id = v_com.id and cliente_id = v_p.cliente_id for update;
    if not found then raise exception 'No se encontró tu cuenta de fiado'; end if;
    if v_delta > 0 and v_delta > v_cuenta.limite_credito - v_cuenta.saldo_actual then
      raise exception 'Con el cambio te pasás de tu crédito disponible ($%). Quitá algo o cancelá y pagá con otro método.',
        to_char(greatest(v_cuenta.limite_credito - v_cuenta.saldo_actual, 0), 'FM999990.00');
    end if;
    update cuentas_fiado set saldo_actual = greatest(saldo_actual + v_delta, 0) where id = v_cuenta.id returning * into v_cuenta;
    insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
    values (v_cuenta.id, v_p.id, case when v_delta > 0 then 'cargo_pedido' else 'anulacion' end, abs(v_delta),
            'Pedido #' || v_p.codigo_retiro || ' cambiado: ' || v_detalle, v_cuenta.saldo_actual, auth.uid());
  end if;

  delete from pedido_items where pedido_id = v_p.id;
  insert into pedido_items (pedido_id, producto_id, nombre, precio_unitario, cantidad, subtotal)
  select v_p.id, (l ->> 'producto_id')::uuid, l ->> 'nombre', (l ->> 'precio')::numeric,
         (l ->> 'cantidad')::int, (l ->> 'precio')::numeric * (l ->> 'cantidad')::int
    from jsonb_array_elements(v_lineas) l;

  v_paga := case when v_p.metodo_pago = 'efectivo' and v_p.paga_con >= v_total then v_p.paga_con end;
  update pedidos set
    subtotal = v_subtotal, total = v_total, costo_envio_cliente = v_costo, subsidio_envio_comercio = v_subsidio,
    paga_con = v_paga, vuelto = case when v_paga is not null then v_paga - v_total end,
    pago_verificado = case when metodo_pago = 'transferencia' and v_total <> v_p.total then false else pago_verificado end,
    veces_modificado = veces_modificado + 1, modificado_at = now(), solicitud_cliente = null,
    ultimo_cambio = left(case when public.es_admin() and v_p.cliente_id <> auth.uid() then 'La coordinación cambió el pedido: ' else 'El cliente cambió el pedido: ' end || v_detalle ||
                    case when v_p.metodo_pago = 'transferencia' and v_total > v_p.total
                         then ' (el total subió $' || to_char(v_total - v_p.total, 'FM990.00') || ': cobrale la diferencia)' else '' end, 300)
  where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- ---------- El vecino pide permiso (ahora también en "Recibido" si se le acabó el tiempo) ----------
create or replace function public.solicitar_cambio_pedido(p_pedido uuid, p_tipo text, p_motivo text)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  if p_tipo not in ('cancelar','cambiar') then raise exception 'Solicitud no válida'; end if;
  if char_length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Contale al negocio qué necesitás'; end if;
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or v_p.cliente_id <> auth.uid() then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado = 'recibido' and (p_tipo = 'cancelar' or now() <= public.cambio_cliente_hasta(v_p)) then
    raise exception 'Tu pedido todavía no empezó: podés cambiarlo o cancelarlo vos mismo';
  end if;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Tu pedido ya va en camino o está cerrado'; end if;
  update pedidos set solicitud_cliente = p_tipo, solicitud_motivo = left(trim(p_motivo), 200),
         solicitud_at = now(), solicitud_respuesta = null
   where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- ---------- El negocio responde: si acepta un cambio, le abre al vecino otra ventana ----------
create or replace function public.responder_solicitud_pedido(p_pedido uuid, p_aceptar boolean, p_respuesta text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede responder'; end if;
  if v_p.solicitud_cliente is null then raise exception 'Este pedido no tiene solicitudes pendientes'; end if;
  if not p_aceptar then
    update pedidos set solicitud_cliente = null,
           solicitud_respuesta = left(coalesce(nullif(trim(p_respuesta), ''), 'El negocio no pudo aceptarlo'), 200)
     where id = v_p.id returning * into v_p;
    return v_p;
  end if;
  if v_p.solicitud_cliente = 'cancelar' then
    perform public.actualizar_estado_pedido(v_p.id, 'cancelado', 'Cancelado a pedido del cliente: ' || coalesce(v_p.solicitud_motivo, ''));
    update pedidos set cancelado_por = 'cliente', solicitud_cliente = null where id = v_p.id returning * into v_p;
  else
    if v_p.estado not in ('recibido','preparando','listo') then raise exception 'El pedido ya no se puede cambiar'; end if;
    update pedidos set estado = 'recibido', preparando_at = null, listo_at = null, solicitud_cliente = null, propuesta_comercio = null,
           cambio_autorizado_hasta = now() + make_interval(mins => public.minutos_cambio_cliente()),
           solicitud_respuesta = left(coalesce(nullif(trim(p_respuesta), ''), 'Listo, ya podés cambiar tu pedido'), 200),
           ultimo_cambio = 'El negocio aceptó que el cliente cambie el pedido', modificado_at = now()
     where id = v_p.id returning * into v_p;
  end if;
  return v_p;
end $$;

-- ---------- Aplicar un cambio del negocio (solo por dentro: con permiso del vecino o del coordinador) ----------
create or replace function public.aplicar_cambio_comercio(p_pedido uuid, p_items jsonb, p_motivo text, p_quien text)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p        public.pedidos;
  v_it       public.pedido_items;
  v_nueva    int;
  v_quitado  text := '';
  v_subtotal numeric;
  v_total    numeric;
  v_delta    numeric;
  v_cuenta   public.cuentas_fiado;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Este pedido ya salió o está cerrado'; end if;
  for v_it in select * from pedido_items where pedido_id = v_p.id for update loop
    select (x ->> 'cantidad')::int into v_nueva from jsonb_array_elements(p_items) x where (x ->> 'id')::uuid = v_it.id;
    if v_nueva is null or v_nueva = v_it.cantidad then continue; end if;
    if v_nueva < 0 or v_nueva > v_it.cantidad then raise exception 'Solo se pueden quitar productos o bajar cantidades'; end if;
    if v_it.producto_id is not null then
      update productos_servicios set stock = stock + (v_it.cantidad - v_nueva) where id = v_it.producto_id and stock is not null;
    end if;
    v_quitado := v_quitado || case when v_quitado = '' then '' else ', ' end ||
                 case when v_nueva = 0 then 'sin ' || v_it.nombre else v_nueva || '× ' || v_it.nombre || ' (eran ' || v_it.cantidad || ')' end;
    if v_nueva = 0 then delete from pedido_items where id = v_it.id;
    else update pedido_items set cantidad = v_nueva, subtotal = precio_unitario * v_nueva where id = v_it.id; end if;
  end loop;
  if v_quitado = '' then raise exception 'No hay nada que cambiar'; end if;
  if not exists (select 1 from pedido_items where pedido_id = v_p.id) then raise exception 'Si no queda ningún producto, mejor cancelá el pedido'; end if;

  select coalesce(sum(subtotal), 0) into v_subtotal from pedido_items where pedido_id = v_p.id;
  v_total := v_subtotal + v_p.costo_envio_cliente;
  v_delta := v_total - v_p.total;
  if v_p.metodo_pago = 'fiado' and v_delta < 0 then
    select * into v_cuenta from cuentas_fiado where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id for update;
    if found then
      update cuentas_fiado set saldo_actual = greatest(saldo_actual + v_delta, 0) where id = v_cuenta.id returning * into v_cuenta;
      insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
      values (v_cuenta.id, v_p.id, 'anulacion', abs(v_delta), 'Pedido #' || v_p.codigo_retiro || ': se quitó ' || v_quitado, v_cuenta.saldo_actual, auth.uid());
    end if;
  end if;
  update pedidos set subtotal = v_subtotal, total = v_total, propuesta_comercio = null,
         vuelto = case when metodo_pago = 'efectivo' and paga_con is not null then paga_con - v_total else vuelto end,
         modificado_at = now(),
         ultimo_cambio = left(p_quien || ': ' || v_quitado || coalesce(' — ' || nullif(trim(p_motivo), ''), '') ||
                         case when metodo_pago = 'transferencia' and v_delta < 0 then ' (te devuelve $' || to_char(-v_delta, 'FM990.00') || ')' else '' end, 300)
   where id = v_p.id returning * into v_p;
  return v_p;
end $$;
revoke execute on function public.aplicar_cambio_comercio(uuid, jsonb, text, text) from public, anon, authenticated;

-- ---------- El negocio PROPONE el cambio (el pedido no cambia hasta que el vecino acepte) ----------
create or replace function public.comercio_editar_pedido(p_pedido uuid, p_items jsonb, p_motivo text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p       public.pedidos;
  v_it      public.pedido_items;
  v_nueva   int;
  v_detalle text := '';
  v_menos   numeric := 0;
  v_quedan  int := 0;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede proponer cambios'; end if;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Este pedido ya salió o está cerrado'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Cambios no válidos'; end if;
  if public.es_admin() or v_p.cliente_id = auth.uid() then
    return public.aplicar_cambio_comercio(p_pedido, p_items, p_motivo, case when public.es_admin() then 'La coordinación cambió el pedido' else 'El negocio cambió tu pedido' end);
  end if;
  if v_p.propuesta_comercio is not null then raise exception 'Ya le mandaste una propuesta al vecino. Esperá su respuesta.'; end if;
  for v_it in select * from pedido_items where pedido_id = v_p.id loop
    select (x ->> 'cantidad')::int into v_nueva from jsonb_array_elements(p_items) x where (x ->> 'id')::uuid = v_it.id;
    if v_nueva is null then v_nueva := v_it.cantidad; end if;
    if v_nueva < 0 or v_nueva > v_it.cantidad then raise exception 'Solo podés quitar productos o bajar cantidades. Para agregar, que el vecino cambie su pedido.'; end if;
    if v_nueva > 0 then v_quedan := v_quedan + 1; end if;
    if v_nueva <> v_it.cantidad then
      v_menos := v_menos + v_it.precio_unitario * (v_it.cantidad - v_nueva);
      v_detalle := v_detalle || case when v_detalle = '' then '' else ', ' end ||
                   case when v_nueva = 0 then 'sin ' || v_it.nombre else v_nueva || '× ' || v_it.nombre || ' (eran ' || v_it.cantidad || ')' end;
    end if;
  end loop;
  if v_detalle = '' then raise exception 'No cambiaste nada'; end if;
  if v_quedan = 0 then raise exception 'Si no queda ningún producto, mejor cancelá el pedido'; end if;
  update pedidos set
    propuesta_comercio = jsonb_build_object('items', p_items, 'detalle', v_detalle, 'motivo', nullif(left(trim(coalesce(p_motivo, '')), 200), ''),
                                            'total_nuevo', round(v_p.total - v_menos, 2), 'at', now(), 'por', auth.uid()),
    ultimo_cambio = left('El negocio propone: ' || v_detalle || ' (esperando que el vecino acepte)', 300),
    modificado_at = now()
  where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- ---------- El vecino responde la propuesta ----------
-- p_respuesta: 'aceptar' | 'rechazar' | 'cambiar_yo' (el vecino cambia su pedido él mismo)
create or replace function public.responder_propuesta_pedido(p_pedido uuid, p_respuesta text)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_prop jsonb;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or not (v_p.cliente_id = auth.uid() or public.es_admin()) then raise exception 'Pedido no encontrado'; end if;
  v_prop := v_p.propuesta_comercio;
  if v_prop is null then raise exception 'Este pedido no tiene propuestas pendientes'; end if;
  if p_respuesta = 'aceptar' then
    return public.aplicar_cambio_comercio(p_pedido, v_prop -> 'items', v_prop ->> 'motivo', 'Cambio aceptado por el vecino');
  elsif p_respuesta = 'rechazar' then
    update pedidos set propuesta_comercio = null, modificado_at = now(),
           ultimo_cambio = left('El cliente no aceptó el cambio (' || (v_prop ->> 'detalle') || '). Escribile por el chat o cancelá el pedido.', 300)
     where id = v_p.id returning * into v_p;
  elsif p_respuesta = 'cambiar_yo' then
    if v_p.estado not in ('recibido','preparando','listo') then raise exception 'El pedido ya no se puede cambiar'; end if;
    update pedidos set estado = 'recibido', preparando_at = null, listo_at = null, propuesta_comercio = null, solicitud_cliente = null,
           cambio_autorizado_hasta = now() + make_interval(mins => public.minutos_cambio_cliente()), modificado_at = now(),
           ultimo_cambio = 'El cliente va a cambiar su pedido (el negocio se lo propuso)'
     where id = v_p.id returning * into v_p;
  else
    raise exception 'Respuesta no válida';
  end if;
  return v_p;
end $$;

-- ---------- Con una propuesta pendiente el pedido no sale ----------
create or replace function public.pedido_propuesta_pendiente() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.estado is distinct from old.estado then
    if old.propuesta_comercio is not null and new.propuesta_comercio is not null and new.estado in ('en_camino','entregado') then
      raise exception 'El vecino todavía no respondió el cambio que le propusiste. Esperá su respuesta o escribile por el chat.';
    end if;
    if new.estado = 'cancelado' then new.propuesta_comercio := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists pedidos_propuesta_pendiente on public.pedidos;
create trigger pedidos_propuesta_pendiente before update of estado on public.pedidos
for each row execute function public.pedido_propuesta_pendiente();

-- ---------- Ajuste del coordinador: minutos para que el vecino cambie su pedido ----------
create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos', 'soporte_whatsapp', 'resenas_publicas', 'resenas_para_comercios', 'resenas_activas', 'minutos_cambio_cliente') then raise exception 'Ajuste desconocido'; end if;
  if p_clave = 'soporte_whatsapp' and not (p_valor = 'null'::jsonb or (jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '^[0-9]{8,15}$')) then
    raise exception 'Escribí el número con código de país, solo números (ej. 50370000000)';
  end if;
  if p_clave in ('resenas_publicas', 'resenas_para_comercios', 'resenas_activas') and jsonb_typeof(p_valor) <> 'boolean' then raise exception 'Valor no válido'; end if;
  if p_clave = 'minutos_cambio_cliente' and not (jsonb_typeof(p_valor) = 'number' and (p_valor #>> '{}')::numeric between 0 and 60 and (p_valor #>> '{}')::numeric = floor((p_valor #>> '{}')::numeric)) then
    raise exception 'Elegí entre 0 y 60 minutos';
  end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;

revoke execute on function public.minutos_cambio_cliente(), public.cambio_cliente_hasta(public.pedidos),
  public.responder_propuesta_pedido(uuid, text), public.modificar_pedido(uuid, jsonb), public.solicitar_cambio_pedido(uuid, text, text),
  public.responder_solicitud_pedido(uuid, boolean, text), public.comercio_editar_pedido(uuid, jsonb, text), public.admin_config(text, jsonb) from public, anon;
grant execute on function public.minutos_cambio_cliente(), public.cambio_cliente_hasta(public.pedidos),
  public.responder_propuesta_pedido(uuid, text), public.modificar_pedido(uuid, jsonb), public.solicitar_cambio_pedido(uuid, text, text),
  public.responder_solicitud_pedido(uuid, boolean, text), public.comercio_editar_pedido(uuid, jsonb, text), public.admin_config(text, jsonb) to authenticated;
revoke execute on function public.pedido_propuesta_pendiente() from public, anon, authenticated;


-- ---------- Chat: la misma cuenta puede ser vecino y dueño (escribe "como" la pantalla en que está) ----------
drop function if exists public.enviar_mensaje_pedido(uuid, text, text, int);
create or replace function public.enviar_mensaje_pedido(p_pedido uuid, p_texto text default null, p_audio text default null, p_duracion int default null, p_rol text default null)
returns public.mensajes_pedido language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_rol text; v_m public.mensajes_pedido; v_nombre text;
begin
  select * into v_p from pedidos where id = p_pedido;
  if not found then raise exception 'Pedido no encontrado'; end if;
  v_rol := case
    when p_rol = 'cliente' and v_p.cliente_id = auth.uid() then 'cliente'
    when p_rol = 'comercio' and public.puede_atender(v_p.comercio_id) then 'comercio'
    when p_rol = 'repartidor' and v_p.repartidor_id = auth.uid() then 'repartidor'
    when p_rol is not null and p_rol not in ('cliente','comercio','repartidor') then null
    when v_p.cliente_id = auth.uid() then 'cliente'
    when public.puede_atender(v_p.comercio_id) then 'comercio'
    when v_p.repartidor_id = auth.uid() then 'repartidor'
    when public.es_admin() then 'coordinador' end;
  if v_rol is null then raise exception 'Este pedido no es tuyo'; end if;
  if not public.chat_pedido_abierto(p_pedido) then raise exception 'Este pedido ya terminó: el chat quedó cerrado'; end if;
  if nullif(trim(coalesce(p_texto, '')), '') is null and p_audio is null then raise exception 'Escribí un mensaje'; end if;
  if p_audio is not null and p_audio !~ ('^' || p_pedido::text || '/[A-Za-z0-9._-]+$') then raise exception 'Audio no válido'; end if;
  if (select count(*) from mensajes_pedido where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Estás mandando muchos mensajes seguidos. Esperá un momento.';
  end if;
  v_nombre := case v_rol when 'comercio' then (select nombre from comercios where id = v_p.comercio_id)
                         when 'repartidor' then coalesce(v_p.repartidor_nombre, 'Repartidor')
                         when 'cliente' then coalesce(nullif(split_part(trim(coalesce(v_p.cliente_nombre, '')), ' ', 1), ''), 'Vecino')
                         else 'Red Vecinal' end;
  insert into mensajes_pedido (pedido_id, autor_id, rol, autor, texto, audio_path, duracion_s)
  values (p_pedido, auth.uid(), v_rol, v_nombre, nullif(left(trim(coalesce(p_texto, '')), 500), ''), p_audio, least(greatest(coalesce(p_duracion, 1), 1), 120))
  returning * into v_m;
  insert into lecturas_pedido (pedido_id, perfil_id, leido_hasta) values (p_pedido, auth.uid(), now())
  on conflict (pedido_id, perfil_id) do update set leido_hasta = now();
  return v_m;
end $$;
revoke execute on function public.enviar_mensaje_pedido(uuid, text, text, int, text) from public, anon;
grant execute on function public.enviar_mensaje_pedido(uuid, text, text, int, text) to authenticated;

-- =============================================================================
-- 9y · MULTAS POR CANCELAR TARDE (migración 028)
-- =============================================================================
alter table public.productos_servicios add column if not exists requiere_preparacion boolean;
alter table public.comercios add column if not exists politica_cancelacion jsonb;
alter table public.pedidos add column if not exists cancelacion_tardia boolean not null default false;

-- Rubros donde, por defecto, lo que se vende se prepara para cada pedido
create or replace function public.prepara_por_defecto(p_subcategoria text) returns boolean
language sql immutable as $$
  select coalesce(p_subcategoria, '') in ('tortilleria-molino','pupuseria','comida-casera','antojitos','tamales','reposteria','tortas-licuados',
    'confeccion','bordado-sublimado','arreglos-ropa','pinatas','decoracion','regalos-detalles','manualidades-artesanias','impresiones','diseno-eventos')
$$;

-- Topes de la red y política efectiva de un negocio
create or replace function public.politica_cancelacion(p_comercio uuid)
returns table (preparando int, en_camino int, turno_24h int, turno_mismo_dia int)
language sql stable security definer set search_path = public as $$
  select least(coalesce((c.politica_cancelacion ->> 'preparando')::int, 20), 25),
         least(coalesce((c.politica_cancelacion ->> 'en_camino')::int, 40), 50),
         least(coalesce((c.politica_cancelacion ->> 'turno_24h')::int, 30), 30),
         least(coalesce((c.politica_cancelacion ->> 'turno_mismo_dia')::int, 50), 50)
    from comercios c where c.id = p_comercio
$$;

create or replace function public.guardar_politica_cancelacion(p_comercio uuid, p_politica jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v int; topes jsonb := '{"preparando":25,"en_camino":50,"turno_24h":30,"turno_mismo_dia":50}';
begin
  if not (public.es_dueno_comercio(p_comercio) or public.es_admin()) then raise exception 'Solo el dueño cambia la política de cancelación'; end if;
  for k in select jsonb_object_keys(topes) loop
    if not (p_politica ? k) or jsonb_typeof(p_politica -> k) <> 'number' then raise exception 'Falta el porcentaje de "%"', k; end if;
    v := (p_politica ->> k)::numeric;
    if v < 0 or v > (topes ->> k)::int then raise exception 'El máximo permitido para "%" es % %%', k, topes ->> k; end if;
  end loop;
  update comercios set politica_cancelacion = jsonb_build_object(
    'preparando', (p_politica ->> 'preparando')::int, 'en_camino', (p_politica ->> 'en_camino')::int,
    'turno_24h', (p_politica ->> 'turno_24h')::int, 'turno_mismo_dia', (p_politica ->> 'turno_mismo_dia')::int)
  where id = p_comercio;
end $$;

-- ---------- Multas ----------
create table if not exists public.penalizaciones (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  cliente_id   uuid not null references public.perfiles(id) on delete cascade,
  pedido_id    uuid references public.pedidos(id) on delete set null,
  cita_id      uuid references public.citas(id) on delete set null,
  monto        numeric(10,2) not null check (monto > 0 and monto <= 9999),
  detalle      text not null check (char_length(detalle) <= 300),
  estado       text not null default 'pendiente' check (estado in ('pendiente','pagada','perdonada','en_libreta')),
  created_at   timestamptz not null default now(),
  resuelta_at  timestamptz,
  resuelta_por uuid references public.perfiles(id) on delete set null
);
create index if not exists penalizaciones_cliente_idx on public.penalizaciones (cliente_id, estado);
create index if not exists penalizaciones_comercio_idx on public.penalizaciones (comercio_id, estado, created_at desc);
alter table public.penalizaciones enable row level security;
drop policy if exists penalizaciones_leer on public.penalizaciones;
create policy penalizaciones_leer on public.penalizaciones for select
  using (cliente_id = auth.uid() or public.puede_atender(comercio_id) or public.es_admin());
revoke insert, update, delete on public.penalizaciones from anon, authenticated;

-- ¿Cuánto cuesta cancelar este pedido ahora?
create or replace function public.costo_cancelar_pedido(p_pedido uuid)
returns table (monto numeric, base numeric, porcentaje int, envio numeric, detalle text)
language plpgsql stable security definer set search_path = public as $$
declare v_p public.pedidos; v_pol record; v_base numeric := 0; v_pct int := 0; v_env numeric := 0; v_items text;
begin
  select * into v_p from pedidos where id = p_pedido;
  if not found or not (v_p.cliente_id = auth.uid() or public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado not in ('preparando','listo','en_camino') then
    return query select 0::numeric, 0::numeric, 0, 0::numeric, 'Sin costo: el negocio todavía no empezó tu pedido'::text; return;
  end if;
  select * into v_pol from public.politica_cancelacion(v_p.comercio_id);
  select coalesce(sum(i.subtotal), 0), string_agg(i.cantidad || '× ' || i.nombre, ', ')
    into v_base, v_items
    from pedido_items i
    left join productos_servicios ps on ps.id = i.producto_id
    join comercios c on c.id = v_p.comercio_id
   where i.pedido_id = v_p.id and coalesce(ps.requiere_preparacion, public.prepara_por_defecto(c.subcategoria));
  v_pct := case when v_p.estado = 'en_camino' then v_pol.en_camino else v_pol.preparando end;
  if v_p.estado = 'en_camino' and v_p.tipo_entrega = 'domicilio' then v_env := coalesce(v_p.tarifa_envio_base, 0); end if;
  return query select round(v_base * v_pct / 100.0 + v_env, 2), v_base, v_pct, v_env,
    case when v_base = 0 and v_env = 0 then 'Sin costo: lo que pediste no se prepara al momento'
         else left(concat_ws(' + ',
                case when v_base > 0 then v_pct || ' % de lo que ya estaban preparando (' || v_items || ')' end,
                case when v_env > 0 then 'el envío, porque ya iba en camino' end), 300) end;
end $$;

-- El vecino cancela tarde (en preparación, listo o en camino) aceptando la multa
create or replace function public.cancelar_pedido_tarde(p_pedido uuid, p_motivo text, p_monto_visto numeric)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_c record; v_cuenta public.cuentas_fiado; v_cuenta_id uuid; v_saldo numeric;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or v_p.cliente_id <> auth.uid() then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado = 'recibido' then raise exception 'Tu pedido todavía no empezó: cancelalo sin costo'; end if;
  if v_p.estado not in ('preparando','listo','en_camino') then raise exception 'Este pedido ya está cerrado'; end if;
  if char_length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Contale al negocio por qué cancelás'; end if;
  select * into v_c from public.costo_cancelar_pedido(p_pedido);
  if round(coalesce(p_monto_visto, -1), 2) <> v_c.monto then raise exception 'El costo de cancelar cambió a $%. Revisalo antes de confirmar.', to_char(v_c.monto, 'FM990.00'); end if;

  -- Devuelve stock y anula el cargo del pedido en la libreta (igual que cualquier cancelación)
  update productos_servicios ps set stock = ps.stock + i.cantidad
    from pedido_items i where i.pedido_id = v_p.id and i.producto_id = ps.id and ps.stock is not null;
  if v_p.metodo_pago = 'fiado' then
    update cuentas_fiado set saldo_actual = greatest(saldo_actual - v_p.total, 0)
     where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id returning id, saldo_actual into v_cuenta_id, v_saldo;
    if v_cuenta_id is not null then
      insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
      values (v_cuenta_id, v_p.id, 'anulacion', v_p.total, 'Pedido #' || v_p.codigo_retiro || ' cancelado: se anula el cargo', v_saldo, auth.uid());
    end if;
  end if;

  update pedidos set estado = 'cancelado', cancelado_at = now(), cancelado_por = 'cliente', cancelacion_tardia = true,
         motivo_cancelacion = left(trim(p_motivo), 300), solicitud_cliente = null, propuesta_comercio = null
   where id = v_p.id returning * into v_p;

  if v_c.monto > 0 then
    if v_p.metodo_pago = 'fiado' and v_cuenta_id is not null then
      update cuentas_fiado set saldo_actual = saldo_actual + v_c.monto where id = v_cuenta_id returning * into v_cuenta;
      insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
      values (v_cuenta_id, v_p.id, 'cargo_manual', v_c.monto, left('Multa por cancelar tarde el pedido #' || v_p.codigo_retiro || ': ' || v_c.detalle, 300), v_cuenta.saldo_actual, auth.uid());
      insert into penalizaciones (comercio_id, cliente_id, pedido_id, monto, detalle, estado, resuelta_at)
      values (v_p.comercio_id, v_p.cliente_id, v_p.id, v_c.monto, v_c.detalle, 'en_libreta', now());
    else
      insert into penalizaciones (comercio_id, cliente_id, pedido_id, monto, detalle)
      values (v_p.comercio_id, v_p.cliente_id, v_p.id, v_c.monto, v_c.detalle);
    end if;
  end if;
  return v_p;
end $$;

-- ¿Cuánto cuesta cancelar este turno?
create or replace function public.costo_cancelar_cita(p_cita uuid)
returns table (monto numeric, porcentaje int, detalle text)
language plpgsql stable security definer set search_path = public as $$
declare v_c public.citas; v_pol record; v_inicio timestamptz; v_pct int := 0;
begin
  select * into v_c from citas where id = p_cita;
  if not found or not (v_c.cliente_id = auth.uid() or public.puede_atender(v_c.comercio_id) or public.es_admin()) then raise exception 'Turno no encontrado'; end if;
  if v_c.estado <> 'confirmada' then
    return query select 0::numeric, 0, 'Sin costo: el negocio todavía no confirmó tu turno'::text; return;
  end if;
  select * into v_pol from public.politica_cancelacion(v_c.comercio_id);
  v_inicio := (v_c.fecha + v_c.hora_inicio) at time zone 'America/El_Salvador';
  if v_c.fecha <= (now() at time zone 'America/El_Salvador')::date then v_pct := v_pol.turno_mismo_dia;
  elsif v_inicio - now() < interval '24 hours' then v_pct := v_pol.turno_24h; end if;
  return query select round(coalesce(v_c.precio, 0) * v_pct / 100.0, 2), v_pct,
    case when v_pct = 0 then 'Sin costo: faltan más de 24 horas' 
         else v_pct || ' % del servicio por cancelar ' || case when v_c.fecha <= (now() at time zone 'America/El_Salvador')::date then 'el mismo día' else 'con menos de 24 horas' end end;
end $$;

create or replace function public.cancelar_cita_cliente(p_cita uuid, p_monto_visto numeric)
returns public.citas
language plpgsql security definer set search_path = public as $$
declare v_c public.citas; v_costo record;
begin
  select * into v_c from citas where id = p_cita for update;
  if not found or v_c.cliente_id <> auth.uid() then raise exception 'Turno no encontrado'; end if;
  select * into v_costo from public.costo_cancelar_cita(p_cita);
  if round(coalesce(p_monto_visto, -1), 2) <> v_costo.monto then raise exception 'El costo de cancelar cambió a $%. Revisalo antes de confirmar.', to_char(v_costo.monto, 'FM990.00'); end if;
  perform set_config('rv.cancelar_cita', p_cita::text, true);
  v_c := public.actualizar_estado_cita(p_cita, 'cancelada');
  perform set_config('rv.cancelar_cita', '', true);
  if v_costo.monto > 0 then
    insert into penalizaciones (comercio_id, cliente_id, cita_id, monto, detalle)
    values (v_c.comercio_id, v_c.cliente_id, v_c.id, v_costo.monto, left(v_costo.detalle || ' (' || v_c.servicio_nombre || ')', 300));
  end if;
  return v_c;
end $$;

-- Con una cita confirmada, el vecino cancela solo por cancelar_cita_cliente (para ver la multa)
create or replace function public.cita_cancelacion_directa() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.estado = 'cancelada' and old.estado = 'confirmada' and new.cancelada_por = 'cliente'
     and coalesce(current_setting('rv.cancelar_cita', true), '') <> new.id::text
     and exists (select 1 from public.costo_cancelar_cita(new.id) c where c.monto > 0) then
    raise exception 'Cancelar este turno ahora tiene un costo. Usá "Cancelar turno" para verlo.';
  end if;
  return new;
end $$;
drop trigger if exists citas_cancelacion_directa on public.citas;
create trigger citas_cancelacion_directa before update of estado on public.citas
for each row execute function public.cita_cancelacion_directa();

-- El negocio cobra o perdona la multa
create or replace function public.resolver_penalizacion(p_id uuid, p_estado text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.penalizaciones;
begin
  if p_estado not in ('pagada','perdonada') then raise exception 'Estado no válido'; end if;
  select * into v from penalizaciones where id = p_id for update;
  if not found or not (public.puede_atender(v.comercio_id) or public.es_admin()) then raise exception 'Multa no encontrada'; end if;
  if v.estado <> 'pendiente' then raise exception 'Esta multa ya se resolvió'; end if;
  update penalizaciones set estado = p_estado, resuelta_at = now(), resuelta_por = auth.uid() where id = p_id;
end $$;

-- Con una multa pendiente no se le puede volver a pedir a ese negocio
create or replace function public.bloquear_pedido_con_multa() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_m numeric;
begin
  select sum(monto) into v_m from penalizaciones where cliente_id = new.cliente_id and comercio_id = new.comercio_id and estado = 'pendiente';
  if v_m > 0 then
    raise exception 'Tenés una multa pendiente de $% con este negocio por cancelar tarde. Pagásela y ellos la marcan como pagada (o pueden perdonarla).', to_char(v_m, 'FM990.00');
  end if;
  return new;
end $$;
drop trigger if exists pedidos_bloquear_con_multa on public.pedidos;
create trigger pedidos_bloquear_con_multa before insert on public.pedidos
for each row execute function public.bloquear_pedido_con_multa();
drop trigger if exists citas_bloquear_con_multa on public.citas;
create trigger citas_bloquear_con_multa before insert on public.citas
for each row execute function public.bloquear_pedido_con_multa();

-- Historial del vecino para el negocio que lo atiende: cancelaciones tardías en 90 días
create or replace function public.historial_cancelaciones(p_pedido uuid)
returns table (tardias int, multas_pendientes int)
language sql stable security definer set search_path = public as $$
  select (select count(*)::int from pedidos x where x.cliente_id = p.cliente_id and x.cancelacion_tardia and x.cancelado_at > now() - interval '90 days')
       + (select count(*)::int from penalizaciones z where z.cliente_id = p.cliente_id and z.cita_id is not null and z.created_at > now() - interval '90 days'),
         (select count(*)::int from penalizaciones z where z.cliente_id = p.cliente_id and z.estado = 'pendiente')
    from pedidos p
   where p.id = p_pedido and (p.cliente_id = auth.uid() or public.puede_atender(p.comercio_id) or public.es_admin())
$$;

revoke execute on function public.prepara_por_defecto(text), public.politica_cancelacion(uuid), public.guardar_politica_cancelacion(uuid, jsonb),
  public.costo_cancelar_pedido(uuid), public.cancelar_pedido_tarde(uuid, text, numeric), public.costo_cancelar_cita(uuid),
  public.cancelar_cita_cliente(uuid, numeric), public.resolver_penalizacion(uuid, text), public.historial_cancelaciones(uuid) from public, anon;
grant execute on function public.prepara_por_defecto(text), public.politica_cancelacion(uuid), public.guardar_politica_cancelacion(uuid, jsonb),
  public.costo_cancelar_pedido(uuid), public.cancelar_pedido_tarde(uuid, text, numeric), public.costo_cancelar_cita(uuid),
  public.cancelar_cita_cliente(uuid, numeric), public.resolver_penalizacion(uuid, text), public.historial_cancelaciones(uuid) to authenticated;
revoke execute on function public.bloquear_pedido_con_multa(), public.cita_cancelacion_directa() from public, anon, authenticated;

-- =============================================================================
-- 9z · ANTICIPOS PROTEGIDOS SIN CUSTODIA (migración 029)
-- =============================================================================
insert into public.config_red (clave, valor) values ('anticipo_max_pct', '30'), ('anticipo_max_monto', '50')
on conflict (clave) do nothing;

alter table public.pedidos add column if not exists anticipo_pagado numeric(10,2) not null default 0;

create table if not exists public.anticipos (
  id              uuid primary key default gen_random_uuid(),
  pedido_id       uuid not null unique references public.pedidos(id) on delete cascade,
  comercio_id     uuid not null references public.comercios(id) on delete cascade,
  cliente_id      uuid not null references public.perfiles(id) on delete cascade,
  monto           numeric(10,2) not null check (monto > 0 and monto <= 9999),
  nota            text check (char_length(nota) <= 200),
  estado          text not null default 'solicitado' check (estado in
                    ('solicitado','pagado','confirmado','aplicado','por_devolver','devuelto','en_reclamo','rechazado','cancelado','resuelto')),
  metodo          text check (metodo in ('efectivo','transferencia')),
  monto_devolver  numeric(10,2) not null default 0,
  devolver_antes  timestamptz,
  reclamo         text check (char_length(reclamo) <= 400),
  reclamo_por     text check (reclamo_por in ('cliente','comercio')),
  estado_previo   text,
  resolucion      text check (char_length(resolucion) <= 300),
  created_at      timestamptz not null default now(),
  actualizado_at  timestamptz not null default now()
);
create index if not exists anticipos_comercio_idx on public.anticipos (comercio_id, estado);
create index if not exists anticipos_cliente_idx on public.anticipos (cliente_id, estado);
alter table public.anticipos enable row level security;
drop policy if exists anticipos_leer on public.anticipos;
create policy anticipos_leer on public.anticipos for select
  using (cliente_id = auth.uid() or public.puede_atender(comercio_id) or public.es_admin());
revoke insert, update, delete on public.anticipos from anon, authenticated;

create or replace function public.config_num(p_clave text, p_defecto numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select case when jsonb_typeof(valor) = 'number' then (valor #>> '{}')::numeric end from config_red where clave = p_clave), p_defecto)
$$;

-- ¿Puede este negocio pedir anticipos? Devuelve el motivo si no.
create or replace function public.anticipo_no_permitido(p_comercio uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when c.estado_aprobacion <> 'activo' then 'Tu negocio no está activo'
    when not public.persona_verificada(c.owner_id, true) then 'Para pedir anticipos, el dueño tiene que verificar su identidad con DUI'
    when exists (select 1 from anticipos a where a.comercio_id = c.id and a.estado = 'por_devolver' and a.devolver_antes < now())
      then 'Tenés un anticipo sin devolver a tiempo. Devolvelo antes de pedir otro.'
    when exists (select 1 from anticipos a where a.comercio_id = c.id and a.estado = 'en_reclamo')
      then 'Tenés un reclamo de anticipo abierto. Esperá que Red Vecinal lo resuelva.'
  end
  from comercios c where c.id = p_comercio
$$;

create or replace function public.solicitar_anticipo(p_pedido uuid, p_monto numeric, p_nota text default null) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_no text; v_max numeric; v_a public.anticipos;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or not public.es_dueno_comercio(v_p.comercio_id) then raise exception 'Solo el dueño del negocio pide anticipos'; end if;
  if v_p.estado <> 'recibido' then raise exception 'El anticipo se pide antes de empezar el pedido'; end if;
  if v_p.cliente_id is null then raise exception 'Este pedido no tiene un vecino con cuenta'; end if;
  v_no := public.anticipo_no_permitido(v_p.comercio_id);
  if v_no is not null then raise exception '%', v_no; end if;
  v_max := least(round(v_p.total * public.config_num('anticipo_max_pct', 30) / 100.0, 2), public.config_num('anticipo_max_monto', 50));
  if p_monto is null or p_monto <= 0 then raise exception 'Escribí el monto del anticipo'; end if;
  if p_monto > v_max then raise exception 'El anticipo máximo para este pedido es $%', to_char(v_max, 'FM990.00'); end if;
  if exists (select 1 from anticipos where pedido_id = p_pedido and estado not in ('rechazado','cancelado')) then raise exception 'Este pedido ya tiene un anticipo'; end if;
  delete from anticipos where pedido_id = p_pedido;
  insert into anticipos (pedido_id, comercio_id, cliente_id, monto, nota)
  values (p_pedido, v_p.comercio_id, v_p.cliente_id, round(p_monto, 2), nullif(left(trim(coalesce(p_nota, '')), 200), ''))
  returning * into v_a;
  return v_a;
end $$;

-- El vecino: "Ya lo pagué" o "No quiero dar anticipo"
create or replace function public.responder_anticipo(p_anticipo uuid, p_pague boolean, p_metodo text default null) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos;
begin
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found or v_a.cliente_id <> auth.uid() then raise exception 'Anticipo no encontrado'; end if;
  if v_a.estado <> 'solicitado' then raise exception 'Este anticipo ya se respondió'; end if;
  if p_pague then
    if p_metodo not in ('efectivo','transferencia') then raise exception 'Decí cómo lo pagaste'; end if;
    update anticipos set estado = 'pagado', metodo = p_metodo, actualizado_at = now() where id = p_anticipo returning * into v_a;
  else
    update anticipos set estado = 'rechazado', actualizado_at = now() where id = p_anticipo returning * into v_a;
  end if;
  return v_a;
end $$;

-- El negocio: confirma que le llegó (o dice que no le llegó y se abre un reclamo)
create or replace function public.confirmar_anticipo(p_anticipo uuid, p_recibido boolean) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos;
begin
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found or not public.puede_atender(v_a.comercio_id) then raise exception 'Anticipo no encontrado'; end if;
  if v_a.estado <> 'pagado' then raise exception 'El vecino todavía no marcó este anticipo como pagado'; end if;
  if p_recibido then
    update anticipos set estado = 'confirmado', actualizado_at = now() where id = p_anticipo returning * into v_a;
    update pedidos set anticipo_pagado = v_a.monto where id = v_a.pedido_id;
  else
    update anticipos set estado = 'en_reclamo', estado_previo = 'pagado', reclamo_por = 'comercio',
           reclamo = 'El negocio dice que no recibió el anticipo', actualizado_at = now() where id = p_anticipo returning * into v_a;
  end if;
  return v_a;
end $$;

-- El negocio: "Ya lo devolví"
create or replace function public.marcar_anticipo_devuelto(p_anticipo uuid) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos;
begin
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found or not (public.puede_atender(v_a.comercio_id) or public.es_admin()) then raise exception 'Anticipo no encontrado'; end if;
  if v_a.estado <> 'por_devolver' then raise exception 'Este anticipo no está por devolver'; end if;
  update anticipos set estado = 'devuelto', actualizado_at = now() where id = p_anticipo returning * into v_a;
  return v_a;
end $$;

-- Cualquiera de los dos abre un reclamo
create or replace function public.reclamar_anticipo(p_anticipo uuid, p_texto text) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos; v_quien text;
begin
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found then raise exception 'Anticipo no encontrado'; end if;
  v_quien := case when v_a.cliente_id = auth.uid() then 'cliente' when public.puede_atender(v_a.comercio_id) then 'comercio' end;
  if v_quien is null then raise exception 'Anticipo no encontrado'; end if;
  if v_a.estado not in ('pagado','confirmado','por_devolver','devuelto','aplicado') then raise exception 'Este anticipo no se puede reclamar'; end if;
  if char_length(trim(coalesce(p_texto, ''))) < 5 then raise exception 'Contanos qué pasó'; end if;
  update anticipos set estado = 'en_reclamo', estado_previo = v_a.estado, reclamo_por = v_quien, reclamo = left(trim(p_texto), 400), actualizado_at = now()
   where id = p_anticipo returning * into v_a;
  return v_a;
end $$;

-- El coordinador resuelve: 'devolver' (el negocio tiene 48 h), 'a_favor_comercio', 'devuelto'. Puede pausar el negocio.
create or replace function public.admin_resolver_anticipo(p_anticipo uuid, p_decision text, p_nota text, p_pausar boolean default false) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found then raise exception 'Anticipo no encontrado'; end if;
  if char_length(trim(coalesce(p_nota, ''))) < 3 then raise exception 'Escribí cómo se resolvió'; end if;
  if p_decision = 'devolver' then
    update anticipos set estado = 'por_devolver', monto_devolver = case when monto_devolver > 0 then monto_devolver else monto end,
           devolver_antes = now() + interval '48 hours', resolucion = left(trim(p_nota), 300), actualizado_at = now()
     where id = p_anticipo returning * into v_a;
  elsif p_decision = 'a_favor_comercio' then
    update anticipos set estado = 'resuelto', monto_devolver = 0, resolucion = left(trim(p_nota), 300), actualizado_at = now()
     where id = p_anticipo returning * into v_a;
    update pedidos set anticipo_pagado = v_a.monto where id = v_a.pedido_id and estado not in ('cancelado');
  elsif p_decision = 'devuelto' then
    update anticipos set estado = 'devuelto', resolucion = left(trim(p_nota), 300), actualizado_at = now() where id = p_anticipo returning * into v_a;
  else
    raise exception 'Decisión no válida';
  end if;
  if p_pausar then update comercios set estado_aprobacion = 'pausado' where id = v_a.comercio_id; end if;
  return v_a;
end $$;

-- Cambios del pedido → estado del anticipo
create or replace function public.anticipo_sigue_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado is not distinct from old.estado then return new; end if;
  if new.estado = 'entregado' then
    update anticipos set estado = 'aplicado', actualizado_at = now() where pedido_id = new.id and estado in ('pagado','confirmado');
    update anticipos set estado = 'cancelado', actualizado_at = now() where pedido_id = new.id and estado = 'solicitado';
  elsif new.estado = 'cancelado' then
    update anticipos set estado = 'por_devolver', monto_devolver = monto, devolver_antes = now() + interval '48 hours', actualizado_at = now()
     where pedido_id = new.id and estado in ('pagado','confirmado');
    update anticipos set estado = 'cancelado', actualizado_at = now() where pedido_id = new.id and estado = 'solicitado';
  end if;
  return new;
end $$;
drop trigger if exists pedidos_anticipo on public.pedidos;
create trigger pedidos_anticipo after update of estado on public.pedidos
for each row execute function public.anticipo_sigue_pedido();

-- Multa por cancelar tarde: se cobra primero del anticipo
create or replace function public.anticipo_cubre_multa() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos; v_usa numeric;
begin
  if new.pedido_id is null or new.estado <> 'pendiente' then return new; end if;
  select * into v_a from anticipos where pedido_id = new.pedido_id and estado = 'por_devolver' for update;
  if not found then return new; end if;
  v_usa := least(v_a.monto_devolver, new.monto);
  if v_usa >= new.monto then
    new.estado := 'pagada'; new.resuelta_at := now();
    new.detalle := left(new.detalle || ' (cobrada del anticipo)', 300);
  else
    new.monto := new.monto - v_usa;
    new.detalle := left(new.detalle || ' (se descontaron $' || to_char(v_usa, 'FM990.00') || ' del anticipo)', 300);
  end if;
  update anticipos set monto_devolver = monto_devolver - v_usa,
         estado = case when monto_devolver - v_usa <= 0 then 'aplicado' else 'por_devolver' end, actualizado_at = now()
   where id = v_a.id;
  return new;
end $$;
drop trigger if exists penalizaciones_anticipo on public.penalizaciones;
create trigger penalizaciones_anticipo before insert on public.penalizaciones
for each row execute function public.anticipo_cubre_multa();

-- Ajustes del coordinador
create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos', 'soporte_whatsapp', 'resenas_publicas', 'resenas_para_comercios', 'resenas_activas', 'minutos_cambio_cliente',
                     'anticipo_max_pct', 'anticipo_max_monto') then raise exception 'Ajuste desconocido'; end if;
  if p_clave = 'soporte_whatsapp' and not (p_valor = 'null'::jsonb or (jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '^[0-9]{8,15}$')) then
    raise exception 'Escribí el número con código de país, solo números (ej. 50370000000)';
  end if;
  if p_clave in ('resenas_publicas', 'resenas_para_comercios', 'resenas_activas') and jsonb_typeof(p_valor) <> 'boolean' then raise exception 'Valor no válido'; end if;
  if p_clave = 'minutos_cambio_cliente' and not (jsonb_typeof(p_valor) = 'number' and (p_valor #>> '{}')::numeric between 0 and 60 and (p_valor #>> '{}')::numeric = floor((p_valor #>> '{}')::numeric)) then
    raise exception 'Elegí entre 0 y 60 minutos';
  end if;
  if p_clave = 'anticipo_max_pct' and not (jsonb_typeof(p_valor) = 'number' and (p_valor #>> '{}')::numeric between 0 and 50) then raise exception 'Elegí entre 0 y 50 %%'; end if;
  if p_clave = 'anticipo_max_monto' and not (jsonb_typeof(p_valor) = 'number' and (p_valor #>> '{}')::numeric between 0 and 500) then raise exception 'Elegí entre $0 y $500'; end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;

revoke execute on function public.config_num(text, numeric), public.anticipo_no_permitido(uuid), public.solicitar_anticipo(uuid, numeric, text),
  public.responder_anticipo(uuid, boolean, text), public.confirmar_anticipo(uuid, boolean), public.marcar_anticipo_devuelto(uuid),
  public.reclamar_anticipo(uuid, text), public.admin_resolver_anticipo(uuid, text, text, boolean), public.admin_config(text, jsonb) from public, anon;
grant execute on function public.config_num(text, numeric), public.anticipo_no_permitido(uuid), public.solicitar_anticipo(uuid, numeric, text),
  public.responder_anticipo(uuid, boolean, text), public.confirmar_anticipo(uuid, boolean), public.marcar_anticipo_devuelto(uuid),
  public.reclamar_anticipo(uuid, text), public.admin_resolver_anticipo(uuid, text, text, boolean), public.admin_config(text, jsonb) to authenticated;
revoke execute on function public.anticipo_sigue_pedido(), public.anticipo_cubre_multa() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'anticipos') then
    alter publication supabase_realtime add table public.anticipos;
  end if;
end $$;

-- =============================================================================
-- 9za · ELIMINAR MI CUENTA (migración 030)
-- =============================================================================

do $$
declare r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tabla, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.confrelid = 'public.perfiles'::regclass and c.confdeltype in ('a','r')
       and array_length(c.conkey, 1) = 1
  loop
    execute format('alter table %s drop constraint %I', r.tabla, r.conname);
    execute format('alter table %s alter column %I drop not null', r.tabla, r.col);
    execute format('alter table %s add constraint %I foreign key (%I) references public.perfiles(id) on delete set null', r.tabla, r.conname, r.col);
  end loop;
end $$;

-- ¿Qué impide borrar la cuenta? null = nada
create or replace function public.pendientes_para_eliminar(p_uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select 'Tenés pedidos en curso. Esperá a que terminen o cancelalos.' where exists
       (select 1 from pedidos where (cliente_id = p_uid or repartidor_id = p_uid) and estado not in ('entregado','cancelado'))),
    (select 'Tu negocio tiene pedidos en curso. Terminalos o cancelalos primero.' where exists
       (select 1 from pedidos p join comercios c on c.id = p.comercio_id where c.owner_id = p_uid and p.estado not in ('entregado','cancelado'))),
    (select 'Tenés turnos pendientes. Cancelalos primero.' where exists
       (select 1 from citas where cliente_id = p_uid and estado in ('pendiente','confirmada','en_atencion'))),
    (select 'Tenés un anticipo sin resolver. Resolvelo primero (o escribinos).' where exists
       (select 1 from anticipos a left join comercios c on c.id = a.comercio_id
         where (a.cliente_id = p_uid or c.owner_id = p_uid) and a.estado in ('solicitado','pagado','confirmado','por_devolver','en_reclamo'))),
    (select 'Tenés una multa pendiente con un negocio. Pagala o pedile que la perdone.' where exists
       (select 1 from penalizaciones where cliente_id = p_uid and estado = 'pendiente')),
    (select 'Tenés saldo pendiente en una libreta de fiado. Pagalo primero.' where exists
       (select 1 from cuentas_fiado where cliente_id = p_uid and saldo_actual > 0))
  )
$$;

create or replace function public.puedo_eliminar_mi_cuenta() returns text
language sql stable security definer set search_path = public as $$
  select public.pendientes_para_eliminar(auth.uid())
$$;

-- Lo hace el servidor (función eliminar-cuenta). Devuelve las rutas de fotos privadas a borrar.
create or replace function public.eliminar_datos_de(p_uid uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare v_no text; v_fotos text[];
begin
  if p_uid is null then raise exception 'Sin usuario'; end if;
  v_no := public.pendientes_para_eliminar(p_uid);
  if v_no is not null then raise exception '%', v_no; end if;

  -- Fotos del DUI (bucket privado "identidad")
  select coalesce(array_agg(x) filter (where x is not null), '{}') into v_fotos
    from verificaciones_identidad v, unnest(array[v.foto_frente, v.foto_reverso, v.selfie]) x
   where v.perfil_id = p_uid;

  -- Pedidos y turnos quedan como registro del negocio, sin datos de la persona
  delete from pedido_contactos where pedido_id in (select id from pedidos where cliente_id = p_uid);
  update pedidos set cliente_nombre = 'Cuenta eliminada', pasaje = '—', casa = '—', referencia = null,
         lat = null, lng = null, nota = null, cliente_telefono = null
   where cliente_id = p_uid;
  update citas set cliente_nombre = 'Cuenta eliminada', cliente_telefono = null where cliente_id = p_uid;
  update pedidos set repartidor_nombre = 'Repartidor' where repartidor_id = p_uid;

  -- Sus negocios: sin historial se borran; con historial quedan pausados y sin dueño
  perform set_config('red.rpc', '1', true);
  delete from comercios c where c.owner_id = p_uid
     and not exists (select 1 from pedidos p where p.comercio_id = c.id)
     and not exists (select 1 from citas t where t.comercio_id = c.id);
  update comercios set owner_id = null, estado_aprobacion = 'pausado', telefono = null, telefono_contacto = null
   where owner_id = p_uid;

  return v_fotos;
end $$;

revoke execute on function public.pendientes_para_eliminar(uuid), public.eliminar_datos_de(uuid) from public, anon, authenticated;
revoke execute on function public.puedo_eliminar_mi_cuenta() from public, anon;
grant execute on function public.puedo_eliminar_mi_cuenta() to authenticated;


-- =============================================================================
-- Migración 031 · Inteligencia de la Red (solo coordinadores). Re-ejecutable.
--   · admin_panorama: la Red completa en un período, comparada con el período anterior.
--   · admin_ficha_negocio: la operación de un negocio, comparada con la mediana de su rubro.
--   · cortes_estadisticos: informes guardados con huella SHA-256; no se pueden editar ni borrar
--     desde la app.
-- Privacidad: ninguna función devuelve nombres, teléfonos, direcciones, DUI ni identificadores
-- de clientes. Los desgloses (zona, rubro, producto, motivo) con menos de 5 clientes distintos
-- se ocultan; si solo quedara uno oculto, también se oculta el menor de los visibles, para que
-- no se deduzca restando. El fiado no se incluye.
-- =============================================================================

create or replace function public.inteligencia_base(p_desde timestamptz, p_hasta timestamptz, p_demo boolean, p_comercio uuid default null)
returns table(id uuid, comercio_id uuid, cliente_id uuid, colonia_id text, categoria text, estado text, total numeric,
              tipo_entrega text, metodo_pago text, anillo text, cancelado_por text, motivo text, preparado boolean,
              dia date, hora int, minutos numeric)
language sql stable security definer set search_path = public as $$
  select p.id, p.comercio_id, p.cliente_id, p.colonia_id, c.categoria, p.estado, p.total, p.tipo_entrega, p.metodo_pago, p.anillo,
         coalesce(p.cancelado_por, 'sin_dato'),
         -- Solo motivos de la lista de la app: lo que la gente escribe a mano no sale en el informe
         case when split_part(coalesce(p.motivo_cancelacion, ''), ':', 1) = any (array[
             'Me equivoqué en el pedido','Ya no lo necesito','Tarda demasiado','Lo conseguí en otro lado','Cambié la dirección o el pago',
             'Se agotó un producto','Estamos por cerrar','No llegamos a esa dirección','El cliente no responde','El cliente lo pidió','Pago no coincide','Cancelado por el cliente'])
           then split_part(p.motivo_cancelacion, ':', 1) else 'Otro o sin motivo' end,
         p.preparando_at is not null,
         (p.created_at at time zone 'America/El_Salvador')::date,
         extract(hour from p.created_at at time zone 'America/El_Salvador')::int,
         case when p.momento = 'asap' and p.entregado_at > p.created_at then extract(epoch from p.entregado_at - p.created_at) / 60 end
    from pedidos p join comercios c on c.id = p.comercio_id
   where p.created_at >= p_desde and p.created_at < p_hasta
     and (p_comercio is null or p.comercio_id = p_comercio)
     and (p_demo or not (coalesce(p.es_demo, false) or coalesce(c.es_demo, false)))
$$;

-- Recibe [{"clientes": n, ...}] y devuelve solo los grupos publicables
create or replace function public.inteligencia_proteger(p_filas jsonb, p_min int default 5) returns jsonb
language sql immutable set search_path = public as $$
  with f as (
    select x, ord, (x->>'clientes')::int as n from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) with ordinality t(x, ord)
  ), m as (
    select *, count(*) filter (where n < p_min) over () as chicos,
           row_number() over (partition by n >= p_min order by n, ord desc) as pos from f
  ), r as (select x, ord, (n >= p_min and not (chicos = 1 and pos = 1)) as visible from m)
  select jsonb_build_object('filas', coalesce(jsonb_agg(x order by ord) filter (where visible), '[]'::jsonb),
                            'ocultos', count(*) filter (where not visible)) from r
$$;

create or replace function public.inteligencia_resumen(p_desde timestamptz, p_hasta timestamptz, p_demo boolean, p_comercio uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  with b as (select * from inteligencia_base(p_desde, p_hasta, p_demo, p_comercio)),
  k as (select cliente_id, count(*) filter (where estado = 'entregado') e from b where cliente_id is not null group by 1)
  select jsonb_build_object(
    'pedidos', count(*), 'entregados', count(*) filter (where estado = 'entregado'), 'cancelados', count(*) filter (where estado = 'cancelado'),
    'tarde', count(*) filter (where estado = 'cancelado' and preparado),
    'ventas', coalesce(sum(total) filter (where estado = 'entregado'), 0),
    'perdido', coalesce(sum(total) filter (where estado = 'cancelado'), 0),
    'ticket', round(avg(total) filter (where estado = 'entregado'), 2),
    'minutos', round(percentile_cont(0.5) within group (order by minutos::float8) filter (where estado = 'entregado')::numeric),
    'domicilio', count(*) filter (where tipo_entrega = 'domicilio'),
    'negocios', count(distinct comercio_id),
    'clientes', (select count(*) from k), 'recurrentes', (select count(*) from k where e >= 2)) from b
$$;

create or replace function public.inteligencia_limites(p_dias int) returns table(d0 timestamptz, d1 timestamptz, d2 timestamptz)
language sql stable set search_path = public as $$
  -- d1..d2 = período; d0..d1 = período anterior del mismo largo
  select d2 - make_interval(days => 2 * n), d2 - make_interval(days => n), d2
    from (select least(greatest(coalesce(p_dias, 30), 1), 730) n, now() d2) x
$$;

create or replace function public.admin_panorama(p_dias int default 30, p_demo boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d0 timestamptz; d1 timestamptz; d2 timestamptz; r jsonb;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select l.d0, l.d1, l.d2 into d0, d1, d2 from inteligencia_limites(p_dias) l;
  r := jsonb_build_object('desde', d1, 'hasta', d2, 'demo', p_demo, 'minimo', 5,
    'resumen', inteligencia_resumen(d1, d2, p_demo), 'previo', inteligencia_resumen(d0, d1, p_demo));

  r := r || jsonb_build_object('serie', (select coalesce(jsonb_agg(to_jsonb(x) order by x.dia), '[]') from (
      select dia, count(*) pedidos, count(*) filter (where estado = 'entregado') entregados, count(*) filter (where estado = 'cancelado') cancelados,
             coalesce(sum(total) filter (where estado = 'entregado'), 0) ventas
        from inteligencia_base(d1, d2, p_demo) group by 1) x),
    'horas', (select coalesce(jsonb_agg(to_jsonb(x) order by x.hora), '[]') from (
      select hora, count(*) pedidos from inteligencia_base(d1, d2, p_demo) group by 1) x),
    'rubros', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.nombre) from (
      select coalesce(max(k.nombre), b.categoria) nombre, count(*) pedidos, count(*) filter (where estado = 'entregado') entregados,
             count(*) filter (where estado = 'cancelado') cancelados, coalesce(sum(total) filter (where estado = 'entregado'), 0) ventas,
             count(distinct comercio_id) negocios, count(distinct cliente_id) clientes
        from inteligencia_base(d1, d2, p_demo) b left join categorias k on k.slug = b.categoria group by b.categoria) x)),
    'zonas', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.nombre) from (
      select max(col.nombre) nombre, count(*) pedidos, count(*) filter (where b.anillo = 'inter') fuera,
             coalesce(sum(total) filter (where estado = 'entregado'), 0) ventas, count(distinct cliente_id) clientes,
             (select count(*) from comercios c where c.colonia_id = b.colonia_id and c.estado_aprobacion = 'activo' and (p_demo or not c.es_demo)) negocios
        from inteligencia_base(d1, d2, p_demo) b left join colonias col on col.id = b.colonia_id group by b.colonia_id) x)),
    'productos', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.unidades desc, x.nombre) from (
      select min(trim(i.nombre)) nombre, sum(i.cantidad) unidades, sum(i.subtotal) ventas, count(distinct b.cliente_id) clientes,
             count(distinct b.comercio_id) negocios
        from inteligencia_base(d1, d2, p_demo) b join pedido_items i on i.pedido_id = b.id
       where b.estado = 'entregado' group by lower(trim(i.nombre)) order by 2 desc limit 100) x)),
    'cancelado_por', (select coalesce(jsonb_object_agg(cancelado_por, n), '{}') from (
      select cancelado_por, count(*) n from inteligencia_base(d1, d2, p_demo) where estado = 'cancelado' group by 1) x),
    'motivos', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.nombre) from (
      select motivo nombre, count(*) pedidos, sum(total) monto, count(distinct cliente_id) clientes
        from inteligencia_base(d1, d2, p_demo) where estado = 'cancelado' group by 1) x)));

  r := r || jsonb_build_object('demanda', jsonb_build_object(
      'preguntas', (select count(*) from preguntas_tienda where created_at >= d1 and created_at < d2),
      'sin_respuesta', (select count(*) from preguntas_tienda t where created_at >= d1 and created_at < d2
                          and not exists (select 1 from respuestas_pregunta x where x.pregunta_id = t.id)),
      'nadie_tiene', (select count(*) from preguntas_tienda t where created_at >= d1 and created_at < d2
                          and exists (select 1 from respuestas_pregunta x where x.pregunta_id = t.id)
                          and not exists (select 1 from respuestas_pregunta x where x.pregunta_id = t.id and x.tiene))),
    'oferta', jsonb_build_object(
      'negocios_activos', (select count(*) from comercios c where estado_aprobacion = 'activo' and (p_demo or not c.es_demo)),
      'productos', (select count(*) from productos_servicios s join comercios c on c.id = s.comercio_id where s.activo and c.estado_aprobacion = 'activo' and (p_demo or not c.es_demo)),
      'agotados', (select count(*) from productos_servicios s join comercios c on c.id = s.comercio_id where s.activo and s.stock = 0 and c.estado_aprobacion = 'activo' and (p_demo or not c.es_demo))),
    -- Cada teléfono que abre la app sin cuenta crea una sesión de invitado: mide cuánta gente nueva llega
    'embudo', jsonb_build_object(
      'nuevos', (select count(*) from auth.users where created_at >= d1 and created_at < d2),
      'nuevos_que_pidieron', (select count(*) from auth.users u where created_at >= d1 and created_at < d2 and exists (select 1 from inteligencia_base(d1, d2, p_demo) b where b.cliente_id = u.id))),
    'conflictos', jsonb_build_object(
      'reportes_abiertos', (select count(*) from reportes where estado <> 'resuelto'),
      'anticipos_en_reclamo', (select count(*) from anticipos where estado = 'en_reclamo'),
      'devoluciones_vencidas', (select count(*) from anticipos where estado = 'por_devolver' and devolver_antes < now()),
      'multas_pendientes', (select count(*) from penalizaciones where estado = 'pendiente')));

  -- Señales por negocio: para atenderlas en el panel; no entran en los cortes guardados
  r := r || jsonb_build_object('senales', (select coalesce(jsonb_agg(to_jsonb(s) order by s.orden, s.nombre), '[]') from (
    with n as (
      select c.id, c.nombre, c.created_at,
             (select count(*) from productos_servicios x where x.comercio_id = c.id and x.activo) prod,
             (select count(*) from productos_servicios x where x.comercio_id = c.id and x.activo and x.stock = 0) agot,
             count(b.id) ped, count(b.id) filter (where b.estado = 'cancelado') can
        from comercios c left join inteligencia_base(d1, d2, p_demo) b on b.comercio_id = c.id
       where c.estado_aprobacion = 'activo' and (p_demo or not c.es_demo) group by c.id)
    select 1 orden, id, nombre, 'cancela' tipo, can valor, ped total from n where ped >= 5 and can::numeric / ped > 0.25
    union all select 2, id, nombre, 'sin_productos', 0, 0 from n where prod = 0
    union all select 3, id, nombre, 'agotados', agot, prod from n where agot > 0
    union all select 4, id, nombre, 'sin_pedidos', 0, 0 from n where ped = 0 and prod > 0 and created_at < d2 - interval '7 days') s));
  return r;
end $$;

create or replace function public.admin_ficha_negocio(p_comercio uuid, p_dias int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d0 timestamptz; d1 timestamptz; d2 timestamptz; c comercios%rowtype; a jsonb; b0 jsonb;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into c from comercios where id = p_comercio;
  if not found then raise exception 'Ese negocio no existe'; end if;
  select l.d0, l.d1, l.d2 into d0, d1, d2 from inteligencia_limites(p_dias) l;
  a := inteligencia_resumen(d1, d2, true, p_comercio);
  b0 := inteligencia_resumen(d0, d1, true, p_comercio);
  -- Con menos de 5 clientes no se dice cuántos son ni cuántos volvieron
  if (a->>'clientes')::int < 5 then a := a || '{"clientes":null,"recurrentes":null}'; end if;
  if (b0->>'clientes')::int < 5 then b0 := b0 || '{"clientes":null,"recurrentes":null}'; end if;
  return jsonb_build_object('desde', d1, 'hasta', d2, 'minimo', 5, 'nombre', c.nombre, 'es_demo', c.es_demo,
    'rubro', (select nombre from categorias where slug = c.categoria), 'zona', (select nombre from colonias where id = c.colonia_id),
    'estado', c.estado_aprobacion, 'desde_red', c.created_at, 'valoracion', c.valoracion, 'num_resenas', c.num_resenas,
    'resumen', a, 'previo', b0,
    'serie', (select coalesce(jsonb_agg(to_jsonb(x) order by x.dia), '[]') from (
      select dia, count(*) pedidos, count(*) filter (where estado = 'entregado') entregados, count(*) filter (where estado = 'cancelado') cancelados,
             coalesce(sum(total) filter (where estado = 'entregado'), 0) ventas from inteligencia_base(d1, d2, true, p_comercio) group by 1) x),
    'horas', (select coalesce(jsonb_agg(to_jsonb(x) order by x.hora), '[]') from (select hora, count(*) pedidos from inteligencia_base(d1, d2, true, p_comercio) group by 1) x),
    'productos', (select coalesce(jsonb_agg(to_jsonb(x) order by x.unidades desc, x.nombre), '[]') from (
      select min(trim(i.nombre)) nombre, sum(i.cantidad) unidades, sum(i.subtotal) ventas
        from inteligencia_base(d1, d2, true, p_comercio) b join pedido_items i on i.pedido_id = b.id
       where b.estado = 'entregado' group by lower(trim(i.nombre)) order by 2 desc limit 10) x),
    'cancelado_por', (select coalesce(jsonb_object_agg(cancelado_por, n), '{}') from (
      select cancelado_por, count(*) n from inteligencia_base(d1, d2, true, p_comercio) where estado = 'cancelado' group by 1) x),
    'motivos', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.nombre) from (
      select motivo nombre, count(*) pedidos, sum(total) monto, count(distinct cliente_id) clientes
        from inteligencia_base(d1, d2, true, p_comercio) where estado = 'cancelado' group by 1) x)),
    'inventario', (select jsonb_build_object('activos', count(*) filter (where activo), 'agotados', count(*) filter (where activo and stock = 0),
        'sin_foto', count(*) filter (where activo and imagen_url is null)) from productos_servicios where comercio_id = p_comercio),
    'citas', (select jsonb_build_object('total', count(*), 'completadas', count(*) filter (where estado = 'completada'), 'canceladas', count(*) filter (where estado = 'cancelada'))
        from citas where comercio_id = p_comercio and created_at >= d1 and created_at < d2),
    'equipo', (select count(*) from empleados_comercio where comercio_id = p_comercio and estado = 'activo'),
    -- Mediana del rubro; solo si hay al menos 3 negocios más con 5 pedidos o más
    'rubro_mediana', (select case when count(*) >= 3 then jsonb_build_object('negocios', count(*),
        'cumplimiento', round(percentile_cont(0.5) within group (order by cum)::numeric, 3), 'ticket', round(percentile_cont(0.5) within group (order by tic)::numeric, 2),
        'minutos', round(percentile_cont(0.5) within group (order by mins)::numeric)) end
      from (select comercio_id, (count(*) filter (where estado = 'entregado'))::float8 / nullif(count(*) filter (where estado in ('entregado','cancelado')), 0) cum,
                   (avg(total) filter (where estado = 'entregado'))::float8 tic, percentile_cont(0.5) within group (order by minutos::float8) mins
              from inteligencia_base(d1, d2, c.es_demo) b where categoria = c.categoria and comercio_id <> p_comercio
             group by 1 having count(*) >= 5) q));
end $$;

-- ── Cortes: la foto fija de un informe ──
create table if not exists public.cortes_estadisticos (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  desde      timestamptz not null,
  hasta      timestamptz not null,
  contenido  text not null,   -- texto exacto sobre el que se calcula la huella
  huella     text not null
);
alter table public.cortes_estadisticos enable row level security;
drop policy if exists cortes_leer on public.cortes_estadisticos;
create policy cortes_leer on public.cortes_estadisticos for select to authenticated using (public.es_admin());
revoke insert, update, delete, truncate on public.cortes_estadisticos from anon, authenticated;

create or replace function public.corte_inalterable() returns trigger
language plpgsql set search_path = public as $$ begin raise exception 'Los cortes estadísticos no se modifican ni se borran'; end $$;
drop trigger if exists corte_inalterable on public.cortes_estadisticos;
create trigger corte_inalterable before update or delete on public.cortes_estadisticos for each row execute function public.corte_inalterable();

create or replace function public.admin_guardar_corte(p_dias int default 30) returns public.cortes_estadisticos
language plpgsql security definer set search_path = public as $$
declare v jsonb; t text; r public.cortes_estadisticos;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  v := public.admin_panorama(p_dias, false) - 'senales';  -- nunca con datos demo ni nombres de negocios
  t := v::text;
  insert into cortes_estadisticos(desde, hasta, contenido, huella)
  values ((v->>'desde')::timestamptz, (v->>'hasta')::timestamptz, t, encode(sha256(convert_to(t, 'UTF8')), 'hex')) returning * into r;
  return r;
end $$;

revoke execute on function public.inteligencia_base(timestamptz, timestamptz, boolean, uuid), public.inteligencia_resumen(timestamptz, timestamptz, boolean, uuid),
  public.inteligencia_proteger(jsonb, int), public.inteligencia_limites(int), public.corte_inalterable() from public, anon, authenticated;
revoke execute on function public.admin_panorama(int, boolean), public.admin_ficha_negocio(uuid, int), public.admin_guardar_corte(int) from public, anon;
grant execute on function public.admin_panorama(int, boolean), public.admin_ficha_negocio(uuid, int), public.admin_guardar_corte(int) to authenticated;

-- =============================================================================
-- Migración 032 · Desde dónde entra la gente (solo totales por día). Re-ejecutable.
--   · registrar_visita: la app la llama al abrir. Cuenta una visita por cuenta y día, y suma a
--     totales separados (país, ciudad, aparato, procedencia). No guarda IP ni combina los totales.
--   · visitas_marca: evita contar dos veces a alguien el mismo día. Es un código del día que se
--     borra con la primera visita del día siguiente; no sirve para seguir a nadie entre días.
--   · admin_accesos: lo ve el coordinador. País y ciudad con menos de 5 visitantes van a "Otras".
--   · Los robots se cuentan aparte. Las visitas del coordinador no cuentan.
-- =============================================================================

create table if not exists public.visitas_diarias (
  dia       date not null,
  dimension text not null check (dimension in ('tipo','aparato','origen','pais','pais_nueva','ciudad','ciudad_nueva')),
  valor     text not null check (char_length(valor) between 1 and 80),
  n         int  not null default 0,
  primary key (dia, dimension, valor)
);
create table if not exists public.visitas_marca (dia date not null, marca text not null, primary key (dia, marca));
alter table public.visitas_diarias enable row level security;
alter table public.visitas_marca enable row level security;
revoke all on public.visitas_diarias, public.visitas_marca from anon, authenticated;

create or replace function public.es_robot(p_navegador text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p_navegador, '') = '' or p_navegador ~* 'bot\M|crawl|spider|headless|python|curl|wget|node-fetch|axios|lighthouse|support\.google\.com/webmasters'
$$;

create or replace function public.registrar_visita(p_pais text default null, p_ciudad text default null, p_origen text default 'directo', p_automatico boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_hoy date := (now() at time zone 'America/El_Salvador')::date; v_ua text; v_nueva boolean; v_pais text; v_ciudad text; v_marca text;
begin
  if v_uid is null then return; end if;
  if exists (select 1 from perfiles where id = v_uid and rol = 'admin') then return; end if;
  select (created_at at time zone 'America/El_Salvador')::date = v_hoy into v_nueva from auth.users where id = v_uid;
  if v_nueva is null then return; end if;

  delete from visitas_marca where dia < v_hoy;
  v_marca := md5(v_uid::text || v_hoy::text);
  insert into visitas_marca(dia, marca) values (v_hoy, v_marca) on conflict do nothing;
  if not found then return; end if;

  v_ua := coalesce(nullif(current_setting('request.headers', true), '')::json->>'user-agent', '');
  if p_automatico or es_robot(v_ua) then
    insert into visitas_diarias values (v_hoy, 'tipo', 'robot', 1) on conflict (dia, dimension, valor) do update set n = visitas_diarias.n + 1;
    return;
  end if;
  v_pais := case when p_pais ~ '^[A-Z]{2}$' then p_pais else 'Sin dato' end;
  v_ciudad := case when v_pais <> 'Sin dato' and trim(p_ciudad) ~ '^[[:alpha:]][[:alpha:] .''’-]{1,59}$' then trim(p_ciudad) || ', ' || v_pais else 'Sin dato' end;

  insert into visitas_diarias(dia, dimension, valor, n)
  select v_hoy, d, x, 1 from (values
    ('tipo', case when v_nueva then 'nueva' else 'recurrente' end),
    ('aparato', case when v_ua ~* 'iphone|ipad' then 'iPhone o iPad' when v_ua ~* 'android' then 'Android' else 'Computadora' end),
    ('origen', case when p_origen in ('whatsapp','facebook','instagram','tiktok','google','otro_sitio','invitacion','app_instalada','directo') then p_origen else 'directo' end),
    ('pais', v_pais), ('ciudad', v_ciudad),
    (case when v_nueva then 'pais_nueva' end, v_pais), (case when v_nueva then 'ciudad_nueva' end, v_ciudad)) t(d, x)
   where d is not null
   order by d, x
  on conflict (dia, dimension, valor) do update set n = visitas_diarias.n + 1;
end $$;

-- Un lugar se nombra solo si seguro hubo 5 visitantes distintos: 5 nuevos en el período o 5 en un mismo día
create or replace function public.accesos_lugares(p_dimension text, p_desde date, p_hasta date, p_min int default 5) returns jsonb
language sql stable security definer set search_path = public as $$
  with v as (select valor, sum(n) visitas, max(n) pico from visitas_diarias where dimension = p_dimension and dia between p_desde and p_hasta group by 1),
  w as (select valor, sum(n) nuevas from visitas_diarias where dimension = p_dimension || '_nueva' and dia between p_desde and p_hasta group by 1),
  g as (select case when v.valor = 'Sin dato' then 'Sin dato' when greatest(pico, coalesce(nuevas, 0)) >= p_min then v.valor else 'Otras' end nombre, visitas from v left join w using (valor)),
  s as (select nombre, sum(visitas) visitas from g group by 1)
  select coalesce(jsonb_agg(to_jsonb(s) order by (nombre in ('Otras','Sin dato')), visitas desc, nombre), '[]') from s
$$;

create or replace function public.admin_accesos(p_dias int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d1 timestamptz; d2 timestamptz; a date; b date;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select l.d1, l.d2 into d1, d2 from inteligencia_limites(p_dias) l;
  a := (d1 at time zone 'America/El_Salvador')::date; b := (d2 at time zone 'America/El_Salvador')::date;
  return (
    with u as (
      select x.id, (select s.user_agent from auth.sessions s where s.user_id = x.id order by s.created_at limit 1) ua
        from auth.users x join perfiles p on p.id = x.id where x.created_at >= d1 and x.created_at < d2 and p.rol <> 'admin'
    ), c as (select id, ua, (ua is not null and es_robot(ua)) robot, coalesce(ua ~* 'iphone|ipad|android', false) tel from u)
    select jsonb_build_object(
      'llegada', jsonb_build_object('nuevos', count(*) filter (where not robot), 'telefonos', count(*) filter (where not robot and tel), 'robots', count(*) filter (where robot),
        'pidieron', count(*) filter (where not robot and exists (select 1 from inteligencia_base(d1, d2, false) i where i.cliente_id = c.id))),
      'cuenta_desde', (select min(dia) from visitas_diarias),
      'tipo', (select coalesce(jsonb_object_agg(valor, n), '{}') from (select valor, sum(n) n from visitas_diarias where dimension = 'tipo' and dia between a and b group by 1) x),
      'aparato', (select coalesce(jsonb_agg(to_jsonb(x) order by visitas desc, nombre), '[]') from (select valor nombre, sum(n) visitas from visitas_diarias where dimension = 'aparato' and dia between a and b group by 1) x),
      'origen', (select coalesce(jsonb_agg(to_jsonb(x) order by visitas desc, nombre), '[]') from (select valor nombre, sum(n) visitas from visitas_diarias where dimension = 'origen' and dia between a and b group by 1) x),
      'paises', accesos_lugares('pais', a, b), 'ciudades', accesos_lugares('ciudad', a, b),
      'serie', (select coalesce(jsonb_agg(to_jsonb(x) order by dia), '[]') from (
        select dia, coalesce(sum(n) filter (where valor = 'nueva'), 0) nuevas, coalesce(sum(n) filter (where valor = 'recurrente'), 0) recurrentes
          from visitas_diarias where dimension = 'tipo' and dia between a and b group by 1) x))
    from c);
end $$;

-- El corte lleva los accesos sin robots en lugar del conteo anterior
create or replace function public.admin_guardar_corte(p_dias int default 30) returns public.cortes_estadisticos
language plpgsql security definer set search_path = public as $$
declare v jsonb; t text; r public.cortes_estadisticos;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  v := (public.admin_panorama(p_dias, false) - 'senales' - 'embudo') || jsonb_build_object('accesos', public.admin_accesos(p_dias));
  t := v::text;
  insert into cortes_estadisticos(desde, hasta, contenido, huella)
  values ((v->>'desde')::timestamptz, (v->>'hasta')::timestamptz, t, encode(sha256(convert_to(t, 'UTF8')), 'hex')) returning * into r;
  return r;
end $$;

revoke execute on function public.es_robot(text), public.accesos_lugares(text, date, date, int) from public, anon, authenticated;
revoke execute on function public.registrar_visita(text, text, text, boolean), public.admin_accesos(int), public.admin_guardar_corte(int) from public, anon;
grant execute on function public.registrar_visita(text, text, text, boolean), public.admin_accesos(int), public.admin_guardar_corte(int) to authenticated;

-- =============================================================================
-- Migración 033 · Autorizaciones y conservación de la identidad. Re-ejecutable.
--   · autorizaciones: quién aceptó, qué versión del texto y cuándo ('datos' e 'identidad').
--   · Sin autorización de 'identidad' no se recibe un DUI.
--   · identidad_archivo: al decidir una verificación autorizada se conserva el nombre, el número
--     de DUI (cifrado en Supabase Vault) y las rutas de las fotos.
--   · Plazos: imágenes 90 días; nombre y DUI hasta 12 meses después de cerrar la cuenta; con un
--     reclamo abierto, hasta resolverlo. Los aplica la función "limpiar-identidad", cada día.
--   · Abrir un DUI o un expediente queda registrado en identidad_accesos.
-- =============================================================================

create table if not exists public.autorizaciones (
  id          uuid primary key default gen_random_uuid(),
  perfil_id   uuid not null references public.perfiles(id) on delete cascade,
  tipo        text not null check (tipo in ('datos','identidad')),
  version     text not null check (char_length(version) between 1 and 20),
  created_at  timestamptz not null default now(),
  retirada_at timestamptz
);
create unique index if not exists autorizaciones_vigente_idx on public.autorizaciones (perfil_id, tipo, version) where retirada_at is null;
alter table public.autorizaciones enable row level security;
drop policy if exists autorizaciones_leer on public.autorizaciones;
create policy autorizaciones_leer on public.autorizaciones for select to authenticated using (perfil_id = (select auth.uid()) or public.es_admin());
revoke insert, update, delete, truncate on public.autorizaciones from anon, authenticated;

create table if not exists public.identidad_archivo (
  id                   uuid primary key default gen_random_uuid(),
  verificacion_id      uuid unique,
  perfil_id            uuid references public.perfiles(id) on delete set null,
  nombre_completo      text not null,
  dui_secreto          uuid,            -- id del secreto en Vault; el número nunca queda en texto aquí
  dui_mascara          text not null,
  dui_hash             text not null,
  resultado            text not null,
  fotos                text[] not null default '{}',
  autorizacion_version text not null,
  autorizada_at        timestamptz not null,
  comercios            uuid[] not null default '{}',
  cerrada_at           timestamptz,
  reclamo_at           timestamptz,
  reclamo_nota         text check (char_length(reclamo_nota) <= 300),
  created_at           timestamptz not null default now()
);
create index if not exists identidad_archivo_perfil_idx on public.identidad_archivo (perfil_id);
create table if not exists public.identidad_accesos (
  id         bigint generated always as identity primary key,
  archivo_id uuid not null references public.identidad_archivo(id) on delete cascade,
  quien      uuid references public.perfiles(id) on delete set null,
  accion     text not null,
  created_at timestamptz not null default now()
);
create index if not exists identidad_accesos_idx on public.identidad_accesos (archivo_id);
alter table public.identidad_archivo enable row level security;
alter table public.identidad_accesos enable row level security;
revoke all on public.identidad_archivo, public.identidad_accesos from anon, authenticated;

create or replace function public.tiene_autorizacion(p_perfil uuid, p_tipo text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from autorizaciones where perfil_id = p_perfil and tipo = p_tipo and retirada_at is null)
$$;

create or replace function public.fotos_dui_de(p_perfil uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(name order by name), '{}') from storage.objects where bucket_id = 'identidad' and name like p_perfil::text || '/dui/%'
$$;

create or replace function public.autorizar(p_tipo text, p_version text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v verificaciones_identidad;
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  insert into autorizaciones(perfil_id, tipo, version) values (v_uid, p_tipo, p_version) on conflict do nothing;
  -- Quien ya estaba verificado y ahora autoriza: se conserva lo que todavía exista
  if p_tipo = 'identidad' and not exists (select 1 from identidad_archivo where perfil_id = v_uid) then
    select * into v from verificaciones_identidad where perfil_id = v_uid and estado = 'aprobada' order by created_at desc limit 1;
    if found then
      insert into identidad_archivo(verificacion_id, perfil_id, nombre_completo, dui_mascara, dui_hash, resultado, fotos, autorizacion_version, autorizada_at)
      values (v.id, v_uid, v.nombre_completo, v.dui_mascara, v.dui_hash, v.estado, fotos_dui_de(v_uid), p_version, now());
    end if;
  end if;
end $$;

create or replace function public.retirar_autorizacion() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sesión no válida'; end if;
  update autorizaciones set retirada_at = now() where perfil_id = auth.uid() and retirada_at is null;
  update perfiles set telefono = null, pasaje = null, casa = null, referencia = null, lat = null, lng = null where id = auth.uid();
end $$;

create or replace function public.identidad_exige_autorizacion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not tiene_autorizacion(new.perfil_id, 'identidad') then
    raise exception 'Falta la autorización para verificar la identidad. Cierre la aplicación, ábrala de nuevo e intente otra vez.';
  end if;
  return new;
end $$;
drop trigger if exists identidad_exige_autorizacion on public.verificaciones_identidad;
create trigger identidad_exige_autorizacion before insert on public.verificaciones_identidad for each row execute function public.identidad_exige_autorizacion();

-- Al decidir (verificación o reclamo de negocio censado) se archiva antes de borrar el número
create or replace function public.identidad_archivar() returns trigger
language plpgsql security definer set search_path = public as $$
declare a autorizaciones; s uuid;
begin
  if old.estado <> 'pendiente' or new.estado = 'pendiente' then return new; end if;
  select * into a from autorizaciones where perfil_id = old.perfil_id and tipo = 'identidad' and retirada_at is null order by created_at desc limit 1;
  if not found then return new; end if;
  if old.dui is not null then s := vault.create_secret(old.dui, 'dui-' || old.id::text); end if;
  insert into identidad_archivo(verificacion_id, perfil_id, nombre_completo, dui_secreto, dui_mascara, dui_hash, resultado, fotos, autorizacion_version, autorizada_at)
  values (old.id, old.perfil_id, old.nombre_completo, s, old.dui_mascara, old.dui_hash, new.estado,
          array_remove(array[old.foto_frente, old.foto_reverso, old.selfie], null), a.version, a.created_at);
  return new;
end $$;
drop trigger if exists identidad_archivar on public.verificaciones_identidad;
create trigger identidad_archivar before update on public.verificaciones_identidad for each row execute function public.identidad_archivar();

-- Devuelve fotos a borrar solo si no hay autorización para conservarlas
create or replace function public.admin_verificacion(p_id uuid, p_aprobar boolean, p_motivo text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.verificaciones_identidad;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into v from verificaciones_identidad where id = p_id for update;
  if not found then raise exception 'Verificación no encontrada'; end if;
  if v.motivo = 'reclamo' then raise exception 'Los reclamos de negocios se deciden en la pestaña Censo'; end if;
  if v.estado <> 'pendiente' then raise exception 'Esta verificación ya fue decidida'; end if;
  update verificaciones_identidad
     set estado = case when p_aprobar then 'aprobada' else 'rechazada' end,
         motivo_rechazo = case when p_aprobar then null else nullif(left(trim(p_motivo), 200), '') end,
         dui = null, foto_frente = null, foto_reverso = null, selfie = null,
         revisado_por = auth.uid(), revisado_at = now()
   where id = p_id;
  return jsonb_build_object('fotos', case when exists (select 1 from identidad_archivo where verificacion_id = p_id) then '[]'::jsonb
                                          else jsonb_build_array(v.foto_frente, v.foto_reverso, v.selfie) end);
end $$;

create or replace function public.admin_identidades() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nombre', a.nombre_completo, 'mascara', a.dui_mascara, 'resultado', a.resultado, 'creada', a.created_at,
      'cerrada', a.cerrada_at, 'reclamo', a.reclamo_at, 'nota', a.reclamo_nota, 'fotos', cardinality(a.fotos), 'numero', a.dui_secreto is not null,
      'negocios', (select coalesce(jsonb_agg(c.nombre), '[]') from comercios c where c.owner_id = a.perfil_id or c.id = any (a.comercios)))
    order by (a.reclamo_at is not null) desc, a.created_at desc), '[]') from identidad_archivo a);
end $$;

create or replace function public.admin_identidad_abrir(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a identidad_archivo;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into a from identidad_archivo where id = p_id;
  if not found then raise exception 'Registro no encontrado'; end if;
  insert into identidad_accesos(archivo_id, quien, accion) values (p_id, auth.uid(), 'abrió la identidad');
  return jsonb_build_object('dui', (select decrypted_secret from vault.decrypted_secrets where id = a.dui_secreto), 'fotos', to_jsonb(a.fotos));
end $$;

create or replace function public.admin_identidad_reclamo(p_id uuid, p_abierto boolean, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_abierto and char_length(trim(coalesce(p_nota, ''))) < 5 then raise exception 'Escribí de qué trata el reclamo o la denuncia'; end if;
  update identidad_archivo set reclamo_at = case when p_abierto then coalesce(reclamo_at, now()) end, reclamo_nota = case when p_abierto then left(trim(p_nota), 300) else reclamo_nota end where id = p_id;
  if not found then raise exception 'Registro no encontrado'; end if;
  insert into identidad_accesos(archivo_id, quien, accion) values (p_id, auth.uid(), case when p_abierto then 'abrió reclamo' else 'cerró reclamo' end);
end $$;

-- Expediente para la autoridad: solo con un reclamo abierto. Sin datos de contacto de otras personas.
create or replace function public.admin_expediente(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a identidad_archivo; v_neg uuid[]; v_ped uuid[];
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into a from identidad_archivo where id = p_id;
  if not found then raise exception 'Registro no encontrado'; end if;
  if a.reclamo_at is null then raise exception 'Primero abrí un reclamo sobre este registro'; end if;
  insert into identidad_accesos(archivo_id, quien, accion) values (p_id, auth.uid(), 'descargó el expediente');
  select coalesce(array_agg(id), '{}') into v_neg from comercios where owner_id = a.perfil_id or id = any (a.comercios);
  select coalesce(array_agg(id), '{}') into v_ped from pedidos where comercio_id = any (v_neg) or cliente_id = a.perfil_id or repartidor_id = a.perfil_id;
  return jsonb_build_object('generado', now(), 'motivo', a.reclamo_nota, 'reclamo_abierto', a.reclamo_at,
    'persona', jsonb_build_object('nombre', a.nombre_completo, 'dui', coalesce((select decrypted_secret from vault.decrypted_secrets where id = a.dui_secreto), a.dui_mascara),
      'verificacion', a.resultado, 'verificada', a.created_at, 'autorizacion_version', a.autorizacion_version, 'autorizada', a.autorizada_at, 'cuenta_cerrada', a.cerrada_at,
      'correo', (select email from auth.users where id = a.perfil_id), 'telefono', (select telefono from perfiles where id = a.perfil_id)),
    'negocios', (select coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'telefono', telefono, 'registrado', created_at, 'estado', estado_aprobacion)), '[]') from comercios where id = any (v_neg)),
    'pedidos', (select coalesce(jsonb_agg(jsonb_build_object('codigo', codigo_retiro, 'fecha', created_at, 'estado', estado, 'total', total, 'pago', metodo_pago, 'cancelado_por', cancelado_por, 'motivo', motivo_cancelacion) order by created_at), '[]') from pedidos where id = any (v_ped)),
    'mensajes', (select coalesce(jsonb_agg(jsonb_build_object('pedido', p.codigo_retiro, 'fecha', m.created_at, 'rol', m.rol, 'texto', coalesce(m.texto, '[nota de voz]')) order by m.created_at), '[]') from mensajes_pedido m join pedidos p on p.id = m.pedido_id where m.pedido_id = any (v_ped)));
end $$;

-- Al eliminar la cuenta: la identidad autorizada pasa a su plazo de 12 meses; lo demás se borra
create or replace function public.eliminar_datos_de(p_uid uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare v_no text; v_fotos text[];
begin
  if p_uid is null then raise exception 'Sin usuario'; end if;
  v_no := public.pendientes_para_eliminar(p_uid);
  if v_no is not null then raise exception '%', v_no; end if;

  update identidad_archivo set cerrada_at = now(), comercios = (select coalesce(array_agg(id), '{}') from comercios where owner_id = p_uid) where perfil_id = p_uid;
  -- Todo lo privado de la persona (capturas y fotos), menos las imágenes que siguen en plazo
  select coalesce(array_agg(name), '{}') into v_fotos from storage.objects o
   where bucket_id = 'identidad' and name like p_uid::text || '/%'
     and not exists (select 1 from identidad_archivo a where a.perfil_id = p_uid and o.name = any (a.fotos));

  delete from pedido_contactos where pedido_id in (select id from pedidos where cliente_id = p_uid);
  update pedidos set cliente_nombre = 'Cuenta eliminada', pasaje = '—', casa = '—', referencia = null,
         lat = null, lng = null, nota = null, cliente_telefono = null
   where cliente_id = p_uid;
  update citas set cliente_nombre = 'Cuenta eliminada', cliente_telefono = null where cliente_id = p_uid;
  update pedidos set repartidor_nombre = 'Repartidor' where repartidor_id = p_uid;

  perform set_config('red.rpc', '1', true);
  delete from comercios c where c.owner_id = p_uid
     and not exists (select 1 from pedidos p where p.comercio_id = c.id)
     and not exists (select 1 from citas t where t.comercio_id = c.id);
  update comercios set owner_id = null, estado_aprobacion = 'pausado', telefono = null, telefono_contacto = null
   where owner_id = p_uid;
  return v_fotos;
end $$;

-- ── Vencimientos: los usa la función "limpiar-identidad" ──
create or replace function public.identidad_por_borrar() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(name), '{}') from storage.objects o
   where bucket_id = 'identidad' and name like '%/dui/%' and created_at < now() - interval '90 days'
     and not exists (select 1 from identidad_archivo a where a.reclamo_at is not null and o.name = any (a.fotos))
     and not exists (select 1 from verificaciones_identidad v where v.estado = 'pendiente' and o.name in (v.foto_frente, v.foto_reverso, v.selfie))
$$;

create or replace function public.identidad_vencer() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  -- Rutas cuyo archivo ya no existe
  update identidad_archivo a set fotos = (select coalesce(array_agg(f), '{}') from unnest(a.fotos) f where exists (select 1 from storage.objects o where o.bucket_id = 'identidad' and o.name = f))
   where cardinality(fotos) > 0;
  with v as (delete from identidad_archivo where reclamo_at is null and cerrada_at < now() - interval '12 months' and cardinality(fotos) = 0 returning dui_secreto),
       s as (delete from vault.secrets where id in (select dui_secreto from v where dui_secreto is not null))
  select count(*) into n from v;
  return n;
end $$;

revoke execute on function public.tiene_autorizacion(uuid, text), public.fotos_dui_de(uuid), public.identidad_exige_autorizacion(), public.identidad_archivar(),
  public.eliminar_datos_de(uuid), public.identidad_por_borrar(), public.identidad_vencer() from public, anon, authenticated;
revoke execute on function public.autorizar(text, text), public.retirar_autorizacion(), public.admin_verificacion(uuid, boolean, text), public.admin_identidades(),
  public.admin_identidad_abrir(uuid), public.admin_identidad_reclamo(uuid, boolean, text), public.admin_expediente(uuid) from public, anon;
grant execute on function public.autorizar(text, text), public.retirar_autorizacion(), public.admin_verificacion(uuid, boolean, text), public.admin_identidades(),
  public.admin_identidad_abrir(uuid), public.admin_identidad_reclamo(uuid, boolean, text), public.admin_expediente(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.eliminar_datos_de(uuid), public.identidad_por_borrar(), public.identidad_vencer() to service_role;
  end if;
end $$;

-- =============================================================================
-- Migración 034 · Mapa de la Red: cómo se relacionan zonas, comercios, productos y ambulantes.
-- Solo coordinadores. Re-ejecutable. No devuelve personas: cada relación necesita 3 clientes
-- distintos. Es una vista interna: los cortes e informes para terceros usan 5 (migración 031).
-- =============================================================================
create or replace function public.admin_red(p_dias int default 90, p_demo boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d1 timestamptz; d2 timestamptz;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select l.d1, l.d2 into d1, d2 from inteligencia_limites(p_dias) l;
  return jsonb_build_object('minimo', 3,
    'compradores', (select count(distinct cliente_id) from inteligencia_base(d1, d2, p_demo)),
    -- Zona de quien compra → comercio
    'flujos', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.zona, x.comercio) from (
      select coalesce(z.nombre, 'Sin zona') zona, c.nombre comercio, count(*) pedidos, count(distinct b.cliente_id) clientes,
             round(count(*)::numeric / sum(count(*)) over (partition by b.colonia_id), 2) parte
        from inteligencia_base(d1, d2, p_demo) b join comercios c on c.id = b.comercio_id left join colonias z on z.id = b.colonia_id
       group by b.colonia_id, z.nombre, c.id) x), 3),
    -- Lo que más consume cada zona
    'consumo', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.zona, x.unidades desc, x.producto) from (
      select coalesce(max(z.nombre), 'Sin zona') zona, min(trim(i.nombre)) producto, sum(i.cantidad) unidades, count(distinct b.cliente_id) clientes
        from inteligencia_base(d1, d2, p_demo) b join pedido_items i on i.pedido_id = b.id left join colonias z on z.id = b.colonia_id
       where b.estado = 'entregado' group by b.colonia_id, lower(trim(i.nombre))) x), 3),
    -- Productos que compran las mismas personas
    'juntos', inteligencia_proteger((with t as (
        select distinct b.cliente_id, lower(trim(i.nombre)) k, initcap(lower(trim(i.nombre))) nombre
          from inteligencia_base(d1, d2, p_demo) b join pedido_items i on i.pedido_id = b.id where b.estado = 'entregado' and b.cliente_id is not null),
      n as (select k, count(*) n from t group by k)
      select jsonb_agg(to_jsonb(x) order by x.clientes desc, x.a, x.b) from (
        select a.nombre a, b.nombre b, count(*) clientes, round(count(*)::numeric / least(max(na.n), max(nb.n)), 2) parte
          from t a join t b on b.cliente_id = a.cliente_id and b.k > a.k join n na on na.k = a.k join n nb on nb.k = b.k
         group by a.k, b.k, a.nombre, b.nombre order by 3 desc limit 200) x), 3),
    -- Comercios con clientela en común
    'compartida', inteligencia_proteger((with t as (select distinct cliente_id, comercio_id from inteligencia_base(d1, d2, p_demo) where cliente_id is not null)
      select jsonb_agg(to_jsonb(x) order by x.clientes desc, x.a, x.b) from (
        select ca.nombre a, cb.nombre b, count(*) clientes from t a join t b on b.cliente_id = a.cliente_id and b.comercio_id > a.comercio_id
          join comercios ca on ca.id = a.comercio_id join comercios cb on cb.id = b.comercio_id group by ca.id, cb.id) x), 3),
    -- Dueños de negocios: qué rubros compran quienes tienen el mismo tipo de negocio
    'perfiles', inteligencia_proteger((with t as (
        select distinct b.cliente_id, coalesce(s.nombre, c.subcategoria) perfil, coalesce(k.nombre, b.categoria) compra
          from inteligencia_base(d1, d2, p_demo) b join comercios c on c.owner_id = b.cliente_id and c.estado_aprobacion = 'activo' and c.id <> b.comercio_id and (p_demo or not c.es_demo)
          left join subcategorias s on s.slug = c.subcategoria left join categorias k on k.slug = b.categoria),
      n as (select perfil, count(distinct cliente_id) n from t group by 1)
      select jsonb_agg(to_jsonb(x) order by x.perfil, x.clientes desc, x.compra) from (
        select t.perfil, t.compra, count(*) clientes, round(count(*)::numeric / n.n, 2) parte from t join n using (perfil) group by t.perfil, t.compra, n.n) x), 3),
    'ambulantes', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.solicitudes desc, x.zona) from (
      select coalesce(max(z.nombre), 'Sin zona') zona, r.oficio, count(*) solicitudes, count(distinct s.cliente_id) clientes
        from solicitudes_parada s join rutas_ambulantes r on r.id = s.ruta_id left join colonias z on z.id = s.colonia_id
       where s.created_at >= d1 and s.created_at < d2 and (p_demo or not r.es_demo) group by s.colonia_id, r.oficio) x), 3),
    -- Cadena de invitaciones: cuántas personas hay a cada paso de quien empezó
    'invitaciones', (with recursive v as (select distinct invitador_id de, perfil_id a from invitaciones_vecinos where invitador_id is not null and perfil_id is not null and invitador_id <> perfil_id),
      r as (select v.a, 1 paso, array[v.de, v.a] camino from v where not exists (select 1 from v p where p.a = v.de)
            union all select v.a, r.paso + 1, r.camino || v.a from r join v on v.de = r.a where not v.a = any (r.camino) and r.paso < 20),
      m as (select a, min(paso) paso from r group by a), g as (select paso, count(*) personas from m group by paso)
      select coalesce(jsonb_agg(to_jsonb(g) order by paso), '[]') from g));
end $$;
revoke execute on function public.admin_red(int, boolean) from public, anon;
grant execute on function public.admin_red(int, boolean) to authenticated;

-- =============================================================================
-- Migración 035 · Re-ejecutable.
--   · admin_recorridos: rubros que compra cada usuario con consentimiento, con un código que cambia
--     cada mes. Uso interno, con finalidad declarada y registro de cada consulta. Es un dato
--     personal seudonimizado: no se exporta ni se comparte.
--   · admin_fiado_totales: comportamiento de pago en conjunto; desde 5 personas y nunca por persona.
--   · Medicamentos: no se pueden publicar (Ley de Medicamentos, art. 79 r).
-- =============================================================================
create table if not exists public.recorridos_clave (mes date primary key, sal text not null);
create table if not exists public.recorridos_accesos (
  id bigint generated always as identity primary key, quien uuid references public.perfiles(id) on delete set null,
  finalidad text not null, created_at timestamptz not null default now());
alter table public.recorridos_clave enable row level security;
alter table public.recorridos_accesos enable row level security;
revoke all on public.recorridos_clave, public.recorridos_accesos from anon, authenticated;

create or replace function public.admin_recorridos(p_dias int default 90, p_finalidad text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d1 timestamptz; d2 timestamptz; v_mes date := date_trunc('month', now() at time zone 'America/El_Salvador')::date; v_sal text;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if coalesce(p_finalidad, '') not in ('mejora','recomendacion','fraude') then raise exception 'Elegí para qué vas a usar los recorridos'; end if;
  insert into recorridos_accesos(quien, finalidad) values (auth.uid(), p_finalidad);
  delete from recorridos_clave where mes < v_mes;
  insert into recorridos_clave values (v_mes, gen_random_uuid()::text) on conflict do nothing;
  select sal into v_sal from recorridos_clave where mes = v_mes;
  select l.d1, l.d2 into d1, d2 from inteligencia_limites(p_dias) l;
  return jsonb_build_object('recorridos', (
    with c as (  -- compras posteriores al consentimiento
      select p.cliente_id, p.created_at, p.colonia_id, coalesce(s.nombre, k.nombre, 'Otro') rubro
        from pedidos p join comercios n on n.id = p.comercio_id left join subcategorias s on s.slug = n.subcategoria left join categorias k on k.slug = n.categoria
       where p.created_at >= d1 and p.created_at < d2 and p.estado <> 'cancelado' and not p.es_demo and not n.es_demo
         and p.created_at >= (select min(a.created_at) from autorizaciones a where a.perfil_id = p.cliente_id and a.tipo = 'datos' and a.retirada_at is null)),
    r as (select cliente_id, rubro, count(*) veces, min(created_at) primera from c group by 1, 2),
    u as (select cliente_id, jsonb_agg(jsonb_build_object('rubro', rubro, 'veces', veces) order by primera) pasos, sum(veces) compras from r group by 1)
    select coalesce(jsonb_agg(jsonb_build_object('codigo', upper(substr(md5(u.cliente_id::text || v_sal), 1, 5)), 'compras', u.compras, 'pasos', u.pasos,
      'zona', (select z.nombre from c join colonias z on z.id = c.colonia_id where c.cliente_id = u.cliente_id group by z.nombre order by count(*) desc limit 1),
      'vende', (select coalesce(jsonb_agg(distinct coalesce(s.nombre, n.subcategoria)), '[]') from comercios n left join subcategorias s on s.slug = n.subcategoria where n.owner_id = u.cliente_id and n.estado_aprobacion = 'activo' and not n.es_demo))
      order by u.compras desc), '[]') from u));
end $$;

create or replace function public.admin_fiado_totales(p_demo boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb; n int;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select count(distinct cliente_id) into n from cuentas_fiado f where (p_demo or not f.es_demo) and exists (select 1 from movimientos_fiado m where m.cuenta_fiado_id = f.id);
  if n < 5 then return jsonb_build_object('suficiente', false, 'minimo', 5); end if;
  with f as (
    select c.*, m.cargos, m.abonos, m.primer_cargo, m.primer_abono, m.ultimo_abono,
           case c.frecuencia_pago when 'semanal' then 7 when 'quincenal' then 15 when 'mensual' then 31 end plazo
      from cuentas_fiado c join lateral (
        select coalesce(sum(monto) filter (where tipo like 'cargo%'), 0) - coalesce(sum(monto) filter (where tipo = 'anulacion'), 0) cargos, coalesce(sum(monto) filter (where tipo = 'abono'), 0) abonos,
               min(created_at) filter (where tipo like 'cargo%') primer_cargo, min(created_at) filter (where tipo = 'abono') primer_abono, max(created_at) filter (where tipo = 'abono') ultimo_abono
          from movimientos_fiado where cuenta_fiado_id = c.id having count(*) > 0) m on true
     where p_demo or not c.es_demo),
  g as (select *, plazo is not null con_plazo, saldo_actual = 0 or coalesce(ultimo_abono, primer_cargo) >= now() - make_interval(days => plazo) al_dia from f)
  select jsonb_build_object('suficiente', true, 'minimo', 5, 'personas', n,
    -- Al día: sin saldo, o con un abono dentro del plazo acordado
    'al_dia', case when count(distinct cliente_id) filter (where con_plazo) >= 5 then round((count(*) filter (where con_plazo and al_dia))::numeric / count(*) filter (where con_plazo), 2) end,
    'pagado', round(sum(abonos) / nullif(sum(cargos), 0), 2), 'saldo_total', sum(saldo_actual),
    'saldo_tipico', round((percentile_cont(0.5) within group (order by saldo_actual::float8))::numeric, 2),
    'dias_primer_abono', case when count(distinct cliente_id) filter (where primer_abono is not null) >= 5 then round((percentile_cont(0.5) within group (order by (extract(epoch from primer_abono - primer_cargo) / 86400)::float8) filter (where primer_abono is not null))::numeric) end,
    'zonas', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.clientes desc, x.nombre) from (
      select coalesce(max(z.nombre), 'Sin zona') nombre, count(distinct g2.cliente_id) clientes, round(sum(g2.abonos) / nullif(sum(g2.cargos), 0), 2) pagado
        from g g2 left join colonias z on z.id = g2.colonia_id group by g2.colonia_id) x))) into v from g;
  return v;
end $$;

create or replace function public.medicamento_no_permitido() returns trigger
language plpgsql set search_path = public as $$
begin
  if translate(lower(coalesce(new.nombre, '') || ' ' || coalesce(new.descripcion, '')), 'áéíóúü', 'aeiouu')
     ~ '\m(medicament|antibiotic|acetaminofen|paracetamol|ibuprofen|aspirina|diclofenac|naproxen|amoxicilin|ampicilin|azitromicin|ciprofloxacin|cefalexin|trimetoprim|penicilin|loratadin|cetirizin|clorfeniramin|omeprazol|ranitidin|metformin|losartan|enalapril|dexametason|prednison|betametason|tramadol|clonazepam|diazepam|alprazolam|sildenafil|misoprostol|levonorgestrel|salbutamol|metronidazol|albendazol|ivermectin|panadol|virogrip|tabcin|dolofin|alka.?seltzer)'
  then raise exception 'No se permite ofrecer medicamentos en la aplicación.'; end if;
  return new;
end $$;
drop trigger if exists medicamento_no_permitido on public.productos_servicios;
create trigger medicamento_no_permitido before insert or update of nombre, descripcion on public.productos_servicios for each row execute function public.medicamento_no_permitido();

revoke execute on function public.medicamento_no_permitido() from public, anon, authenticated;
revoke execute on function public.admin_recorridos(int, text), public.admin_fiado_totales(boolean) from public, anon;
grant execute on function public.admin_recorridos(int, text), public.admin_fiado_totales(boolean) to authenticated;

-- =============================================================================
-- Migración 036 · "Disponible ahora", "Apartar" y ventas por turnos. Re-ejecutable.
--   · anuncios: un negocio dice "recién hecho", "ya hay" o "por encargo"; un ambulante, "voy pasando".
--     Se quitan solos: 3 h (negocios), 1 h sin moverse (ambulantes) o en la fecha del encargo.
--   · apartados: el vecino asegura lo suyo aunque el ambulante ande en otra zona. Se paga al recibir.
--   · seguidores: a quién avisar en el teléfono ("Avisame").
--   · El ambulante dice en qué zona anda; no se guarda su ubicación por GPS.
-- =============================================================================
create or replace function public.es_medicamento(p_texto text) returns boolean
language sql immutable set search_path = public as $$
  select translate(lower(coalesce(p_texto, '')), 'áéíóúü', 'aeiouu')
     ~ '\m(medicament|antibiotic|acetaminofen|paracetamol|ibuprofen|aspirina|diclofenac|naproxen|amoxicilin|ampicilin|azitromicin|ciprofloxacin|cefalexin|trimetoprim|penicilin|loratadin|cetirizin|clorfeniramin|omeprazol|ranitidin|metformin|losartan|enalapril|dexametason|prednison|betametason|tramadol|clonazepam|diazepam|alprazolam|sildenafil|misoprostol|levonorgestrel|salbutamol|metronidazol|albendazol|ivermectin|panadol|virogrip|tabcin|dolofin|alka.?seltzer)'
$$;
create or replace function public.medicamento_no_permitido() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if es_medicamento(coalesce(new.nombre, '') || ' ' || coalesce(new.descripcion, '')) then raise exception 'No se permite ofrecer medicamentos en la aplicación.'; end if;
  return new;
end $$;

create table if not exists public.anuncios (
  id          uuid primary key default gen_random_uuid(),
  comercio_id uuid references public.comercios(id) on delete cascade,
  ruta_id     uuid references public.rutas_ambulantes(id) on delete cascade,
  tipo        text not null check (tipo in ('recien_hecho','ya_hay','encargo','espacio_libre','voy_pasando')),
  producto    text not null check (char_length(producto) between 2 and 80),
  precio      numeric check (precio is null or (precio > 0 and precio <= 9999)),
  para_fecha  date,
  cantidad    int check (cantidad is null or cantidad >= 0),   -- lo que queda sin apartar ni vender
  max_persona int not null default 5 check (max_persona between 1 and 100),
  zonas       text[] not null default '{}',                    -- recorrido del ambulante, en orden
  zona        text references public.colonias(id),             -- dónde anda ahora
  estado      text not null default 'activo' check (estado in ('activo','terminado')),
  termina_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  constraint anuncio_de_uno check ((comercio_id is null) <> (ruta_id is null)),
  constraint anuncio_ambulante check ((tipo = 'voy_pasando') = (ruta_id is not null)),
  constraint anuncio_ruta_completo check (ruta_id is null or (cantidad is not null and zona is not null))
);
create index if not exists anuncios_vigentes_idx on public.anuncios (termina_at) where estado = 'activo';
create index if not exists anuncios_comercio_idx on public.anuncios (comercio_id);
create index if not exists anuncios_ruta_idx on public.anuncios (ruta_id);
create index if not exists anuncios_zona_idx on public.anuncios (zona);

create table if not exists public.apartados (
  id             uuid primary key default gen_random_uuid(),
  anuncio_id     uuid not null references public.anuncios(id) on delete cascade,
  ruta_id        uuid not null references public.rutas_ambulantes(id) on delete cascade,
  cliente_id     uuid not null references public.perfiles(id) on delete cascade,
  cliente_nombre text,
  producto       text not null,
  precio         numeric,
  cantidad       int not null check (cantidad > 0),
  colonia_id     text not null references public.colonias(id),
  pasaje         text not null,
  casa           text,
  referencia     text,
  estado         text not null default 'apartado' check (estado in ('apartado','entregado','no_salio','cancelado','no_llego')),
  created_at     timestamptz not null default now(),
  resuelto_at    timestamptz
);
create index if not exists apartados_anuncio_idx on public.apartados (anuncio_id);
create index if not exists apartados_ruta_idx on public.apartados (ruta_id, estado);
create index if not exists apartados_cliente_idx on public.apartados (cliente_id, created_at desc);
create index if not exists apartados_colonia_idx on public.apartados (colonia_id);

create table if not exists public.seguidores (
  perfil_id   uuid not null references public.perfiles(id) on delete cascade,
  negocio_id  uuid not null,   -- comercio o ruta
  created_at  timestamptz not null default now(),
  primary key (perfil_id, negocio_id)
);
create index if not exists seguidores_negocio_idx on public.seguidores (negocio_id);

alter table public.anuncios enable row level security;
alter table public.apartados enable row level security;
alter table public.seguidores enable row level security;
revoke insert, update, delete, truncate on public.anuncios, public.apartados from anon, authenticated;
revoke all on public.seguidores from anon, authenticated;
grant select, insert, delete on public.seguidores to authenticated;

-- Los terminados se dejan leer hasta su hora para que el cambio llegue en vivo y la app los quite
drop policy if exists anuncios_leer on public.anuncios;
create policy anuncios_leer on public.anuncios for select using (termina_at > now() or puede_atender(comercio_id) or es_dueno_ruta(ruta_id) or es_admin());
drop policy if exists apartados_leer on public.apartados;
create policy apartados_leer on public.apartados for select to authenticated using (cliente_id = (select auth.uid()) or es_dueno_ruta(ruta_id) or es_admin());
drop policy if exists seguidores_mios on public.seguidores;
create policy seguidores_mios on public.seguidores for all to authenticated using (perfil_id = (select auth.uid())) with check (perfil_id = (select auth.uid()));

create or replace function public.publicar_anuncio(p jsonb) returns public.anuncios
language plpgsql security definer set search_path = public as $$
declare v_com uuid := nullif(p->>'comercio_id', '')::uuid; v_ruta uuid := nullif(p->>'ruta_id', '')::uuid; v_tipo text := p->>'tipo'; v_prod text := trim(coalesce(p->>'producto', ''));
        v_fecha date := nullif(p->>'para_fecha', '')::date; v_hoy date := (now() at time zone 'America/El_Salvador')::date; r rutas_ambulantes; v_zonas text[]; v_zona text; a anuncios;
begin
  if auth.uid() is null then raise exception 'Sesión no válida'; end if;
  if char_length(v_prod) not between 2 and 80 then raise exception 'Escribí qué tenés'; end if;
  if es_medicamento(v_prod) then raise exception 'No se permite ofrecer medicamentos en la aplicación.'; end if;
  if v_ruta is not null then
    select * into r from rutas_ambulantes where id = v_ruta and owner_id = auth.uid() and estado_aprobacion = 'activo' for update;
    if not found then raise exception 'Tu ruta no está activa'; end if;
    v_tipo := 'voy_pasando';
    -- Un solo recorrido a la vez: lo demás que lleva sigue el mismo
    select zonas, zona into v_zonas, v_zona from anuncios where ruta_id = v_ruta and estado = 'activo' order by created_at desc limit 1;
    if not found then
      select coalesce(array_agg(z order by o), '{}') into v_zonas from jsonb_array_elements_text(coalesce(p->'zonas', '[]')) with ordinality t(z, o) where z = any (r.colonias);
      if cardinality(v_zonas) = 0 then raise exception 'Elegí por dónde vas a pasar'; end if;
      v_zona := v_zonas[1];
    end if;
    if coalesce((p->>'cantidad')::int, 0) not between 1 and 9999 then raise exception 'Poné cuánto llevás'; end if;
  else
    if not puede_atender(v_com) or not exists (select 1 from comercios where id = v_com and estado_aprobacion = 'activo') then raise exception 'Tu negocio no está activo'; end if;
    if coalesce(v_tipo, '') not in ('recien_hecho','ya_hay','encargo','espacio_libre') then raise exception 'Elegí qué querés anunciar'; end if;
    if v_tipo = 'encargo' and (v_fecha is null or v_fecha < v_hoy or v_fecha > v_hoy + 60) then raise exception 'Elegí para qué día es el encargo'; end if;
    v_zonas := '{}';
  end if;
  if (select count(*) from anuncios where (comercio_id = v_com or ruta_id = v_ruta) and created_at > now() - interval '1 day') >= 15 then raise exception 'Ya hiciste muchos anuncios hoy'; end if;
  if (select count(*) from anuncios where (comercio_id = v_com or ruta_id = v_ruta) and estado = 'activo' and termina_at > now()) >= 6 then raise exception 'Quitá un anuncio antes de poner otro'; end if;
  if v_ruta is null then update anuncios set estado = 'terminado' where comercio_id = v_com and estado = 'activo' and lower(producto) = lower(v_prod); end if;
  insert into anuncios(comercio_id, ruta_id, tipo, producto, precio, para_fecha, cantidad, max_persona, zonas, zona, termina_at)
  values (v_com, v_ruta, v_tipo, v_prod, nullif(p->>'precio', '')::numeric, case when v_tipo = 'encargo' then v_fecha end,
          case when v_ruta is not null then (p->>'cantidad')::int end, least(greatest(coalesce((p->>'max_persona')::int, 5), 1), 100), v_zonas, v_zona,
          case when v_ruta is not null then now() + interval '1 hour' when v_tipo = 'encargo' then (v_fecha::timestamp at time zone 'America/El_Salvador') else now() + interval '3 hours' end)
  returning * into a;
  if a.termina_at <= now() then raise exception 'El encargo tiene que ser para mañana o después'; end if;
  if v_ruta is not null then update rutas_ambulantes set en_ruta = true, parada_actual = (select nombre from colonias where id = v_zona) where id = v_ruta; end if;
  return a;
end $$;

create or replace function public.terminar_anuncio(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update anuncios set estado = 'terminado' where id = p_id and comercio_id is not null and puede_atender(comercio_id);
  if not found then raise exception 'Ese anuncio no es tuyo'; end if;
end $$;

-- El ambulante cambia de zona (o toca la misma para seguir): se mueve todo lo que lleva
create or replace function public.mover_ruta(p_ruta uuid, p_zona text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not es_dueno_ruta(p_ruta) then raise exception 'Esa ruta no es tuya'; end if;
  update anuncios set zona = p_zona, termina_at = now() + interval '1 hour' where ruta_id = p_ruta and estado = 'activo' and p_zona = any (zonas);
  if not found then raise exception 'Esa zona no está en tu recorrido de hoy'; end if;
  update rutas_ambulantes set parada_actual = (select nombre from colonias where id = p_zona) where id = p_ruta;
end $$;

-- Vendió en la calle (negativo) o corrige lo que lleva (positivo)
create or replace function public.ajustar_anuncio(p_id uuid, p_delta int) returns int
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  update anuncios set cantidad = least(greatest(cantidad + p_delta, 0), 9999), termina_at = greatest(termina_at, now() + interval '1 hour')
   where id = p_id and estado = 'activo' and ruta_id is not null and es_dueno_ruta(ruta_id) returning cantidad into v;
  if not found then raise exception 'Ese anuncio no es tuyo'; end if;
  return v;
end $$;

create or replace function public.apartar(p_anuncio uuid, p_cantidad int, p_direccion jsonb) returns public.apartados
language plpgsql security definer set search_path = public as $$
declare a anuncios; v_uid uuid := auth.uid(); v_col text := p_direccion->>'colonia_id'; r apartados;
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if not tiene_autorizacion(v_uid, 'datos') then raise exception 'Falta su autorización para tratar sus datos'; end if;
  select * into a from anuncios where id = p_anuncio for update;
  if not found or a.ruta_id is null or a.estado <> 'activo' or a.termina_at <= now() then raise exception 'Ya no está disponible'; end if;
  if es_dueno_ruta(a.ruta_id) then raise exception 'No podés apartar de tu propia venta'; end if;
  if v_col is null or not v_col = any (a.zonas) or array_position(a.zonas, v_col) < array_position(a.zonas, a.zona) then raise exception 'Hoy ya no pasa por tu zona'; end if;
  if char_length(trim(coalesce(p_direccion->>'pasaje', ''))) < 1 then raise exception 'Falta tu dirección'; end if;
  if (select count(*) from apartados where cliente_id = v_uid and estado = 'no_salio' and created_at > now() - interval '30 days') >= 2 then
    raise exception 'No podés apartar por ahora: dos veces no saliste a recibir'; end if;
  if coalesce(p_cantidad, 0) < 1 then raise exception 'Poné cuántos querés'; end if;
  if p_cantidad > a.cantidad then raise exception 'Solo quedan %', a.cantidad; end if;
  if p_cantidad + coalesce((select sum(cantidad) from apartados where anuncio_id = a.id and cliente_id = v_uid and estado = 'apartado'), 0) > a.max_persona then
    raise exception 'Se pueden apartar hasta % por persona', a.max_persona; end if;
  update anuncios set cantidad = cantidad - p_cantidad where id = a.id;
  insert into apartados(anuncio_id, ruta_id, cliente_id, cliente_nombre, producto, precio, cantidad, colonia_id, pasaje, casa, referencia)
  values (a.id, a.ruta_id, v_uid, left(nullif(trim(p_direccion->>'nombre'), ''), 60), a.producto, a.precio, p_cantidad, v_col, left(trim(p_direccion->>'pasaje'), 120), left(p_direccion->>'casa', 40), left(p_direccion->>'referencia', 200))
  returning * into r;
  return r;
end $$;

-- entregado / no_salio: el vendedor. cancelado: el vecino. Lo que no se entregó vuelve a la venta.
create or replace function public.resolver_apartado(p_id uuid, p_estado text) returns void
language plpgsql security definer set search_path = public as $$
declare r apartados;
begin
  select * into r from apartados where id = p_id for update;
  if not found or r.estado <> 'apartado' then raise exception 'Ese apartado ya se resolvió'; end if;
  if not ((p_estado in ('entregado','no_salio') and es_dueno_ruta(r.ruta_id)) or (p_estado = 'cancelado' and r.cliente_id = auth.uid())) then raise exception 'No podés hacer ese cambio'; end if;
  update apartados set estado = p_estado, resuelto_at = now() where id = p_id;
  if p_estado <> 'entregado' then update anuncios set cantidad = cantidad + r.cantidad where id = r.anuncio_id and estado = 'activo'; end if;
end $$;

-- "Hoy no llego" a una zona (p_zona) o "Terminé por hoy" (p_zona null). Devuelve lo que quedó sin entregar.
create or replace function public.no_llego(p_ruta uuid, p_zona text default null) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare v uuid[];
begin
  if not es_dueno_ruta(p_ruta) then raise exception 'Esa ruta no es tuya'; end if;
  with x as (update apartados set estado = 'no_llego', resuelto_at = now() where ruta_id = p_ruta and estado = 'apartado' and (p_zona is null or colonia_id = p_zona) returning id, anuncio_id, cantidad),
       s as (update anuncios a set cantidad = a.cantidad + t.n from (select anuncio_id, sum(cantidad)::int n from x group by 1) t where a.id = t.anuncio_id)
  select coalesce(array_agg(id), '{}') into v from x;
  if p_zona is null then
    update anuncios set estado = 'terminado' where ruta_id = p_ruta and estado = 'activo';
    update rutas_ambulantes set en_ruta = false, parada_actual = null where id = p_ruta;
  else
    if exists (select 1 from anuncios where ruta_id = p_ruta and estado = 'activo' and zona = p_zona) then raise exception 'Estás en esa zona. Pasá a la siguiente o terminá por hoy'; end if;
    update anuncios set zonas = array_remove(zonas, p_zona) where ruta_id = p_ruta and estado = 'activo';
  end if;
  return v;
end $$;

-- Ventas que no pasan por pedidos: turnos completados y apartados entregados (para Inteligencia)
create or replace function public.admin_otras_ventas(p_dias int default 30, p_demo boolean default false, p_comercio uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d1 timestamptz; d2 timestamptz;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select l.d1, l.d2 into d1, d2 from inteligencia_limites(p_dias) l;
  return jsonb_build_object(
    'turnos', (select jsonb_build_object('total', count(*), 'completados', count(*) filter (where t.estado = 'completada'), 'cancelados', count(*) filter (where t.estado = 'cancelada'),
        'ventas', coalesce(sum(t.precio) filter (where t.estado = 'completada'), 0))
      from citas t join comercios c on c.id = t.comercio_id where t.created_at >= d1 and t.created_at < d2 and (p_comercio is null or c.id = p_comercio) and (p_demo or not (c.es_demo or coalesce(t.es_demo, false)))),
    'apartados', case when p_comercio is null then (select jsonb_build_object('total', count(*), 'entregados', count(*) filter (where x.estado = 'entregado'), 'no_salio', count(*) filter (where x.estado = 'no_salio'),
        'no_llego', count(*) filter (where x.estado = 'no_llego'), 'ventas', coalesce(sum(x.precio * x.cantidad) filter (where x.estado = 'entregado'), 0))
      from apartados x join rutas_ambulantes r on r.id = x.ruta_id where x.created_at >= d1 and x.created_at < d2 and (p_demo or not r.es_demo)) end);
end $$;

revoke execute on function public.es_medicamento(text) from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array['publicar_anuncio(jsonb)','terminar_anuncio(uuid)','mover_ruta(uuid, text)','ajustar_anuncio(uuid, int)','apartar(uuid, int, jsonb)','resolver_apartado(uuid, text)','no_llego(uuid, text)','admin_otras_ventas(int, boolean, uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['anuncios','apartados'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = f) then
      execute format('alter publication supabase_realtime add table public.%I', f);
    end if;
  end loop;
end $$;

-- =============================================================================
-- Migración 037 · Comprobantes de transferencia privados. Re-ejecutable.
--   · Van al espacio privado "comprobantes", en la carpeta de quien los sube.
--   · Los abren: quien lo subió, quien atiende el negocio de ESE pedido y el coordinador.
--   · pedidos.comprobante_url guarda la ruta interna; las direcciones públicas de antes siguen sirviendo.
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 2097152, array['image/webp','image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/webp','image/jpeg'];

-- La carpeta tiene que ser la del cliente del pedido: apuntar a la foto de otro no abre nada
create or replace function public.puede_ver_comprobante(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_ruta, '/', 1) = auth.uid()::text or es_admin()
      or exists (select 1 from pedidos p where p.comprobante_url = p_ruta and p.cliente_id::text = split_part(p_ruta, '/', 1) and puede_atender(p.comercio_id))
$$;
create index if not exists pedidos_comprobante_idx on public.pedidos (comprobante_url) where comprobante_url is not null;
revoke execute on function public.puede_ver_comprobante(text) from public, anon;
grant execute on function public.puede_ver_comprobante(text) to authenticated;

drop policy if exists "comprobantes_subir" on storage.objects;
drop policy if exists "comprobantes_leer" on storage.objects;
create policy "comprobantes_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'comprobantes' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "comprobantes_leer" on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes' and public.puede_ver_comprobante(name));

-- Un pedido nuevo solo puede llevar un comprobante de quien lo hace
create or replace function public.comprobante_propio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.comprobante_url is not null and new.comprobante_url not like 'http%' and split_part(new.comprobante_url, '/', 1) is distinct from new.cliente_id::text then
    raise exception 'El comprobante no es tuyo. Subilo de nuevo';
  end if;
  return new;
end $$;
revoke execute on function public.comprobante_propio() from public, anon, authenticated;
drop trigger if exists comprobante_propio on public.pedidos;
create trigger comprobante_propio before insert or update of comprobante_url on public.pedidos for each row execute function public.comprobante_propio();

-- =============================================================================
-- Migración 038 · Bandeja de notificaciones. Re-ejecutable.
--   · Guarda cada aviso que manda la función "avisar", tenga o no la persona avisos en el teléfono.
--   · negocio_id: el negocio de quien RECIBE el aviso (null = le llega como vecino).
--   · Una fila por asunto (pedido, chat, turno): lo nuevo reemplaza a lo anterior y vuelve a "sin leer".
--   · Solo las lee su dueño. Se borran a los 30 días.
-- =============================================================================
create table if not exists public.notificaciones (
  id             uuid primary key default gen_random_uuid(),
  perfil_id      uuid not null references public.perfiles(id) on delete cascade,
  negocio_id     uuid,
  negocio_nombre text,
  titulo         text not null,
  cuerpo         text not null default '',
  url            text not null default '/',
  etiqueta       text not null,
  leida_at       timestamptz,
  created_at     timestamptz not null default now(),
  constraint notificacion_por_asunto unique (perfil_id, etiqueta)
);
create index if not exists notificaciones_mias_idx on public.notificaciones (perfil_id, created_at desc);
create index if not exists notificaciones_fecha_idx on public.notificaciones (created_at);
alter table public.notificaciones enable row level security;
revoke all on public.notificaciones from anon, authenticated;
grant select on public.notificaciones to authenticated;
drop policy if exists notificaciones_mias on public.notificaciones;
create policy notificaciones_mias on public.notificaciones for select to authenticated using (perfil_id = (select auth.uid()));

-- La llama solo el servidor (función "avisar")
create or replace function public.guardar_notificacion(p_perfiles uuid[], p_aviso jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from notificaciones where created_at < now() - interval '30 days';
  insert into notificaciones (perfil_id, negocio_id, negocio_nombre, titulo, cuerpo, url, etiqueta)
  select p.id, nullif(p_aviso->>'negocio_id', '')::uuid, p_aviso->>'negocio_nombre', left(p_aviso->>'titulo', 120), left(coalesce(p_aviso->>'cuerpo', ''), 300), coalesce(p_aviso->>'url', '/'), p_aviso->>'etiqueta'
    from perfiles p where p.id = any (p_perfiles)
  on conflict (perfil_id, etiqueta) do update set negocio_id = excluded.negocio_id, negocio_nombre = excluded.negocio_nombre, titulo = excluded.titulo,
    cuerpo = excluded.cuerpo, url = excluded.url, leida_at = null, created_at = now();
end $$;
revoke execute on function public.guardar_notificacion(uuid[], jsonb) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.guardar_notificacion(uuid[], jsonb) to service_role; end if; end $$;

-- Marcar leídas: una (p_etiqueta), las de un negocio (p_negocio) o todas (sin nada)
create or replace function public.leer_notificaciones(p_etiqueta text default null, p_negocio uuid default null) returns void
language sql security definer set search_path = public as $$
  update notificaciones set leida_at = now()
   where perfil_id = auth.uid() and leida_at is null and (p_etiqueta is null or etiqueta = p_etiqueta) and (p_negocio is null or negocio_id = p_negocio)
$$;
revoke execute on function public.leer_notificaciones(text, uuid) from public, anon;
grant execute on function public.leer_notificaciones(text, uuid) to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notificaciones') then
    alter publication supabase_realtime add table public.notificaciones;
  end if;
end $$;

-- =============================================================================
-- Migración 039 · "Cita" en vez de "turno" en los mensajes de la base. Re-ejecutable.
-- Solo cambia el texto que lee la persona: "turno" queda para la fila; "cita" es día y hora fijos.
-- =============================================================================
do $$
declare f record; d text; n text;
begin
  for f in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
            where s.nspname = 'public' and p.proname in ('costo_cancelar_cita','cancelar_cita_cliente','cita_cancelacion_directa','pendientes_para_eliminar') loop
    d := pg_get_functiondef(f.oid);
    n := replace(replace(replace(replace(replace(d, 'Turno no encontrado', 'Cita no encontrada'), 'no confirmó tu turno', 'no confirmó tu cita'),
           'Cancelar este turno ahora', 'Cancelar esta cita ahora'), 'Usá "Cancelar turno" para verlo', 'Usá "Cancelar cita" para verlo'), 'Tenés turnos pendientes. Cancelalos', 'Tenés citas pendientes. Cancelalas');
    if n <> d then execute n; end if;
  end loop;
end $$;

-- =============================================================================
-- Migración 040 · "Necesito que me hagan algo". Re-ejecutable.
--   · El vecino publica un trabajo (qué, fotos, medidas y lo que ofrece si quiere).
--   · Los oficios aprobados y cercanos mandan precio o piden ir a ver. Máximo 5 por trabajo.
--   · La dirección y el teléfono van aparte: los ve el oficio solo cuando le aceptan la visita o el precio.
--   · El pago es entre ellos. La app no recibe dinero.
-- =============================================================================
create table if not exists public.trabajos (
  id           uuid primary key default gen_random_uuid(),
  cliente_id   uuid not null references public.perfiles(id) on delete cascade,
  oficio       text not null default 'otro',            -- slug de subcategoría u 'otro' (no sabe)
  descripcion  text not null check (char_length(descripcion) between 5 and 1000),
  fotos        text[] not null default '{}' check (cardinality(fotos) <= 4),
  medidas      text check (char_length(medidas) <= 120),
  presupuesto  numeric check (presupuesto is null or (presupuesto > 0 and presupuesto <= 999999)),
  pide         text not null default 'precio' check (pide in ('precio','visita')),
  para_cuando  text not null default 'sin_prisa' check (para_cuando in ('urgente','semana','sin_prisa')),
  colonia_id   text not null references public.colonias(id),
  estado       text not null default 'abierto' check (estado in ('abierto','pactado','terminado','cancelado')),
  vence_at     timestamptz not null default now() + interval '30 days',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists trabajos_abiertos_idx on public.trabajos (created_at desc) where estado = 'abierto';
create index if not exists trabajos_cliente_idx on public.trabajos (cliente_id);
create index if not exists trabajos_colonia_idx on public.trabajos (colonia_id);

create table if not exists public.trabajos_contacto (
  trabajo_id uuid primary key references public.trabajos(id) on delete cascade,
  nombre     text not null,
  telefono   text not null,
  pasaje     text not null,
  casa       text,
  referencia text
);

create table if not exists public.propuestas (
  id           uuid primary key default gen_random_uuid(),
  trabajo_id   uuid not null references public.trabajos(id) on delete cascade,
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  tipo         text not null check (tipo in ('precio','visita')),
  visita_at    timestamptz,
  mano_obra    numeric check (mano_obra >= 0 and mano_obra <= 999999),
  materiales   numeric check (materiales >= 0 and materiales <= 999999),   -- null: los pone el vecino
  total        numeric generated always as (coalesce(mano_obra, 0) + coalesce(materiales, 0)) stored,
  dias         int check (dias between 1 and 730),
  adelanto     numeric check (adelanto >= 0),
  nota         text check (char_length(nota) <= 600),
  visita_ok    boolean not null default false,
  estado       text not null default 'enviada' check (estado in ('enviada','aceptada','rechazada','retirada')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint propuesta_una unique (trabajo_id, comercio_id)
);
create index if not exists propuestas_comercio_idx on public.propuestas (comercio_id, updated_at desc);

-- ¿Queda cerca para ir a trabajar? Misma zona, mismo distrito o hasta 8 km
create or replace function public.colonias_cerca(p_a text, p_b text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_a = p_b or exists (select 1 from colonias a, colonias b where a.id = p_a and b.id = p_b and (
    a.distrito_id = b.distrito_id or a.grupo = b.grupo or b.id = any (a.vecinas)
    or (a.lat is not null and b.lat is not null and 111.2 * sqrt(power(a.lat - b.lat, 2) + power((a.lng - b.lng) * 0.972, 2)) <= 8)))
$$;
-- ¿Este negocio hace ese oficio? 'otro' lo ven los de la categoría Oficios (no alquileres ni viajes)
create or replace function public.hace_oficio(p_comercio uuid, p_oficio text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from comercio_subcategorias cs join subcategorias s on s.id = cs.subcategoria_id
    where cs.comercio_id = p_comercio and s.flujo = 'cotizacion_servicio' and (s.slug in (p_oficio, 'manitas') or (p_oficio = 'otro' and s.categoria_id = (select id from categorias where slug = 'oficios'))))
$$;
create or replace function public.puede_ver_trabajo(p_trabajo uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trabajos t where t.id = p_trabajo and (t.cliente_id = auth.uid() or es_admin()
    or exists (select 1 from propuestas p where p.trabajo_id = t.id and puede_atender(p.comercio_id))
    or (t.estado = 'abierto' and t.vence_at > now() and exists (select 1 from comercios c where c.estado_aprobacion = 'activo'
        and (c.owner_id = auth.uid() or c.id in (select e.comercio_id from empleados_comercio e where e.user_id = auth.uid() and e.estado = 'activo'))
        and hace_oficio(c.id, t.oficio) and colonias_cerca(c.colonia_id, t.colonia_id)))))
$$;
create or replace function public.puede_ver_contacto_trabajo(p_trabajo uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trabajos t where t.id = p_trabajo and (t.cliente_id = auth.uid()
    or (t.estado <> 'cancelado' and exists (select 1 from propuestas p where p.trabajo_id = t.id and puede_atender(p.comercio_id)
        and (p.estado = 'aceptada' or (p.visita_ok and p.estado = 'enviada' and t.estado = 'abierto'))))))
$$;
create or replace function public.es_mi_trabajo(p_trabajo uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trabajos where id = p_trabajo and cliente_id = auth.uid())
$$;

alter table public.trabajos enable row level security;
alter table public.trabajos_contacto enable row level security;
alter table public.propuestas enable row level security;
revoke all on public.trabajos, public.trabajos_contacto, public.propuestas from anon, authenticated;
grant select on public.trabajos, public.trabajos_contacto, public.propuestas to authenticated;
drop policy if exists trabajos_leer on public.trabajos;
create policy trabajos_leer on public.trabajos for select to authenticated using (cliente_id = (select auth.uid()) or puede_ver_trabajo(id));
drop policy if exists trabajos_contacto_leer on public.trabajos_contacto;
create policy trabajos_contacto_leer on public.trabajos_contacto for select to authenticated using (puede_ver_contacto_trabajo(trabajo_id));
drop policy if exists propuestas_leer on public.propuestas;
create policy propuestas_leer on public.propuestas for select to authenticated using (puede_atender(comercio_id) or es_mi_trabajo(trabajo_id) or es_admin());

create or replace function public.publicar_trabajo(p jsonb) returns public.trabajos
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); t trabajos; v_of text := coalesce(nullif(p->>'oficio', ''), 'otro'); c jsonb := coalesce(p->'contacto', '{}');
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if not tiene_autorizacion(v_uid, 'datos') then raise exception 'Falta su autorización para tratar sus datos'; end if;
  if char_length(trim(coalesce(p->>'descripcion', ''))) < 5 then raise exception 'Contá qué necesitás'; end if;
  if v_of <> 'otro' and not exists (select 1 from subcategorias where slug = v_of and flujo = 'cotizacion_servicio' and activa) then raise exception 'Elegí el tipo de trabajo'; end if;
  if char_length(regexp_replace(coalesce(c->>'telefono', ''), '\D', '', 'g')) < 8 then raise exception 'Poné tu teléfono: solo lo ve a quien le aceptés'; end if;
  if trim(coalesce(c->>'pasaje', '')) = '' or c->>'colonia_id' is null then raise exception 'Falta tu dirección: solo la ve a quien le aceptés'; end if;
  if (select count(*) from trabajos where cliente_id = v_uid and estado = 'abierto' and vence_at > now()) >= 3 then raise exception 'Ya tenés 3 publicados. Cerrá uno para publicar otro'; end if;
  if (select count(*) from trabajos where cliente_id = v_uid and created_at > now() - interval '1 day') >= 5 then raise exception 'Ya publicaste varios hoy. Probá mañana'; end if;
  insert into trabajos(cliente_id, oficio, descripcion, fotos, medidas, presupuesto, pide, para_cuando, colonia_id)
  values (v_uid, v_of, left(trim(p->>'descripcion'), 1000), coalesce((select array_agg(x) from (select x from jsonb_array_elements_text(coalesce(p->'fotos', '[]')) x limit 4) f), '{}'),
          nullif(left(trim(coalesce(p->>'medidas', '')), 120), ''), nullif(p->>'presupuesto', '')::numeric, coalesce(nullif(p->>'pide', ''), 'precio'), coalesce(nullif(p->>'para_cuando', ''), 'sin_prisa'), c->>'colonia_id')
  returning * into t;
  insert into trabajos_contacto(trabajo_id, nombre, telefono, pasaje, casa, referencia)
  values (t.id, left(coalesce(nullif(trim(c->>'nombre'), ''), 'Vecino/a'), 60), left(trim(c->>'telefono'), 20), left(trim(c->>'pasaje'), 120), left(c->>'casa', 40), left(c->>'referencia', 200));
  return t;
end $$;

-- El oficio manda precio o pide ir a ver. La misma propuesta se actualiza (primero visita, después precio).
create or replace function public.proponer_trabajo(p jsonb) returns public.propuestas
language plpgsql security definer set search_path = public as $$
declare t trabajos; r propuestas; v_com uuid := (p->>'comercio_id')::uuid; v_tipo text := p->>'tipo'; v_mano numeric := nullif(p->>'mano_obra', '')::numeric; v_mat numeric := nullif(p->>'materiales', '')::numeric;
begin
  select * into t from trabajos where id = (p->>'trabajo_id')::uuid for update;
  if not found or t.estado <> 'abierto' or t.vence_at <= now() then raise exception 'Ese trabajo ya no está disponible'; end if;
  if not puede_atender(v_com) or not exists (select 1 from comercios where id = v_com and estado_aprobacion = 'activo') then raise exception 'Tu negocio no está activo'; end if;
  if not hace_oficio(v_com, t.oficio) then raise exception 'Ese trabajo es de otro oficio'; end if;
  if t.cliente_id = auth.uid() then raise exception 'Ese trabajo lo publicaste vos'; end if;
  select * into r from propuestas where trabajo_id = t.id and comercio_id = v_com;
  if r.estado = 'rechazada' then raise exception 'El vecino ya eligió no seguir con tu propuesta'; end if;
  if r.id is null and (select count(*) from propuestas where trabajo_id = t.id and estado = 'enviada') >= 5 then raise exception 'Ya tiene 5 propuestas. Buscá otro trabajo'; end if;
  if v_tipo = 'visita' then
    if (p->>'visita_at')::timestamptz is null or (p->>'visita_at')::timestamptz <= now() then raise exception 'Elegí qué día y a qué hora podés ir'; end if;
  elsif v_tipo = 'precio' then
    if coalesce(v_mano, 0) <= 0 then raise exception 'Poné el precio de tu trabajo'; end if;
    if coalesce(nullif(p->>'adelanto', '')::numeric, 0) > v_mano + coalesce(v_mat, 0) then raise exception 'El adelanto no puede ser mayor que el total'; end if;
  else raise exception 'Elegí si das precio o si vas a ver'; end if;
  insert into propuestas as x (trabajo_id, comercio_id, tipo, visita_at, mano_obra, materiales, dias, adelanto, nota)
  values (t.id, v_com, v_tipo, case when v_tipo = 'visita' then (p->>'visita_at')::timestamptz end, case when v_tipo = 'precio' then v_mano end, case when v_tipo = 'precio' then v_mat end,
          nullif(p->>'dias', '')::int, nullif(p->>'adelanto', '')::numeric, nullif(left(trim(coalesce(p->>'nota', '')), 600), ''))
  on conflict (trabajo_id, comercio_id) do update set tipo = excluded.tipo, visita_at = coalesce(excluded.visita_at, x.visita_at), mano_obra = excluded.mano_obra, materiales = excluded.materiales,
    dias = excluded.dias, adelanto = excluded.adelanto, nota = excluded.nota, estado = 'enviada', updated_at = now(),
    visita_ok = x.visita_ok and (excluded.tipo = 'precio' or excluded.visita_at = x.visita_at)
  returning * into r;
  return r;
end $$;

-- El vecino: 'visita' (que venga), 'aceptar' (trato hecho) o 'rechazar'. El oficio: 'retirar'.
create or replace function public.responder_propuesta_trabajo(p_id uuid, p_accion text) returns void
language plpgsql security definer set search_path = public as $$
declare r propuestas; t trabajos;
begin
  select * into r from propuestas where id = p_id;
  if not found then raise exception 'Esa propuesta ya no existe'; end if;
  select * into t from trabajos where id = r.trabajo_id for update;
  select * into r from propuestas where id = p_id for update;
  if t.estado <> 'abierto' or r.estado <> 'enviada' then raise exception 'Esa propuesta ya se resolvió'; end if;
  if p_accion = 'retirar' then
    if not puede_atender(r.comercio_id) then raise exception 'Esa propuesta no es tuya'; end if;
    update propuestas set estado = 'retirada', visita_ok = false, updated_at = now() where id = p_id; return;
  end if;
  if t.cliente_id is distinct from auth.uid() then raise exception 'Ese trabajo no es tuyo'; end if;
  if p_accion = 'visita' and r.tipo = 'visita' then update propuestas set visita_ok = true, updated_at = now() where id = p_id;
  elsif p_accion = 'rechazar' then update propuestas set estado = 'rechazada', visita_ok = false, updated_at = now() where id = p_id;
  elsif p_accion = 'aceptar' and r.tipo = 'precio' then
    update propuestas set estado = 'aceptada', updated_at = now() where id = p_id;
    update propuestas set estado = 'rechazada', visita_ok = false, updated_at = now() where trabajo_id = t.id and id <> p_id and estado = 'enviada';
    update trabajos set estado = 'pactado', updated_at = now() where id = t.id;
  else raise exception 'No se puede hacer ese cambio'; end if;
end $$;

-- El vecino cancela lo abierto o da por terminado lo pactado
create or replace function public.cerrar_trabajo(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  update trabajos set estado = case estado when 'abierto' then 'cancelado' else 'terminado' end, updated_at = now()
   where id = p_id and cliente_id = auth.uid() and estado in ('abierto','pactado') returning estado into v;
  if not found then raise exception 'Ese trabajo ya está cerrado'; end if;
  if v = 'cancelado' then update propuestas set estado = 'rechazada', visita_ok = false, updated_at = now() where trabajo_id = p_id and estado = 'enviada'; end if;
  return v;
end $$;

-- A quién avisar de un trabajo nuevo (solo el servidor)
create or replace function public.oficios_para_trabajo(p_trabajo uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select c.id from trabajos t join comercios c on c.estado_aprobacion = 'activo' and c.owner_id is distinct from t.cliente_id
   where t.id = p_trabajo and t.estado = 'abierto' and hace_oficio(c.id, t.oficio) and colonias_cerca(c.colonia_id, t.colonia_id) limit 40
$$;

do $$
declare f text;
begin
  foreach f in array array['publicar_trabajo(jsonb)','proponer_trabajo(jsonb)','responder_propuesta_trabajo(uuid, text)','cerrar_trabajo(uuid)','colonias_cerca(text, text)','hace_oficio(uuid, text)','puede_ver_trabajo(uuid)','puede_ver_contacto_trabajo(uuid)','es_mi_trabajo(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke execute on function public.oficios_para_trabajo(uuid) from public, anon, authenticated;
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.oficios_para_trabajo(uuid) to service_role; end if;
  foreach f in array array['trabajos','propuestas'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = f) then execute format('alter publication supabase_realtime add table public.%I', f); end if;
  end loop;
end $$;

-- ---------- Chat del trabajo: vecino y oficio se escriben sin dar su número ----------
create table if not exists public.mensajes_trabajo (
  id          uuid primary key default gen_random_uuid(),
  trabajo_id  uuid not null references public.trabajos(id) on delete cascade,
  comercio_id uuid not null references public.comercios(id) on delete cascade,
  autor_id    uuid not null references public.perfiles(id) on delete cascade,
  rol         text not null check (rol in ('cliente','comercio')),
  texto       text not null check (char_length(texto) between 1 and 500),
  leido_at    timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists mensajes_trabajo_idx on public.mensajes_trabajo (trabajo_id, comercio_id, created_at);
create index if not exists mensajes_trabajo_autor_idx on public.mensajes_trabajo (autor_id, created_at);
create index if not exists mensajes_trabajo_comercio_idx on public.mensajes_trabajo (comercio_id) where leido_at is null;

-- Solo quienes trabajan en ese negocio (el coordinador no lee estos chats)
create or replace function public.es_del_equipo(p_comercio uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from comercios where id = p_comercio and owner_id = auth.uid())
      or exists (select 1 from empleados_comercio where comercio_id = p_comercio and user_id = auth.uid() and estado = 'activo')
$$;
alter table public.mensajes_trabajo enable row level security;
revoke all on public.mensajes_trabajo from anon, authenticated;
grant select on public.mensajes_trabajo to authenticated;
drop policy if exists mensajes_trabajo_leer on public.mensajes_trabajo;
create policy mensajes_trabajo_leer on public.mensajes_trabajo for select to authenticated using (es_mi_trabajo(trabajo_id) or es_del_equipo(comercio_id));

-- Abierto: cualquiera de los que pueden proponer. Pactado y hasta 30 días después de terminar: solo el elegido.
-- Contra el spam: el oficio manda hasta 3 mensajes si el vecino no contesta, y el vecino recibe hasta 10 oficios por trabajo.
create or replace function public.enviar_mensaje_trabajo(p_trabajo uuid, p_comercio uuid, p_texto text) returns public.mensajes_trabajo
language plpgsql security definer set search_path = public as $$
declare t trabajos; r propuestas; m mensajes_trabajo; v_rol text; v_texto text := left(trim(coalesce(p_texto, '')), 500);
begin
  if v_texto = '' then raise exception 'Escribí el mensaje'; end if;
  select * into t from trabajos where id = p_trabajo for update;
  if not found then raise exception 'Ese trabajo ya no está disponible'; end if;
  select * into r from propuestas where trabajo_id = p_trabajo and comercio_id = p_comercio;
  if t.cliente_id = auth.uid() then v_rol := 'cliente'; elsif es_del_equipo(p_comercio) then v_rol := 'comercio'; else raise exception 'Este chat no es tuyo'; end if;
  if t.estado = 'cancelado' or (t.estado = 'terminado' and t.updated_at < now() - interval '30 days')
     or (t.estado in ('pactado','terminado') and r.estado is distinct from 'aceptada')
     or (t.estado = 'abierto' and (t.vence_at <= now() or r.estado = 'rechazada')) then raise exception 'Este chat ya se cerró'; end if;
  if v_rol = 'cliente' then
    if r.id is null and not exists (select 1 from mensajes_trabajo where trabajo_id = p_trabajo and comercio_id = p_comercio) then raise exception 'Todavía no te ha respondido'; end if;
  elsif r.id is null or r.estado = 'retirada' then
    if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo') then raise exception 'Tu negocio no está activo'; end if;
    if not hace_oficio(p_comercio, t.oficio) or not exists (select 1 from comercios c where c.id = p_comercio and colonias_cerca(c.colonia_id, t.colonia_id)) then raise exception 'Ese trabajo es de otro oficio o queda lejos'; end if;
    if not exists (select 1 from mensajes_trabajo where trabajo_id = p_trabajo and comercio_id = p_comercio)
       and (select count(distinct comercio_id) from mensajes_trabajo where trabajo_id = p_trabajo) >= 10 then raise exception 'Ya le escribieron varios. Mandale tu precio'; end if;
  end if;
  if v_rol = 'comercio' and coalesce(r.estado, '') <> 'aceptada' and (select count(*) from mensajes_trabajo x where x.trabajo_id = p_trabajo and x.comercio_id = p_comercio and x.rol = 'comercio'
       and x.created_at > coalesce((select max(y.created_at) from mensajes_trabajo y where y.trabajo_id = p_trabajo and y.comercio_id = p_comercio and y.rol = 'cliente'), '-infinity')) >= 3 then
    raise exception 'Esperá a que el vecino te conteste'; end if;
  if (select count(*) from mensajes_trabajo where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then raise exception 'Vas muy rápido. Esperá un momento'; end if;
  insert into mensajes_trabajo(trabajo_id, comercio_id, autor_id, rol, texto, created_at) values (p_trabajo, p_comercio, auth.uid(), v_rol, v_texto, clock_timestamp()) returning * into m;
  return m;
end $$;

create or replace function public.leer_chat_trabajo(p_trabajo uuid, p_comercio uuid) returns void
language sql security definer set search_path = public as $$
  update mensajes_trabajo set leido_at = now() where trabajo_id = p_trabajo and comercio_id = p_comercio and leido_at is null
     and ((rol = 'comercio' and es_mi_trabajo(p_trabajo)) or (rol = 'cliente' and es_del_equipo(p_comercio)))
$$;
do $$
declare f text;
begin
  foreach f in array array['es_del_equipo(uuid)','enviar_mensaje_trabajo(uuid, uuid, text)','leer_chat_trabajo(uuid, uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_trabajo') then alter publication supabase_realtime add table public.mensajes_trabajo; end if;
end $$;

-- =============================================================================
-- Migración 041 · Pedir días a un oficio. Re-ejecutable.
--   · El vecino elige un día o un rango libre y lo pide. El oficio aprueba, propone otros días o cancela.
--   · Si dos piden lo mismo, el oficio elige a uno; al otro se le proponen los siguientes días libres
--     y se le guardan 24 horas. Puede aceptarlos, elegir otros o cancelar.
--   · Al aprobar, los días quedan ocupados en su agenda. Al cancelar, se liberan.
--   · El teléfono y la dirección los ve el oficio desde que aprueba.
-- =============================================================================
create table if not exists public.solicitudes_dias (
  id             uuid primary key default gen_random_uuid(),
  cliente_id     uuid not null references public.perfiles(id) on delete cascade,
  comercio_id    uuid not null references public.comercios(id) on delete cascade,
  alias          text not null,                          -- solo el primer nombre
  colonia_id     text not null references public.colonias(id),
  descripcion    text not null check (char_length(descripcion) between 5 and 500),
  desde          date not null,
  hasta          date not null,
  prop_desde     date,
  prop_hasta     date,
  guardado_hasta timestamptz,                            -- hasta cuándo se le guardan los días propuestos
  movida_por     uuid references public.solicitudes_dias(id) on delete set null,
  estado         text not null default 'pendiente' check (estado in ('pendiente','propuesta','aprobada','cancelada')),
  cancelada_por  text check (cancelada_por in ('cliente','negocio')),
  motivo         text check (char_length(motivo) <= 200),
  aprobada_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint solicitud_rango check (hasta >= desde and (prop_desde is null) = (prop_hasta is null) and (prop_desde is null or prop_hasta >= prop_desde))
);
create index if not exists solicitudes_dias_comercio_idx on public.solicitudes_dias (comercio_id, estado, desde);
create index if not exists solicitudes_dias_cliente_idx on public.solicitudes_dias (cliente_id, estado);
create index if not exists solicitudes_dias_movida_idx on public.solicitudes_dias (movida_por) where movida_por is not null;

create table if not exists public.solicitudes_dias_contacto (
  solicitud_id uuid primary key references public.solicitudes_dias(id) on delete cascade,
  nombre text not null, telefono text not null, pasaje text not null, casa text, referencia text
);

alter table public.agenda_oficios add column if not exists solicitud_id uuid references public.solicitudes_dias(id) on delete cascade;
alter table public.agenda_oficios add column if not exists era_extra boolean not null default false;
create index if not exists agenda_oficios_solicitud_idx on public.agenda_oficios (solicitud_id) where solicitud_id is not null;

-- Un día de un trabajo aprobado no se libera a mano: se cancela o se cambia la solicitud
create or replace function public.agenda_dia_aprobado() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op = 'INSERT' then
      if new.solicitud_id is not null or new.era_extra then raise exception 'Ese día se aprueba desde la solicitud'; end if;
    elsif tg_op = 'DELETE' then
      if old.solicitud_id is not null then raise exception 'Ese día es de un trabajo aprobado. Cambialo o cancelalo en Trabajos'; end if;
      return old;
    elsif new.solicitud_id is distinct from old.solicitud_id or new.era_extra is distinct from old.era_extra
       or (old.solicitud_id is not null and (new.estado, new.fecha, new.comercio_id) is distinct from (old.estado, old.fecha, old.comercio_id)) then
      raise exception 'Ese día es de un trabajo aprobado. Cambialo o cancelalo en Trabajos';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists agenda_dia_aprobado on public.agenda_oficios;
create trigger agenda_dia_aprobado before insert or update or delete on public.agenda_oficios for each row execute function public.agenda_dia_aprobado();

create or replace function public.hoy_sv() returns date language sql stable set search_path = public as $$ select (now() at time zone 'America/El_Salvador')::date $$;

-- ¿Trabaja ese día? (laboral o abierto como extra)
create or replace function public.dia_trabaja(p_comercio uuid, p_fecha date) returns boolean
language sql stable security definer set search_path = public as $$
  select extract(dow from p_fecha)::int = any (coalesce((select dias_laborales from comercios where id = p_comercio), '{1,2,3,4,5,6}')::int[])
      or exists (select 1 from agenda_oficios where comercio_id = p_comercio and fecha = p_fecha and (estado = 'disponible_extra' or era_extra))
$$;
-- ¿Está ocupado o guardado para otra persona? p_menos: la solicitud que se está moviendo no estorba
create or replace function public.dia_tomado(p_comercio uuid, p_fecha date, p_menos uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from agenda_oficios where comercio_id = p_comercio and fecha = p_fecha and estado = 'ocupado' and (p_menos is null or solicitud_id is distinct from p_menos))
      or exists (select 1 from solicitudes_dias where comercio_id = p_comercio and estado = 'propuesta' and guardado_hasta > now() and p_fecha between prop_desde and prop_hasta and (p_menos is null or id <> p_menos))
$$;
create or replace function public.dias_de_trabajo(p_comercio uuid, p_desde date, p_hasta date) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from generate_series(p_desde, p_hasta, interval '1 day') g where dia_trabaja(p_comercio, g::date)
$$;
-- Revisa que el rango se pueda usar. Los días que no trabaja se saltan solos.
create or replace function public.revisar_dias(p_comercio uuid, p_desde date, p_hasta date, p_menos uuid default null) returns void
language plpgsql stable security definer set search_path = public as $$
declare n int; f date;
begin
  if p_desde is null or p_hasta is null or p_hasta < p_desde then raise exception 'Elegí el día o los días'; end if;
  if p_desde < hoy_sv() then raise exception 'Esa fecha ya pasó. Elegí otra'; end if;
  if p_hasta > hoy_sv() + 90 then raise exception 'Elegí días dentro de los próximos 3 meses'; end if;
  n := dias_de_trabajo(p_comercio, p_desde, p_hasta);
  if n = 0 then raise exception 'Ese día no trabaja. Elegí otro'; end if;
  if n > 30 then raise exception 'Se pueden pedir hasta 30 días de trabajo'; end if;
  select g::date into f from generate_series(p_desde, p_hasta, interval '1 day') g where dia_trabaja(p_comercio, g::date) and dia_tomado(p_comercio, g::date, p_menos) order by 1 limit 1;
  if f is not null then raise exception 'El % ya está ocupado. Elegí otros días', to_char(f, 'DD/MM'); end if;
end $$;

-- Los siguientes n días libres seguidos (saltando los que no trabaja). p_evitar: no usar días que ya pidió otro.
create or replace function public.siguientes_dias(p_comercio uuid, p_desde date, p_n int, p_menos uuid, p_evitar boolean, out o_desde date, out o_hasta date)
language plpgsql stable security definer set search_path = public as $$
declare f date := greatest(p_desde, hoy_sv() + 1); k int := 0;
begin
  while f <= hoy_sv() + 90 loop
    if dia_trabaja(p_comercio, f) then
      if dia_tomado(p_comercio, f, p_menos) or (p_evitar and exists (select 1 from solicitudes_dias where comercio_id = p_comercio and estado = 'pendiente' and id <> p_menos and f between desde and hasta)) then
        k := 0; o_desde := null;
      else
        k := k + 1; o_desde := coalesce(o_desde, f);
        if k = p_n then o_hasta := f; return; end if;
      end if;
    end if;
    f := f + 1;
  end loop;
  o_desde := null; o_hasta := null;
end $$;

create or replace function public.soltar_dias(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update agenda_oficios set estado = 'disponible_extra', solicitud_id = null, era_extra = false, nota_privada = null where solicitud_id = p_id and era_extra;
  delete from agenda_oficios where solicitud_id = p_id;
end $$;

-- Deja aprobados los días de una solicitud y mueve a los demás que querían alguno de esos días
create or replace function public.ocupar_dias(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias; x solicitudes_dias; b record; v jsonb := '[]';
begin
  select * into r from solicitudes_dias where id = p_id;
  perform revisar_dias(r.comercio_id, r.desde, r.hasta, r.id);
  perform soltar_dias(r.id);
  insert into agenda_oficios as a (comercio_id, fecha, estado, nota_privada, solicitud_id, era_extra)
  select r.comercio_id, g::date, 'ocupado', left(r.alias || ' · ' || r.descripcion, 200), r.id, false from generate_series(r.desde, r.hasta, interval '1 day') g where dia_trabaja(r.comercio_id, g::date)
  on conflict (comercio_id, fecha) do update set era_extra = a.estado = 'disponible_extra', estado = 'ocupado', nota_privada = excluded.nota_privada, solicitud_id = excluded.solicitud_id;
  update solicitudes_dias set estado = 'aprobada', aprobada_at = coalesce(aprobada_at, now()), prop_desde = null, prop_hasta = null, guardado_hasta = null, movida_por = null, updated_at = clock_timestamp() where id = r.id;
  for x in select * from solicitudes_dias s where s.comercio_id = r.comercio_id and s.id <> r.id and s.hasta >= hoy_sv()
             and ((s.estado = 'pendiente' and s.desde <= r.hasta and s.hasta >= r.desde) or (s.estado = 'propuesta' and s.prop_desde <= r.hasta and s.prop_hasta >= r.desde))
             and exists (select 1 from agenda_oficios a where a.solicitud_id = r.id and a.fecha between case s.estado when 'pendiente' then s.desde else s.prop_desde end and case s.estado when 'pendiente' then s.hasta else s.prop_hasta end)
           order by s.created_at loop
    select * into b from siguientes_dias(x.comercio_id, x.desde, greatest(dias_de_trabajo(x.comercio_id, x.desde, x.hasta), 1), x.id, true);
    if b.o_desde is null then select * into b from siguientes_dias(x.comercio_id, x.desde, greatest(dias_de_trabajo(x.comercio_id, x.desde, x.hasta), 1), x.id, false); end if;
    update solicitudes_dias set estado = 'propuesta', prop_desde = b.o_desde, prop_hasta = b.o_hasta, guardado_hasta = case when b.o_desde is not null then now() + interval '24 hours' end,
           movida_por = r.id, updated_at = clock_timestamp() where id = x.id;
    v := v || jsonb_build_object('id', x.id, 'alias', x.alias, 'desde', b.o_desde, 'hasta', b.o_hasta);
  end loop;
  return v;
end $$;

create or replace function public.solicitar_dias(p jsonb) returns public.solicitudes_dias
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_com uuid := (p->>'comercio_id')::uuid; c jsonb := coalesce(p->'contacto', '{}'); k comercios; r solicitudes_dias;
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if not tiene_autorizacion(v_uid, 'datos') then raise exception 'Falta su autorización para tratar sus datos'; end if;
  select * into k from comercios where id = v_com and estado_aprobacion = 'activo';
  if not found or not exists (select 1 from comercio_subcategorias cs join subcategorias s on s.id = cs.subcategoria_id where cs.comercio_id = v_com and s.flujo = 'cotizacion_servicio') then raise exception 'Este negocio no recibe solicitudes por día'; end if;
  if es_del_equipo(v_com) then raise exception 'Es tu negocio: marcá el día en Mis días'; end if;
  if char_length(trim(coalesce(p->>'descripcion', ''))) < 5 then raise exception 'Contá qué necesitás'; end if;
  if char_length(regexp_replace(coalesce(c->>'telefono', ''), '\D', '', 'g')) < 8 then raise exception 'Poné tu teléfono: lo ve cuando te apruebe'; end if;
  if trim(coalesce(c->>'pasaje', '')) = '' or c->>'colonia_id' is null then raise exception 'Falta tu dirección: la ve cuando te apruebe'; end if;
  perform pg_advisory_xact_lock(hashtext(v_com::text));
  if (select count(*) from solicitudes_dias where cliente_id = v_uid and comercio_id = v_com and estado in ('pendiente','propuesta')) >= 2 then raise exception 'Ya le pediste días. Esperá a que te responda'; end if;
  if (select count(*) from solicitudes_dias where cliente_id = v_uid and created_at > now() - interval '1 day') >= 8 then raise exception 'Ya pediste varios hoy. Probá mañana'; end if;
  perform revisar_dias(v_com, (p->>'desde')::date, (p->>'hasta')::date);
  insert into solicitudes_dias(cliente_id, comercio_id, alias, colonia_id, descripcion, desde, hasta)
  values (v_uid, v_com, left(split_part(coalesce(nullif(trim(c->>'nombre'), ''), 'Vecino/a'), ' ', 1), 30), c->>'colonia_id', left(trim(p->>'descripcion'), 500), (p->>'desde')::date, (p->>'hasta')::date) returning * into r;
  insert into solicitudes_dias_contacto values (r.id, left(coalesce(nullif(trim(c->>'nombre'), ''), 'Vecino/a'), 60), left(trim(c->>'telefono'), 20), left(trim(c->>'pasaje'), 120), left(c->>'casa', 40), left(c->>'referencia', 200));
  return r;
end $$;

-- El oficio aprueba. Con p_ver solo muestra a quién habría que mover, sin guardar nada.
create or replace function public.aprobar_dias(p_id uuid, p_ver boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias; v jsonb;
begin
  select * into r from solicitudes_dias where id = p_id;
  if not found or not es_del_equipo(r.comercio_id) then raise exception 'Esa solicitud no es de tu negocio'; end if;
  perform pg_advisory_xact_lock(hashtext(r.comercio_id::text));
  select * into r from solicitudes_dias where id = p_id for update;
  if r.estado <> 'pendiente' then raise exception 'Esa solicitud ya cambió. Volvé a verla'; end if;
  begin
    v := ocupar_dias(p_id);
    if p_ver then raise exception using errcode = 'RVVER'; end if;
  exception when sqlstate 'RVVER' then null; end;
  return v;
end $$;

-- El oficio propone otros días (también si ya estaba aprobada: llovió, se atrasó…). Se le guardan 24 horas.
create or replace function public.proponer_dias(p_id uuid, p_desde date, p_hasta date) returns void
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias;
begin
  select * into r from solicitudes_dias where id = p_id;
  if not found or not es_del_equipo(r.comercio_id) then raise exception 'Esa solicitud no es de tu negocio'; end if;
  perform pg_advisory_xact_lock(hashtext(r.comercio_id::text));
  select * into r from solicitudes_dias where id = p_id for update;
  if r.estado = 'cancelada' then raise exception 'Esa solicitud ya se canceló'; end if;
  perform revisar_dias(r.comercio_id, p_desde, p_hasta, r.id);
  update solicitudes_dias set estado = 'propuesta', prop_desde = p_desde, prop_hasta = p_hasta, guardado_hasta = now() + interval '24 hours', movida_por = null, updated_at = clock_timestamp() where id = p_id;
end $$;

-- El vecino acepta los días propuestos: quedan aprobados de una vez
create or replace function public.aceptar_dias(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias;
begin
  select * into r from solicitudes_dias where id = p_id;
  if not found or r.cliente_id is distinct from auth.uid() then raise exception 'Esa solicitud no es tuya'; end if;
  perform pg_advisory_xact_lock(hashtext(r.comercio_id::text));
  select * into r from solicitudes_dias where id = p_id for update;
  if r.estado <> 'propuesta' or r.prop_desde is null then raise exception 'Esa propuesta ya cambió. Volvé a verla'; end if;
  update solicitudes_dias set desde = prop_desde, hasta = prop_hasta where id = p_id;
  return ocupar_dias(p_id);
end $$;

-- El vecino elige otros días: vuelve a esperar aprobación y conserva su lugar en la fila
create or replace function public.cambiar_dias(p_id uuid, p_desde date, p_hasta date) returns void
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias;
begin
  select * into r from solicitudes_dias where id = p_id;
  if not found or r.cliente_id is distinct from auth.uid() then raise exception 'Esa solicitud no es tuya'; end if;
  perform pg_advisory_xact_lock(hashtext(r.comercio_id::text));
  select * into r from solicitudes_dias where id = p_id for update;
  if r.estado = 'cancelada' then raise exception 'Esa solicitud ya se canceló'; end if;
  perform revisar_dias(r.comercio_id, p_desde, p_hasta, r.id);
  update solicitudes_dias set estado = 'pendiente', desde = p_desde, hasta = p_hasta, prop_desde = null, prop_hasta = null, guardado_hasta = null, movida_por = null, updated_at = clock_timestamp() where id = p_id;
end $$;

create or replace function public.cancelar_dias(p_id uuid, p_motivo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias;
begin
  select * into r from solicitudes_dias where id = p_id for update;
  if not found or not (r.cliente_id = auth.uid() or es_del_equipo(r.comercio_id)) then raise exception 'Esa solicitud no es tuya'; end if;
  if r.estado = 'cancelada' then raise exception 'Esa solicitud ya se canceló'; end if;
  if r.estado = 'aprobada' and r.hasta < hoy_sv() then raise exception 'Esos días ya pasaron'; end if;
  perform soltar_dias(p_id);
  update solicitudes_dias set estado = 'cancelada', cancelada_por = case when r.cliente_id = auth.uid() then 'cliente' else 'negocio' end, motivo = nullif(left(trim(coalesce(p_motivo, '')), 200), ''),
         prop_desde = null, prop_hasta = null, guardado_hasta = null, updated_at = clock_timestamp() where id = p_id;
end $$;

-- Días que ya pidió alguien (sin decir quién): el vecino igual puede pedirlos y el oficio elige
create or replace function public.dias_pedidos(p_comercio uuid) returns setof date
language sql stable security definer set search_path = public as $$
  select distinct g::date from solicitudes_dias s join comercios c on c.id = s.comercio_id and c.estado_aprobacion = 'activo', generate_series(s.desde, s.hasta, interval '1 day') g
   where s.comercio_id = p_comercio and s.estado = 'pendiente' and s.hasta >= hoy_sv() and s.cliente_id is distinct from auth.uid()
$$;

-- La agenda pública también muestra ocupados los días guardados para alguien
create or replace function public.agenda_publica(p_comercios uuid[], p_desde date default current_date, p_dias int default 30)
returns table (comercio_id uuid, fecha date, estado text)
language sql stable security definer set search_path = public as $$
  with g as (select distinct s.comercio_id, d::date fecha from solicitudes_dias s, generate_series(s.prop_desde, s.prop_hasta, interval '1 day') d
              where s.comercio_id = any (p_comercios) and s.estado = 'propuesta' and s.guardado_hasta > now() and dia_trabaja(s.comercio_id, d::date))
  select x.comercio_id, x.fecha, x.estado from (
    select a.comercio_id, a.fecha, a.estado from agenda_oficios a where a.comercio_id = any (p_comercios) and not exists (select 1 from g where g.comercio_id = a.comercio_id and g.fecha = a.fecha)
    union all select g.comercio_id, g.fecha, 'ocupado' from g) x
    join comercios c on c.id = x.comercio_id
   where c.estado_aprobacion = 'activo' and x.fecha between p_desde and p_desde + least(greatest(p_dias, 1), 90)
$$;

create or replace function public.ve_contacto_dias(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from solicitudes_dias s where s.id = p_id and (s.cliente_id = auth.uid() or (s.aprobada_at is not null and s.estado <> 'cancelada' and es_del_equipo(s.comercio_id))))
$$;
alter table public.solicitudes_dias enable row level security;
alter table public.solicitudes_dias_contacto enable row level security;
revoke all on public.solicitudes_dias, public.solicitudes_dias_contacto from anon, authenticated;
grant select on public.solicitudes_dias, public.solicitudes_dias_contacto to authenticated;
drop policy if exists solicitudes_dias_leer on public.solicitudes_dias;
create policy solicitudes_dias_leer on public.solicitudes_dias for select to authenticated using (cliente_id = (select auth.uid()) or es_del_equipo(comercio_id));
drop policy if exists solicitudes_dias_contacto_leer on public.solicitudes_dias_contacto;
create policy solicitudes_dias_contacto_leer on public.solicitudes_dias_contacto for select to authenticated using (ve_contacto_dias(solicitud_id));

do $$
declare f text; d text;
begin
  foreach f in array array['solicitar_dias(jsonb)','aprobar_dias(uuid, boolean)','proponer_dias(uuid, date, date)','aceptar_dias(uuid)','cambiar_dias(uuid, date, date)','cancelar_dias(uuid, text)','dias_pedidos(uuid)','ve_contacto_dias(uuid)','hoy_sv()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['agenda_dia_aprobado()','dia_trabaja(uuid, date)','dia_tomado(uuid, date, uuid)','dias_de_trabajo(uuid, date, date)','revisar_dias(uuid, date, date, uuid)','siguientes_dias(uuid, date, int, uuid, boolean)','soltar_dias(uuid)','ocupar_dias(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  -- No se elimina una cuenta con días aprobados por venir
  select pg_get_functiondef('public.pendientes_para_eliminar(uuid)'::regprocedure) into d;
  if d not like '%solicitudes_dias%' then
    execute regexp_replace(d, 'select coalesce\(', $r$select coalesce(
    (select 'Tenés días aprobados con un oficio o con un vecino. Cancelalos primero.' where exists
       (select 1 from solicitudes_dias s join comercios k on k.id = s.comercio_id where (s.cliente_id = p_uid or k.owner_id = p_uid) and s.aprobada_at is not null and s.estado <> 'cancelada' and s.hasta >= hoy_sv())),$r$);
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'solicitudes_dias') then alter publication supabase_realtime add table public.solicitudes_dias; end if;
end $$;

-- =============================================================================
-- Migración 042 · Pedir días sueltos: se guarda cada día marcado, no "desde–hasta". Re-ejecutable.
--   · dias / prop_dias: los días exactos. desde y hasta quedan como el primero y el último (para ordenar).
--   · Al que se mueve se le proponen los siguientes días libres seguidos; si no hay, los siguientes sueltos.
-- =============================================================================
alter table public.solicitudes_dias add column if not exists dias date[];
alter table public.solicitudes_dias add column if not exists prop_dias date[];
update public.solicitudes_dias set dias = (select array_agg(g::date order by g) from generate_series(desde, hasta, interval '1 day') g where dia_trabaja(comercio_id, g::date) or g::date = desde) where dias is null;
update public.solicitudes_dias set prop_dias = (select array_agg(g::date order by g) from generate_series(prop_desde, prop_hasta, interval '1 day') g where dia_trabaja(comercio_id, g::date) or g::date = prop_desde) where prop_dias is null and prop_desde is not null;
alter table public.solicitudes_dias alter column dias set not null;

-- Pone en orden y sin repetir
create or replace function public.ordenar_dias(p_dias date[]) returns date[]
language sql immutable set search_path = public as $$ select array_agg(distinct d order by d) from unnest(p_dias) d where d is not null $$;

create or replace function public.dia_tomado(p_comercio uuid, p_fecha date, p_menos uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from agenda_oficios where comercio_id = p_comercio and fecha = p_fecha and estado = 'ocupado' and (p_menos is null or solicitud_id is distinct from p_menos))
      or exists (select 1 from solicitudes_dias where comercio_id = p_comercio and estado = 'propuesta' and guardado_hasta > now() and p_fecha = any (prop_dias) and (p_menos is null or id <> p_menos))
$$;

create or replace function public.revisar_lista_dias(p_comercio uuid, p_dias date[], p_menos uuid default null) returns void
language plpgsql stable security definer set search_path = public as $$
declare f date;
begin
  if coalesce(cardinality(p_dias), 0) = 0 then raise exception 'Marcá al menos un día'; end if;
  if cardinality(p_dias) > 30 then raise exception 'Se pueden pedir hasta 30 días'; end if;
  if p_dias[1] < hoy_sv() then raise exception 'Uno de esos días ya pasó. Elegí otros'; end if;
  if p_dias[cardinality(p_dias)] > hoy_sv() + 90 then raise exception 'Elegí días dentro de los próximos 3 meses'; end if;
  foreach f in array p_dias loop
    if not dia_trabaja(p_comercio, f) then raise exception 'El % no trabaja. Elegí otro día', to_char(f, 'DD/MM'); end if;
    if dia_tomado(p_comercio, f, p_menos) then raise exception 'El % ya está ocupado. Elegí otro día', to_char(f, 'DD/MM'); end if;
  end loop;
end $$;

-- Los siguientes n días libres. p_evitar: no usar los que ya pidió otro. p_seguidos: sin huecos ocupados en medio.
create or replace function public.siguientes_libres(p_comercio uuid, p_desde date, p_n int, p_menos uuid, p_evitar boolean, p_seguidos boolean) returns date[]
language plpgsql stable security definer set search_path = public as $$
declare f date := greatest(p_desde, hoy_sv() + 1); v date[] := '{}';
begin
  while f <= hoy_sv() + 90 loop
    if dia_trabaja(p_comercio, f) then
      if dia_tomado(p_comercio, f, p_menos) or (p_evitar and exists (select 1 from solicitudes_dias where comercio_id = p_comercio and estado = 'pendiente' and id <> p_menos and f = any (dias))) then
        if p_seguidos then v := '{}'; end if;
      else
        v := v || f;
        if cardinality(v) = p_n then return v; end if;
      end if;
    end if;
    f := f + 1;
  end loop;
  return null;
end $$;

create or replace function public.ocupar_dias(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias; x solicitudes_dias; b date[]; n int; v jsonb := '[]';
begin
  select * into r from solicitudes_dias where id = p_id;
  perform revisar_lista_dias(r.comercio_id, r.dias, r.id);
  perform soltar_dias(r.id);
  insert into agenda_oficios as a (comercio_id, fecha, estado, nota_privada, solicitud_id, era_extra)
  select r.comercio_id, d, 'ocupado', left(r.alias || ' · ' || r.descripcion, 200), r.id, false from unnest(r.dias) d
  on conflict (comercio_id, fecha) do update set era_extra = a.estado = 'disponible_extra', estado = 'ocupado', nota_privada = excluded.nota_privada, solicitud_id = excluded.solicitud_id;
  update solicitudes_dias set estado = 'aprobada', aprobada_at = coalesce(aprobada_at, now()), prop_dias = null, prop_desde = null, prop_hasta = null, guardado_hasta = null, movida_por = null, updated_at = clock_timestamp() where id = r.id;
  for x in select * from solicitudes_dias s where s.comercio_id = r.comercio_id and s.id <> r.id
             and ((s.estado = 'pendiente' and s.dias && r.dias) or (s.estado = 'propuesta' and s.prop_dias && r.dias)) order by s.created_at loop
    n := cardinality(x.dias);
    b := coalesce(siguientes_libres(x.comercio_id, x.dias[1], n, x.id, true, true), siguientes_libres(x.comercio_id, x.dias[1], n, x.id, false, true), siguientes_libres(x.comercio_id, x.dias[1], n, x.id, false, false));
    update solicitudes_dias set estado = 'propuesta', prop_dias = b, prop_desde = b[1], prop_hasta = b[n], guardado_hasta = case when b is not null then now() + interval '24 hours' end,
           movida_por = r.id, updated_at = clock_timestamp() where id = x.id;
    v := v || jsonb_build_object('id', x.id, 'alias', x.alias, 'dias', to_jsonb(b));
  end loop;
  return v;
end $$;

create or replace function public.solicitar_dias(p jsonb) returns public.solicitudes_dias
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_com uuid := (p->>'comercio_id')::uuid; c jsonb := coalesce(p->'contacto', '{}'); k comercios; r solicitudes_dias; v_dias date[];
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if not tiene_autorizacion(v_uid, 'datos') then raise exception 'Falta su autorización para tratar sus datos'; end if;
  select * into k from comercios where id = v_com and estado_aprobacion = 'activo';
  if not found or not exists (select 1 from comercio_subcategorias cs join subcategorias s on s.id = cs.subcategoria_id where cs.comercio_id = v_com and s.flujo = 'cotizacion_servicio') then raise exception 'Este negocio no recibe solicitudes por día'; end if;
  if es_del_equipo(v_com) then raise exception 'Es tu negocio: marcá el día en Mis días'; end if;
  if char_length(trim(coalesce(p->>'descripcion', ''))) < 5 then raise exception 'Contá qué necesitás'; end if;
  if char_length(regexp_replace(coalesce(c->>'telefono', ''), '\D', '', 'g')) < 8 then raise exception 'Poné tu teléfono: lo ve cuando te apruebe'; end if;
  if trim(coalesce(c->>'pasaje', '')) = '' or c->>'colonia_id' is null then raise exception 'Falta tu dirección: la ve cuando te apruebe'; end if;
  perform pg_advisory_xact_lock(hashtext(v_com::text));
  if (select count(*) from solicitudes_dias where cliente_id = v_uid and comercio_id = v_com and estado in ('pendiente','propuesta')) >= 2 then raise exception 'Ya le pediste días. Esperá a que te responda'; end if;
  if (select count(*) from solicitudes_dias where cliente_id = v_uid and created_at > now() - interval '1 day') >= 8 then raise exception 'Ya pediste varios hoy. Probá mañana'; end if;
  v_dias := ordenar_dias((select array_agg(d::date) from jsonb_array_elements_text(coalesce(p->'dias', '[]')) d));
  perform revisar_lista_dias(v_com, v_dias);
  insert into solicitudes_dias(cliente_id, comercio_id, alias, colonia_id, descripcion, dias, desde, hasta)
  values (v_uid, v_com, left(split_part(coalesce(nullif(trim(c->>'nombre'), ''), 'Vecino/a'), ' ', 1), 30), c->>'colonia_id', left(trim(p->>'descripcion'), 500), v_dias, v_dias[1], v_dias[cardinality(v_dias)]) returning * into r;
  insert into solicitudes_dias_contacto values (r.id, left(coalesce(nullif(trim(c->>'nombre'), ''), 'Vecino/a'), 60), left(trim(c->>'telefono'), 20), left(trim(c->>'pasaje'), 120), left(c->>'casa', 40), left(c->>'referencia', 200));
  return r;
end $$;

drop function if exists public.proponer_dias(uuid, date, date);
create or replace function public.proponer_dias(p_id uuid, p_dias date[]) returns void
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias; v date[] := ordenar_dias(p_dias);
begin
  select * into r from solicitudes_dias where id = p_id;
  if not found or not es_del_equipo(r.comercio_id) then raise exception 'Esa solicitud no es de tu negocio'; end if;
  perform pg_advisory_xact_lock(hashtext(r.comercio_id::text));
  select * into r from solicitudes_dias where id = p_id for update;
  if r.estado = 'cancelada' then raise exception 'Esa solicitud ya se canceló'; end if;
  perform revisar_lista_dias(r.comercio_id, v, r.id);
  update solicitudes_dias set estado = 'propuesta', prop_dias = v, prop_desde = v[1], prop_hasta = v[cardinality(v)], guardado_hasta = now() + interval '24 hours', movida_por = null, updated_at = clock_timestamp() where id = p_id;
end $$;

create or replace function public.aceptar_dias(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias;
begin
  select * into r from solicitudes_dias where id = p_id;
  if not found or r.cliente_id is distinct from auth.uid() then raise exception 'Esa solicitud no es tuya'; end if;
  perform pg_advisory_xact_lock(hashtext(r.comercio_id::text));
  select * into r from solicitudes_dias where id = p_id for update;
  if r.estado <> 'propuesta' or r.prop_dias is null then raise exception 'Esa propuesta ya cambió. Volvé a verla'; end if;
  update solicitudes_dias set dias = prop_dias, desde = prop_desde, hasta = prop_hasta where id = p_id;
  return ocupar_dias(p_id);
end $$;

drop function if exists public.cambiar_dias(uuid, date, date);
create or replace function public.cambiar_dias(p_id uuid, p_dias date[]) returns void
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias; v date[] := ordenar_dias(p_dias);
begin
  select * into r from solicitudes_dias where id = p_id;
  if not found or r.cliente_id is distinct from auth.uid() then raise exception 'Esa solicitud no es tuya'; end if;
  perform pg_advisory_xact_lock(hashtext(r.comercio_id::text));
  select * into r from solicitudes_dias where id = p_id for update;
  if r.estado = 'cancelada' then raise exception 'Esa solicitud ya se canceló'; end if;
  perform revisar_lista_dias(r.comercio_id, v, r.id);
  update solicitudes_dias set estado = 'pendiente', dias = v, desde = v[1], hasta = v[cardinality(v)], prop_dias = null, prop_desde = null, prop_hasta = null, guardado_hasta = null, movida_por = null, updated_at = clock_timestamp() where id = p_id;
end $$;

create or replace function public.cancelar_dias(p_id uuid, p_motivo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r solicitudes_dias;
begin
  select * into r from solicitudes_dias where id = p_id for update;
  if not found or not (r.cliente_id = auth.uid() or es_del_equipo(r.comercio_id)) then raise exception 'Esa solicitud no es tuya'; end if;
  if r.estado = 'cancelada' then raise exception 'Esa solicitud ya se canceló'; end if;
  if r.estado = 'aprobada' and r.hasta < hoy_sv() then raise exception 'Esos días ya pasaron'; end if;
  perform soltar_dias(p_id);
  update solicitudes_dias set estado = 'cancelada', cancelada_por = case when r.cliente_id = auth.uid() then 'cliente' else 'negocio' end, motivo = nullif(left(trim(coalesce(p_motivo, '')), 200), ''),
         prop_dias = null, prop_desde = null, prop_hasta = null, guardado_hasta = null, updated_at = clock_timestamp() where id = p_id;
end $$;

create or replace function public.dias_pedidos(p_comercio uuid) returns setof date
language sql stable security definer set search_path = public as $$
  select distinct d from solicitudes_dias s join comercios c on c.id = s.comercio_id and c.estado_aprobacion = 'activo', unnest(s.dias) d
   where s.comercio_id = p_comercio and s.estado = 'pendiente' and d >= hoy_sv() and s.cliente_id is distinct from auth.uid()
$$;

create or replace function public.agenda_publica(p_comercios uuid[], p_desde date default current_date, p_dias int default 30)
returns table (comercio_id uuid, fecha date, estado text)
language sql stable security definer set search_path = public as $$
  with g as (select distinct s.comercio_id, d fecha from solicitudes_dias s, unnest(s.prop_dias) d
              where s.comercio_id = any (p_comercios) and s.estado = 'propuesta' and s.guardado_hasta > now())
  select x.comercio_id, x.fecha, x.estado from (
    select a.comercio_id, a.fecha, a.estado from agenda_oficios a where a.comercio_id = any (p_comercios) and not exists (select 1 from g where g.comercio_id = a.comercio_id and g.fecha = a.fecha)
    union all select g.comercio_id, g.fecha, 'ocupado' from g) x
    join comercios c on c.id = x.comercio_id
   where c.estado_aprobacion = 'activo' and x.fecha between p_desde and p_desde + least(greatest(p_dias, 1), 90)
$$;

drop function if exists public.siguientes_dias(uuid, date, int, uuid, boolean), public.revisar_dias(uuid, date, date, uuid), public.dias_de_trabajo(uuid, date, date);
do $$
declare f text;
begin
  foreach f in array array['proponer_dias(uuid, date[])','cambiar_dias(uuid, date[])'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['ordenar_dias(date[])','revisar_lista_dias(uuid, date[], uuid)','siguientes_libres(uuid, date, int, uuid, boolean, boolean)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

-- =============================================================================
-- Migración 043 · Fotos en la solicitud de días. Re-ejecutable.
--   · Espacio privado "solicitudes": cada quien sube en su carpeta (máximo 4 por solicitud).
--   · Las abren solo quien las subió y el oficio al que se las mandó, desde que las recibe.
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('solicitudes', 'solicitudes', false, 2097152, array['image/webp','image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/webp','image/jpeg'];

alter table public.solicitudes_dias add column if not exists fotos text[] not null default '{}';

create or replace function public.puede_ver_foto_solicitud(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_ruta, '/', 1) = auth.uid()::text
      or exists (select 1 from solicitudes_dias s where p_ruta = any (s.fotos) and s.cliente_id::text = split_part(p_ruta, '/', 1) and s.estado <> 'cancelada' and es_del_equipo(s.comercio_id))
$$;
-- Solo fotos de la carpeta de quien pide, máximo 4
create or replace function public.fotos_solicitud(p jsonb, p_uid uuid) returns text[]
language plpgsql immutable set search_path = public as $$
declare v text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(nullif(p, 'null'), '[]')) x), '{}');
begin
  if cardinality(v) > 4 then raise exception 'Se pueden mandar hasta 4 fotos'; end if;
  if exists (select 1 from unnest(v) x where split_part(x, '/', 1) <> p_uid::text) then raise exception 'Esa foto no es tuya. Subila de nuevo'; end if;
  return v;
end $$;

do $$
declare d text; n text;
begin
  revoke execute on function public.puede_ver_foto_solicitud(text) from public, anon;
  grant execute on function public.puede_ver_foto_solicitud(text) to authenticated;
  revoke execute on function public.fotos_solicitud(jsonb, uuid) from public, anon, authenticated;
  -- solicitar_dias también guarda las fotos
  select pg_get_functiondef('public.solicitar_dias(jsonb)'::regprocedure) into d;
  if d not like '%fotos_solicitud(%' then
    n := replace(replace(d, 'descripcion, dias, desde, hasta)', 'descripcion, dias, desde, hasta, fotos)'), 'v_dias[cardinality(v_dias)]) returning', 'v_dias[cardinality(v_dias)], fotos_solicitud(p->''fotos'', v_uid)) returning');
    if n not like '%hasta, fotos)%' or n not like '%fotos_solicitud(%' then raise exception 'solicitar_dias cambió: revisar la 043'; end if;
    execute n;
  end if;
end $$;

drop policy if exists "solicitudes_subir" on storage.objects;
drop policy if exists "solicitudes_leer" on storage.objects;
create policy "solicitudes_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'solicitudes' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "solicitudes_leer" on storage.objects for select to authenticated
  using (bucket_id = 'solicitudes' and public.puede_ver_foto_solicitud(name));

-- =============================================================================
-- Migración 044 · Chat en la solicitud de días y notas de voz en los dos chats con oficios. Re-ejecutable.
--   · Lo leen solo el vecino que pidió y quienes atienden ese negocio (el coordinador no).
--   · Se cierra al cancelar, o 30 días después del último día aprobado.
--   · Chatear no muestra el teléfono ni la dirección.
-- =============================================================================
create table if not exists public.mensajes_dias (
  id           uuid primary key default gen_random_uuid(),
  solicitud_id uuid not null references public.solicitudes_dias(id) on delete cascade,
  autor_id     uuid not null references public.perfiles(id) on delete cascade,
  rol          text not null check (rol in ('cliente','comercio')),
  texto        text check (char_length(texto) between 1 and 500),
  audio_path   text,
  duracion_s   int,
  leido_at     timestamptz,
  created_at   timestamptz not null default now(),
  constraint mensaje_dias_algo check (num_nonnulls(texto, audio_path) = 1)
);
-- Los trabajos publicados (040) también aceptan nota de voz
alter table public.mensajes_trabajo add column if not exists audio_path text;
alter table public.mensajes_trabajo add column if not exists duracion_s int;
alter table public.mensajes_trabajo alter column texto drop not null;
alter table public.mensajes_trabajo drop constraint if exists mensaje_trabajo_algo;
alter table public.mensajes_trabajo add constraint mensaje_trabajo_algo check (num_nonnulls(texto, audio_path) = 1);
create index if not exists mensajes_dias_idx on public.mensajes_dias (solicitud_id, created_at);
create index if not exists mensajes_dias_autor_idx on public.mensajes_dias (autor_id, created_at);

create or replace function public.rol_en_dias(p_solicitud uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when s.cliente_id = auth.uid() then 'cliente' when es_del_equipo(s.comercio_id) then 'comercio' end from solicitudes_dias s where s.id = p_solicitud
$$;
alter table public.mensajes_dias enable row level security;
revoke all on public.mensajes_dias from anon, authenticated;
grant select on public.mensajes_dias to authenticated;
drop policy if exists mensajes_dias_leer on public.mensajes_dias;
create policy mensajes_dias_leer on public.mensajes_dias for select to authenticated using (rol_en_dias(solicitud_id) is not null);

-- Notas de voz: dias/SOLICITUD/quien-hora.ext y trabajo/TRABAJO/NEGOCIO/quien-hora.ext. Las abren solo los dos lados del chat.
create or replace function public.puede_audio_chat(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_ruta ~ '^dias/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then rol_en_dias(split_part(p_ruta, '/', 2)::uuid) is not null
    when p_ruta ~ '^trabajo/[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then es_mi_trabajo(split_part(p_ruta, '/', 2)::uuid) or es_del_equipo(split_part(p_ruta, '/', 3)::uuid)
    else false end
$$;
drop policy if exists "audios_chat_subir" on storage.objects;
drop policy if exists "audios_chat_leer" on storage.objects;
create policy "audios_chat_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'audios' and public.puede_audio_chat(name) and regexp_replace(name, '^.*/', '') like auth.uid()::text || '-%');
create policy "audios_chat_leer" on storage.objects for select to authenticated using (bucket_id = 'audios' and public.puede_audio_chat(name));

create or replace function public.enviar_mensaje_dias(p_solicitud uuid, p_texto text default null, p_audio text default null, p_duracion int default null) returns public.mensajes_dias
language plpgsql security definer set search_path = public as $$
declare s solicitudes_dias; m mensajes_dias; v_rol text := rol_en_dias(p_solicitud); v_texto text := left(trim(coalesce(p_texto, '')), 500);
begin
  if v_rol is null then raise exception 'Este chat no es tuyo'; end if;
  if p_audio is not null then
    v_texto := null;
    if p_audio not like 'dias/' || p_solicitud || '/' || auth.uid() || '-%' then raise exception 'Audio no válido'; end if;
  elsif v_texto = '' then raise exception 'Escribí el mensaje'; end if;
  select * into s from solicitudes_dias where id = p_solicitud for update;
  if s.estado = 'cancelada' or greatest(s.hasta, s.prop_hasta) + 30 < hoy_sv() then raise exception 'Este chat ya se cerró'; end if;
  -- Antes de aprobar, máximo 5 mensajes seguidos sin respuesta
  if s.aprobada_at is null and (select count(*) from mensajes_dias x where x.solicitud_id = s.id and x.rol = v_rol
       and x.created_at > coalesce((select max(y.created_at) from mensajes_dias y where y.solicitud_id = s.id and y.rol <> v_rol), '-infinity')) >= 5 then raise exception 'Esperá a que te conteste'; end if;
  if (select count(*) from mensajes_dias where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then raise exception 'Vas muy rápido. Esperá un momento'; end if;
  insert into mensajes_dias(solicitud_id, autor_id, rol, texto, audio_path, duracion_s, created_at)
  values (s.id, auth.uid(), v_rol, v_texto, p_audio, case when p_audio is not null then least(greatest(coalesce(p_duracion, 1), 1), 60) end, clock_timestamp()) returning * into m;
  return m;
end $$;

create or replace function public.leer_chat_dias(p_solicitud uuid) returns void
language sql security definer set search_path = public as $$
  update mensajes_dias set leido_at = now() where solicitud_id = p_solicitud and leido_at is null and rol <> rol_en_dias(p_solicitud)
$$;
drop function if exists public.enviar_mensaje_trabajo(uuid, uuid, text);
create or replace function public.enviar_mensaje_trabajo(p_trabajo uuid, p_comercio uuid, p_texto text default null, p_audio text default null, p_duracion int default null) returns public.mensajes_trabajo
language plpgsql security definer set search_path = public as $$
declare t trabajos; r propuestas; m mensajes_trabajo; v_rol text; v_texto text := left(trim(coalesce(p_texto, '')), 500);
begin
  if p_audio is not null then
    v_texto := null;
    if p_audio not like 'trabajo/' || p_trabajo || '/' || p_comercio || '/' || auth.uid() || '-%' then raise exception 'Audio no válido'; end if;
  elsif v_texto = '' then raise exception 'Escribí el mensaje'; end if;
  select * into t from trabajos where id = p_trabajo for update;
  if not found then raise exception 'Ese trabajo ya no está disponible'; end if;
  select * into r from propuestas where trabajo_id = p_trabajo and comercio_id = p_comercio;
  if t.cliente_id = auth.uid() then v_rol := 'cliente'; elsif es_del_equipo(p_comercio) then v_rol := 'comercio'; else raise exception 'Este chat no es tuyo'; end if;
  if t.estado = 'cancelado' or (t.estado = 'terminado' and t.updated_at < now() - interval '30 days')
     or (t.estado in ('pactado','terminado') and r.estado is distinct from 'aceptada')
     or (t.estado = 'abierto' and (t.vence_at <= now() or r.estado = 'rechazada')) then raise exception 'Este chat ya se cerró'; end if;
  if v_rol = 'cliente' then
    if r.id is null and not exists (select 1 from mensajes_trabajo where trabajo_id = p_trabajo and comercio_id = p_comercio) then raise exception 'Todavía no te ha respondido'; end if;
  elsif r.id is null or r.estado = 'retirada' then
    if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo') then raise exception 'Tu negocio no está activo'; end if;
    if not hace_oficio(p_comercio, t.oficio) or not exists (select 1 from comercios c where c.id = p_comercio and colonias_cerca(c.colonia_id, t.colonia_id)) then raise exception 'Ese trabajo es de otro oficio o queda lejos'; end if;
    if not exists (select 1 from mensajes_trabajo where trabajo_id = p_trabajo and comercio_id = p_comercio)
       and (select count(distinct comercio_id) from mensajes_trabajo where trabajo_id = p_trabajo) >= 10 then raise exception 'Ya le escribieron varios. Mandale tu precio'; end if;
  end if;
  if v_rol = 'comercio' and coalesce(r.estado, '') <> 'aceptada' and (select count(*) from mensajes_trabajo x where x.trabajo_id = p_trabajo and x.comercio_id = p_comercio and x.rol = 'comercio'
       and x.created_at > coalesce((select max(y.created_at) from mensajes_trabajo y where y.trabajo_id = p_trabajo and y.comercio_id = p_comercio and y.rol = 'cliente'), '-infinity')) >= 3 then
    raise exception 'Esperá a que el vecino te conteste'; end if;
  if (select count(*) from mensajes_trabajo where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then raise exception 'Vas muy rápido. Esperá un momento'; end if;
  insert into mensajes_trabajo(trabajo_id, comercio_id, autor_id, rol, texto, audio_path, duracion_s, created_at)
  values (p_trabajo, p_comercio, auth.uid(), v_rol, v_texto, p_audio, case when p_audio is not null then least(greatest(coalesce(p_duracion, 1), 1), 60) end, clock_timestamp()) returning * into m;
  return m;
end $$;

do $$
declare f text;
begin
  foreach f in array array['rol_en_dias(uuid)','puede_audio_chat(text)','enviar_mensaje_trabajo(uuid, uuid, text, text, int)','enviar_mensaje_dias(uuid, text, text, int)','leer_chat_dias(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_dias') then alter publication supabase_realtime add table public.mensajes_dias; end if;
end $$;

-- =============================================================================
-- Migración 045 · Permiso para ver el teléfono del vecino. Re-ejecutable.
--   · El teléfono se pide y se guarda, pero no lo ve nadie: ni al publicar ni al aprobar.
--   · El oficio lo pide en el chat y el vecino autoriza o no. Lo ve solo ese negocio.
--   · El registro (quién lo pidió, cuándo, cuándo lo vio) es solo para la administración: ni el vecino ni el
--     negocio lo pueden leer. Ellos ven únicamente si está pedido, autorizado o negado.
-- =============================================================================
create table if not exists public.permisos_telefono (
  id            uuid primary key default gen_random_uuid(),
  tipo          text not null check (tipo in ('dias','trabajo')),
  ref_id        uuid not null,                          -- solicitudes_dias.id o trabajos.id
  comercio_id   uuid not null references public.comercios(id) on delete cascade,
  cliente_id    uuid not null references public.perfiles(id) on delete cascade,
  pedido_por    uuid references public.perfiles(id) on delete set null,
  estado        text not null default 'pedido' check (estado in ('pedido','autorizado','negado')),
  pedido_at     timestamptz,
  respondido_at timestamptz,
  visto_at      timestamptz,                             -- primera vez que el negocio abrió el número
  updated_at    timestamptz not null default now(),
  constraint permiso_telefono_uno unique (tipo, ref_id, comercio_id)
);
create index if not exists permisos_telefono_cliente_idx on public.permisos_telefono (cliente_id);
create index if not exists permisos_telefono_pedido_idx on public.permisos_telefono (pedido_por, pedido_at);
alter table public.permisos_telefono enable row level security;
revoke all on public.permisos_telefono from anon, authenticated;
grant select (id, tipo, ref_id, comercio_id, estado) on public.permisos_telefono to authenticated;
drop policy if exists permisos_telefono_leer on public.permisos_telefono;
create policy permisos_telefono_leer on public.permisos_telefono for select to authenticated using (cliente_id = (select auth.uid()) or es_del_equipo(comercio_id));

-- El número ya no se puede leer de las tablas: solo con ver_telefono
revoke select on public.solicitudes_dias_contacto, public.trabajos_contacto from anon, authenticated;
grant select (solicitud_id, nombre, pasaje, casa, referencia) on public.solicitudes_dias_contacto to authenticated;
grant select (trabajo_id, nombre, pasaje, casa, referencia) on public.trabajos_contacto to authenticated;

-- De quién es y si sigue vigente
create or replace function public.cliente_de_chat(p_tipo text, p_ref uuid, p_comercio uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select case p_tipo
    when 'dias' then (select cliente_id from solicitudes_dias where id = p_ref and comercio_id = p_comercio and estado <> 'cancelada')
    when 'trabajo' then (select t.cliente_id from trabajos t where t.id = p_ref and t.estado <> 'cancelado' and (
        exists (select 1 from propuestas p where p.trabajo_id = t.id and p.comercio_id = p_comercio and (p.estado = 'aceptada' or (p.estado = 'enviada' and t.estado = 'abierto')))
        or (t.estado = 'abierto' and exists (select 1 from mensajes_trabajo m where m.trabajo_id = t.id and m.comercio_id = p_comercio)
            and not exists (select 1 from propuestas p where p.trabajo_id = t.id and p.comercio_id = p_comercio and p.estado = 'rechazada')))) end
$$;

create or replace function public.pedir_telefono(p_tipo text, p_ref uuid, p_comercio uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cli uuid := cliente_de_chat(p_tipo, p_ref, p_comercio); r permisos_telefono;
begin
  if not es_del_equipo(p_comercio) or not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo') then raise exception 'Tu negocio no está activo'; end if;
  if v_cli is null then raise exception 'Primero escribile o mandale tu propuesta'; end if;
  select * into r from permisos_telefono where tipo = p_tipo and ref_id = p_ref and comercio_id = p_comercio;
  if r.id is not null then
    if r.estado = 'negado' then raise exception 'El vecino prefiere no dar su número. Escribile por el chat'; end if;
    return jsonb_build_object('id', r.id, 'estado', r.estado);
  end if;
  if (select count(*) from permisos_telefono where pedido_por = auth.uid() and pedido_at > now() - interval '1 day') >= 15 then raise exception 'Ya pediste muchos números hoy. Usá el chat'; end if;
  insert into permisos_telefono(tipo, ref_id, comercio_id, cliente_id, pedido_por, pedido_at) values (p_tipo, p_ref, p_comercio, v_cli, auth.uid(), now()) returning * into r;
  return jsonb_build_object('id', r.id, 'estado', r.estado);
end $$;

-- El vecino autoriza (también sin que se lo pidan), dice que no o quita el permiso
create or replace function public.autorizar_telefono(p_tipo text, p_ref uuid, p_comercio uuid, p_si boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cli uuid := cliente_de_chat(p_tipo, p_ref, p_comercio); r permisos_telefono;
begin
  if v_cli is null or v_cli is distinct from auth.uid() then raise exception 'Este chat no es tuyo'; end if;
  insert into permisos_telefono as x (tipo, ref_id, comercio_id, cliente_id, estado, respondido_at) values (p_tipo, p_ref, p_comercio, v_cli, case when p_si then 'autorizado' else 'negado' end, now())
  on conflict (tipo, ref_id, comercio_id) do update set estado = excluded.estado, respondido_at = now(), updated_at = clock_timestamp() returning * into r;
  return jsonb_build_object('id', r.id, 'estado', r.estado);
end $$;

create or replace function public.ver_telefono(p_tipo text, p_ref uuid, p_comercio uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if not es_del_equipo(p_comercio) or cliente_de_chat(p_tipo, p_ref, p_comercio) is null then return null; end if;
  update permisos_telefono set visto_at = coalesce(visto_at, now()) where tipo = p_tipo and ref_id = p_ref and comercio_id = p_comercio and estado = 'autorizado';
  if not found then return null; end if;
  if p_tipo = 'dias' then select telefono into v from solicitudes_dias_contacto where solicitud_id = p_ref; else select telefono into v from trabajos_contacto where trabajo_id = p_ref; end if;
  return v;
end $$;

do $$
declare f text; d text; n text;
begin
  foreach f in array array['pedir_telefono(text, uuid, uuid)','autorizar_telefono(text, uuid, uuid, boolean)','ver_telefono(text, uuid, uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke execute on function public.cliente_de_chat(text, uuid, uuid) from public, anon, authenticated;
  -- Los mensajes de error dicen lo que ahora pasa con el número
  foreach f in array array['solicitar_dias(jsonb)','publicar_trabajo(jsonb)'] loop
    select pg_get_functiondef(('public.' || f)::regprocedure) into d;
    n := regexp_replace(d, 'Poné tu teléfono: [^'']*', 'Poné tu teléfono. No se comparte sin tu permiso');
    if n <> d then execute n; end if;
  end loop;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'permisos_telefono') then alter publication supabase_realtime add table public.permisos_telefono; end if;
end $$;

-- =============================================================================
-- Migración 046 · El teléfono de registro del negocio es privado. Re-ejecutable.
--   · Al registrarse se le dijo al dueño que ese número lo ve solo el equipo de la Red: ahora es cierto.
--   · comercios.telefono pasa solo a comercios_privado, también si lo manda una versión vieja de la app.
--   · Lo público es comercios.telefono_contacto: el dueño decide si lo pone y lo quita cuando quiera.
-- =============================================================================
create table if not exists public.comercios_privado (
  comercio_id uuid primary key references public.comercios(id) on delete cascade deferrable initially deferred,
  telefono    text
);
alter table public.comercios_privado enable row level security;
revoke all on public.comercios_privado from anon, authenticated;
grant select on public.comercios_privado to authenticated;
drop policy if exists comercios_privado_leer on public.comercios_privado;
create policy comercios_privado_leer on public.comercios_privado for select to authenticated using (
  exists (select 1 from public.comercios c where c.id = comercio_id and c.owner_id = (select auth.uid()))
  or public.es_admin()
  or exists (select 1 from public.censo_registros r where r.comercio_id = comercios_privado.comercio_id and r.censado_por = (select auth.uid())));

create or replace function public.guardar_telefono_negocio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if nullif(trim(coalesce(new.telefono, '')), '') is not null then
    insert into comercios_privado(comercio_id, telefono) values (new.id, left(trim(new.telefono), 30))
    on conflict (comercio_id) do update set telefono = excluded.telefono;
  end if;
  new.telefono := null;
  -- El dueño eliminó su cuenta: su número se borra
  if tg_op = 'UPDATE' and old.owner_id is not null and new.owner_id is null then delete from comercios_privado where comercio_id = new.id; end if;
  return new;
end $$;
revoke execute on function public.guardar_telefono_negocio() from public, anon, authenticated;
drop trigger if exists zz_telefono_negocio on public.comercios;
create trigger zz_telefono_negocio before insert or update on public.comercios for each row execute function public.guardar_telefono_negocio();

-- Lo que ya había: a lo privado. Los negocios de ejemplo siguen mostrando su número inventado.
select set_config('red.rpc', '1', true);
update public.comercios set telefono_contacto = telefono where es_demo and telefono is not null and nullif(telefono_contacto, '') is null;
update public.comercios set telefono = telefono where telefono is not null;
select set_config('red.rpc', '', true);

-- Funciones del equipo que usaban el número
do $$
declare d text; n text;
begin
  select pg_get_functiondef('public.censo_duplicados(text, numeric, numeric)'::regprocedure) into d;
  n := replace(d, 'coalesce(c.telefono, '''')', 'coalesce((select v.telefono from comercios_privado v where v.comercio_id = c.id), '''')');
  if n <> d then execute n; elsif d not like '%comercios_privado%' then raise exception 'censo_duplicados cambió: revisar la 046'; end if;
  select pg_get_functiondef('public.admin_expediente(uuid)'::regprocedure) into d;
  n := replace(d, '''nombre'', nombre, ''telefono'', telefono, ''registrado''', '''nombre'', nombre, ''telefono'', (select v.telefono from comercios_privado v where v.comercio_id = comercios.id), ''registrado''');
  if n <> d then execute n; elsif d not like '%comercios_privado%' then raise exception 'admin_expediente cambió: revisar la 046'; end if;
end $$;

-- =============================================================================
-- Migración 047 · Servicios por grupos ("Fontanería": fugas, grifos…). Re-ejecutable.
--   · productos_servicios.grupo: opcional, lo escribe el negocio.
--   · Servicios y precios inventados, solo en los negocios de ejemplo (es_demo).
-- =============================================================================
alter table public.productos_servicios add column if not exists grupo text;
alter table public.productos_servicios drop constraint if exists productos_servicios_grupo_largo;
alter table public.productos_servicios add constraint productos_servicios_grupo_largo check (grupo is null or char_length(grupo) between 2 and 40);

insert into public.productos_servicios (comercio_id, nombre, descripcion, precio, tipo, orden, grupo, es_demo)
select c.id, v.nombre, v.descripcion, v.precio, 'servicio', v.orden, v.grupo, true
from public.comercios c
join (values
  ('fontaneria', 'Fontanería',   'Revisión y diagnóstico',         'Se descuenta si hace el trabajo',      5.00, 1),
  ('fontaneria', 'Fontanería',   'Reparar fuga de agua',           'Tubería a la vista',                  12.00, 2),
  ('fontaneria', 'Fontanería',   'Cambiar grifo o chorro',         'No incluye el grifo',                  8.00, 3),
  ('fontaneria', 'Fontanería',   'Instalar lavamanos',             'No incluye el lavamanos',             25.00, 4),
  ('fontaneria', 'Fontanería',   'Instalar inodoro',               'No incluye el inodoro',               30.00, 5),
  ('fontaneria', 'Fontanería',   'Destapar cañería',               null,                                  15.00, 6),
  ('fontaneria', 'Electricidad', 'Cambiar tomacorriente o switch', 'No incluye la pieza',                  6.00, 7),
  ('fontaneria', 'Electricidad', 'Instalar lámpara',               'No incluye la lámpara',                8.00, 8),
  ('fontaneria', 'Electricidad', 'Instalar ventilador de techo',   'No incluye el ventilador',            18.00, 9),
  ('fontaneria', 'Electricidad', 'Cambiar breaker',                'No incluye el breaker',               12.00, 10),
  ('fontaneria', 'Electricidad', 'Instalación nueva',              'Según la cantidad de puntos',          0.00, 11),
  ('albanileria', 'Paredes y repello', 'Repellar pared',     'Por metro cuadrado, sin materiales',        4.00, 1),
  ('albanileria', 'Paredes y repello', 'Afinar pared',       'Por metro cuadrado, sin materiales',        3.00, 2),
  ('albanileria', 'Paredes y repello', 'Levantar pared de bloque', 'Por metro cuadrado, sin materiales', 10.00, 3),
  ('albanileria', 'Pisos y aceras',    'Pegar cerámica',     'Por metro cuadrado, sin materiales',        6.00, 4),
  ('albanileria', 'Pisos y aceras',    'Hacer acera',        'Por metro cuadrado, sin materiales',        8.00, 5),
  ('albanileria', 'Techos',            'Reparar goteras',    'Según el daño',                            20.00, 6),
  ('albanileria', 'Techos',            'Cambiar lámina',     'Por lámina, sin materiales',                5.00, 7),
  ('albanileria', 'Remodelación',      'Remodelar baño',     'Se cotiza después de ver el lugar',         0.00, 8),
  ('albanileria', 'Remodelación',      'Ampliar un cuarto',  'Se cotiza después de ver el lugar',         0.00, 9),
  ('fletes-mudanzas', 'Fletes',   'Flete dentro de San Marcos', 'Un viaje',                               5.00, 1),
  ('fletes-mudanzas', 'Fletes',   'Flete a San Salvador',       'Un viaje',                              15.00, 2),
  ('fletes-mudanzas', 'Fletes',   'Acarreo de materiales',      'Arena, grava, cemento o bloque',        10.00, 3),
  ('fletes-mudanzas', 'Mudanzas', 'Mudanza pequeña',            'Un viaje, con un ayudante',             25.00, 4),
  ('fletes-mudanzas', 'Mudanzas', 'Mudanza de casa completa',   'Según viajes y distancia',               0.00, 5),
  ('alquiler-mobiliario', 'Sillas y mesas',    'Silla plástica', 'Por día, cada una',                     0.50, 1),
  ('alquiler-mobiliario', 'Sillas y mesas',    'Mesa plegable',  'Por día, cada una',                     3.00, 2),
  ('alquiler-mobiliario', 'Sillas y mesas',    'Mantel',         'Por día, cada uno',                     1.50, 3),
  ('alquiler-mobiliario', 'Toldos',            'Toldo pequeño',  'Por día, armado incluido',             25.00, 4),
  ('alquiler-mobiliario', 'Toldos',            'Toldo grande',   'Por día, armado incluido',             45.00, 5)
) as v(sub, grupo, nombre, descripcion, precio, orden) on v.sub = c.subcategoria
where c.es_demo and not exists (select 1 from public.productos_servicios p where p.comercio_id = c.id);

-- =============================================================================
-- Migración 048 · Contactar a un oficio: una pregunta, chat cuando responde y llamada dentro de la app. Re-ejecutable.
--   · El vecino hace UNA pregunta. El chat se abre para los dos cuando el oficio responde (o contesta una llamada).
--   · Las llamadas van de teléfono a teléfono por la app: no se graban y nadie ve el número del otro.
--   · Solo se guarda quién llamó, cuándo y si contestaron, 30 días.
-- =============================================================================
alter table public.comercios add column if not exists recibe_llamadas boolean not null default true;

create table if not exists public.consultas (
  id            uuid primary key default gen_random_uuid(),
  comercio_id   uuid not null references public.comercios(id) on delete cascade,
  cliente_id    uuid not null references public.perfiles(id) on delete cascade,
  alias         text not null default 'Vecino/a',
  respondida_at timestamptz,                         -- desde aquí el chat está abierto
  ultimo_at     timestamptz not null default now(),  -- 30 días sin mensajes y se cierra
  created_at    timestamptz not null default now(),
  constraint consulta_una unique (comercio_id, cliente_id)
);
create index if not exists consultas_cliente_idx on public.consultas (cliente_id);
create table if not exists public.mensajes_consulta (
  id          uuid primary key default gen_random_uuid(),
  consulta_id uuid not null references public.consultas(id) on delete cascade,
  autor_id    uuid not null references public.perfiles(id) on delete cascade,
  rol         text not null check (rol in ('cliente','comercio')),
  texto       text check (char_length(texto) between 1 and 500),
  audio_path  text,
  duracion_s  int,
  es_llamada  boolean not null default false,        -- "Llamada perdida": no cuenta como pregunta
  leido_at    timestamptz,
  created_at  timestamptz not null default now(),
  constraint mensaje_consulta_algo check (num_nonnulls(texto, audio_path) = 1)
);
create index if not exists mensajes_consulta_idx on public.mensajes_consulta (consulta_id, created_at);
create index if not exists mensajes_consulta_autor_idx on public.mensajes_consulta (autor_id, created_at);
create table if not exists public.llamadas (
  id             uuid primary key default gen_random_uuid(),
  tipo           text not null check (tipo in ('consulta','dias','trabajo')),
  ref_id         uuid not null,
  comercio_id    uuid not null references public.comercios(id) on delete cascade,
  cliente_id     uuid not null references public.perfiles(id) on delete cascade,
  de_rol         text not null check (de_rol in ('cliente','comercio')),
  de_id          uuid references public.perfiles(id) on delete set null,
  de_nombre      text not null,
  estado         text not null default 'sonando' check (estado in ('sonando','en_curso','terminada','rechazada','perdida')),
  oferta         text,                               -- datos técnicos para conectar los dos teléfonos: se borran al terminar
  respuesta      text,
  contestada_por uuid references public.perfiles(id) on delete set null,
  contestada_at  timestamptz,
  terminada_at   timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists llamadas_cliente_idx on public.llamadas (cliente_id, created_at desc);
create index if not exists llamadas_comercio_idx on public.llamadas (comercio_id, created_at desc);
create index if not exists llamadas_de_idx on public.llamadas (de_id, created_at desc);

create or replace function public.rol_en_consulta(p_consulta uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when c.cliente_id = auth.uid() then 'cliente' when es_del_equipo(c.comercio_id) then 'comercio' end from consultas c where c.id = p_consulta
$$;
alter table public.consultas enable row level security;
alter table public.mensajes_consulta enable row level security;
alter table public.llamadas enable row level security;
revoke all on public.consultas, public.mensajes_consulta, public.llamadas from anon, authenticated;
grant select on public.consultas, public.mensajes_consulta, public.llamadas to authenticated;
drop policy if exists consultas_leer on public.consultas;
create policy consultas_leer on public.consultas for select to authenticated using (cliente_id = (select auth.uid()) or es_del_equipo(comercio_id));
drop policy if exists mensajes_consulta_leer on public.mensajes_consulta;
create policy mensajes_consulta_leer on public.mensajes_consulta for select to authenticated using (rol_en_consulta(consulta_id) is not null);
drop policy if exists llamadas_leer on public.llamadas;
create policy llamadas_leer on public.llamadas for select to authenticated using (cliente_id = (select auth.uid()) or es_del_equipo(comercio_id));

-- Notas de voz también en consulta/CONSULTA/quien-hora.ext
create or replace function public.puede_audio_chat(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_ruta ~ '^dias/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then rol_en_dias(split_part(p_ruta, '/', 2)::uuid) is not null
    when p_ruta ~ '^consulta/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then rol_en_consulta(split_part(p_ruta, '/', 2)::uuid) is not null
    when p_ruta ~ '^trabajo/[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then es_mi_trabajo(split_part(p_ruta, '/', 2)::uuid) or es_del_equipo(split_part(p_ruta, '/', 3)::uuid)
    else false end
$$;

-- La consulta del vecino con ese oficio: la que ya tiene o una nueva (uso interno)
create or replace function public.consulta_con(p_comercio uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if not tiene_autorizacion(v_uid, 'datos') then raise exception 'Falta su autorización para tratar sus datos'; end if;
  if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo')
     or not exists (select 1 from comercio_subcategorias cs join subcategorias s on s.id = cs.subcategoria_id where cs.comercio_id = p_comercio and s.flujo = 'cotizacion_servicio') then raise exception 'Este negocio no recibe preguntas por aquí'; end if;
  if es_del_equipo(p_comercio) then raise exception 'Es tu negocio'; end if;
  select id into v_id from consultas where comercio_id = p_comercio and cliente_id = v_uid;
  if v_id is not null then return v_id; end if;
  if (select count(*) from consultas where cliente_id = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'Ya contactaste a varios hoy. Probá mañana'; end if;
  insert into consultas(comercio_id, cliente_id, alias)
  values (p_comercio, v_uid, left(split_part(coalesce((select nullif(trim(nombre), '') from perfiles where id = v_uid), 'Vecino/a'), ' ', 1), 30))
  on conflict (comercio_id, cliente_id) do update set comercio_id = excluded.comercio_id returning id into v_id;
  return v_id;
end $$;

create or replace function public.enviar_mensaje_consulta(p_consulta uuid, p_texto text default null, p_audio text default null, p_duracion int default null) returns public.mensajes_consulta
language plpgsql security definer set search_path = public as $$
declare c consultas; m mensajes_consulta; v_rol text := rol_en_consulta(p_consulta); v_texto text := left(trim(coalesce(p_texto, '')), 500); v_abierta boolean;
begin
  if v_rol is null then raise exception 'Este chat no es tuyo'; end if;
  if p_audio is not null then
    v_texto := null;
    if p_audio not like 'consulta/' || p_consulta || '/' || auth.uid() || '-%' then raise exception 'Audio no válido'; end if;
  elsif v_texto = '' then raise exception 'Escribí el mensaje'; end if;
  select * into c from consultas where id = p_consulta for update;
  if not exists (select 1 from comercios where id = c.comercio_id and estado_aprobacion = 'activo') then raise exception 'Este negocio no está activo'; end if;
  v_abierta := c.respondida_at is not null and c.ultimo_at > now() - interval '30 days';
  if v_rol = 'comercio' then
    if c.ultimo_at <= now() - interval '30 days' or not exists (select 1 from mensajes_consulta where consulta_id = c.id and rol = 'cliente') then raise exception 'Este chat ya se cerró'; end if;
  elsif not v_abierta then
    -- Una pregunta y a esperar. Si en 7 días no contestan, puede volver a preguntar
    if exists (select 1 from mensajes_consulta where consulta_id = c.id and rol = 'cliente' and not es_llamada and created_at > now() - interval '7 days') then raise exception 'Ya le preguntaste. Te avisamos cuando te responda'; end if;
    if p_audio is not null then raise exception 'Escribí tu pregunta'; end if;
    update consultas set respondida_at = null where id = c.id;
  end if;
  if (v_abierta or v_rol = 'comercio') and (select count(*) from mensajes_consulta x where x.consulta_id = c.id and x.rol = v_rol and not x.es_llamada
       and x.created_at > coalesce((select max(y.created_at) from mensajes_consulta y where y.consulta_id = c.id and y.rol <> v_rol), '-infinity')) >= 5 then raise exception 'Esperá a que te conteste'; end if;
  if (select count(*) from mensajes_consulta where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then raise exception 'Vas muy rápido. Esperá un momento'; end if;
  insert into mensajes_consulta(consulta_id, autor_id, rol, texto, audio_path, duracion_s, created_at)
  values (c.id, auth.uid(), v_rol, v_texto, p_audio, case when p_audio is not null then least(greatest(coalesce(p_duracion, 1), 1), 60) end, clock_timestamp()) returning * into m;
  update consultas set ultimo_at = clock_timestamp(), respondida_at = case when v_rol = 'comercio' then coalesce(respondida_at, clock_timestamp()) else respondida_at end where id = c.id;
  return m;
end $$;

create or replace function public.preguntar(p_comercio uuid, p_texto text) returns public.mensajes_consulta
language plpgsql security definer set search_path = public as $$
begin
  if char_length(trim(coalesce(p_texto, ''))) < 3 then raise exception 'Escribí tu pregunta'; end if;
  return enviar_mensaje_consulta(consulta_con(p_comercio), p_texto);
end $$;

create or replace function public.leer_chat_consulta(p_consulta uuid) returns void
language sql security definer set search_path = public as $$
  update mensajes_consulta set leido_at = now() where consulta_id = p_consulta and leido_at is null and rol <> rol_en_consulta(p_consulta)
$$;

-- Una sola conversación: si después de preguntar pide días, la pregunta y lo hablado pasan al chat de esa solicitud
create or replace function public.pregunta_a_solicitud() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from consultas where comercio_id = new.comercio_id and cliente_id = new.cliente_id for update;
  if v_id is null then return new; end if;
  insert into mensajes_dias(solicitud_id, autor_id, rol, texto, audio_path, duracion_s, leido_at, created_at)
    select new.id, autor_id, rol, texto, audio_path, duracion_s, leido_at, created_at from mensajes_consulta where consulta_id = v_id and created_at > now() - interval '30 days';
  delete from mensajes_consulta where consulta_id = v_id;
  update consultas set respondida_at = null where id = v_id;
  return new;
end $$;
revoke execute on function public.pregunta_a_solicitud() from public, anon, authenticated;
drop trigger if exists pregunta_a_solicitud on public.solicitudes_dias;
create trigger pregunta_a_solicitud after insert on public.solicitudes_dias for each row execute function public.pregunta_a_solicitud();

-- ---------- Llamadas ----------
create or replace function public.iniciar_llamada(p_tipo text, p_ref uuid, p_comercio uuid, p_oferta text) returns public.llamadas
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ref uuid := p_ref; v_rol text; v_cli uuid; k comercios; r llamadas; v_nombre text;
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if p_oferta is null or p_oferta not like 'v=0%' or char_length(p_oferta) > 30000 then raise exception 'No se pudo preparar la llamada'; end if;
  select * into k from comercios where id = p_comercio and estado_aprobacion = 'activo';
  if not found then raise exception 'Este negocio no está activo'; end if;
  if p_tipo = 'consulta' then
    if v_ref is null then v_ref := consulta_con(p_comercio); end if;
    v_rol := rol_en_consulta(v_ref);
    -- El oficio solo puede devolver la llamada a quien ya le preguntó o lo llamó
    select cliente_id, alias into v_cli, v_nombre from consultas c where c.id = v_ref and c.comercio_id = p_comercio
      and (v_rol = 'cliente' or (c.ultimo_at > now() - interval '30 days' and exists (select 1 from mensajes_consulta m where m.consulta_id = c.id and m.rol = 'cliente')));
  elsif p_tipo = 'dias' then
    v_rol := rol_en_dias(v_ref);
    select cliente_id, alias into v_cli, v_nombre from solicitudes_dias s where s.id = v_ref and s.comercio_id = p_comercio and s.estado <> 'cancelada' and greatest(s.hasta, s.prop_hasta) + 30 >= hoy_sv();
  elsif p_tipo = 'trabajo' then
    v_rol := case when es_mi_trabajo(v_ref) then 'cliente' when es_del_equipo(p_comercio) then 'comercio' end;
    v_cli := cliente_de_chat('trabajo', v_ref, p_comercio);
    -- El oficio llama solo si el vecino ya le escribió o aceptó su propuesta
    if v_rol = 'comercio' and not exists (select 1 from mensajes_trabajo where trabajo_id = v_ref and comercio_id = p_comercio and rol = 'cliente')
       and not exists (select 1 from propuestas where trabajo_id = v_ref and comercio_id = p_comercio and (estado = 'aceptada' or visita_ok)) then raise exception 'Podés llamarle cuando te conteste'; end if;
    select left(split_part(coalesce(nullif(trim(nombre), ''), 'Vecino/a'), ' ', 1), 30) into v_nombre from trabajos_contacto where trabajo_id = v_ref;
  end if;
  if v_rol is null or v_cli is null then raise exception 'Esta conversación ya se cerró'; end if;
  if v_rol = 'cliente' and not k.recibe_llamadas then raise exception 'Prefiere que le escriban. Mandale tu pregunta'; end if;
  perform pg_advisory_xact_lock(hashtext('llamada' || v_uid::text));
  if (select count(*) from llamadas where de_id = v_uid and comercio_id = p_comercio and cliente_id = v_cli and contestada_at is null and created_at > now() - interval '1 hour') >= 3 then raise exception 'No contesta. Mejor escribile'; end if;
  if (select count(*) from llamadas where de_id = v_uid and created_at > now() - interval '1 day') >= 30 then raise exception 'Ya hiciste muchas llamadas hoy'; end if;
  update llamadas set estado = 'perdida', terminada_at = now(), oferta = null where de_id = v_uid and estado = 'sonando';
  delete from llamadas where created_at < now() - interval '30 days';
  insert into llamadas(tipo, ref_id, comercio_id, cliente_id, de_rol, de_id, de_nombre, oferta)
  values (p_tipo, v_ref, p_comercio, v_cli, v_rol, v_uid, case when v_rol = 'comercio' then k.nombre else coalesce(v_nombre, 'Vecino/a') end, p_oferta) returning * into r;
  return r;
end $$;

-- La que me está sonando ahora (se deja de ofrecer al minuto)
create or replace function public.llamada_entrante() returns setof public.llamadas
language sql stable security definer set search_path = public as $$
  select l.* from llamadas l where l.estado = 'sonando' and l.created_at > now() - interval '60 seconds' and l.de_id is distinct from auth.uid()
    and case when l.de_rol = 'comercio' then l.cliente_id = auth.uid() else es_del_equipo(l.comercio_id) end
  order by l.created_at desc limit 1
$$;

create or replace function public.contestar_llamada(p_id uuid, p_respuesta text) returns public.llamadas
language plpgsql security definer set search_path = public as $$
declare r llamadas;
begin
  if p_respuesta is null or p_respuesta not like 'v=0%' or char_length(p_respuesta) > 30000 then raise exception 'No se pudo contestar'; end if;
  select * into r from llamadas where id = p_id for update;
  if not found or r.de_id = auth.uid() or not (case when r.de_rol = 'comercio' then r.cliente_id = auth.uid() else es_del_equipo(r.comercio_id) end) then raise exception 'Esta llamada no es tuya'; end if;
  if r.estado <> 'sonando' or r.created_at < now() - interval '75 seconds' then raise exception 'La llamada ya terminó'; end if;
  update llamadas set estado = 'en_curso', respuesta = p_respuesta, oferta = null, contestada_por = auth.uid(), contestada_at = now() where id = p_id returning * into r;
  -- Contestar también abre el chat
  if r.tipo = 'consulta' then update consultas set respondida_at = coalesce(respondida_at, now()), ultimo_at = now() where id = r.ref_id; end if;
  return r;
end $$;

create or replace function public.terminar_llamada(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r llamadas; v_llamo boolean;
begin
  select * into r from llamadas where id = p_id for update;
  if not found or not (r.cliente_id = auth.uid() or es_del_equipo(r.comercio_id)) then raise exception 'Esta llamada no es tuya'; end if;
  if r.estado not in ('sonando','en_curso') then return; end if;
  v_llamo := r.de_id = auth.uid();
  -- En curso solo la cortan los dos que hablan
  if r.estado = 'en_curso' and not v_llamo and r.contestada_por is distinct from auth.uid() then return; end if;
  update llamadas set estado = case when r.estado = 'en_curso' then 'terminada' when v_llamo then 'perdida' else 'rechazada' end, terminada_at = now(), oferta = null, respuesta = null where id = p_id;
  if r.estado = 'sonando' and r.tipo = 'consulta' then
    insert into mensajes_consulta(consulta_id, autor_id, rol, texto, es_llamada, created_at) values (r.ref_id, r.de_id, r.de_rol, '📞 Llamada perdida', true, clock_timestamp());
    update consultas set ultimo_at = now() where id = r.ref_id;
  end if;
end $$;

do $$
declare f text;
begin
  foreach f in array array['rol_en_consulta(uuid)','puede_audio_chat(text)','enviar_mensaje_consulta(uuid, text, text, int)','preguntar(uuid, text)','leer_chat_consulta(uuid)',
    'iniciar_llamada(text, uuid, uuid, text)','llamada_entrante()','contestar_llamada(uuid, text)','terminar_llamada(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke execute on function public.consulta_con(uuid) from public, anon, authenticated;
  foreach f in array array['consultas','mensajes_consulta','llamadas'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = f) then execute format('alter publication supabase_realtime add table public.%I', f); end if;
  end loop;
end $$;

-- =============================================================================
-- Migración 049 · Preguntas a las tiendas: el vecino elige a cuáles y cada tienda decide si las recibe. Re-ejecutable.
--   · Siguen los límites: 15 tiendas por pregunta y 15 preguntas por hora.
-- =============================================================================
alter table public.comercios add column if not exists recibe_preguntas boolean not null default true;

create or replace function public.preguntar_tiendas(p_texto text, p_comercios uuid[], p_colonia text, p_nombre text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Abrí la app de nuevo para continuar'; end if;
  if char_length(trim(coalesce(p_texto, ''))) < 2 then raise exception 'Escribí qué estás buscando'; end if;
  if char_length(p_texto) > 200 then raise exception 'La pregunta es muy larga (máximo 200 letras)'; end if;
  if not exists (select 1 from public.colonias where id = p_colonia) then raise exception 'Colonia no válida'; end if;
  if (select count(*) from public.preguntas_tienda where cliente_id = auth.uid() and created_at > now() - interval '1 hour') >= 15 then
    raise exception 'Hiciste muchas preguntas seguidas. Esperá un rato y probá de nuevo.';
  end if;
  select array_agg(distinct c.id) into v_ids
    from public.comercios c
   where c.id = any (coalesce(p_comercios, '{}')) and c.estado_aprobacion = 'activo' and c.owner_id is not null and c.recibe_preguntas;
  if coalesce(cardinality(v_ids), 0) = 0 then raise exception 'Ninguna de esas tiendas recibe preguntas por ahora'; end if;
  if cardinality(v_ids) > 15 then v_ids := v_ids[1:15]; end if;
  insert into public.preguntas_tienda (cliente_id, cliente_nombre, colonia_id, texto, comercios)
  values (auth.uid(), nullif(left(trim(coalesce(p_nombre, '')), 40), ''), p_colonia, trim(p_texto), v_ids)
  returning id into v_id;
  return v_id;
end $$;

-- =============================================================================
-- Migración 050 · Reagendar una cita. Re-ejecutable.
--   · Confirmada: el vecino pide otra hora y la cita sigue a la suya hasta que el negocio acepte.
--   · Sin confirmar: se cambia de una vez y queda igual, por confirmar.
-- =============================================================================
alter table public.citas add column if not exists cambio_fecha date;
alter table public.citas add column if not exists cambio_hora time;
alter table public.citas add column if not exists cambio_estado text;
alter table public.citas add column if not exists cambio_at timestamptz;
alter table public.citas add column if not exists cambio_veces int not null default 0;
alter table public.citas drop constraint if exists citas_cambio_ok;
alter table public.citas add constraint citas_cambio_ok check (cambio_estado is null
  or (cambio_estado in ('pedido','aceptado','rechazado') and cambio_fecha is not null and cambio_hora is not null));

-- ¿Se puede pasar esta cita a esa hora? Si no, dice por qué. Usa el mismo candado que agendar_cita.
create or replace function public.revisar_hora_cita(p_c public.citas, p_fecha date, p_hora time) returns void
language plpgsql security definer set search_path = public as $$
declare v_fin time := p_hora + (p_c.hora_fin - p_c.hora_inicio);
begin
  if p_fecha is null or p_hora is null then raise exception 'Elegí día y hora'; end if;
  if ((p_fecha + p_hora) at time zone 'America/El_Salvador') < now() + interval '15 minutes' then raise exception 'Elegí una hora futura'; end if;
  if p_fecha > hoy_sv() + 60 then raise exception 'Solo se agenda hasta 60 días adelante'; end if;
  if v_fin <= p_hora or not exists (
    select 1 from disponibilidad_servicios d
     where d.comercio_id = p_c.comercio_id and d.activo and d.dia_semana = extract(dow from p_fecha)::int
       and p_hora >= d.hora_inicio and v_fin <= d.hora_fin and p_c.modalidad = any (d.modalidades)
  ) then raise exception 'Ese horario no está disponible'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_c.comercio_id::text || p_fecha::text, 0));
  if exists (select 1 from agenda_ocupada a where a.comercio_id = p_c.comercio_id and a.fecha = p_fecha and a.cita_id <> p_c.id and a.hora_inicio < v_fin and a.hora_fin > p_hora) then
    raise exception 'Esa hora ya está ocupada';
  end if;
end $$;

-- El vecino pide otra hora. Sin fecha: retira lo que había pedido.
create or replace function public.pedir_cambio_cita(p_cita uuid, p_fecha date default null, p_hora time default null) returns public.citas
language plpgsql security definer set search_path = public as $$
declare v public.citas;
begin
  select * into v from citas where id = p_cita for update;
  if not found or v.cliente_id is distinct from auth.uid() then raise exception 'Cita no encontrada'; end if;
  if p_fecha is null then
    update citas set cambio_estado = null, cambio_fecha = null, cambio_hora = null, cambio_at = null where id = p_cita and cambio_estado = 'pedido' returning * into v;
    if not found then raise exception 'Ya te respondieron'; end if;
    return v;
  end if;
  if v.estado not in ('pendiente','confirmada') then raise exception 'Esta cita ya no se puede cambiar'; end if;
  if (v.fecha + v.hora_inicio) at time zone 'America/El_Salvador' <= now() then raise exception 'La hora de esta cita ya pasó'; end if;
  if v.fecha = p_fecha and v.hora_inicio = p_hora then raise exception 'Es la misma hora que ya tenés'; end if;
  if v.cambio_veces >= 5 then raise exception 'Ya cambiaste esta cita varias veces'; end if;
  perform revisar_hora_cita(v, p_fecha, p_hora);
  if v.estado = 'pendiente' then
    update citas set fecha = p_fecha, hora_inicio = p_hora, hora_fin = p_hora + (v.hora_fin - v.hora_inicio), cambio_veces = cambio_veces + 1,
           cambio_estado = null, cambio_fecha = null, cambio_hora = null, cambio_at = now() where id = p_cita returning * into v;
  else
    update citas set cambio_fecha = p_fecha, cambio_hora = p_hora, cambio_estado = 'pedido', cambio_at = now(), cambio_veces = cambio_veces + 1 where id = p_cita returning * into v;
  end if;
  return v;
end $$;

-- El negocio responde. p_fecha y p_hora: lo que vio en su pantalla, por si el vecino lo cambió mientras tanto.
create or replace function public.responder_cambio_cita(p_cita uuid, p_acepta boolean, p_fecha date, p_hora time) returns public.citas
language plpgsql security definer set search_path = public as $$
declare v public.citas;
begin
  select * into v from citas where id = p_cita for update;
  if not found or not (puede_atender(v.comercio_id) or es_admin()) then raise exception 'Cita no encontrada'; end if;
  if v.estado <> 'confirmada' or v.cambio_estado is distinct from 'pedido' then raise exception 'El vecino ya no pide este cambio'; end if;
  if v.cambio_fecha is distinct from p_fecha or v.cambio_hora is distinct from p_hora then raise exception 'El vecino pidió otra hora. Revisala de nuevo'; end if;
  if p_acepta then
    perform revisar_hora_cita(v, v.cambio_fecha, v.cambio_hora);
    update citas set fecha = cambio_fecha, hora_inicio = cambio_hora, hora_fin = cambio_hora + (v.hora_fin - v.hora_inicio), cambio_estado = 'aceptado', cambio_at = now() where id = p_cita returning * into v;
  else
    update citas set cambio_estado = 'rechazado', cambio_at = now() where id = p_cita returning * into v;
  end if;
  return v;
end $$;
revoke execute on function public.revisar_hora_cita(public.citas, date, time) from public, anon, authenticated;
revoke execute on function public.pedir_cambio_cita(uuid, date, time), public.responder_cambio_cita(uuid, boolean, date, time) from public, anon;
grant execute on function public.pedir_cambio_cita(uuid, date, time), public.responder_cambio_cita(uuid, boolean, date, time) to authenticated;

-- =============================================================================
-- Migración 051 · Trabajos hechos: hasta 10 fotos en el perfil de un oficio. Re-ejecutable.
-- =============================================================================
alter table public.comercios add column if not exists fotos_trabajos text[] not null default '{}';
alter table public.comercios drop constraint if exists comercios_fotos_trabajos_ok;
alter table public.comercios add constraint comercios_fotos_trabajos_ok check (
  cardinality(fotos_trabajos) <= 10 and array_position(fotos_trabajos, null) is null
  and char_length(array_to_string(fotos_trabajos, '')) <= 4000);

-- =============================================================================
-- Migración 052 · Apelar reseñas, y solo califica quien ya compró por la app. Re-ejecutable.
--   · El negocio apela una vez por reseña. Sigue contando hasta que el coordinador decide.
--   · El negocio no ve quién la escribió; la fecha va por semana, para que no se pueda deducir.
-- =============================================================================
create table if not exists public.apelaciones_resena (
  id           uuid primary key default gen_random_uuid(),
  resena_id    uuid not null unique references public.resenas(id) on delete cascade,
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  motivo       text not null check (motivo in ('falsa','ofensiva','competencia','otro_negocio','otro')),
  detalle      text check (char_length(detalle) between 1 and 300),
  estado       text not null default 'pendiente' check (estado in ('pendiente','se_queda','se_quita','corregida')),
  creada_por   uuid references public.perfiles(id) on delete set null,
  resuelta_por uuid references public.perfiles(id) on delete set null,
  resuelta_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists apelaciones_resena_comercio_idx on public.apelaciones_resena (comercio_id);
create index if not exists apelaciones_resena_creada_idx on public.apelaciones_resena (creada_por);
create index if not exists apelaciones_resena_resuelta_idx on public.apelaciones_resena (resuelta_por);
alter table public.apelaciones_resena enable row level security; -- sin políticas: solo por las funciones de abajo
revoke all on public.apelaciones_resena from anon, authenticated;

-- Cuántas veces ese negocio le entregó, atendió o terminó un trabajo a esa persona
create or replace function public.veces_atendido(p_comercio uuid, p_persona uuid) returns int
language sql stable security definer set search_path = public as $$
  select ((select count(*) from pedidos where comercio_id = p_comercio and cliente_id = p_persona and estado = 'entregado')
        + (select count(*) from citas where comercio_id = p_comercio and cliente_id = p_persona and estado = 'completada')
        + (select count(*) from solicitudes_dias where comercio_id = p_comercio and cliente_id = p_persona and estado = 'aprobada' and hasta < hoy_sv())
        + (select count(*) from trabajos t join propuestas x on x.trabajo_id = t.id and x.estado = 'aceptada' where x.comercio_id = p_comercio and t.cliente_id = p_persona and t.estado = 'terminado'))::int
$$;

-- Para el perfil del negocio: ¿puedo calificar?, ¿quitaron la mía?
create or replace function public.mi_resena_estado(p_comercio uuid) returns table (puede boolean, quitada boolean, corregida boolean)
language sql stable security definer set search_path = public as $$
  select veces_atendido(p_comercio, auth.uid()) > 0 or exists (select 1 from resenas where comercio_id = p_comercio and autor_id = auth.uid()),
         coalesce((select oculta from resenas where comercio_id = p_comercio and autor_id = auth.uid()), false),
         exists (select 1 from resenas r join apelaciones_resena a on a.resena_id = r.id where r.comercio_id = p_comercio and r.autor_id = auth.uid() and a.estado = 'corregida')
$$;

create or replace function public.escribir_resena(p_comercio uuid, p_estrellas int, p_texto text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_r public.resenas; v_texto text := nullif(left(trim(coalesce(p_texto, '')), 500), '');
begin
  if not public.config_bool('resenas_activas') then raise exception 'Las reseñas no están disponibles por ahora'; end if;
  if not public.es_cuenta_real() then raise exception 'Para dejar una reseña, entrá con tu cuenta de Google'; end if;
  if p_estrellas is null or p_estrellas not between 1 and 5 then raise exception 'Elegí de 1 a 5 estrellas'; end if;
  if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo') then raise exception 'Negocio no encontrado'; end if;
  if public.puede_atender(p_comercio) then raise exception 'No podés reseñar tu propio negocio'; end if;
  if (select count(*) from resenas where autor_id = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'Escribiste muchas reseñas hoy. Probá mañana.'; end if;
  select * into v_r from resenas where comercio_id = p_comercio and autor_id = v_uid for update;
  if v_r.id is null and veces_atendido(p_comercio, v_uid) = 0 then raise exception 'Podés calificarlo después de recibir un pedido, una cita o un trabajo por la app'; end if;
  insert into resenas (comercio_id, autor_id, estrellas, texto, verificada)
  values (p_comercio, v_uid, p_estrellas, v_texto, veces_atendido(p_comercio, v_uid) > 0)
  on conflict (comercio_id, autor_id) do update
    set estrellas = excluded.estrellas, texto = excluded.texto, verificada = excluded.verificada, updated_at = now();
  if v_r.id is not null and (v_r.estrellas <> p_estrellas or v_r.texto is distinct from v_texto) then
    -- Si se la habían quitado, el coordinador la revisa antes de que vuelva a contar
    update apelaciones_resena set estado = 'corregida', updated_at = now() where resena_id = v_r.id and estado = 'se_quita' and v_r.oculta;
    -- Si se había quedado y ahora dice otra cosa, el negocio la puede volver a apelar
    delete from apelaciones_resena where resena_id = v_r.id and estado = 'se_queda';
  end if;
  perform public.recalcular_valoracion(p_comercio);
end $$;

-- Lo que ve el negocio de cada calificación. El comentario, solo si el coordinador los habilitó.
create or replace function public.resenas_del_negocio(p_comercio uuid)
returns table (id uuid, estrellas smallint, semana date, compro boolean, texto text, hay_texto boolean, respuesta text, puede_responder boolean, apelacion text, quitada boolean)
language plpgsql stable security definer set search_path = public as $$
declare v_ver boolean := public.comentarios_visibles(p_comercio);
begin
  if not (puede_atender(p_comercio) or es_admin()) then raise exception 'Solo el negocio ve sus reseñas'; end if;
  return query select r.id, r.estrellas, date_trunc('week', r.updated_at at time zone 'America/El_Salvador')::date, r.verificada,
         case when v_ver then r.texto end, r.texto is not null, case when v_ver then r.respuesta end, v_ver, a.estado, r.oculta
    from resenas r left join apelaciones_resena a on a.resena_id = r.id
   where r.comercio_id = p_comercio and (not r.oculta or a.id is not null)
   order by date_trunc('week', r.updated_at) desc, r.id limit 100;
end $$;

create or replace function public.apelar_resena(p_resena uuid, p_motivo text, p_detalle text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_r public.resenas; v_id uuid;
begin
  select * into v_r from resenas where id = p_resena for update;
  if not found or not es_dueno_comercio(v_r.comercio_id) then raise exception 'Solo el dueño del negocio puede apelar'; end if;
  if v_r.oculta then raise exception 'Esta reseña ya no se muestra'; end if;
  if p_motivo is null or p_motivo not in ('falsa','ofensiva','competencia','otro_negocio','otro') then raise exception 'Elegí un motivo'; end if;
  if p_motivo = 'otro' and char_length(trim(coalesce(p_detalle, ''))) < 5 then raise exception 'Contanos qué pasó'; end if;
  insert into apelaciones_resena (resena_id, comercio_id, motivo, detalle, creada_por)
  values (v_r.id, v_r.comercio_id, p_motivo, nullif(left(trim(coalesce(p_detalle, '')), 300), ''), auth.uid())
  on conflict (resena_id) do nothing returning id into v_id;
  if v_id is null then raise exception 'Esta reseña ya la apelaste'; end if;
  return v_id;
end $$;

create or replace function public.admin_apelaciones()
returns table (id uuid, comercio text, motivo text, detalle text, estado text, created_at timestamptz, autor text, compras int, estrellas smallint, texto text, resena_at timestamptz, quitada boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  return query select a.id, c.nombre, a.motivo, a.detalle, a.estado, a.created_at, coalesce(p.nombre, 'Vecino'), veces_atendido(r.comercio_id, r.autor_id), r.estrellas, r.texto, r.updated_at, r.oculta
    from apelaciones_resena a join resenas r on r.id = a.resena_id join comercios c on c.id = a.comercio_id join perfiles p on p.id = r.autor_id
   order by (a.estado in ('pendiente','corregida')) desc, a.updated_at desc limit 200;
end $$;

create or replace function public.admin_resolver_apelacion(p_id uuid, p_queda boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v public.apelaciones_resena;
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_queda is null then raise exception 'Elegí si se queda o se quita'; end if;
  update apelaciones_resena set estado = case when p_queda then 'se_queda' else 'se_quita' end, resuelta_por = auth.uid(), resuelta_at = now(), updated_at = now()
   where id = p_id and estado in ('pendiente','corregida') returning * into v;
  if not found then raise exception 'Esta apelación ya se resolvió'; end if;
  update resenas set oculta = not p_queda where id = v.resena_id;
  perform recalcular_valoracion(v.comercio_id);
end $$;

revoke execute on function public.veces_atendido(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.mi_resena_estado(uuid), public.resenas_del_negocio(uuid), public.apelar_resena(uuid, text, text), public.admin_apelaciones(), public.admin_resolver_apelacion(uuid, boolean) from public, anon;
grant execute on function public.mi_resena_estado(uuid), public.resenas_del_negocio(uuid), public.apelar_resena(uuid, text, text), public.admin_apelaciones(), public.admin_resolver_apelacion(uuid, boolean) to authenticated;

-- =============================================================================
-- Migración 053 · Revisión de seguridad. Re-ejecutable.
--   · Los datos bancarios del negocio pasan a comercios_privado: ya no salen en el catálogo.
--     Se piden de uno en uno, con sesión, si el negocio acepta transferencias.
--   · Tope de pedidos y citas por persona y hora (contra pedidos falsos).
--   · Nadie puede listar los archivos de imagenes-red; cada foto se sigue viendo con su dirección.
--   · Limpieza diaria de visitas sin cuenta: vacías y sin usarse en 60 días.
-- =============================================================================
alter table public.comercios_privado add column if not exists datos_transferencia text;
-- El teléfono lo sigue leyendo quien ya podía; los datos bancarios, solo con la función
revoke select on public.comercios_privado from anon, authenticated;
grant select (comercio_id, telefono) on public.comercios_privado to authenticated;

-- Igual que en la 046, y ahora también con los datos bancarios. '' = el dueño los borró.
create or replace function public.guardar_telefono_negocio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if nullif(trim(coalesce(new.telefono, '')), '') is not null then
    insert into comercios_privado(comercio_id, telefono) values (new.id, left(trim(new.telefono), 30))
    on conflict (comercio_id) do update set telefono = excluded.telefono;
  end if;
  new.telefono := null;
  if new.datos_transferencia is not null then
    insert into comercios_privado(comercio_id, datos_transferencia) values (new.id, nullif(left(trim(new.datos_transferencia), 1000), ''))
    on conflict (comercio_id) do update set datos_transferencia = excluded.datos_transferencia;
  end if;
  new.datos_transferencia := null;
  -- El dueño eliminó su cuenta: su número y sus datos bancarios se borran
  if tg_op = 'UPDATE' and old.owner_id is not null and new.owner_id is null then delete from comercios_privado where comercio_id = new.id; end if;
  return new;
end $$;
revoke execute on function public.guardar_telefono_negocio() from public, anon, authenticated;

select set_config('red.rpc', '1', true);
update public.comercios set datos_transferencia = datos_transferencia where datos_transferencia is not null;
select set_config('red.rpc', '', true);

create or replace function public.datos_transferencia_de(p_comercio uuid) returns text
language sql stable security definer set search_path = public as $$
  select v.datos_transferencia from comercios_privado v join comercios c on c.id = v.comercio_id
   where c.id = p_comercio and auth.uid() is not null
     and ((c.estado_aprobacion = 'activo' and c.acepta_transferencia) or c.owner_id = auth.uid() or es_admin())
$$;
revoke execute on function public.datos_transferencia_de(uuid) from public, anon;
grant execute on function public.datos_transferencia_de(uuid) to authenticated;

-- Tope por persona: 10 por hora en total y 4 sin responder en el mismo negocio
create or replace function public.limitar_por_persona() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hora int; v_espera int;
begin
  if new.cliente_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('tope' || new.cliente_id::text, 0));
  if tg_table_name = 'pedidos' then
    if (to_jsonb(new) ->> 'traspasado_de') is not null then return new; end if; -- pasar un pedido a otra tienda no es uno nuevo
    select count(*), count(*) filter (where comercio_id = new.comercio_id and estado = 'recibido') into v_hora, v_espera
      from pedidos where cliente_id = new.cliente_id and created_at > now() - interval '1 hour';
    if v_espera >= 4 then raise exception 'Ya tenés 4 pedidos esperando respuesta de este negocio. Esperá a que los vea.'; end if;
    if v_hora >= 10 then raise exception 'Hiciste muchos pedidos en la última hora. Esperá un rato para hacer otro.'; end if;
  else
    select count(*), count(*) filter (where comercio_id = new.comercio_id and estado = 'pendiente') into v_hora, v_espera
      from citas where cliente_id = new.cliente_id and created_at > now() - interval '1 hour';
    if v_espera >= 4 then raise exception 'Ya tenés 4 citas esperando respuesta de este negocio. Esperá a que las vea.'; end if;
    if v_hora >= 10 then raise exception 'Agendaste muchas citas en la última hora. Esperá un rato para agendar otra.'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.limitar_por_persona() from public, anon, authenticated;
drop trigger if exists aa_tope_pedidos on public.pedidos;
create trigger aa_tope_pedidos before insert on public.pedidos for each row execute function public.limitar_por_persona();
drop trigger if exists aa_tope_citas on public.citas;
create trigger aa_tope_citas before insert on public.citas for each row execute function public.limitar_por_persona();

-- Ver una foto por su dirección no pasa por esta regla (el bucket es público); esto solo evita el listado
drop policy if exists "imagenes_red_leer" on storage.objects;
create policy "imagenes_red_leer" on storage.objects for select to authenticated
  using (bucket_id = 'imagenes-red' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Visitas sin cuenta que no dejaron nada y no se usan hace 60 días. Con cualquier dato a su nombre, no se tocan.
create or replace function public.limpiar_visitas(p_tope int default 500) returns int
language plpgsql security definer set search_path = public as $$
declare v_u uuid; v_r record; v_hay boolean; v_n int := 0;
begin
  for v_u in
    select u.id from auth.users u join perfiles p on p.id = u.id
     where u.is_anonymous and u.email is null and u.created_at < now() - interval '60 days' and p.rol = 'cliente'
       and not exists (select 1 from auth.sessions s where s.user_id = u.id
             and greatest(s.created_at, coalesce((to_jsonb(s) ->> 'updated_at')::timestamptz, s.created_at)) > now() - interval '60 days')
       and not exists (select 1 from storage.objects o where o.name like u.id::text || '/%')
     order by u.created_at limit p_tope
  loop
    v_hay := false;
    for v_r in
      select k.conrelid::regclass as tabla, a.attname as columna from pg_constraint k
        join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
       where k.contype = 'f' and k.connamespace = 'public'::regnamespace and k.conrelid <> 'public.perfiles'::regclass
         and k.confrelid in ('public.perfiles'::regclass, 'auth.users'::regclass)
    loop
      execute format('select exists (select 1 from %s where %I = $1)', v_r.tabla, v_r.columna) into v_hay using v_u;
      exit when v_hay;
    end loop;
    if not v_hay then delete from auth.users where id = v_u; v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;
revoke execute on function public.limpiar_visitas(int) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('limpiar-visitas', '40 9 * * *', 'select public.limpiar_visitas()');
  end if;
end $$;

-- Avisos del revisor de Supabase: ruta fija en dos funciones
alter function public.proteger_valoracion() set search_path = public;
alter function public.prepara_por_defecto(text) set search_path = public;

-- =============================================================================
-- Migración 054 · Filtro de palabras. Re-ejecutable.
--   · Palabras claras (drogas, armas, pornografía…): no se puede publicar ni mandar por chat.
--   · Palabras dudosas ("mota", "pistola"): se publica, y al coordinador le queda para revisar.
--     En los chats privados no se revisa nada: solo se frenan las claras.
--   · El coordinador cambia la lista y decide si lo dudoso se queda o se quita.
-- =============================================================================
create table if not exists public.palabras_vigiladas (
  palabra    text primary key check (palabra ~ '^[a-z0-9]+( [a-z0-9]+)*$' and char_length(palabra) between 3 and 40),
  accion     text not null check (accion in ('bloquea','revisa')),
  created_at timestamptz not null default now()
);
create table if not exists public.contenido_por_revisar (
  id         uuid primary key default gen_random_uuid(),
  tabla      text not null,
  ref        text not null,  -- id de lo publicado, o la dirección de una foto
  autor_id   uuid references public.perfiles(id) on delete cascade,
  palabra    text,
  texto      text,
  estado     text not null default 'pendiente' check (estado in ('pendiente','quitado')),
  created_at timestamptz not null default now(),
  unique (tabla, ref)
);
create index if not exists contenido_por_revisar_autor_idx on public.contenido_por_revisar (autor_id);
alter table public.palabras_vigiladas enable row level security;
alter table public.contenido_por_revisar enable row level security;
revoke all on public.palabras_vigiladas, public.contenido_por_revisar from anon, authenticated;

-- La lista inicial entra una sola vez: después manda lo que cambie el coordinador
insert into public.palabras_vigiladas (palabra, accion)
select p, a from (
  select unnest(array['marihuana','mariguana','marijuana','cannabis','cocaina','metanfetamina','cristal meth','fentanilo','ketamina','mdma','lsd',
    'porno','pornografia','pornografico','pornografica','onlyfans','only fans','servicio sexual','servicios sexuales','sexoservidora','prostituta','prostitucion','masaje erotico','masajes eroticos',
    'arma de fuego','armas de fuego','municiones','huevos de tortuga','cytotec','misoprostol','pastillas abortivas','dui falso','licencia falsa','titulo falso']) p, 'bloquea' a
  union all
  select unnest(array['mota','porro','hachis','crack','extasis','heroina','weed','pistola','escopeta','rifle','fusil','balas','polvora',
    'sexo','sexual','escort','xxx','erotico','erotica','nudes','desnudo','desnuda','final feliz',
    'medicamento','antibiotico','amoxicilina','tramadol','clonazepam','alprazolam','viagra','sildenafil','esteroide','contrabando','robado','robada']), 'revisa'
) x where not exists (select 1 from public.palabras_vigiladas);

-- Minúsculas, sin tildes y sin letras repetidas ("marihuanaaa")
create or replace function public.texto_llano(t text) returns text language sql immutable set search_path = public as $$
  select regexp_replace(translate(lower(coalesce(t, '')), 'áàäâãéèëêíìïîóòöôõúùüûñ', 'aaaaaeeeeiiiiooooouuuun'), '([a-z])\1+', '\1', 'g')
$$;

-- La primera palabra vigilada del texto; las que bloquean, antes que las dudosas
create or replace function public.palabra_vigilada(t text) returns public.palabras_vigiladas
language plpgsql stable security definer set search_path = public as $$
declare v_llano text := texto_llano(t); v_junto text; v public.palabras_vigiladas;
begin
  if v_llano !~ '[a-z]' then return null; end if;
  -- "m4r1huana", "m a r i h u a n a": números por letras y todo junto, solo para las largas y claras
  v_junto := regexp_replace(texto_llano(translate(lower(coalesce(t, '')), '01345@$', 'oieasas')), '[^a-z]', '', 'g');
  select w.* into v from palabras_vigiladas w
   where v_llano ~ ('\m' || replace(texto_llano(w.palabra), ' ', '\s+') || '(s|es)?\M')
      or (w.accion = 'bloquea' and char_length(w.palabra) >= 8 and w.palabra !~ ' ' and position(texto_llano(w.palabra) in v_junto) > 0)
   order by (w.accion = 'bloquea') desc, char_length(w.palabra) desc limit 1;
  return v;
end $$;

-- Argumentos: 'publico' | 'chat' y las columnas de texto que se miran
create or replace function public.revisar_texto() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_n jsonb := to_jsonb(new); v_o jsonb; v_t text; v_a text; v public.palabras_vigiladas;
begin
  if auth.uid() is null or es_admin() then return new; end if;
  select string_agg(coalesce(v_n ->> c, ''), E'\n') into v_t from unnest(tg_argv[1:]) c;
  if tg_op = 'UPDATE' then
    v_o := to_jsonb(old);
    -- Lo que el equipo quitó no se vuelve a poner
    if tg_argv[0] = 'publico' and ((v_n ->> 'activo') = 'true' and (v_o ->> 'activo') = 'false' or (v_n ->> 'estado') is distinct from (v_o ->> 'estado'))
       and exists (select 1 from contenido_por_revisar r where r.tabla = tg_table_name and r.ref = v_n ->> 'id' and r.estado = 'quitado') then
      raise exception 'El equipo de Red Vecinal quitó esta publicación. Si es un error, escribinos desde “Reportar un problema”.';
    end if;
    select string_agg(coalesce(v_o ->> c, ''), E'\n') into v_a from unnest(tg_argv[1:]) c;
    if v_a = v_t then return new; end if;
  end if;
  v := palabra_vigilada(v_t);
  if v.palabra is null then return new; end if;
  if v.accion = 'bloquea' then
    raise exception 'No se permite “%” en Red Vecinal. Mirá los productos y conductas prohibidos en las Condiciones.', v.palabra;
  end if;
  if tg_argv[0] = 'publico' then
    insert into contenido_por_revisar (tabla, ref, autor_id, palabra, texto) values (tg_table_name, v_n ->> 'id', auth.uid(), v.palabra, left(v_t, 600))
    on conflict (tabla, ref) do update set autor_id = excluded.autor_id, palabra = excluded.palabra, texto = excluded.texto, created_at = now()
      where contenido_por_revisar.estado = 'pendiente';
  end if;
  return new;
end $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('comercios', 'publico', 'nombre,descripcion,lo_especial,rubro_texto,tarifa_referencia,nota_mayoreo'), ('productos_servicios', 'publico', 'nombre,descripcion,grupo'),
    ('venta_garaje', 'publico', 'titulo,descripcion,vendedor_alias'), ('trabajos', 'publico', 'descripcion,medidas'), ('anuncios', 'publico', 'producto'),
    ('rutas_ambulantes', 'publico', 'nombre,oficio,descripcion'), ('proveedores', 'publico', 'nombre,descripcion,productos'), ('avisos', 'publico', 'marca,titulo,texto'),
    ('mensajes_pedido', 'chat', 'texto'), ('mensajes_trabajo', 'chat', 'texto'), ('mensajes_dias', 'chat', 'texto'), ('mensajes_consulta', 'chat', 'texto'), ('mensajes_garaje', 'chat', 'texto'),
    ('preguntas_tienda', 'chat', 'texto'), ('respuestas_pregunta', 'chat', 'nota'), ('solicitudes_dias', 'chat', 'descripcion'), ('propuestas', 'chat', 'nota'),
    ('pedidos', 'chat', 'nota'), ('citas', 'chat', 'nota'), ('resenas', 'chat', 'texto,respuesta')) v(tabla, modo, cols)
  loop
    execute format('drop trigger if exists ab_revisar_texto on public.%I', r.tabla);
    execute format('create trigger ab_revisar_texto before insert or update on public.%I for each row execute function public.revisar_texto(%L, %s)',
      r.tabla, r.modo, (select string_agg(quote_literal(c), ', ') from unnest(string_to_array(r.cols, ',')) c));
  end loop;
end $$;

-- La foto se subió sin que el filtro pudiera revisarla (sin señal, teléfono viejo): la mira el coordinador
create or replace function public.foto_sin_revisar(p_url text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_url is null or char_length(p_url) > 400 or p_url !~ ('^https://[a-z0-9.-]+/storage/v1/object/public/imagenes-red/' || auth.uid()::text || '/[A-Za-z0-9/._-]+$') then
    raise exception 'Foto no válida';
  end if;
  if (select count(*) from contenido_por_revisar where autor_id = auth.uid() and tabla = 'foto') >= 60 then return; end if;
  insert into contenido_por_revisar (tabla, ref, autor_id, texto) values ('foto', p_url, auth.uid(), 'Foto que el filtro no pudo revisar') on conflict (tabla, ref) do nothing;
end $$;

drop function if exists public.admin_contenido(); -- la 055 le agrega columnas
create or replace function public.admin_contenido()
returns table (id uuid, tabla text, ref text, palabra text, texto text, created_at timestamptz, autor text, autor_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  return query select r.id, r.tabla, r.ref, r.palabra, r.texto, r.created_at, coalesce(p.nombre, 'Sin nombre'), r.autor_id
    from contenido_por_revisar r left join perfiles p on p.id = r.autor_id where r.estado = 'pendiente' order by r.created_at desc limit 200;
end $$;

-- Se queda: se borra de la lista. Se quita: deja de verse y el dueño no lo puede volver a poner.
create or replace function public.admin_resolver_contenido(p_id uuid, p_queda boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v public.contenido_por_revisar;
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_queda is null then raise exception 'Elegí si se queda o se quita'; end if;
  select * into v from contenido_por_revisar where contenido_por_revisar.id = p_id and estado = 'pendiente' for update;
  if not found then raise exception 'Esto ya se resolvió'; end if;
  if p_queda or v.tabla = 'foto' then delete from contenido_por_revisar c where c.id = p_id; return; end if; -- la foto la borra la app del coordinador
  update contenido_por_revisar c set estado = 'quitado' where c.id = p_id;
  case v.tabla
    when 'productos_servicios' then update productos_servicios p set activo = false where p.id = v.ref::uuid;
    when 'venta_garaje' then update venta_garaje g set estado = 'pausado' where g.id = v.ref::uuid;
    when 'trabajos' then update trabajos t set estado = 'cancelado' where t.id = v.ref::uuid;
    when 'anuncios' then update anuncios a set estado = 'terminado' where a.id = v.ref::uuid;
    when 'comercios' then update comercios c set estado_aprobacion = 'pausado' where c.id = v.ref::uuid;
    when 'rutas_ambulantes' then update rutas_ambulantes u set estado_aprobacion = 'pausado' where u.id = v.ref::uuid;
    when 'proveedores' then update proveedores o set estado_aprobacion = 'pausado' where o.id = v.ref::uuid;
    when 'avisos' then delete from avisos s where s.id = v.ref::uuid;
    else null;
  end case;
end $$;

create or replace function public.admin_palabras() returns setof public.palabras_vigiladas
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  return query select * from palabras_vigiladas order by accion, palabra;
end $$;
-- p_accion null: la quita de la lista
create or replace function public.admin_palabra(p_palabra text, p_accion text) returns void
language plpgsql security definer set search_path = public as $$
declare v text := trim(regexp_replace(translate(lower(coalesce(p_palabra, '')), 'áàäâãéèëêíìïîóòöôõúùüûñ', 'aaaaaeeeeiiiiooooouuuun'), '\s+', ' ', 'g'));
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_accion is null then delete from palabras_vigiladas where palabra = v; return; end if;
  if v !~ '^[a-z0-9]+( [a-z0-9]+)*$' or char_length(v) not between 3 and 40 then raise exception 'Escribí una palabra o frase de 3 a 40 letras, sin signos'; end if;
  insert into palabras_vigiladas (palabra, accion) values (v, p_accion) on conflict (palabra) do update set accion = excluded.accion;
end $$;

-- El coordinador puede borrar una foto pública
drop policy if exists "imagenes_red_admin_ver" on storage.objects;
create policy "imagenes_red_admin_ver" on storage.objects for select to authenticated using (bucket_id = 'imagenes-red' and (select public.es_admin()));
drop policy if exists "imagenes_red_admin_borrar" on storage.objects;
create policy "imagenes_red_admin_borrar" on storage.objects for delete to authenticated using (bucket_id = 'imagenes-red' and (select public.es_admin()));

revoke execute on function public.texto_llano(text), public.palabra_vigilada(text), public.revisar_texto() from public, anon, authenticated;
revoke execute on function public.foto_sin_revisar(text), public.admin_contenido(), public.admin_resolver_contenido(uuid, boolean), public.admin_palabras(), public.admin_palabra(text, text) from public, anon;
grant execute on function public.foto_sin_revisar(text), public.admin_contenido(), public.admin_resolver_contenido(uuid, boolean), public.admin_palabras(), public.admin_palabra(text, text) to authenticated;

-- =============================================================================
-- Migración 055 · Reportar contenido y fotos en el chat. Re-ejecutable.
--   · Cualquiera reporta una publicación, un negocio o un chat. Con 3 cuentas distintas la
--     publicación se oculta hasta que el coordinador decida (un negocio entero, nunca solo).
--   · Si se reporta un chat, el coordinador ve sus últimos 20 mensajes hasta que resuelve.
--   · Fotos en los chats de pedidos, días y trabajos: con cuenta, 10 por día, solo las ven los del chat
--     y se borran 30 días después de terminado el trato.
--   · Suspender una cuenta: no publica, no pide y no escribe.
-- =============================================================================
create table if not exists public.reportes_contenido (
  id            uuid primary key default gen_random_uuid(),
  tabla         text not null,
  ref           text not null,
  reportado_por uuid not null references public.perfiles(id) on delete cascade,
  motivo        text not null check (motivo in ('ilegal','sexual','estafa','acoso','otro')),
  detalle       text check (char_length(detalle) <= 300),
  con_cuenta    boolean not null,
  visto         boolean not null default false,
  created_at    timestamptz not null default now()
);
create unique index if not exists reportes_contenido_uno on public.reportes_contenido (tabla, ref, reportado_por) where not visto;
create index if not exists reportes_contenido_quien on public.reportes_contenido (reportado_por, created_at desc);
create table if not exists public.fotos_bloqueadas (
  de_id      uuid not null references public.perfiles(id) on delete cascade,
  para_id    uuid references public.perfiles(id) on delete cascade, -- null: no manda fotos a nadie
  created_at timestamptz not null default now()
);
create unique index if not exists fotos_bloqueadas_uno on public.fotos_bloqueadas (de_id, coalesce(para_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.reportes_contenido enable row level security;
alter table public.fotos_bloqueadas enable row level security;
revoke all on public.reportes_contenido, public.fotos_bloqueadas from anon, authenticated;

alter table public.contenido_por_revisar add column if not exists oculto boolean not null default false;
alter table public.contenido_por_revisar add column if not exists foto text;
alter table public.contenido_por_revisar add column if not exists mensajes jsonb;
alter table public.contenido_por_revisar drop constraint if exists contenido_por_revisar_autor_id_fkey;
alter table public.contenido_por_revisar add constraint contenido_por_revisar_autor_id_fkey foreign key (autor_id) references public.perfiles(id) on delete set null;
create index if not exists contenido_oculto_idx on public.contenido_por_revisar (tabla, ref) where oculto;

alter table public.comercios add column if not exists recibe_fotos boolean not null default true;
do $$ declare t text; begin
  foreach t in array array['mensajes_pedido','mensajes_dias','mensajes_trabajo'] loop
    execute format('alter table public.%I add column if not exists foto_path text', t);
    execute format('alter table public.%I add column if not exists foto_oculta boolean not null default false', t);
    execute format('create index if not exists %I on public.%I (foto_path) where foto_path is not null', t || '_foto_idx', t);
  end loop;
end $$;

-- Quiénes están en un chat. Primero el vecino, segundo el dueño del negocio (o quien vende en garaje)
create or replace function public.chat_personas(p_tabla text, p_ref text) returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare v_a uuid; v_c uuid; v_r uuid; v uuid[];
begin
  if p_ref !~ '^[0-9a-f-]{36}(:[0-9a-f-]{36})?$' then return '{}'; end if;
  case p_tabla
    when 'chat_pedido' then select cliente_id, comercio_id, repartidor_id into v_a, v_c, v_r from pedidos where id = p_ref::uuid;
    when 'chat_dias' then select cliente_id, comercio_id into v_a, v_c from solicitudes_dias where id = p_ref::uuid;
    when 'chat_consulta' then select cliente_id, comercio_id into v_a, v_c from consultas where id = p_ref::uuid;
    when 'chat_trabajo' then
      v_c := split_part(p_ref, ':', 2)::uuid;
      select cliente_id into v_a from trabajos where id = split_part(p_ref, ':', 1)::uuid;
      if not exists (select 1 from mensajes_trabajo where trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id = v_c)
         and not exists (select 1 from propuestas where trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id = v_c) then return '{}'; end if;
    when 'chat_garaje' then
      if not exists (select 1 from mensajes_garaje where articulo_id = split_part(p_ref, ':', 1)::uuid and comprador_id = split_part(p_ref, ':', 2)::uuid) then return '{}'; end if;
      select vendedor_id into v_r from venta_garaje where id = split_part(p_ref, ':', 1)::uuid;
      return array[split_part(p_ref, ':', 2)::uuid, v_r];
    else return '{}';
  end case;
  if v_c is null then return '{}'; end if;
  select array[v_a, (select owner_id from comercios where id = v_c), v_r] || coalesce(array_agg(user_id), '{}') into v from empleados_comercio where comercio_id = v_c and estado = 'activo';
  return v;
end $$;

-- Los últimos mensajes de un chat reportado (sin las fotos: solo la que se reportó)
create or replace function public.chat_copia(p_tabla text, p_ref text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  select jsonb_agg(jsonb_build_object('rol', x.rol, 'texto', x.texto) order by x.created_at) into v from (
    select * from (
      select rol, coalesce(texto, '🎤 Nota de voz') texto, created_at from mensajes_pedido where p_tabla = 'chat_pedido' and pedido_id = split_part(p_ref, ':', 1)::uuid
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_dias where p_tabla = 'chat_dias' and solicitud_id = split_part(p_ref, ':', 1)::uuid
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_consulta where p_tabla = 'chat_consulta' and consulta_id = split_part(p_ref, ':', 1)::uuid
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_trabajo where p_tabla = 'chat_trabajo' and trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id::text = split_part(p_ref, ':', 2)
      union all select case when remitente_id = comprador_id then 'cliente' else 'vendedor' end, texto, created_at from mensajes_garaje where p_tabla = 'chat_garaje' and articulo_id = split_part(p_ref, ':', 1)::uuid and comprador_id::text = split_part(p_ref, ':', 2)
    ) y order by created_at desc limit 20) x;
  return v;
end $$;

create or replace function public.reportar_contenido(p_tabla text, p_ref text, p_motivo text, p_detalle text default null, p_mensaje uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_contra uuid; v_texto text; v_foto text; v_autor uuid; v_pers uuid[]; v_id uuid; v_n int; v_chat boolean := p_tabla like 'chat\_%'; v_estado text;
begin
  if v_uid is null then raise exception 'Necesitás una sesión para reportar'; end if;
  if p_motivo is null or p_motivo not in ('ilegal','sexual','estafa','acoso','otro') then raise exception 'Elegí un motivo'; end if;
  if p_motivo = 'otro' and char_length(trim(coalesce(p_detalle, ''))) < 5 then raise exception 'Contanos qué pasó'; end if;
  if p_ref is null or p_ref !~ '^[0-9a-f-]{36}(:[0-9a-f-]{36})?$' then raise exception 'No se encontró'; end if;
  if (select count(*) from reportes_contenido where reportado_por = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'Hiciste muchos reportes hoy. Probá mañana.'; end if;
  if v_chat then
    v_pers := chat_personas(p_tabla, p_ref);
    if not coalesce(v_uid = any (v_pers), false) then raise exception 'Este chat no es tuyo'; end if;
    if p_mensaje is not null then
      case p_tabla
        when 'chat_pedido' then update mensajes_pedido set foto_oculta = true where id = p_mensaje and pedido_id = p_ref::uuid and foto_path is not null and autor_id <> v_uid returning autor_id, foto_path into v_autor, v_foto;
        when 'chat_dias' then update mensajes_dias set foto_oculta = true where id = p_mensaje and solicitud_id = p_ref::uuid and foto_path is not null and autor_id <> v_uid returning autor_id, foto_path into v_autor, v_foto;
        when 'chat_trabajo' then update mensajes_trabajo set foto_oculta = true where id = p_mensaje and trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id = split_part(p_ref, ':', 2)::uuid and foto_path is not null and autor_id <> v_uid returning autor_id, foto_path into v_autor, v_foto;
        else null;
      end case;
      if v_foto is null then raise exception 'No se encontró la foto'; end if;
      insert into fotos_bloqueadas (de_id, para_id) values (v_autor, v_uid) on conflict do nothing;
    end if;
    v_contra := coalesce(v_autor, case when v_uid = v_pers[1] then v_pers[2] else v_pers[1] end);
  else
    case p_tabla
      when 'productos_servicios' then select c.owner_id, concat_ws(E'\n', p.nombre, p.descripcion, '(' || c.nombre || ')') into v_contra, v_texto from productos_servicios p join comercios c on c.id = p.comercio_id where p.id = p_ref::uuid and p.activo;
      when 'comercios' then select owner_id, concat_ws(E'\n', nombre, descripcion, lo_especial) into v_contra, v_texto from comercios where id = p_ref::uuid and estado_aprobacion = 'activo';
      when 'venta_garaje' then select vendedor_id, concat_ws(E'\n', titulo, descripcion) into v_contra, v_texto from venta_garaje where id = p_ref::uuid and estado = 'activo';
      when 'trabajos' then select cliente_id, descripcion into v_contra, v_texto from trabajos where id = p_ref::uuid and estado = 'abierto';
      when 'rutas_ambulantes' then select owner_id, concat_ws(E'\n', nombre, oficio, descripcion) into v_contra, v_texto from rutas_ambulantes where id = p_ref::uuid and estado_aprobacion = 'activo';
      else raise exception 'Eso no se puede reportar aquí';
    end case;
    if v_texto is null then raise exception 'Esto ya no está publicado'; end if;
    if exists (select 1 from reportes_contenido where tabla = p_tabla and ref = p_ref and reportado_por = v_uid and created_at > now() - interval '30 days') then raise exception 'Ya lo reportaste. El equipo lo está viendo.'; end if;
  end if;
  if v_contra = v_uid then raise exception 'Esto es tuyo'; end if;

  insert into reportes_contenido (tabla, ref, reportado_por, motivo, detalle, con_cuenta) values (p_tabla, p_ref, v_uid, p_motivo, nullif(left(trim(coalesce(p_detalle, '')), 300), ''), es_cuenta_real())
  on conflict (tabla, ref, reportado_por) where not visto do update set motivo = excluded.motivo, detalle = coalesce(excluded.detalle, reportes_contenido.detalle);
  insert into contenido_por_revisar as r (tabla, ref, autor_id, texto, foto, mensajes)
  values (p_tabla, p_ref, v_contra, left(v_texto, 600), v_foto, case when v_chat then chat_copia(p_tabla, p_ref) end)
  on conflict (tabla, ref) do update set foto = coalesce(excluded.foto, r.foto), mensajes = excluded.mensajes, autor_id = coalesce(excluded.autor_id, r.autor_id), created_at = now() where r.estado = 'pendiente'
  returning id, estado into v_id, v_estado;
  if v_id is null then return null; end if; -- ya se había quitado

  if not v_chat and p_tabla not in ('comercios','rutas_ambulantes') then
    select count(*) into v_n from reportes_contenido where tabla = p_tabla and ref = p_ref and con_cuenta and not visto;
    if v_n >= 3 and not (select oculto from contenido_por_revisar where id = v_id) then
      if p_tabla = 'productos_servicios' then update productos_servicios set activo = false where id = p_ref::uuid;
      elsif p_tabla = 'venta_garaje' then update venta_garaje set estado = 'pausado' where id = p_ref::uuid; end if;
      update contenido_por_revisar set oculto = true where id = v_id;
    end if;
  end if;
  return v_id;
end $$;

-- Un trabajo oculto por reportes solo lo ven su dueño y el coordinador
create or replace function public.contenido_oculto(p_tabla text, p_ref text) returns boolean
language sql stable security definer set search_path = public as $$ select exists (select 1 from contenido_por_revisar where tabla = p_tabla and ref = p_ref and oculto) $$;
drop policy if exists trabajos_no_ocultos on public.trabajos;
create policy trabajos_no_ocultos on public.trabajos as restrictive for select to authenticated using (cliente_id = (select auth.uid()) or (select public.es_admin()) or not public.contenido_oculto('trabajos', id::text));

-- Igual que en la 054, y además: cuentas suspendidas y lo que está oculto mientras se revisa
create or replace function public.revisar_texto() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_n jsonb := to_jsonb(new); v_o jsonb; v_t text; v_a text; v public.palabras_vigiladas; v_cambia boolean := false;
begin
  if auth.uid() is null or es_admin() then return new; end if;
  select string_agg(coalesce(v_n ->> c, ''), E'\n') into v_t from unnest(tg_argv[1:]) c;
  if tg_op = 'UPDATE' then
    v_o := to_jsonb(old);
    v_cambia := tg_argv[0] = 'publico' and ((v_n ->> 'activo') = 'true' and (v_o ->> 'activo') = 'false' or (v_n ->> 'estado') is distinct from (v_o ->> 'estado'));
    if v_cambia and exists (select 1 from contenido_por_revisar r where r.tabla = tg_table_name and r.ref = v_n ->> 'id' and r.estado = 'quitado') then
      raise exception 'El equipo de Red Vecinal quitó esta publicación. Si es un error, escribinos desde “Reportar un problema”.';
    end if;
    if v_cambia and exists (select 1 from contenido_por_revisar r where r.tabla = tg_table_name and r.ref = v_n ->> 'id' and r.oculto) then
      raise exception 'Varias personas reportaron esta publicación. No se ve hasta que el equipo la revise.';
    end if;
  end if;
  if (tg_op = 'INSERT' or v_cambia) and exists (select 1 from perfiles where id = auth.uid() and estado = 'pausado') then
    raise exception 'Tu cuenta está suspendida. Si es un error, escribinos desde “Reportar un problema”.';
  end if;
  if tg_op = 'UPDATE' then
    select string_agg(coalesce(v_o ->> c, ''), E'\n') into v_a from unnest(tg_argv[1:]) c;
    if v_a = v_t then return new; end if;
  end if;
  v := palabra_vigilada(v_t);
  if v.palabra is null then return new; end if;
  if v.accion = 'bloquea' then
    raise exception 'No se permite “%” en Red Vecinal. Mirá los productos y conductas prohibidos en las Condiciones.', v.palabra;
  end if;
  if tg_argv[0] = 'publico' then
    insert into contenido_por_revisar (tabla, ref, autor_id, palabra, texto) values (tg_table_name, v_n ->> 'id', auth.uid(), v.palabra, left(v_t, 600))
    on conflict (tabla, ref) do update set autor_id = excluded.autor_id, palabra = excluded.palabra, texto = excluded.texto, created_at = now()
      where contenido_por_revisar.estado = 'pendiente';
  end if;
  return new;
end $$;

-- ---------- Fotos en el chat ----------
create or replace function public.enviar_foto_chat(p_tabla text, p_ref text, p_ruta text, p_rol text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_pers uuid[]; v_com uuid; v_id uuid; v_txt constant text := '📷 Foto';
begin
  if not es_cuenta_real() then raise exception 'Para mandar fotos, entrá con tu cuenta de Google'; end if;
  if p_tabla is null or p_tabla not in ('chat_pedido','chat_dias','chat_trabajo') then raise exception 'En este chat no se mandan fotos'; end if;
  if p_ruta is null or p_ruta !~ ('^' || v_uid::text || '/chat/[A-Za-z0-9-]+\.(webp|jpg)$') or not exists (select 1 from storage.objects where bucket_id = 'solicitudes' and name = p_ruta) then raise exception 'Foto no válida'; end if;
  v_pers := chat_personas(p_tabla, p_ref);
  if not coalesce(v_uid = any (v_pers), false) then raise exception 'Este chat no es tuyo'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fotos' || v_uid::text, 0));
  if exists (select 1 from fotos_bloqueadas where de_id = v_uid and (para_id is null or para_id = any (v_pers))) then raise exception 'No podés mandar fotos en este chat'; end if;
  v_com := case p_tabla when 'chat_pedido' then (select comercio_id from pedidos where id = p_ref::uuid) when 'chat_dias' then (select comercio_id from solicitudes_dias where id = p_ref::uuid) else split_part(p_ref, ':', 2)::uuid end;
  if v_uid = v_pers[1] and not (select recibe_fotos from comercios where id = v_com) then raise exception 'Este negocio no recibe fotos'; end if;
  if (select count(*) from mensajes_pedido where autor_id = v_uid and foto_path is not null and created_at > now() - interval '1 day')
     + (select count(*) from mensajes_dias where autor_id = v_uid and foto_path is not null and created_at > now() - interval '1 day')
     + (select count(*) from mensajes_trabajo where autor_id = v_uid and foto_path is not null and created_at > now() - interval '1 day') >= 10 then raise exception 'Llegaste a las 10 fotos de hoy'; end if;
  -- El mensaje pasa por las reglas de siempre de cada chat
  case p_tabla
    when 'chat_pedido' then select (enviar_mensaje_pedido(p_ref::uuid, v_txt, null, null, p_rol)).id into v_id; update mensajes_pedido set foto_path = p_ruta where id = v_id;
    when 'chat_dias' then select (enviar_mensaje_dias(p_ref::uuid, v_txt)).id into v_id; update mensajes_dias set foto_path = p_ruta where id = v_id;
    else select (enviar_mensaje_trabajo(split_part(p_ref, ':', 1)::uuid, v_com, v_txt)).id into v_id; update mensajes_trabajo set foto_path = p_ruta where id = v_id;
  end case;
  return v_id;
end $$;

-- ¿Puedo ver esta foto de un chat? Los del chat, mientras no esté reportada; el coordinador, solo si la reportaron
create or replace function public.foto_chat_visible(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from mensajes_pedido m where m.foto_path = p_ruta and not m.foto_oculta and auth.uid() = any (chat_personas('chat_pedido', m.pedido_id::text)))
      or exists (select 1 from mensajes_dias m where m.foto_path = p_ruta and not m.foto_oculta and auth.uid() = any (chat_personas('chat_dias', m.solicitud_id::text)))
      or exists (select 1 from mensajes_trabajo m where m.foto_path = p_ruta and not m.foto_oculta and auth.uid() = any (chat_personas('chat_trabajo', m.trabajo_id::text || ':' || m.comercio_id::text)))
      or (es_admin() and exists (select 1 from contenido_por_revisar r where r.foto = p_ruta and r.estado = 'pendiente'))
$$;
create or replace function public.puede_ver_foto_solicitud(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_ruta, '/', 1) = auth.uid()::text
      or exists (select 1 from solicitudes_dias s where p_ruta = any (s.fotos) and s.cliente_id::text = split_part(p_ruta, '/', 1) and s.estado <> 'cancelada' and es_del_equipo(s.comercio_id))
      or (split_part(p_ruta, '/', 2) = 'chat' and foto_chat_visible(p_ruta))
$$;

-- Las fotos que ya vencieron, las reportadas que ya se resolvieron y las que se subieron y no se mandaron
create or replace function public.fotos_chat_por_borrar() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(f), '{}') from (
    select m.foto_path f from mensajes_pedido m join pedidos p on p.id = m.pedido_id where m.foto_path is not null and (m.foto_oculta or (p.estado in ('entregado','cancelado') and coalesce(p.entregado_at, p.cancelado_at, p.created_at) < now() - interval '30 days') or m.created_at < now() - interval '180 days')
    union select m.foto_path from mensajes_dias m join solicitudes_dias s on s.id = m.solicitud_id where m.foto_path is not null and (m.foto_oculta or greatest(s.hasta, s.prop_hasta) + 30 < hoy_sv() or (s.estado = 'cancelada' and s.updated_at < now() - interval '30 days'))
    union select m.foto_path from mensajes_trabajo m join trabajos t on t.id = m.trabajo_id where m.foto_path is not null and (m.foto_oculta or (t.estado in ('terminado','cancelado') and t.updated_at < now() - interval '30 days') or (t.estado = 'abierto' and t.vence_at < now() - interval '30 days') or m.created_at < now() - interval '180 days')
    union select o.name from storage.objects o where o.bucket_id = 'solicitudes' and split_part(o.name, '/', 2) = 'chat' and o.created_at < now() - interval '2 days'
      and not exists (select 1 from mensajes_pedido where foto_path = o.name) and not exists (select 1 from mensajes_dias where foto_path = o.name) and not exists (select 1 from mensajes_trabajo where foto_path = o.name)
  ) x where not exists (select 1 from contenido_por_revisar r where r.foto = x.f and r.estado = 'pendiente')
$$;
create or replace function public.fotos_chat_borradas(p_rutas text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  update mensajes_pedido set foto_path = null, texto = '📷 La foto ya se borró' where foto_path = any (p_rutas);
  update mensajes_dias set foto_path = null, texto = '📷 La foto ya se borró' where foto_path = any (p_rutas);
  update mensajes_trabajo set foto_path = null, texto = '📷 La foto ya se borró' where foto_path = any (p_rutas);
end $$;

-- ---------- Coordinador ----------
drop function if exists public.admin_contenido();
create or replace function public.admin_contenido()
returns table (id uuid, tabla text, ref text, palabra text, texto text, created_at timestamptz, autor text, autor_id uuid, oculto boolean, foto text, mensajes jsonb, reportes jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  return query select r.id, r.tabla, r.ref, r.palabra, r.texto, r.created_at, coalesce(p.nombre, 'Sin nombre'), r.autor_id, r.oculto, r.foto, r.mensajes,
      (select jsonb_agg(jsonb_build_object('motivo', c.motivo, 'detalle', c.detalle, 'con_cuenta', c.con_cuenta) order by c.created_at) from reportes_contenido c where c.tabla = r.tabla and c.ref = r.ref and not c.visto)
    from contenido_por_revisar r left join perfiles p on p.id = r.autor_id where r.estado = 'pendiente' order by r.oculto desc, r.created_at desc limit 200;
end $$;

create or replace function public.admin_resolver_contenido(p_id uuid, p_queda boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v public.contenido_por_revisar;
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_queda is null then raise exception 'Elegí si se queda o se quita'; end if;
  select * into v from contenido_por_revisar where contenido_por_revisar.id = p_id and estado = 'pendiente' for update;
  if not found then raise exception 'Esto ya se resolvió'; end if;
  if not p_queda and v.tabla like 'chat\_%' then
    if v.foto is null then raise exception 'Un chat no se quita: elegí “Está bien” o suspendé la cuenta'; end if;
    insert into fotos_bloqueadas (de_id, para_id) values (v.autor_id, null) on conflict do nothing; -- ya no manda fotos a nadie
  end if;
  update reportes_contenido c set visto = true where c.tabla = v.tabla and c.ref = v.ref and not c.visto;
  if p_queda or v.tabla = 'foto' or v.tabla like 'chat\_%' then
    delete from contenido_por_revisar c where c.id = p_id;
    if p_queda and v.oculto then
      if v.tabla = 'productos_servicios' then update productos_servicios p set activo = true where p.id = v.ref::uuid;
      elsif v.tabla = 'venta_garaje' then update venta_garaje g set estado = 'activo' where g.id = v.ref::uuid and g.estado = 'pausado'; end if;
    end if;
    return;
  end if;
  update contenido_por_revisar c set estado = 'quitado', oculto = false where c.id = p_id;
  case v.tabla
    when 'productos_servicios' then update productos_servicios p set activo = false where p.id = v.ref::uuid;
    when 'venta_garaje' then update venta_garaje g set estado = 'pausado' where g.id = v.ref::uuid;
    when 'trabajos' then update trabajos t set estado = 'cancelado' where t.id = v.ref::uuid;
    when 'anuncios' then update anuncios a set estado = 'terminado' where a.id = v.ref::uuid;
    when 'comercios' then update comercios c set estado_aprobacion = 'pausado' where c.id = v.ref::uuid;
    when 'rutas_ambulantes' then update rutas_ambulantes u set estado_aprobacion = 'pausado' where u.id = v.ref::uuid;
    when 'proveedores' then update proveedores o set estado_aprobacion = 'pausado' where o.id = v.ref::uuid;
    when 'avisos' then delete from avisos s where s.id = v.ref::uuid;
    else null;
  end case;
end $$;

-- Suspender: la cuenta no publica, no pide y no escribe; lo suyo deja de verse. Se reactiva en Personas.
create or replace function public.admin_suspender(p_perfil uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_perfil = auth.uid() or exists (select 1 from perfiles where id = p_perfil and rol = 'admin') then raise exception 'A un coordinador no se le suspende aquí'; end if;
  update perfiles set estado = 'pausado' where id = p_perfil;
  if not found then raise exception 'Esa cuenta ya no existe'; end if;
  update comercios set estado_aprobacion = 'pausado' where owner_id = p_perfil and estado_aprobacion = 'activo';
  update venta_garaje set estado = 'pausado' where vendedor_id = p_perfil and estado = 'activo';
  update trabajos set estado = 'cancelado' where cliente_id = p_perfil and estado = 'abierto';
  update rutas_ambulantes set estado_aprobacion = 'pausado' where owner_id = p_perfil and estado_aprobacion = 'activo';
  update proveedores set estado_aprobacion = 'pausado' where owner_id = p_perfil and estado_aprobacion = 'activo';
  update anuncios set estado = 'terminado' where estado = 'activo' and (comercio_id in (select id from comercios where owner_id = p_perfil) or ruta_id in (select id from rutas_ambulantes where owner_id = p_perfil));
  update reportes_contenido c set visto = true from contenido_por_revisar r where r.autor_id = p_perfil and r.estado = 'pendiente' and c.tabla = r.tabla and c.ref = r.ref;
  delete from contenido_por_revisar where autor_id = p_perfil and estado = 'pendiente' and (tabla = 'foto' or tabla like 'chat\_%');
  update contenido_por_revisar set estado = 'quitado', oculto = false where autor_id = p_perfil and estado = 'pendiente';
end $$;

revoke execute on function public.chat_personas(text, text), public.chat_copia(text, text), public.fotos_chat_por_borrar(), public.fotos_chat_borradas(text[]), public.revisar_texto() from public, anon, authenticated;
revoke execute on function public.reportar_contenido(text, text, text, text, uuid), public.enviar_foto_chat(text, text, text, text), public.foto_chat_visible(text), public.contenido_oculto(text, text),
  public.admin_contenido(), public.admin_resolver_contenido(uuid, boolean), public.admin_suspender(uuid) from public, anon;
grant execute on function public.reportar_contenido(text, text, text, text, uuid), public.enviar_foto_chat(text, text, text, text), public.foto_chat_visible(text), public.contenido_oculto(text, text),
  public.admin_contenido(), public.admin_resolver_contenido(uuid, boolean), public.admin_suspender(uuid) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.fotos_chat_por_borrar(), public.fotos_chat_borradas(text[]) to service_role;
end if; end $$;

-- =============================================================================
-- Migración 056 · Cada persona puede borrar sus propias notificaciones. Re-ejecutable.
-- =============================================================================
grant delete on public.notificaciones to authenticated;
drop policy if exists notificaciones_borrar on public.notificaciones;
create policy notificaciones_borrar on public.notificaciones for delete to authenticated using (perfil_id = (select auth.uid()));

-- =============================================================================
-- Migración 057 · Editar y borrar mensajes en todos los chats. Re-ejecutable.
--   · Cada quien borra los suyos (texto, nota de voz o foto): el otro ve "Mensaje borrado".
--   · El texto se edita durante 15 minutos y queda marcado como editado.
--   · Lo borrado o cambiado se guarda aparte 7 días, solo por si reportan el chat.
--   · Garaje: del mensaje del otro solo se puede marcar que se leyó.
-- =============================================================================
do $$ declare t text; begin
  foreach t in array array['mensajes_pedido','mensajes_dias','mensajes_trabajo','mensajes_consulta','mensajes_garaje'] loop
    execute format('alter table public.%I add column if not exists editado_at timestamptz, add column if not exists borrado_at timestamptz', t);
  end loop;
end $$;
revoke insert, update, delete on public.mensajes_garaje from anon;
revoke update, delete on public.mensajes_garaje from authenticated;
grant update (leido) on public.mensajes_garaje to authenticated;

create table if not exists public.mensajes_borrados (
  id         uuid primary key default gen_random_uuid(),
  tabla      text not null,
  ref        text not null,
  autor_id   uuid not null references public.perfiles(id) on delete cascade,
  rol        text,
  accion     text not null check (accion in ('borrado','editado')),
  texto      text,
  audio      text,
  foto       text,
  enviado_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists mensajes_borrados_ref_idx on public.mensajes_borrados (tabla, ref);
create index if not exists mensajes_borrados_autor_idx on public.mensajes_borrados (autor_id);
create index if not exists mensajes_borrados_fecha_idx on public.mensajes_borrados (created_at);
alter table public.mensajes_borrados enable row level security;
revoke all on public.mensajes_borrados from anon, authenticated;

-- p_texto null: borrar. Con texto: editar.
create or replace function public.cambiar_mensaje(p_tabla text, p_id uuid, p_texto text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_t text; v_quien text := 'autor_id'; m jsonb; v_ref text; v_nuevo text := left(trim(p_texto), 500); v_pers uuid[]; v_viejo text;
begin
  if auth.uid() is null then raise exception 'Necesitás una sesión'; end if;
  v_t := case p_tabla when 'chat_pedido' then 'mensajes_pedido' when 'chat_dias' then 'mensajes_dias' when 'chat_trabajo' then 'mensajes_trabajo' when 'chat_consulta' then 'mensajes_consulta' when 'chat_garaje' then 'mensajes_garaje' end;
  if v_t is null then raise exception 'Mensaje no encontrado'; end if;
  if v_t = 'mensajes_garaje' then v_quien := 'remitente_id'; end if;
  execute format('select to_jsonb(x) from public.%I x where id = $1 and %I = $2 for update', v_t, v_quien) into m using p_id, auth.uid();
  if m is null then raise exception 'Solo podés cambiar tus mensajes'; end if;
  if m ->> 'borrado_at' is not null then raise exception 'Este mensaje ya se borró'; end if;
  if coalesce((m ->> 'es_llamada')::boolean, false) then raise exception 'El registro de una llamada no se cambia'; end if;
  v_ref := case p_tabla when 'chat_pedido' then m ->> 'pedido_id' when 'chat_dias' then m ->> 'solicitud_id' when 'chat_consulta' then m ->> 'consulta_id'
    when 'chat_trabajo' then (m ->> 'trabajo_id') || ':' || (m ->> 'comercio_id') else (m ->> 'articulo_id') || ':' || (m ->> 'comprador_id') end;
  v_viejo := m ->> 'texto';
  if p_texto is not null then
    if v_nuevo = '' then raise exception 'Escribí el mensaje'; end if;
    if m ->> 'audio_path' is not null or m ->> 'foto_path' is not null then raise exception 'Solo se edita el texto. Podés borrarlo y mandar otro'; end if;
    if (m ->> 'created_at')::timestamptz < now() - interval '15 minutes' then raise exception 'Ya pasaron 15 minutos. Podés borrarlo y mandar otro'; end if;
    if v_nuevo = v_viejo then return; end if;
  end if;
  insert into mensajes_borrados (tabla, ref, autor_id, rol, accion, texto, audio, foto, enviado_at)
  values (p_tabla, v_ref, auth.uid(), coalesce(m ->> 'rol', case when m ->> 'remitente_id' = m ->> 'comprador_id' then 'cliente' else 'vendedor' end),
          case when p_texto is null then 'borrado' else 'editado' end, v_viejo, m ->> 'audio_path', m ->> 'foto_path', (m ->> 'created_at')::timestamptz);
  if p_texto is not null then
    execute format('update public.%I set texto = $2, editado_at = now() where id = $1', v_t) using p_id, v_nuevo;
  elsif v_t in ('mensajes_pedido','mensajes_dias','mensajes_trabajo') then
    execute format('update public.%I set texto = $2, audio_path = null, foto_path = null, borrado_at = now() where id = $1', v_t) using p_id, 'Mensaje borrado';
  elsif v_t = 'mensajes_consulta' then update mensajes_consulta set texto = 'Mensaje borrado', audio_path = null, borrado_at = now() where id = p_id;
  else update mensajes_garaje set texto = 'Mensaje borrado', borrado_at = now() where id = p_id; end if;
  -- Tampoco queda escrito en la bandeja de avisos del otro
  if v_viejo is not null then
    v_pers := chat_personas(p_tabla, v_ref);
    update notificaciones set cuerpo = case when p_texto is null then 'Mensaje borrado' else left(v_nuevo, 300) end
     where perfil_id = any (v_pers) and perfil_id <> auth.uid() and cuerpo = left(v_viejo, 300) and created_at >= (m ->> 'created_at')::timestamptz - interval '1 minute';
  end if;
end $$;

-- La copia para revisar un reporte incluye lo borrado o cambiado en los últimos 7 días
create or replace function public.chat_copia(p_tabla text, p_ref text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  select jsonb_agg(jsonb_build_object('rol', x.rol, 'texto', x.texto) order by x.created_at) into v from (
    select * from (
      select rol, coalesce(texto, '🎤 Nota de voz') texto, created_at from mensajes_pedido where p_tabla = 'chat_pedido' and pedido_id = split_part(p_ref, ':', 1)::uuid and borrado_at is null
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_dias where p_tabla = 'chat_dias' and solicitud_id = split_part(p_ref, ':', 1)::uuid and borrado_at is null
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_consulta where p_tabla = 'chat_consulta' and consulta_id = split_part(p_ref, ':', 1)::uuid and borrado_at is null
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_trabajo where p_tabla = 'chat_trabajo' and trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id::text = split_part(p_ref, ':', 2) and borrado_at is null
      union all select case when remitente_id = comprador_id then 'cliente' else 'vendedor' end, texto, created_at from mensajes_garaje where p_tabla = 'chat_garaje' and articulo_id = split_part(p_ref, ':', 1)::uuid and comprador_id::text = split_part(p_ref, ':', 2) and borrado_at is null
      union all select rol, case accion when 'borrado' then '🗑️ Borrado: ' else '✏️ Antes de editar: ' end || coalesce(texto, '🎤 Nota de voz'), enviado_at from mensajes_borrados where tabla = p_tabla and ref = p_ref
    ) y order by created_at desc limit 20) x;
  return v;
end $$;

-- Al reportar un chat, si el otro borró una foto hace poco, esa foto también se puede revisar
create or replace function public.foto_borrada_en_reporte() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tabla like 'chat\_%' and new.foto is null and new.estado = 'pendiente' then
    select b.foto into new.foto from mensajes_borrados b where b.tabla = new.tabla and b.ref = new.ref and b.foto is not null and b.autor_id = new.autor_id order by b.created_at desc limit 1;
  end if;
  return new;
end $$;
drop trigger if exists foto_borrada_en_reporte on public.contenido_por_revisar;
create trigger foto_borrada_en_reporte before insert or update on public.contenido_por_revisar for each row execute function public.foto_borrada_en_reporte();

-- Igual que en la 055, y además espera 7 días por las que borró quien las mandó
create or replace function public.fotos_chat_por_borrar() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(f), '{}') from (
    select m.foto_path f from mensajes_pedido m join pedidos p on p.id = m.pedido_id where m.foto_path is not null and (m.foto_oculta or (p.estado in ('entregado','cancelado') and coalesce(p.entregado_at, p.cancelado_at, p.created_at) < now() - interval '30 days') or m.created_at < now() - interval '180 days')
    union select m.foto_path from mensajes_dias m join solicitudes_dias s on s.id = m.solicitud_id where m.foto_path is not null and (m.foto_oculta or greatest(s.hasta, s.prop_hasta) + 30 < hoy_sv() or (s.estado = 'cancelada' and s.updated_at < now() - interval '30 days'))
    union select m.foto_path from mensajes_trabajo m join trabajos t on t.id = m.trabajo_id where m.foto_path is not null and (m.foto_oculta or (t.estado in ('terminado','cancelado') and t.updated_at < now() - interval '30 days') or (t.estado = 'abierto' and t.vence_at < now() - interval '30 days') or m.created_at < now() - interval '180 days')
    union select o.name from storage.objects o where o.bucket_id = 'solicitudes' and split_part(o.name, '/', 2) = 'chat' and o.created_at < now() - interval '2 days'
      and not exists (select 1 from mensajes_pedido where foto_path = o.name) and not exists (select 1 from mensajes_dias where foto_path = o.name) and not exists (select 1 from mensajes_trabajo where foto_path = o.name)
  ) x where not exists (select 1 from contenido_por_revisar r where r.foto = x.f and r.estado = 'pendiente')
    and not exists (select 1 from mensajes_borrados b where b.foto = x.f and b.created_at > now() - interval '7 days')
$$;
create or replace function public.audios_borrados_por_vencer() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(audio), '{}') from mensajes_borrados where audio is not null and created_at < now() - interval '7 days'
$$;
create or replace function public.mensajes_borrados_vencer() returns void
language sql security definer set search_path = public as $$ delete from mensajes_borrados where created_at < now() - interval '7 days' $$;

revoke execute on function public.cambiar_mensaje(text, uuid, text) from public, anon;
grant execute on function public.cambiar_mensaje(text, uuid, text) to authenticated;
revoke execute on function public.foto_borrada_en_reporte(), public.audios_borrados_por_vencer(), public.mensajes_borrados_vencer(), public.fotos_chat_por_borrar(), public.chat_copia(text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.audios_borrados_por_vencer(), public.mensajes_borrados_vencer(), public.fotos_chat_por_borrar() to service_role;
end if; end $$;
