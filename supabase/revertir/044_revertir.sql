-- Deshace la 044 sin borrar los mensajes: pasan a un esquema privado.
do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_dias') then alter publication supabase_realtime drop table public.mensajes_dias; end if;
end $$;
drop policy if exists mensajes_dias_leer on public.mensajes_dias;
drop function if exists public.enviar_mensaje_dias(uuid, text), public.leer_chat_dias(uuid), public.rol_en_dias(uuid);
create schema if not exists respaldo_044;
revoke all on schema respaldo_044 from public, anon, authenticated;
alter table public.mensajes_dias set schema respaldo_044;
