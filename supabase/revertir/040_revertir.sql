-- Deshace la 040 sin borrar: trabajos, contactos y propuestas pasan a un esquema privado.
do $$ declare t text; begin
  foreach t in array array['trabajos','propuestas','mensajes_trabajo'] loop
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then execute format('alter publication supabase_realtime drop table public.%I', t); end if;
  end loop;
end $$;
drop policy if exists trabajos_leer on public.trabajos;
drop policy if exists trabajos_contacto_leer on public.trabajos_contacto;
drop policy if exists propuestas_leer on public.propuestas;
drop policy if exists mensajes_trabajo_leer on public.mensajes_trabajo;
drop function if exists public.enviar_mensaje_trabajo(uuid, uuid, text), public.leer_chat_trabajo(uuid, uuid), public.es_del_equipo(uuid), public.publicar_trabajo(jsonb), public.proponer_trabajo(jsonb), public.responder_propuesta_trabajo(uuid, text), public.cerrar_trabajo(uuid), public.oficios_para_trabajo(uuid),
  public.puede_ver_trabajo(uuid), public.puede_ver_contacto_trabajo(uuid), public.es_mi_trabajo(uuid), public.hace_oficio(uuid, text), public.colonias_cerca(text, text);
create schema if not exists respaldo_040;
revoke all on schema respaldo_040 from public, anon, authenticated;
alter table public.mensajes_trabajo set schema respaldo_040;
alter table public.propuestas set schema respaldo_040;
alter table public.trabajos_contacto set schema respaldo_040;
alter table public.trabajos set schema respaldo_040;
