-- =============================================================================
-- Migración 048 · Contactar a un oficio: una pregunta, chat cuando responde y llamada dentro de la app. Re-ejecutable.
--   · El vecino hace UNA pregunta. El chat se abre para los dos cuando el oficio responde (o contesta una llamada).
--   · Las llamadas van de teléfono a teléfono por la app: no se graban y nadie ve el número del otro.
--   · Solo se guarda quién llamó, cuándo y si contestaron, 30 días.
-- =============================================================================
alter table public.comercios add column if not exists recibe_llamadas boolean not null default true;

create table if not exists public.consultas (
  id            uuid primary key default gen_random_uuid(),
  comercio_id   uuid not null references public.comercios(id) on delete cascade,
  cliente_id    uuid not null references public.perfiles(id) on delete cascade,
  alias         text not null default 'Vecino/a',
  respondida_at timestamptz,                         -- desde aquí el chat está abierto
  ultimo_at     timestamptz not null default now(),  -- 30 días sin mensajes y se cierra
  created_at    timestamptz not null default now(),
  constraint consulta_una unique (comercio_id, cliente_id)
);
create index if not exists consultas_cliente_idx on public.consultas (cliente_id);
create table if not exists public.mensajes_consulta (
  id          uuid primary key default gen_random_uuid(),
  consulta_id uuid not null references public.consultas(id) on delete cascade,
  autor_id    uuid not null references public.perfiles(id) on delete cascade,
  rol         text not null check (rol in ('cliente','comercio')),
  texto       text check (char_length(texto) between 1 and 500),
  audio_path  text,
  duracion_s  int,
  es_llamada  boolean not null default false,        -- "Llamada perdida": no cuenta como pregunta
  leido_at    timestamptz,
  created_at  timestamptz not null default now(),
  constraint mensaje_consulta_algo check (num_nonnulls(texto, audio_path) = 1)
);
create index if not exists mensajes_consulta_idx on public.mensajes_consulta (consulta_id, created_at);
create index if not exists mensajes_consulta_autor_idx on public.mensajes_consulta (autor_id, created_at);
create table if not exists public.llamadas (
  id             uuid primary key default gen_random_uuid(),
  tipo           text not null check (tipo in ('consulta','dias','trabajo')),
  ref_id         uuid not null,
  comercio_id    uuid not null references public.comercios(id) on delete cascade,
  cliente_id     uuid not null references public.perfiles(id) on delete cascade,
  de_rol         text not null check (de_rol in ('cliente','comercio')),
  de_id          uuid references public.perfiles(id) on delete set null,
  de_nombre      text not null,
  estado         text not null default 'sonando' check (estado in ('sonando','en_curso','terminada','rechazada','perdida')),
  oferta         text,                               -- datos técnicos para conectar los dos teléfonos: se borran al terminar
  respuesta      text,
  contestada_por uuid references public.perfiles(id) on delete set null,
  contestada_at  timestamptz,
  terminada_at   timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists llamadas_cliente_idx on public.llamadas (cliente_id, created_at desc);
create index if not exists llamadas_comercio_idx on public.llamadas (comercio_id, created_at desc);
create index if not exists llamadas_de_idx on public.llamadas (de_id, created_at desc);

create or replace function public.rol_en_consulta(p_consulta uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when c.cliente_id = auth.uid() then 'cliente' when es_del_equipo(c.comercio_id) then 'comercio' end from consultas c where c.id = p_consulta
$$;
alter table public.consultas enable row level security;
alter table public.mensajes_consulta enable row level security;
alter table public.llamadas enable row level security;
revoke all on public.consultas, public.mensajes_consulta, public.llamadas from anon, authenticated;
grant select on public.consultas, public.mensajes_consulta, public.llamadas to authenticated;
drop policy if exists consultas_leer on public.consultas;
create policy consultas_leer on public.consultas for select to authenticated using (cliente_id = (select auth.uid()) or es_del_equipo(comercio_id));
drop policy if exists mensajes_consulta_leer on public.mensajes_consulta;
create policy mensajes_consulta_leer on public.mensajes_consulta for select to authenticated using (rol_en_consulta(consulta_id) is not null);
drop policy if exists llamadas_leer on public.llamadas;
create policy llamadas_leer on public.llamadas for select to authenticated using (cliente_id = (select auth.uid()) or es_del_equipo(comercio_id));

-- Notas de voz también en consulta/CONSULTA/quien-hora.ext
create or replace function public.puede_audio_chat(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_ruta ~ '^dias/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then rol_en_dias(split_part(p_ruta, '/', 2)::uuid) is not null
    when p_ruta ~ '^consulta/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then rol_en_consulta(split_part(p_ruta, '/', 2)::uuid) is not null
    when p_ruta ~ '^trabajo/[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then es_mi_trabajo(split_part(p_ruta, '/', 2)::uuid) or es_del_equipo(split_part(p_ruta, '/', 3)::uuid)
    else false end
$$;

-- La consulta del vecino con ese oficio: la que ya tiene o una nueva (uso interno)
create or replace function public.consulta_con(p_comercio uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if not tiene_autorizacion(v_uid, 'datos') then raise exception 'Falta su autorización para tratar sus datos'; end if;
  if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo')
     or not exists (select 1 from comercio_subcategorias cs join subcategorias s on s.id = cs.subcategoria_id where cs.comercio_id = p_comercio and s.flujo = 'cotizacion_servicio') then raise exception 'Este negocio no recibe preguntas por aquí'; end if;
  if es_del_equipo(p_comercio) then raise exception 'Es tu negocio'; end if;
  select id into v_id from consultas where comercio_id = p_comercio and cliente_id = v_uid;
  if v_id is not null then return v_id; end if;
  if (select count(*) from consultas where cliente_id = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'Ya contactaste a varios hoy. Probá mañana'; end if;
  insert into consultas(comercio_id, cliente_id, alias)
  values (p_comercio, v_uid, left(split_part(coalesce((select nullif(trim(nombre), '') from perfiles where id = v_uid), 'Vecino/a'), ' ', 1), 30))
  on conflict (comercio_id, cliente_id) do update set comercio_id = excluded.comercio_id returning id into v_id;
  return v_id;
end $$;

create or replace function public.enviar_mensaje_consulta(p_consulta uuid, p_texto text default null, p_audio text default null, p_duracion int default null) returns public.mensajes_consulta
language plpgsql security definer set search_path = public as $$
declare c consultas; m mensajes_consulta; v_rol text := rol_en_consulta(p_consulta); v_texto text := left(trim(coalesce(p_texto, '')), 500); v_abierta boolean;
begin
  if v_rol is null then raise exception 'Este chat no es tuyo'; end if;
  if p_audio is not null then
    v_texto := null;
    if p_audio not like 'consulta/' || p_consulta || '/' || auth.uid() || '-%' then raise exception 'Audio no válido'; end if;
  elsif v_texto = '' then raise exception 'Escribí el mensaje'; end if;
  select * into c from consultas where id = p_consulta for update;
  if not exists (select 1 from comercios where id = c.comercio_id and estado_aprobacion = 'activo') then raise exception 'Este negocio no está activo'; end if;
  v_abierta := c.respondida_at is not null and c.ultimo_at > now() - interval '30 days';
  if v_rol = 'comercio' then
    if c.ultimo_at <= now() - interval '30 days' or not exists (select 1 from mensajes_consulta where consulta_id = c.id and rol = 'cliente') then raise exception 'Este chat ya se cerró'; end if;
  elsif not v_abierta then
    -- Una pregunta y a esperar. Si en 7 días no contestan, puede volver a preguntar
    if exists (select 1 from mensajes_consulta where consulta_id = c.id and rol = 'cliente' and not es_llamada and created_at > now() - interval '7 days') then raise exception 'Ya le preguntaste. Te avisamos cuando te responda'; end if;
    if p_audio is not null then raise exception 'Escribí tu pregunta'; end if;
    update consultas set respondida_at = null where id = c.id;
  end if;
  if (v_abierta or v_rol = 'comercio') and (select count(*) from mensajes_consulta x where x.consulta_id = c.id and x.rol = v_rol and not x.es_llamada
       and x.created_at > coalesce((select max(y.created_at) from mensajes_consulta y where y.consulta_id = c.id and y.rol <> v_rol), '-infinity')) >= 5 then raise exception 'Esperá a que te conteste'; end if;
  if (select count(*) from mensajes_consulta where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then raise exception 'Vas muy rápido. Esperá un momento'; end if;
  insert into mensajes_consulta(consulta_id, autor_id, rol, texto, audio_path, duracion_s, created_at)
  values (c.id, auth.uid(), v_rol, v_texto, p_audio, case when p_audio is not null then least(greatest(coalesce(p_duracion, 1), 1), 60) end, clock_timestamp()) returning * into m;
  update consultas set ultimo_at = clock_timestamp(), respondida_at = case when v_rol = 'comercio' then coalesce(respondida_at, clock_timestamp()) else respondida_at end where id = c.id;
  return m;
end $$;

create or replace function public.preguntar(p_comercio uuid, p_texto text) returns public.mensajes_consulta
language plpgsql security definer set search_path = public as $$
begin
  if char_length(trim(coalesce(p_texto, ''))) < 3 then raise exception 'Escribí tu pregunta'; end if;
  return enviar_mensaje_consulta(consulta_con(p_comercio), p_texto);
end $$;

create or replace function public.leer_chat_consulta(p_consulta uuid) returns void
language sql security definer set search_path = public as $$
  update mensajes_consulta set leido_at = now() where consulta_id = p_consulta and leido_at is null and rol <> rol_en_consulta(p_consulta)
$$;

-- Una sola conversación: si después de preguntar pide días, la pregunta y lo hablado pasan al chat de esa solicitud
create or replace function public.pregunta_a_solicitud() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from consultas where comercio_id = new.comercio_id and cliente_id = new.cliente_id for update;
  if v_id is null then return new; end if;
  insert into mensajes_dias(solicitud_id, autor_id, rol, texto, audio_path, duracion_s, leido_at, created_at)
    select new.id, autor_id, rol, texto, audio_path, duracion_s, leido_at, created_at from mensajes_consulta where consulta_id = v_id and created_at > now() - interval '30 days';
  delete from mensajes_consulta where consulta_id = v_id;
  update consultas set respondida_at = null where id = v_id;
  return new;
end $$;
revoke execute on function public.pregunta_a_solicitud() from public, anon, authenticated;
drop trigger if exists pregunta_a_solicitud on public.solicitudes_dias;
create trigger pregunta_a_solicitud after insert on public.solicitudes_dias for each row execute function public.pregunta_a_solicitud();

-- ---------- Llamadas ----------
create or replace function public.iniciar_llamada(p_tipo text, p_ref uuid, p_comercio uuid, p_oferta text) returns public.llamadas
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ref uuid := p_ref; v_rol text; v_cli uuid; k comercios; r llamadas; v_nombre text;
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if p_oferta is null or p_oferta not like 'v=0%' or char_length(p_oferta) > 30000 then raise exception 'No se pudo preparar la llamada'; end if;
  select * into k from comercios where id = p_comercio and estado_aprobacion = 'activo';
  if not found then raise exception 'Este negocio no está activo'; end if;
  if p_tipo = 'consulta' then
    if v_ref is null then v_ref := consulta_con(p_comercio); end if;
    v_rol := rol_en_consulta(v_ref);
    -- El oficio solo puede devolver la llamada a quien ya le preguntó o lo llamó
    select cliente_id, alias into v_cli, v_nombre from consultas c where c.id = v_ref and c.comercio_id = p_comercio
      and (v_rol = 'cliente' or (c.ultimo_at > now() - interval '30 days' and exists (select 1 from mensajes_consulta m where m.consulta_id = c.id and m.rol = 'cliente')));
  elsif p_tipo = 'dias' then
    v_rol := rol_en_dias(v_ref);
    select cliente_id, alias into v_cli, v_nombre from solicitudes_dias s where s.id = v_ref and s.comercio_id = p_comercio and s.estado <> 'cancelada' and greatest(s.hasta, s.prop_hasta) + 30 >= hoy_sv();
  elsif p_tipo = 'trabajo' then
    v_rol := case when es_mi_trabajo(v_ref) then 'cliente' when es_del_equipo(p_comercio) then 'comercio' end;
    v_cli := cliente_de_chat('trabajo', v_ref, p_comercio);
    -- El oficio llama solo si el vecino ya le escribió o aceptó su propuesta
    if v_rol = 'comercio' and not exists (select 1 from mensajes_trabajo where trabajo_id = v_ref and comercio_id = p_comercio and rol = 'cliente')
       and not exists (select 1 from propuestas where trabajo_id = v_ref and comercio_id = p_comercio and (estado = 'aceptada' or visita_ok)) then raise exception 'Podés llamarle cuando te conteste'; end if;
    select left(split_part(coalesce(nullif(trim(nombre), ''), 'Vecino/a'), ' ', 1), 30) into v_nombre from trabajos_contacto where trabajo_id = v_ref;
  end if;
  if v_rol is null or v_cli is null then raise exception 'Esta conversación ya se cerró'; end if;
  if v_rol = 'cliente' and not k.recibe_llamadas then raise exception 'Prefiere que le escriban. Mandale tu pregunta'; end if;
  perform pg_advisory_xact_lock(hashtext('llamada' || v_uid::text));
  if (select count(*) from llamadas where de_id = v_uid and comercio_id = p_comercio and cliente_id = v_cli and contestada_at is null and created_at > now() - interval '1 hour') >= 3 then raise exception 'No contesta. Mejor escribile'; end if;
  if (select count(*) from llamadas where de_id = v_uid and created_at > now() - interval '1 day') >= 30 then raise exception 'Ya hiciste muchas llamadas hoy'; end if;
  update llamadas set estado = 'perdida', terminada_at = now(), oferta = null where de_id = v_uid and estado = 'sonando';
  delete from llamadas where created_at < now() - interval '30 days';
  insert into llamadas(tipo, ref_id, comercio_id, cliente_id, de_rol, de_id, de_nombre, oferta)
  values (p_tipo, v_ref, p_comercio, v_cli, v_rol, v_uid, case when v_rol = 'comercio' then k.nombre else coalesce(v_nombre, 'Vecino/a') end, p_oferta) returning * into r;
  return r;
end $$;

-- La que me está sonando ahora (se deja de ofrecer al minuto)
create or replace function public.llamada_entrante() returns setof public.llamadas
language sql stable security definer set search_path = public as $$
  select l.* from llamadas l where l.estado = 'sonando' and l.created_at > now() - interval '60 seconds' and l.de_id is distinct from auth.uid()
    and case when l.de_rol = 'comercio' then l.cliente_id = auth.uid() else es_del_equipo(l.comercio_id) end
  order by l.created_at desc limit 1
$$;

create or replace function public.contestar_llamada(p_id uuid, p_respuesta text) returns public.llamadas
language plpgsql security definer set search_path = public as $$
declare r llamadas;
begin
  if p_respuesta is null or p_respuesta not like 'v=0%' or char_length(p_respuesta) > 30000 then raise exception 'No se pudo contestar'; end if;
  select * into r from llamadas where id = p_id for update;
  if not found or r.de_id = auth.uid() or not (case when r.de_rol = 'comercio' then r.cliente_id = auth.uid() else es_del_equipo(r.comercio_id) end) then raise exception 'Esta llamada no es tuya'; end if;
  if r.estado <> 'sonando' or r.created_at < now() - interval '75 seconds' then raise exception 'La llamada ya terminó'; end if;
  update llamadas set estado = 'en_curso', respuesta = p_respuesta, oferta = null, contestada_por = auth.uid(), contestada_at = now() where id = p_id returning * into r;
  -- Contestar también abre el chat
  if r.tipo = 'consulta' then update consultas set respondida_at = coalesce(respondida_at, now()), ultimo_at = now() where id = r.ref_id; end if;
  return r;
end $$;

create or replace function public.terminar_llamada(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r llamadas; v_llamo boolean;
begin
  select * into r from llamadas where id = p_id for update;
  if not found or not (r.cliente_id = auth.uid() or es_del_equipo(r.comercio_id)) then raise exception 'Esta llamada no es tuya'; end if;
  if r.estado not in ('sonando','en_curso') then return; end if;
  v_llamo := r.de_id = auth.uid();
  -- En curso solo la cortan los dos que hablan
  if r.estado = 'en_curso' and not v_llamo and r.contestada_por is distinct from auth.uid() then return; end if;
  update llamadas set estado = case when r.estado = 'en_curso' then 'terminada' when v_llamo then 'perdida' else 'rechazada' end, terminada_at = now(), oferta = null, respuesta = null where id = p_id;
  if r.estado = 'sonando' and r.tipo = 'consulta' then
    insert into mensajes_consulta(consulta_id, autor_id, rol, texto, es_llamada, created_at) values (r.ref_id, r.de_id, r.de_rol, '📞 Llamada perdida', true, clock_timestamp());
    update consultas set ultimo_at = now() where id = r.ref_id;
  end if;
end $$;

do $$
declare f text;
begin
  foreach f in array array['rol_en_consulta(uuid)','puede_audio_chat(text)','enviar_mensaje_consulta(uuid, text, text, int)','preguntar(uuid, text)','leer_chat_consulta(uuid)',
    'iniciar_llamada(text, uuid, uuid, text)','llamada_entrante()','contestar_llamada(uuid, text)','terminar_llamada(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke execute on function public.consulta_con(uuid) from public, anon, authenticated;
  foreach f in array array['consultas','mensajes_consulta','llamadas'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = f) then execute format('alter publication supabase_realtime add table public.%I', f); end if;
  end loop;
end $$;
