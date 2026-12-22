-- =============================================================================
-- Migración 014 · "Reportar un problema" y número de WhatsApp de ayuda. Re-ejecutable.
--   · reportes: lo que la persona cuenta (tipo + mensaje), una captura opcional (bucket
--     privado "identidad", carpeta <uid>/reportes) y datos técnicos para encontrar la falla
--     (página, navegador, pantalla, memoria, últimos errores). Lo ve el coordinador.
--   · config_red.soporte_whatsapp: número al que la persona puede escribir para pedir ayuda.
-- =============================================================================

create table if not exists public.reportes (
  id          uuid primary key default gen_random_uuid(),
  perfil_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tipo        text not null check (tipo in ('se_cerro','camara','no_encuentro','pedido','otro')),
  mensaje     text check (mensaje is null or char_length(mensaje) <= 1000),
  captura     text check (captura is null or char_length(captura) <= 300),
  contexto    jsonb not null default '{}'::jsonb check (pg_column_size(contexto) <= 16000),
  estado      text not null default 'nuevo' check (estado in ('nuevo','visto','resuelto')),
  nota_admin  text check (nota_admin is null or char_length(nota_admin) <= 500),
  created_at  timestamptz not null default now()
);
create index if not exists reportes_estado_idx on public.reportes (estado, created_at desc);
alter table public.reportes enable row level security;
drop policy if exists reportes_crear on public.reportes;
drop policy if exists reportes_leer on public.reportes;
drop policy if exists reportes_admin on public.reportes;
create policy reportes_crear on public.reportes for insert to authenticated with check (perfil_id = (select auth.uid()) and estado = 'nuevo' and nota_admin is null);
create policy reportes_leer on public.reportes for select to authenticated using (perfil_id = (select auth.uid()) or public.es_admin());
create policy reportes_admin on public.reportes for update to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update on public.reportes to authenticated;

-- Máximo 10 reportes por día por persona (evita abusos)
create or replace function public.limite_reportes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from reportes where perfil_id = new.perfil_id and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Ya nos mandaste varios reportes hoy. Los estamos revisando.';
  end if;
  if new.captura is not null and new.captura not like new.perfil_id::text || '/reportes/%' then
    raise exception 'Captura no válida';
  end if;
  return new;
end $$;
drop trigger if exists reportes_limite on public.reportes;
create trigger reportes_limite before insert on public.reportes for each row execute function public.limite_reportes();
revoke execute on function public.limite_reportes() from public, anon, authenticated;

-- El coordinador también puede guardar el número de WhatsApp de ayuda
create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos', 'soporte_whatsapp') then raise exception 'Ajuste desconocido'; end if;
  if p_clave = 'soporte_whatsapp' and not (p_valor = 'null'::jsonb or (jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '^[0-9]{8,15}$')) then
    raise exception 'Escribí el número con código de país, solo números (ej. 50370000000)';
  end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;
