-- =============================================================================
-- Migración 017 · Invitar a otros a registrar su negocio, y crédito justo. Re-ejecutable.
--   · Nuevo tipo 'comercio': un negocio invita a alguien (aunque ya use la app como
--     cliente) a ofrecer su negocio o servicio. Cuenta cuando registra su negocio.
--   · Cada negocio recibe el crédito de su propio enlace (antes: una vez por persona y tipo).
--   · ya_usuario: si la persona ya usaba la app antes de la invitación (cuenta de más de 1 día).
--   · mis_invitados() devuelve también cuántos son nuevos.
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
