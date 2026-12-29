-- =============================================================================
-- Migración 057 · Editar y borrar mensajes en todos los chats. Re-ejecutable.
--   · Cada quien borra los suyos (texto, nota de voz o foto): el otro ve "Mensaje borrado".
--   · El texto se edita durante 15 minutos y queda marcado como editado.
--   · Lo borrado o cambiado se guarda aparte 7 días, solo por si reportan el chat.
--   · Garaje: del mensaje del otro solo se puede marcar que se leyó.
-- =============================================================================
do $$ declare t text; begin
  foreach t in array array['mensajes_pedido','mensajes_dias','mensajes_trabajo','mensajes_consulta','mensajes_garaje'] loop
    execute format('alter table public.%I add column if not exists editado_at timestamptz, add column if not exists borrado_at timestamptz', t);
  end loop;
end $$;
revoke insert, update, delete on public.mensajes_garaje from anon;
revoke update, delete on public.mensajes_garaje from authenticated;
grant update (leido) on public.mensajes_garaje to authenticated;

create table if not exists public.mensajes_borrados (
  id         uuid primary key default gen_random_uuid(),
  tabla      text not null,
  ref        text not null,
  autor_id   uuid not null references public.perfiles(id) on delete cascade,
  rol        text,
  accion     text not null check (accion in ('borrado','editado')),
  texto      text,
  audio      text,
  foto       text,
  enviado_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists mensajes_borrados_ref_idx on public.mensajes_borrados (tabla, ref);
create index if not exists mensajes_borrados_autor_idx on public.mensajes_borrados (autor_id);
create index if not exists mensajes_borrados_fecha_idx on public.mensajes_borrados (created_at);
alter table public.mensajes_borrados enable row level security;
revoke all on public.mensajes_borrados from anon, authenticated;

-- p_texto null: borrar. Con texto: editar.
create or replace function public.cambiar_mensaje(p_tabla text, p_id uuid, p_texto text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_t text; v_quien text := 'autor_id'; m jsonb; v_ref text; v_nuevo text := left(trim(p_texto), 500); v_pers uuid[]; v_viejo text;
begin
  if auth.uid() is null then raise exception 'Necesitás una sesión'; end if;
  v_t := case p_tabla when 'chat_pedido' then 'mensajes_pedido' when 'chat_dias' then 'mensajes_dias' when 'chat_trabajo' then 'mensajes_trabajo' when 'chat_consulta' then 'mensajes_consulta' when 'chat_garaje' then 'mensajes_garaje' end;
  if v_t is null then raise exception 'Mensaje no encontrado'; end if;
  if v_t = 'mensajes_garaje' then v_quien := 'remitente_id'; end if;
  execute format('select to_jsonb(x) from public.%I x where id = $1 and %I = $2 for update', v_t, v_quien) into m using p_id, auth.uid();
  if m is null then raise exception 'Solo podés cambiar tus mensajes'; end if;
  if m ->> 'borrado_at' is not null then raise exception 'Este mensaje ya se borró'; end if;
  if coalesce((m ->> 'es_llamada')::boolean, false) then raise exception 'El registro de una llamada no se cambia'; end if;
  v_ref := case p_tabla when 'chat_pedido' then m ->> 'pedido_id' when 'chat_dias' then m ->> 'solicitud_id' when 'chat_consulta' then m ->> 'consulta_id'
    when 'chat_trabajo' then (m ->> 'trabajo_id') || ':' || (m ->> 'comercio_id') else (m ->> 'articulo_id') || ':' || (m ->> 'comprador_id') end;
  v_viejo := m ->> 'texto';
  if p_texto is not null then
    if v_nuevo = '' then raise exception 'Escribí el mensaje'; end if;
    if m ->> 'audio_path' is not null or m ->> 'foto_path' is not null then raise exception 'Solo se edita el texto. Podés borrarlo y mandar otro'; end if;
    if (m ->> 'created_at')::timestamptz < now() - interval '15 minutes' then raise exception 'Ya pasaron 15 minutos. Podés borrarlo y mandar otro'; end if;
    if v_nuevo = v_viejo then return; end if;
  end if;
  insert into mensajes_borrados (tabla, ref, autor_id, rol, accion, texto, audio, foto, enviado_at)
  values (p_tabla, v_ref, auth.uid(), coalesce(m ->> 'rol', case when m ->> 'remitente_id' = m ->> 'comprador_id' then 'cliente' else 'vendedor' end),
          case when p_texto is null then 'borrado' else 'editado' end, v_viejo, m ->> 'audio_path', m ->> 'foto_path', (m ->> 'created_at')::timestamptz);
  if p_texto is not null then
    execute format('update public.%I set texto = $2, editado_at = now() where id = $1', v_t) using p_id, v_nuevo;
  elsif v_t in ('mensajes_pedido','mensajes_dias','mensajes_trabajo') then
    execute format('update public.%I set texto = $2, audio_path = null, foto_path = null, borrado_at = now() where id = $1', v_t) using p_id, 'Mensaje borrado';
  elsif v_t = 'mensajes_consulta' then update mensajes_consulta set texto = 'Mensaje borrado', audio_path = null, borrado_at = now() where id = p_id;
  else update mensajes_garaje set texto = 'Mensaje borrado', borrado_at = now() where id = p_id; end if;
  -- Tampoco queda escrito en la bandeja de avisos del otro
  if v_viejo is not null then
    v_pers := chat_personas(p_tabla, v_ref);
    update notificaciones set cuerpo = case when p_texto is null then 'Mensaje borrado' else left(v_nuevo, 300) end
     where perfil_id = any (v_pers) and perfil_id <> auth.uid() and cuerpo = left(v_viejo, 300) and created_at >= (m ->> 'created_at')::timestamptz - interval '1 minute';
  end if;
end $$;

-- La copia para revisar un reporte incluye lo borrado o cambiado en los últimos 7 días
create or replace function public.chat_copia(p_tabla text, p_ref text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  select jsonb_agg(jsonb_build_object('rol', x.rol, 'texto', x.texto) order by x.created_at) into v from (
    select * from (
      select rol, coalesce(texto, '🎤 Nota de voz') texto, created_at from mensajes_pedido where p_tabla = 'chat_pedido' and pedido_id = split_part(p_ref, ':', 1)::uuid and borrado_at is null
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_dias where p_tabla = 'chat_dias' and solicitud_id = split_part(p_ref, ':', 1)::uuid and borrado_at is null
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_consulta where p_tabla = 'chat_consulta' and consulta_id = split_part(p_ref, ':', 1)::uuid and borrado_at is null
      union all select rol, coalesce(texto, '🎤 Nota de voz'), created_at from mensajes_trabajo where p_tabla = 'chat_trabajo' and trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id::text = split_part(p_ref, ':', 2) and borrado_at is null
      union all select case when remitente_id = comprador_id then 'cliente' else 'vendedor' end, texto, created_at from mensajes_garaje where p_tabla = 'chat_garaje' and articulo_id = split_part(p_ref, ':', 1)::uuid and comprador_id::text = split_part(p_ref, ':', 2) and borrado_at is null
      union all select rol, case accion when 'borrado' then '🗑️ Borrado: ' else '✏️ Antes de editar: ' end || coalesce(texto, '🎤 Nota de voz'), enviado_at from mensajes_borrados where tabla = p_tabla and ref = p_ref
    ) y order by created_at desc limit 20) x;
  return v;
end $$;

-- Al reportar un chat, si el otro borró una foto hace poco, esa foto también se puede revisar
create or replace function public.foto_borrada_en_reporte() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tabla like 'chat\_%' and new.foto is null and new.estado = 'pendiente' then
    select b.foto into new.foto from mensajes_borrados b where b.tabla = new.tabla and b.ref = new.ref and b.foto is not null and b.autor_id = new.autor_id order by b.created_at desc limit 1;
  end if;
  return new;
end $$;
drop trigger if exists foto_borrada_en_reporte on public.contenido_por_revisar;
create trigger foto_borrada_en_reporte before insert or update on public.contenido_por_revisar for each row execute function public.foto_borrada_en_reporte();

-- Igual que en la 055, y además espera 7 días por las que borró quien las mandó
create or replace function public.fotos_chat_por_borrar() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(f), '{}') from (
    select m.foto_path f from mensajes_pedido m join pedidos p on p.id = m.pedido_id where m.foto_path is not null and (m.foto_oculta or (p.estado in ('entregado','cancelado') and coalesce(p.entregado_at, p.cancelado_at, p.created_at) < now() - interval '30 days') or m.created_at < now() - interval '180 days')
    union select m.foto_path from mensajes_dias m join solicitudes_dias s on s.id = m.solicitud_id where m.foto_path is not null and (m.foto_oculta or greatest(s.hasta, s.prop_hasta) + 30 < hoy_sv() or (s.estado = 'cancelada' and s.updated_at < now() - interval '30 days'))
    union select m.foto_path from mensajes_trabajo m join trabajos t on t.id = m.trabajo_id where m.foto_path is not null and (m.foto_oculta or (t.estado in ('terminado','cancelado') and t.updated_at < now() - interval '30 days') or (t.estado = 'abierto' and t.vence_at < now() - interval '30 days') or m.created_at < now() - interval '180 days')
    union select o.name from storage.objects o where o.bucket_id = 'solicitudes' and split_part(o.name, '/', 2) = 'chat' and o.created_at < now() - interval '2 days'
      and not exists (select 1 from mensajes_pedido where foto_path = o.name) and not exists (select 1 from mensajes_dias where foto_path = o.name) and not exists (select 1 from mensajes_trabajo where foto_path = o.name)
  ) x where not exists (select 1 from contenido_por_revisar r where r.foto = x.f and r.estado = 'pendiente')
    and not exists (select 1 from mensajes_borrados b where b.foto = x.f and b.created_at > now() - interval '7 days')
$$;
create or replace function public.audios_borrados_por_vencer() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(audio), '{}') from mensajes_borrados where audio is not null and created_at < now() - interval '7 days'
$$;
create or replace function public.mensajes_borrados_vencer() returns void
language sql security definer set search_path = public as $$ delete from mensajes_borrados where created_at < now() - interval '7 days' $$;

revoke execute on function public.cambiar_mensaje(text, uuid, text) from public, anon;
grant execute on function public.cambiar_mensaje(text, uuid, text) to authenticated;
revoke execute on function public.foto_borrada_en_reporte(), public.audios_borrados_por_vencer(), public.mensajes_borrados_vencer(), public.fotos_chat_por_borrar(), public.chat_copia(text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.audios_borrados_por_vencer(), public.mensajes_borrados_vencer(), public.fotos_chat_por_borrar() to service_role;
end if; end $$;
