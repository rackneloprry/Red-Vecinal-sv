-- Deshace la 048: quita las preguntas, su chat y las llamadas dentro de la app.
drop trigger if exists pregunta_a_solicitud on public.solicitudes_dias;
drop function if exists public.pregunta_a_solicitud() cascade;
drop function if exists public.terminar_llamada(uuid), public.contestar_llamada(uuid, text), public.llamada_entrante(), public.iniciar_llamada(text, uuid, uuid, text),
  public.leer_chat_consulta(uuid), public.preguntar(uuid, text), public.enviar_mensaje_consulta(uuid, text, text, int), public.consulta_con(uuid);
create or replace function public.puede_audio_chat(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_ruta ~ '^dias/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then rol_en_dias(split_part(p_ruta, '/', 2)::uuid) is not null
    when p_ruta ~ '^trabajo/[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then es_mi_trabajo(split_part(p_ruta, '/', 2)::uuid) or es_del_equipo(split_part(p_ruta, '/', 3)::uuid)
    else false end
$$;
drop table if exists public.llamadas, public.mensajes_consulta, public.consultas cascade;
drop function if exists public.rol_en_consulta(uuid);
alter table public.comercios drop column if exists recibe_llamadas;
