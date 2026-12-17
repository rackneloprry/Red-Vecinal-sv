-- =============================================================================
-- Migración 004 · Dirección con mapa, verificación de identidad (DUI) y censo de negocios
-- Requiere 001, 002 y 003. Re-ejecutable. (Una instalación nueva solo necesita schema.sql.)
-- =============================================================================

-- Lee una coordenada del payload y la acepta solo si cae dentro de El Salvador (004)
create or replace function public.coord(p jsonb, k text) returns numeric
language sql immutable set search_path = public as $$
  select case
    when k = 'lat' and (p ->> k) ~ '^-?[0-9]+(\.[0-9]+)?$' and (p ->> k)::numeric between 13.0 and 14.5 then round((p ->> k)::numeric, 6)
    when k = 'lng' and (p ->> k) ~ '^-?[0-9]+(\.[0-9]+)?$' and (p ->> k)::numeric between -90.2 and -87.6 then round((p ->> k)::numeric, 6)
  end
$$;

-- 004: rol censista, colonias asignadas para censar y punto del mapa del vecino
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('cliente','comercio','repartidor','admin','censista'));
alter table public.perfiles add column if not exists colonias_censo text[] not null default '{}';
alter table public.perfiles add column if not exists lat numeric(9,6);
alter table public.perfiles add column if not exists lng numeric(9,6);

-- Censista activo de esa colonia (o de cualquiera si p_colonia es null). El admin siempre cuenta.
create or replace function public.es_censista(p_colonia text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and estado = 'activo'
     and (rol = 'admin' or (rol = 'censista' and (p_colonia is null or p_colonia = any (colonias_censo)))))
$$;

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

-- 004: dirección escrita libre (la casa es opcional) + punto del mapa
alter table public.pedidos alter column casa drop not null;
alter table public.pedidos add column if not exists lat numeric(9,6);
alter table public.pedidos add column if not exists lng numeric(9,6);

alter table public.citas add column if not exists lat numeric(9,6);
alter table public.citas add column if not exists lng numeric(9,6);
alter table public.solicitudes_parada add column if not exists lat numeric(9,6);
alter table public.solicitudes_parada add column if not exists lng numeric(9,6);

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

-- Conserva el endurecimiento de la migración 002 (create or replace borra el search_path fijo)
alter function public.proteger_perfil() set search_path = public;
alter function public.proteger_comercio() set search_path = public;

drop policy if exists comercios_leer on public.comercios;
create policy comercios_leer on public.comercios for select
  using (estado_aprobacion = 'activo' or owner_id = auth.uid() or public.es_admin()
         or (origen = 'censo' and public.es_censista(colonia_id)));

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
  if not public.es_censista(v_col) then raise exception 'No tenés asignada esta colonia para censar'; end if;
  if char_length(trim(coalesce(payload ->> 'nombre', ''))) < 3 then raise exception 'Falta el nombre del negocio'; end if;
  if char_length(trim(coalesce(payload ->> 'direccion', ''))) < 3 then raise exception 'Falta la dirección'; end if;
  if char_length(regexp_replace(coalesce(payload ->> 'telefono', ''), '[^0-9]', '', 'g')) < 8 then raise exception 'Falta el teléfono del negocio'; end if;
  if char_length(trim(coalesce(payload ->> 'dueno_nombre', ''))) < 3 then raise exception 'Falta el nombre del dueño'; end if;
  if coalesce(payload ->> 'dui_ultimos4', '') !~ '^[0-9]{4}$' then raise exception 'Anotá los últimos 4 dígitos del DUI del dueño'; end if;
  if coalesce((payload ->> 'dui_visto')::boolean, false) is not true then raise exception 'Tenés que ver el DUI del dueño en persona'; end if;
  if coalesce((payload ->> 'consentimiento')::boolean, false) is not true then raise exception 'Falta el permiso del dueño para aparecer en Red Vecinal'; end if;
  v_cat := case when v_sub in ('tortillas','pan_tarde','tienditas','pupuserias','comida_preparada') then 'comida' else 'servicios' end;

  insert into comercios (owner_id, nombre, descripcion, telefono, logo_url, colonia_id, pasaje, categoria, subcategoria,
                         horario, estado_aprobacion, estado_tienda, origen, requiere_verificacion, lat, lng)
  values (null, left(trim(payload ->> 'nombre'), 80), nullif(left(trim(payload ->> 'descripcion'), 300), ''),
          trim(payload ->> 'telefono'), nullif(payload ->> 'foto_url', ''), v_col, left(trim(payload ->> 'direccion'), 200),
          v_cat, v_sub, nullif(left(trim(payload ->> 'horario'), 80), ''), 'censo_revision', 'cerrado', 'censo', false,
          public.coord(payload, 'lat'), public.coord(payload, 'lng'))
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
