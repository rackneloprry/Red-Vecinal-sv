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
