-- Deshace la 045: el número se vuelve a ver al aprobar. El registro de permisos pasa a un esquema privado.
do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'permisos_telefono') then alter publication supabase_realtime drop table public.permisos_telefono; end if;
end $$;
drop policy if exists permisos_telefono_leer on public.permisos_telefono;
drop function if exists public.pedir_telefono(text, uuid, uuid), public.autorizar_telefono(text, uuid, uuid, boolean), public.ver_telefono(text, uuid, uuid), public.cliente_de_chat(text, uuid, uuid);
grant select on public.solicitudes_dias_contacto, public.trabajos_contacto to authenticated;
create schema if not exists respaldo_045;
revoke all on schema respaldo_045 from public, anon, authenticated;
alter table public.permisos_telefono set schema respaldo_045;
