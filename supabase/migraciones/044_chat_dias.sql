-- =============================================================================
-- Migración 044 · Chat en la solicitud de días y notas de voz en los dos chats con oficios. Re-ejecutable.
--   · Lo leen solo el vecino que pidió y quienes atienden ese negocio (el coordinador no).
--   · Se cierra al cancelar, o 30 días después del último día aprobado.
--   · Chatear no muestra el teléfono ni la dirección.
-- =============================================================================
create table if not exists public.mensajes_dias (
  id           uuid primary key default gen_random_uuid(),
  solicitud_id uuid not null references public.solicitudes_dias(id) on delete cascade,
  autor_id     uuid not null references public.perfiles(id) on delete cascade,
  rol          text not null check (rol in ('cliente','comercio')),
  texto        text check (char_length(texto) between 1 and 500),
  audio_path   text,
  duracion_s   int,
  leido_at     timestamptz,
  created_at   timestamptz not null default now(),
  constraint mensaje_dias_algo check (num_nonnulls(texto, audio_path) = 1)
);
-- Los trabajos publicados (040) también aceptan nota de voz
alter table public.mensajes_trabajo add column if not exists audio_path text;
alter table public.mensajes_trabajo add column if not exists duracion_s int;
alter table public.mensajes_trabajo alter column texto drop not null;
alter table public.mensajes_trabajo drop constraint if exists mensaje_trabajo_algo;
alter table public.mensajes_trabajo add constraint mensaje_trabajo_algo check (num_nonnulls(texto, audio_path) = 1);
create index if not exists mensajes_dias_idx on public.mensajes_dias (solicitud_id, created_at);
create index if not exists mensajes_dias_autor_idx on public.mensajes_dias (autor_id, created_at);

create or replace function public.rol_en_dias(p_solicitud uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when s.cliente_id = auth.uid() then 'cliente' when es_del_equipo(s.comercio_id) then 'comercio' end from solicitudes_dias s where s.id = p_solicitud
$$;
alter table public.mensajes_dias enable row level security;
revoke all on public.mensajes_dias from anon, authenticated;
grant select on public.mensajes_dias to authenticated;
drop policy if exists mensajes_dias_leer on public.mensajes_dias;
create policy mensajes_dias_leer on public.mensajes_dias for select to authenticated using (rol_en_dias(solicitud_id) is not null);

-- Notas de voz: dias/SOLICITUD/quien-hora.ext y trabajo/TRABAJO/NEGOCIO/quien-hora.ext. Las abren solo los dos lados del chat.
create or replace function public.puede_audio_chat(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_ruta ~ '^dias/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then rol_en_dias(split_part(p_ruta, '/', 2)::uuid) is not null
    when p_ruta ~ '^trabajo/[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then es_mi_trabajo(split_part(p_ruta, '/', 2)::uuid) or es_del_equipo(split_part(p_ruta, '/', 3)::uuid)
    else false end
$$;
drop policy if exists "audios_chat_subir" on storage.objects;
drop policy if exists "audios_chat_leer" on storage.objects;
create policy "audios_chat_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'audios' and public.puede_audio_chat(name) and regexp_replace(name, '^.*/', '') like auth.uid()::text || '-%');
create policy "audios_chat_leer" on storage.objects for select to authenticated using (bucket_id = 'audios' and public.puede_audio_chat(name));

create or replace function public.enviar_mensaje_dias(p_solicitud uuid, p_texto text default null, p_audio text default null, p_duracion int default null) returns public.mensajes_dias
language plpgsql security definer set search_path = public as $$
declare s solicitudes_dias; m mensajes_dias; v_rol text := rol_en_dias(p_solicitud); v_texto text := left(trim(coalesce(p_texto, '')), 500);
begin
  if v_rol is null then raise exception 'Este chat no es tuyo'; end if;
  if p_audio is not null then
    v_texto := null;
    if p_audio not like 'dias/' || p_solicitud || '/' || auth.uid() || '-%' then raise exception 'Audio no válido'; end if;
  elsif v_texto = '' then raise exception 'Escribí el mensaje'; end if;
  select * into s from solicitudes_dias where id = p_solicitud for update;
  if s.estado = 'cancelada' or greatest(s.hasta, s.prop_hasta) + 30 < hoy_sv() then raise exception 'Este chat ya se cerró'; end if;
  -- Antes de aprobar, máximo 5 mensajes seguidos sin respuesta
  if s.aprobada_at is null and (select count(*) from mensajes_dias x where x.solicitud_id = s.id and x.rol = v_rol
       and x.created_at > coalesce((select max(y.created_at) from mensajes_dias y where y.solicitud_id = s.id and y.rol <> v_rol), '-infinity')) >= 5 then raise exception 'Esperá a que te conteste'; end if;
  if (select count(*) from mensajes_dias where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then raise exception 'Vas muy rápido. Esperá un momento'; end if;
  insert into mensajes_dias(solicitud_id, autor_id, rol, texto, audio_path, duracion_s, created_at)
  values (s.id, auth.uid(), v_rol, v_texto, p_audio, case when p_audio is not null then least(greatest(coalesce(p_duracion, 1), 1), 60) end, clock_timestamp()) returning * into m;
  return m;
end $$;

create or replace function public.leer_chat_dias(p_solicitud uuid) returns void
language sql security definer set search_path = public as $$
  update mensajes_dias set leido_at = now() where solicitud_id = p_solicitud and leido_at is null and rol <> rol_en_dias(p_solicitud)
$$;
drop function if exists public.enviar_mensaje_trabajo(uuid, uuid, text);
create or replace function public.enviar_mensaje_trabajo(p_trabajo uuid, p_comercio uuid, p_texto text default null, p_audio text default null, p_duracion int default null) returns public.mensajes_trabajo
language plpgsql security definer set search_path = public as $$
declare t trabajos; r propuestas; m mensajes_trabajo; v_rol text; v_texto text := left(trim(coalesce(p_texto, '')), 500);
begin
  if p_audio is not null then
    v_texto := null;
    if p_audio not like 'trabajo/' || p_trabajo || '/' || p_comercio || '/' || auth.uid() || '-%' then raise exception 'Audio no válido'; end if;
  elsif v_texto = '' then raise exception 'Escribí el mensaje'; end if;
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
  insert into mensajes_trabajo(trabajo_id, comercio_id, autor_id, rol, texto, audio_path, duracion_s, created_at)
  values (p_trabajo, p_comercio, auth.uid(), v_rol, v_texto, p_audio, case when p_audio is not null then least(greatest(coalesce(p_duracion, 1), 1), 60) end, clock_timestamp()) returning * into m;
  return m;
end $$;

do $$
declare f text;
begin
  foreach f in array array['rol_en_dias(uuid)','puede_audio_chat(text)','enviar_mensaje_trabajo(uuid, uuid, text, text, int)','enviar_mensaje_dias(uuid, text, text, int)','leer_chat_dias(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_dias') then alter publication supabase_realtime add table public.mensajes_dias; end if;
end $$;
