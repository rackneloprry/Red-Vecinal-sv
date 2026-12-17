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
