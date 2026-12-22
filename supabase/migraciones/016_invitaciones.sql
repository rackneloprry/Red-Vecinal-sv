-- =============================================================================
-- Migración 016 · Los negocios invitan a clientes, proveedores y repartidores. Re-ejecutable.
--   · comercios.codigo_invitacion: código corto del enlace (red-vecinal.online/?inv=CODIGO&para=cliente).
--   · invitaciones_aceptadas: quién llegó por la invitación de qué negocio (una vez por tipo).
--   · info_invitacion(): datos públicos del negocio que invita (para "Te invitó …").
--   · aceptar_invitacion(): registra la llegada; si es cliente, el negocio queda en sus favoritos.
--   · mis_invitados(): cuántos llegaron por cada tipo (solo el dueño del negocio).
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

create or replace function public.mis_invitados(p_comercio uuid)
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
