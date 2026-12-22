-- =============================================================================
-- Migración 020 · Los vecinos (clientes) también invitan. Re-ejecutable.
--   · perfiles.codigo_invitacion: el código del enlace personal (red-vecinal.online/?v=CODIGO).
--     Se crea la primera vez que la persona abre "Invitar".
--   · invitaciones_vecinos: quién llegó por el enlace de quién (cliente = otro vecino;
--     comercio = un negocio que registró después de recibir el enlace). Una vez por persona y tipo.
--   · info_invitacion_vecino(): lo que ve quien abre el enlace: solo el primer nombre de quien
--     invita y su vecindario (nada más de su perfil).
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
