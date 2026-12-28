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
