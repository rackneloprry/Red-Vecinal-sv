-- Deshace la 057: no se editan ni se borran mensajes. Lo ya borrado sigue borrado.
drop trigger if exists foto_borrada_en_reporte on public.contenido_por_revisar;
drop function if exists public.foto_borrada_en_reporte();
drop function if exists public.cambiar_mensaje(text, uuid, text);
drop function if exists public.audios_borrados_por_vencer();
drop function if exists public.mensajes_borrados_vencer();
create or replace function public.chat_copia(p_tabla text, p_ref text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  select jsonb_agg(jsonb_build_object('rol', x.rol, 'texto', x.texto) order by x.created_at) into v from (
    select * from (
      select rol, coalesce(texto, '🎤 Nota de voz') texto, created_at from mensajes_pedido where p_tabla = 'chat_pedido' and pedido_id = split_part(p_ref, ':', 1)::uuid
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_dias where p_tabla = 'chat_dias' and solicitud_id = split_part(p_ref, ':', 1)::uuid
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_consulta where p_tabla = 'chat_consulta' and consulta_id = split_part(p_ref, ':', 1)::uuid
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_trabajo where p_tabla = 'chat_trabajo' and trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id::text = split_part(p_ref, ':', 2)
      union all select case when remitente_id = comprador_id then 'cliente' else 'vendedor' end, texto, created_at from mensajes_garaje where p_tabla = 'chat_garaje' and articulo_id = split_part(p_ref, ':', 1)::uuid and comprador_id::text = split_part(p_ref, ':', 2)
    ) y order by created_at desc limit 20) x;
  return v;
end $$;
create or replace function public.fotos_chat_por_borrar() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(f), '{}') from (
    select m.foto_path f from mensajes_pedido m join pedidos p on p.id = m.pedido_id where m.foto_path is not null and (m.foto_oculta or (p.estado in ('entregado','cancelado') and coalesce(p.entregado_at, p.cancelado_at, p.created_at) < now() - interval '30 days') or m.created_at < now() - interval '180 days')
    union select m.foto_path from mensajes_dias m join solicitudes_dias s on s.id = m.solicitud_id where m.foto_path is not null and (m.foto_oculta or greatest(s.hasta, s.prop_hasta) + 30 < hoy_sv() or (s.estado = 'cancelada' and s.updated_at < now() - interval '30 days'))
    union select m.foto_path from mensajes_trabajo m join trabajos t on t.id = m.trabajo_id where m.foto_path is not null and (m.foto_oculta or (t.estado in ('terminado','cancelado') and t.updated_at < now() - interval '30 days') or (t.estado = 'abierto' and t.vence_at < now() - interval '30 days') or m.created_at < now() - interval '180 days')
    union select o.name from storage.objects o where o.bucket_id = 'solicitudes' and split_part(o.name, '/', 2) = 'chat' and o.created_at < now() - interval '2 days'
      and not exists (select 1 from mensajes_pedido where foto_path = o.name) and not exists (select 1 from mensajes_dias where foto_path = o.name) and not exists (select 1 from mensajes_trabajo where foto_path = o.name)
  ) x where not exists (select 1 from contenido_por_revisar r where r.foto = x.f and r.estado = 'pendiente')
$$;
drop table if exists public.mensajes_borrados;
do $$ declare t text; begin
  foreach t in array array['mensajes_pedido','mensajes_dias','mensajes_trabajo','mensajes_consulta','mensajes_garaje'] loop
    execute format('alter table public.%I drop column if exists editado_at, drop column if exists borrado_at', t);
  end loop;
end $$;
