-- =============================================================================
-- Migración 015 · El nombre no se perdía al conectar Google. Re-ejecutable.
-- Quien empieza sin cuenta (sesión anónima) y después entra con Google: el perfil se creó
-- sin nombre y Google lo trae después, al actualizar la cuenta. Ahora se copia.
-- En el panel del coordinador, si aún falta, se muestra el nombre que dio con su DUI
-- (sin copiarlo al perfil: el nombre del perfil lo pueden ver las tiendas).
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
