-- =============================================================================
-- Migración 026 · Avisos con la app cerrada (Web Push). Re-ejecutable.
--   · claves_push: las llaves VAPID del servidor. La función "avisar" las crea sola la
--     primera vez; la privada nunca sale de aquí (sin acceso para la app).
--   · suscripciones_push: el "buzón" de cada teléfono que activó los avisos.
--   · push_enviados: evita mandar el mismo aviso dos veces.
-- =============================================================================

create table if not exists public.claves_push (
  id          smallint primary key default 1 check (id = 1),
  publica     text not null,
  llaves_jwk  jsonb not null,
  created_at  timestamptz not null default now()
);
alter table public.claves_push enable row level security;
revoke all on public.claves_push from anon, authenticated;

create table if not exists public.suscripciones_push (
  endpoint    text primary key check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  perfil_id   uuid not null references public.perfiles(id) on delete cascade,
  p256dh      text not null check (char_length(p256dh) <= 200),
  auth        text not null check (char_length(auth) <= 100),
  created_at  timestamptz not null default now(),
  usada_at    timestamptz
);
create index if not exists suscripciones_push_perfil_idx on public.suscripciones_push (perfil_id);
alter table public.suscripciones_push enable row level security;
revoke all on public.suscripciones_push from anon, authenticated;

create table if not exists public.push_enviados (
  clave       text primary key,
  created_at  timestamptz not null default now()
);
alter table public.push_enviados enable row level security;
revoke all on public.push_enviados from anon, authenticated;

create or replace function public.clave_push_publica() returns text
language sql stable security definer set search_path = public as $$
  select publica from claves_push where id = 1
$$;

create or replace function public.guardar_suscripcion_push(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Iniciá sesión'; end if;
  -- Un teléfono = un buzón: si otra cuenta lo usaba, pasa a esta
  insert into suscripciones_push (endpoint, perfil_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set perfil_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth;
  -- Tope por persona (teléfonos viejos)
  delete from suscripciones_push where perfil_id = auth.uid() and endpoint not in
    (select endpoint from suscripciones_push where perfil_id = auth.uid() order by created_at desc limit 5);
end $$;

create or replace function public.borrar_suscripcion_push(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from suscripciones_push where endpoint = p_endpoint and perfil_id = auth.uid()
$$;

create or replace function public.tengo_avisos_push(p_endpoint text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from suscripciones_push where endpoint = p_endpoint and perfil_id = auth.uid())
$$;

revoke execute on function public.clave_push_publica(), public.guardar_suscripcion_push(text, text, text),
  public.borrar_suscripcion_push(text), public.tengo_avisos_push(text) from public, anon;
grant execute on function public.clave_push_publica(), public.guardar_suscripcion_push(text, text, text),
  public.borrar_suscripcion_push(text), public.tengo_avisos_push(text) to authenticated;
