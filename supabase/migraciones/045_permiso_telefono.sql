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
