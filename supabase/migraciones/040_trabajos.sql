-- =============================================================================
-- Migración 040 · "Necesito que me hagan algo". Re-ejecutable.
--   · El vecino publica un trabajo (qué, fotos, medidas y lo que ofrece si quiere).
--   · Los oficios aprobados y cercanos mandan precio o piden ir a ver. Máximo 5 por trabajo.
--   · La dirección y el teléfono van aparte: los ve el oficio solo cuando le aceptan la visita o el precio.
--   · El pago es entre ellos. La app no recibe dinero.
-- =============================================================================
create table if not exists public.trabajos (
  id           uuid primary key default gen_random_uuid(),
  cliente_id   uuid not null references public.perfiles(id) on delete cascade,
  oficio       text not null default 'otro',            -- slug de subcategoría u 'otro' (no sabe)
  descripcion  text not null check (char_length(descripcion) between 5 and 1000),
  fotos        text[] not null default '{}' check (cardinality(fotos) <= 4),
  medidas      text check (char_length(medidas) <= 120),
  presupuesto  numeric check (presupuesto is null or (presupuesto > 0 and presupuesto <= 999999)),
  pide         text not null default 'precio' check (pide in ('precio','visita')),
  para_cuando  text not null default 'sin_prisa' check (para_cuando in ('urgente','semana','sin_prisa')),
  colonia_id   text not null references public.colonias(id),
  estado       text not null default 'abierto' check (estado in ('abierto','pactado','terminado','cancelado')),
  vence_at     timestamptz not null default now() + interval '30 days',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists trabajos_abiertos_idx on public.trabajos (created_at desc) where estado = 'abierto';
create index if not exists trabajos_cliente_idx on public.trabajos (cliente_id);
create index if not exists trabajos_colonia_idx on public.trabajos (colonia_id);

create table if not exists public.trabajos_contacto (
  trabajo_id uuid primary key references public.trabajos(id) on delete cascade,
  nombre     text not null,
  telefono   text not null,
  pasaje     text not null,
  casa       text,
  referencia text
);

create table if not exists public.propuestas (
  id           uuid primary key default gen_random_uuid(),
  trabajo_id   uuid not null references public.trabajos(id) on delete cascade,
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  tipo         text not null check (tipo in ('precio','visita')),
  visita_at    timestamptz,
  mano_obra    numeric check (mano_obra >= 0 and mano_obra <= 999999),
  materiales   numeric check (materiales >= 0 and materiales <= 999999),   -- null: los pone el vecino
  total        numeric generated always as (coalesce(mano_obra, 0) + coalesce(materiales, 0)) stored,
  dias         int check (dias between 1 and 730),
  adelanto     numeric check (adelanto >= 0),
  nota         text check (char_length(nota) <= 600),
  visita_ok    boolean not null default false,
  estado       text not null default 'enviada' check (estado in ('enviada','aceptada','rechazada','retirada')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint propuesta_una unique (trabajo_id, comercio_id)
);
create index if not exists propuestas_comercio_idx on public.propuestas (comercio_id, updated_at desc);

-- ¿Queda cerca para ir a trabajar? Misma zona, mismo distrito o hasta 8 km
create or replace function public.colonias_cerca(p_a text, p_b text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_a = p_b or exists (select 1 from colonias a, colonias b where a.id = p_a and b.id = p_b and (
    a.distrito_id = b.distrito_id or a.grupo = b.grupo or b.id = any (a.vecinas)
    or (a.lat is not null and b.lat is not null and 111.2 * sqrt(power(a.lat - b.lat, 2) + power((a.lng - b.lng) * 0.972, 2)) <= 8)))
$$;
-- ¿Este negocio hace ese oficio? 'otro' lo ven los de la categoría Oficios (no alquileres ni viajes)
create or replace function public.hace_oficio(p_comercio uuid, p_oficio text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from comercio_subcategorias cs join subcategorias s on s.id = cs.subcategoria_id
    where cs.comercio_id = p_comercio and s.flujo = 'cotizacion_servicio' and (s.slug in (p_oficio, 'manitas') or (p_oficio = 'otro' and s.categoria_id = (select id from categorias where slug = 'oficios'))))
$$;
create or replace function public.puede_ver_trabajo(p_trabajo uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trabajos t where t.id = p_trabajo and (t.cliente_id = auth.uid() or es_admin()
    or exists (select 1 from propuestas p where p.trabajo_id = t.id and puede_atender(p.comercio_id))
    or (t.estado = 'abierto' and t.vence_at > now() and exists (select 1 from comercios c where c.estado_aprobacion = 'activo'
        and (c.owner_id = auth.uid() or c.id in (select e.comercio_id from empleados_comercio e where e.user_id = auth.uid() and e.estado = 'activo'))
        and hace_oficio(c.id, t.oficio) and colonias_cerca(c.colonia_id, t.colonia_id)))))
$$;
create or replace function public.puede_ver_contacto_trabajo(p_trabajo uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trabajos t where t.id = p_trabajo and (t.cliente_id = auth.uid()
    or (t.estado <> 'cancelado' and exists (select 1 from propuestas p where p.trabajo_id = t.id and puede_atender(p.comercio_id)
        and (p.estado = 'aceptada' or (p.visita_ok and p.estado = 'enviada' and t.estado = 'abierto'))))))
$$;
create or replace function public.es_mi_trabajo(p_trabajo uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trabajos where id = p_trabajo and cliente_id = auth.uid())
$$;

alter table public.trabajos enable row level security;
alter table public.trabajos_contacto enable row level security;
alter table public.propuestas enable row level security;
revoke all on public.trabajos, public.trabajos_contacto, public.propuestas from anon, authenticated;
grant select on public.trabajos, public.trabajos_contacto, public.propuestas to authenticated;
drop policy if exists trabajos_leer on public.trabajos;
create policy trabajos_leer on public.trabajos for select to authenticated using (cliente_id = (select auth.uid()) or puede_ver_trabajo(id));
drop policy if exists trabajos_contacto_leer on public.trabajos_contacto;
create policy trabajos_contacto_leer on public.trabajos_contacto for select to authenticated using (puede_ver_contacto_trabajo(trabajo_id));
drop policy if exists propuestas_leer on public.propuestas;
create policy propuestas_leer on public.propuestas for select to authenticated using (puede_atender(comercio_id) or es_mi_trabajo(trabajo_id) or es_admin());

create or replace function public.publicar_trabajo(p jsonb) returns public.trabajos
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); t trabajos; v_of text := coalesce(nullif(p->>'oficio', ''), 'otro'); c jsonb := coalesce(p->'contacto', '{}');
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if not tiene_autorizacion(v_uid, 'datos') then raise exception 'Falta su autorización para tratar sus datos'; end if;
  if char_length(trim(coalesce(p->>'descripcion', ''))) < 5 then raise exception 'Contá qué necesitás'; end if;
  if v_of <> 'otro' and not exists (select 1 from subcategorias where slug = v_of and flujo = 'cotizacion_servicio' and activa) then raise exception 'Elegí el tipo de trabajo'; end if;
  if char_length(regexp_replace(coalesce(c->>'telefono', ''), '\D', '', 'g')) < 8 then raise exception 'Poné tu teléfono: solo lo ve a quien le aceptés'; end if;
  if trim(coalesce(c->>'pasaje', '')) = '' or c->>'colonia_id' is null then raise exception 'Falta tu dirección: solo la ve a quien le aceptés'; end if;
  if (select count(*) from trabajos where cliente_id = v_uid and estado = 'abierto' and vence_at > now()) >= 3 then raise exception 'Ya tenés 3 publicados. Cerrá uno para publicar otro'; end if;
  if (select count(*) from trabajos where cliente_id = v_uid and created_at > now() - interval '1 day') >= 5 then raise exception 'Ya publicaste varios hoy. Probá mañana'; end if;
  insert into trabajos(cliente_id, oficio, descripcion, fotos, medidas, presupuesto, pide, para_cuando, colonia_id)
  values (v_uid, v_of, left(trim(p->>'descripcion'), 1000), coalesce((select array_agg(x) from (select x from jsonb_array_elements_text(coalesce(p->'fotos', '[]')) x limit 4) f), '{}'),
          nullif(left(trim(coalesce(p->>'medidas', '')), 120), ''), nullif(p->>'presupuesto', '')::numeric, coalesce(nullif(p->>'pide', ''), 'precio'), coalesce(nullif(p->>'para_cuando', ''), 'sin_prisa'), c->>'colonia_id')
  returning * into t;
  insert into trabajos_contacto(trabajo_id, nombre, telefono, pasaje, casa, referencia)
  values (t.id, left(coalesce(nullif(trim(c->>'nombre'), ''), 'Vecino/a'), 60), left(trim(c->>'telefono'), 20), left(trim(c->>'pasaje'), 120), left(c->>'casa', 40), left(c->>'referencia', 200));
  return t;
end $$;

-- El oficio manda precio o pide ir a ver. La misma propuesta se actualiza (primero visita, después precio).
create or replace function public.proponer_trabajo(p jsonb) returns public.propuestas
language plpgsql security definer set search_path = public as $$
declare t trabajos; r propuestas; v_com uuid := (p->>'comercio_id')::uuid; v_tipo text := p->>'tipo'; v_mano numeric := nullif(p->>'mano_obra', '')::numeric; v_mat numeric := nullif(p->>'materiales', '')::numeric;
begin
  select * into t from trabajos where id = (p->>'trabajo_id')::uuid for update;
  if not found or t.estado <> 'abierto' or t.vence_at <= now() then raise exception 'Ese trabajo ya no está disponible'; end if;
  if not puede_atender(v_com) or not exists (select 1 from comercios where id = v_com and estado_aprobacion = 'activo') then raise exception 'Tu negocio no está activo'; end if;
  if not hace_oficio(v_com, t.oficio) then raise exception 'Ese trabajo es de otro oficio'; end if;
  if t.cliente_id = auth.uid() then raise exception 'Ese trabajo lo publicaste vos'; end if;
  select * into r from propuestas where trabajo_id = t.id and comercio_id = v_com;
  if r.estado = 'rechazada' then raise exception 'El vecino ya eligió no seguir con tu propuesta'; end if;
  if r.id is null and (select count(*) from propuestas where trabajo_id = t.id and estado = 'enviada') >= 5 then raise exception 'Ya tiene 5 propuestas. Buscá otro trabajo'; end if;
  if v_tipo = 'visita' then
    if (p->>'visita_at')::timestamptz is null or (p->>'visita_at')::timestamptz <= now() then raise exception 'Elegí qué día y a qué hora podés ir'; end if;
  elsif v_tipo = 'precio' then
    if coalesce(v_mano, 0) <= 0 then raise exception 'Poné el precio de tu trabajo'; end if;
    if coalesce(nullif(p->>'adelanto', '')::numeric, 0) > v_mano + coalesce(v_mat, 0) then raise exception 'El adelanto no puede ser mayor que el total'; end if;
  else raise exception 'Elegí si das precio o si vas a ver'; end if;
  insert into propuestas as x (trabajo_id, comercio_id, tipo, visita_at, mano_obra, materiales, dias, adelanto, nota)
  values (t.id, v_com, v_tipo, case when v_tipo = 'visita' then (p->>'visita_at')::timestamptz end, case when v_tipo = 'precio' then v_mano end, case when v_tipo = 'precio' then v_mat end,
          nullif(p->>'dias', '')::int, nullif(p->>'adelanto', '')::numeric, nullif(left(trim(coalesce(p->>'nota', '')), 600), ''))
  on conflict (trabajo_id, comercio_id) do update set tipo = excluded.tipo, visita_at = coalesce(excluded.visita_at, x.visita_at), mano_obra = excluded.mano_obra, materiales = excluded.materiales,
    dias = excluded.dias, adelanto = excluded.adelanto, nota = excluded.nota, estado = 'enviada', updated_at = now(),
    visita_ok = x.visita_ok and (excluded.tipo = 'precio' or excluded.visita_at = x.visita_at)
  returning * into r;
  return r;
end $$;

-- El vecino: 'visita' (que venga), 'aceptar' (trato hecho) o 'rechazar'. El oficio: 'retirar'.
create or replace function public.responder_propuesta_trabajo(p_id uuid, p_accion text) returns void
language plpgsql security definer set search_path = public as $$
declare r propuestas; t trabajos;
begin
  select * into r from propuestas where id = p_id;
  if not found then raise exception 'Esa propuesta ya no existe'; end if;
  select * into t from trabajos where id = r.trabajo_id for update;
  select * into r from propuestas where id = p_id for update;
  if t.estado <> 'abierto' or r.estado <> 'enviada' then raise exception 'Esa propuesta ya se resolvió'; end if;
  if p_accion = 'retirar' then
    if not puede_atender(r.comercio_id) then raise exception 'Esa propuesta no es tuya'; end if;
    update propuestas set estado = 'retirada', visita_ok = false, updated_at = now() where id = p_id; return;
  end if;
  if t.cliente_id is distinct from auth.uid() then raise exception 'Ese trabajo no es tuyo'; end if;
  if p_accion = 'visita' and r.tipo = 'visita' then update propuestas set visita_ok = true, updated_at = now() where id = p_id;
  elsif p_accion = 'rechazar' then update propuestas set estado = 'rechazada', visita_ok = false, updated_at = now() where id = p_id;
  elsif p_accion = 'aceptar' and r.tipo = 'precio' then
    update propuestas set estado = 'aceptada', updated_at = now() where id = p_id;
    update propuestas set estado = 'rechazada', visita_ok = false, updated_at = now() where trabajo_id = t.id and id <> p_id and estado = 'enviada';
    update trabajos set estado = 'pactado', updated_at = now() where id = t.id;
  else raise exception 'No se puede hacer ese cambio'; end if;
end $$;

-- El vecino cancela lo abierto o da por terminado lo pactado
create or replace function public.cerrar_trabajo(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  update trabajos set estado = case estado when 'abierto' then 'cancelado' else 'terminado' end, updated_at = now()
   where id = p_id and cliente_id = auth.uid() and estado in ('abierto','pactado') returning estado into v;
  if not found then raise exception 'Ese trabajo ya está cerrado'; end if;
  if v = 'cancelado' then update propuestas set estado = 'rechazada', visita_ok = false, updated_at = now() where trabajo_id = p_id and estado = 'enviada'; end if;
  return v;
end $$;

-- A quién avisar de un trabajo nuevo (solo el servidor)
create or replace function public.oficios_para_trabajo(p_trabajo uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select c.id from trabajos t join comercios c on c.estado_aprobacion = 'activo' and c.owner_id is distinct from t.cliente_id
   where t.id = p_trabajo and t.estado = 'abierto' and hace_oficio(c.id, t.oficio) and colonias_cerca(c.colonia_id, t.colonia_id) limit 40
$$;

do $$
declare f text;
begin
  foreach f in array array['publicar_trabajo(jsonb)','proponer_trabajo(jsonb)','responder_propuesta_trabajo(uuid, text)','cerrar_trabajo(uuid)','colonias_cerca(text, text)','hace_oficio(uuid, text)','puede_ver_trabajo(uuid)','puede_ver_contacto_trabajo(uuid)','es_mi_trabajo(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke execute on function public.oficios_para_trabajo(uuid) from public, anon, authenticated;
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.oficios_para_trabajo(uuid) to service_role; end if;
  foreach f in array array['trabajos','propuestas'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = f) then execute format('alter publication supabase_realtime add table public.%I', f); end if;
  end loop;
end $$;

-- ---------- Chat del trabajo: vecino y oficio se escriben sin dar su número ----------
create table if not exists public.mensajes_trabajo (
  id          uuid primary key default gen_random_uuid(),
  trabajo_id  uuid not null references public.trabajos(id) on delete cascade,
  comercio_id uuid not null references public.comercios(id) on delete cascade,
  autor_id    uuid not null references public.perfiles(id) on delete cascade,
  rol         text not null check (rol in ('cliente','comercio')),
  texto       text not null check (char_length(texto) between 1 and 500),
  leido_at    timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists mensajes_trabajo_idx on public.mensajes_trabajo (trabajo_id, comercio_id, created_at);
create index if not exists mensajes_trabajo_autor_idx on public.mensajes_trabajo (autor_id, created_at);
create index if not exists mensajes_trabajo_comercio_idx on public.mensajes_trabajo (comercio_id) where leido_at is null;

-- Solo quienes trabajan en ese negocio (el coordinador no lee estos chats)
create or replace function public.es_del_equipo(p_comercio uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from comercios where id = p_comercio and owner_id = auth.uid())
      or exists (select 1 from empleados_comercio where comercio_id = p_comercio and user_id = auth.uid() and estado = 'activo')
$$;
alter table public.mensajes_trabajo enable row level security;
revoke all on public.mensajes_trabajo from anon, authenticated;
grant select on public.mensajes_trabajo to authenticated;
drop policy if exists mensajes_trabajo_leer on public.mensajes_trabajo;
create policy mensajes_trabajo_leer on public.mensajes_trabajo for select to authenticated using (es_mi_trabajo(trabajo_id) or es_del_equipo(comercio_id));

-- Abierto: cualquiera de los que pueden proponer. Pactado y hasta 30 días después de terminar: solo el elegido.
-- Contra el spam: el oficio manda hasta 3 mensajes si el vecino no contesta, y el vecino recibe hasta 10 oficios por trabajo.
create or replace function public.enviar_mensaje_trabajo(p_trabajo uuid, p_comercio uuid, p_texto text) returns public.mensajes_trabajo
language plpgsql security definer set search_path = public as $$
declare t trabajos; r propuestas; m mensajes_trabajo; v_rol text; v_texto text := left(trim(coalesce(p_texto, '')), 500);
begin
  if v_texto = '' then raise exception 'Escribí el mensaje'; end if;
  select * into t from trabajos where id = p_trabajo for update;
  if not found then raise exception 'Ese trabajo ya no está disponible'; end if;
  select * into r from propuestas where trabajo_id = p_trabajo and comercio_id = p_comercio;
  if t.cliente_id = auth.uid() then v_rol := 'cliente'; elsif es_del_equipo(p_comercio) then v_rol := 'comercio'; else raise exception 'Este chat no es tuyo'; end if;
  if t.estado = 'cancelado' or (t.estado = 'terminado' and t.updated_at < now() - interval '30 days')
     or (t.estado in ('pactado','terminado') and r.estado is distinct from 'aceptada')
     or (t.estado = 'abierto' and (t.vence_at <= now() or r.estado = 'rechazada')) then raise exception 'Este chat ya se cerró'; end if;
  if v_rol = 'cliente' then
    if r.id is null and not exists (select 1 from mensajes_trabajo where trabajo_id = p_trabajo and comercio_id = p_comercio) then raise exception 'Todavía no te ha respondido'; end if;
  elsif r.id is null or r.estado = 'retirada' then
    if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo') then raise exception 'Tu negocio no está activo'; end if;
    if not hace_oficio(p_comercio, t.oficio) or not exists (select 1 from comercios c where c.id = p_comercio and colonias_cerca(c.colonia_id, t.colonia_id)) then raise exception 'Ese trabajo es de otro oficio o queda lejos'; end if;
    if not exists (select 1 from mensajes_trabajo where trabajo_id = p_trabajo and comercio_id = p_comercio)
       and (select count(distinct comercio_id) from mensajes_trabajo where trabajo_id = p_trabajo) >= 10 then raise exception 'Ya le escribieron varios. Mandale tu precio'; end if;
  end if;
  if v_rol = 'comercio' and coalesce(r.estado, '') <> 'aceptada' and (select count(*) from mensajes_trabajo x where x.trabajo_id = p_trabajo and x.comercio_id = p_comercio and x.rol = 'comercio'
       and x.created_at > coalesce((select max(y.created_at) from mensajes_trabajo y where y.trabajo_id = p_trabajo and y.comercio_id = p_comercio and y.rol = 'cliente'), '-infinity')) >= 3 then
    raise exception 'Esperá a que el vecino te conteste'; end if;
  if (select count(*) from mensajes_trabajo where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then raise exception 'Vas muy rápido. Esperá un momento'; end if;
  insert into mensajes_trabajo(trabajo_id, comercio_id, autor_id, rol, texto, created_at) values (p_trabajo, p_comercio, auth.uid(), v_rol, v_texto, clock_timestamp()) returning * into m;
  return m;
end $$;

create or replace function public.leer_chat_trabajo(p_trabajo uuid, p_comercio uuid) returns void
language sql security definer set search_path = public as $$
  update mensajes_trabajo set leido_at = now() where trabajo_id = p_trabajo and comercio_id = p_comercio and leido_at is null
     and ((rol = 'comercio' and es_mi_trabajo(p_trabajo)) or (rol = 'cliente' and es_del_equipo(p_comercio)))
$$;
do $$
declare f text;
begin
  foreach f in array array['es_del_equipo(uuid)','enviar_mensaje_trabajo(uuid, uuid, text)','leer_chat_trabajo(uuid, uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_trabajo') then alter publication supabase_realtime add table public.mensajes_trabajo; end if;
end $$;
