-- Deshace la 044 sin borrar: los mensajes de días pasan a un esquema privado y las notas de voz de trabajos quedan como texto.
-- Después, correr otra vez migraciones/040_trabajos.sql para que vuelva su función de mensajes.
do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_dias') then alter publication supabase_realtime drop table public.mensajes_dias; end if;
end $$;
drop policy if exists "audios_chat_subir" on storage.objects;
drop policy if exists "audios_chat_leer" on storage.objects;
drop policy if exists mensajes_dias_leer on public.mensajes_dias;
drop function if exists public.enviar_mensaje_trabajo(uuid, uuid, text, text, int), public.enviar_mensaje_dias(uuid, text, text, int), public.leer_chat_dias(uuid), public.puede_audio_chat(text), public.rol_en_dias(uuid);
alter table public.mensajes_trabajo drop constraint if exists mensaje_trabajo_algo;
update public.mensajes_trabajo set texto = '(nota de voz)' where texto is null;
alter table public.mensajes_trabajo alter column texto set not null, drop column if exists audio_path, drop column if exists duracion_s;
create schema if not exists respaldo_044;
revoke all on schema respaldo_044 from public, anon, authenticated;
alter table public.mensajes_dias set schema respaldo_044;
