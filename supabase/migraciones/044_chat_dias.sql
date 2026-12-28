-- =============================================================================
-- Migración 044 · Chat en la solicitud de días. Re-ejecutable.
--   · Lo leen solo el vecino que pidió y quienes atienden ese negocio (el coordinador no).
--   · Se cierra al cancelar, o 30 días después del último día aprobado.
--   · Chatear no muestra el teléfono ni la dirección.
-- =============================================================================
create table if not exists public.mensajes_dias (
  id           uuid primary key default gen_random_uuid(),
  solicitud_id uuid not null references public.solicitudes_dias(id) on delete cascade,
  autor_id     uuid not null references public.perfiles(id) on delete cascade,
  rol          text not null check (rol in ('cliente','comercio')),
  texto        text not null check (char_length(texto) between 1 and 500),
  leido_at     timestamptz,
  created_at   timestamptz not null default now()
);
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

create or replace function public.enviar_mensaje_dias(p_solicitud uuid, p_texto text) returns public.mensajes_dias
language plpgsql security definer set search_path = public as $$
declare s solicitudes_dias; m mensajes_dias; v_rol text := rol_en_dias(p_solicitud); v_texto text := left(trim(coalesce(p_texto, '')), 500);
begin
  if v_rol is null then raise exception 'Este chat no es tuyo'; end if;
  if v_texto = '' then raise exception 'Escribí el mensaje'; end if;
  select * into s from solicitudes_dias where id = p_solicitud for update;
  if s.estado = 'cancelada' or greatest(s.hasta, s.prop_hasta) + 30 < hoy_sv() then raise exception 'Este chat ya se cerró'; end if;
  -- Antes de aprobar, máximo 5 mensajes seguidos sin respuesta
  if s.aprobada_at is null and (select count(*) from mensajes_dias x where x.solicitud_id = s.id and x.rol = v_rol
       and x.created_at > coalesce((select max(y.created_at) from mensajes_dias y where y.solicitud_id = s.id and y.rol <> v_rol), '-infinity')) >= 5 then raise exception 'Esperá a que te conteste'; end if;
  if (select count(*) from mensajes_dias where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then raise exception 'Vas muy rápido. Esperá un momento'; end if;
  insert into mensajes_dias(solicitud_id, autor_id, rol, texto, created_at) values (s.id, auth.uid(), v_rol, v_texto, clock_timestamp()) returning * into m;
  return m;
end $$;

create or replace function public.leer_chat_dias(p_solicitud uuid) returns void
language sql security definer set search_path = public as $$
  update mensajes_dias set leido_at = now() where solicitud_id = p_solicitud and leido_at is null and rol <> rol_en_dias(p_solicitud)
$$;
do $$
declare f text;
begin
  foreach f in array array['rol_en_dias(uuid)','enviar_mensaje_dias(uuid, text)','leer_chat_dias(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_dias') then alter publication supabase_realtime add table public.mensajes_dias; end if;
end $$;
