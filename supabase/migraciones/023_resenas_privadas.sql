-- =============================================================================
-- Migración 023 · Comentarios de reseñas privados por defecto. Re-ejecutable.
-- La reputación pesa mucho para un negocio de barrio: todos ven las ESTRELLAS
-- (promedio y cuántas), pero los COMENTARIOS solo los ve el equipo de Red Vecinal
-- (coordinadores) hasta que el coordinador los habilite:
--   · config_red.resenas_publicas: comentarios visibles para todos los vecinos.
--   · config_red.resenas_para_comercios: cada negocio ve (y responde) los suyos.
--   · comercios.resenas_visibles: habilitarlos solo para un negocio (todos los ven).
-- Quien escribe una reseña siempre ve la suya (para cambiarla o borrarla).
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
