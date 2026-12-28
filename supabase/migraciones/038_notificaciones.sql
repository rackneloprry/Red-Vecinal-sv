-- =============================================================================
-- Migración 038 · Bandeja de notificaciones. Re-ejecutable.
--   · Guarda cada aviso que manda la función "avisar", tenga o no la persona avisos en el teléfono.
--   · negocio_id: el negocio de quien RECIBE el aviso (null = le llega como vecino).
--   · Una fila por asunto (pedido, chat, turno): lo nuevo reemplaza a lo anterior y vuelve a "sin leer".
--   · Solo las lee su dueño. Se borran a los 30 días.
-- =============================================================================
create table if not exists public.notificaciones (
  id             uuid primary key default gen_random_uuid(),
  perfil_id      uuid not null references public.perfiles(id) on delete cascade,
  negocio_id     uuid,
  negocio_nombre text,
  titulo         text not null,
  cuerpo         text not null default '',
  url            text not null default '/',
  etiqueta       text not null,
  leida_at       timestamptz,
  created_at     timestamptz not null default now(),
  constraint notificacion_por_asunto unique (perfil_id, etiqueta)
);
create index if not exists notificaciones_mias_idx on public.notificaciones (perfil_id, created_at desc);
create index if not exists notificaciones_fecha_idx on public.notificaciones (created_at);
alter table public.notificaciones enable row level security;
revoke all on public.notificaciones from anon, authenticated;
grant select on public.notificaciones to authenticated;
drop policy if exists notificaciones_mias on public.notificaciones;
create policy notificaciones_mias on public.notificaciones for select to authenticated using (perfil_id = (select auth.uid()));

-- La llama solo el servidor (función "avisar")
create or replace function public.guardar_notificacion(p_perfiles uuid[], p_aviso jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from notificaciones where created_at < now() - interval '30 days';
  insert into notificaciones (perfil_id, negocio_id, negocio_nombre, titulo, cuerpo, url, etiqueta)
  select p.id, nullif(p_aviso->>'negocio_id', '')::uuid, p_aviso->>'negocio_nombre', left(p_aviso->>'titulo', 120), left(coalesce(p_aviso->>'cuerpo', ''), 300), coalesce(p_aviso->>'url', '/'), p_aviso->>'etiqueta'
    from perfiles p where p.id = any (p_perfiles)
  on conflict (perfil_id, etiqueta) do update set negocio_id = excluded.negocio_id, negocio_nombre = excluded.negocio_nombre, titulo = excluded.titulo,
    cuerpo = excluded.cuerpo, url = excluded.url, leida_at = null, created_at = now();
end $$;
revoke execute on function public.guardar_notificacion(uuid[], jsonb) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.guardar_notificacion(uuid[], jsonb) to service_role; end if; end $$;

-- Marcar leídas: una (p_etiqueta), las de un negocio (p_negocio) o todas (sin nada)
create or replace function public.leer_notificaciones(p_etiqueta text default null, p_negocio uuid default null) returns void
language sql security definer set search_path = public as $$
  update notificaciones set leida_at = now()
   where perfil_id = auth.uid() and leida_at is null and (p_etiqueta is null or etiqueta = p_etiqueta) and (p_negocio is null or negocio_id = p_negocio)
$$;
revoke execute on function public.leer_notificaciones(text, uuid) from public, anon;
grant execute on function public.leer_notificaciones(text, uuid) to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notificaciones') then
    alter publication supabase_realtime add table public.notificaciones;
  end if;
end $$;
