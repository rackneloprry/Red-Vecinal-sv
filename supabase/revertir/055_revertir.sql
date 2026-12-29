-- Deshace la 055: sin reportes ni fotos en el chat. Las fotos ya mandadas quedan en el mensaje como "📷 Foto".
drop policy if exists trabajos_no_ocultos on public.trabajos;
update public.productos_servicios set activo = true where id::text in (select ref from public.contenido_por_revisar where oculto and tabla = 'productos_servicios');
update public.venta_garaje set estado = 'activo' where estado = 'pausado' and id::text in (select ref from public.contenido_por_revisar where oculto and tabla = 'venta_garaje');
drop function if exists public.reportar_contenido(text, text, text, text, uuid);
drop function if exists public.enviar_foto_chat(text, text, text, text);
drop function if exists public.admin_suspender(uuid);
drop function if exists public.admin_contenido();
create or replace function public.admin_contenido()
returns table (id uuid, tabla text, ref text, palabra text, texto text, created_at timestamptz, autor text, autor_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  return query select r.id, r.tabla, r.ref, r.palabra, r.texto, r.created_at, coalesce(p.nombre, 'Sin nombre'), r.autor_id
    from contenido_por_revisar r left join perfiles p on p.id = r.autor_id where r.estado = 'pendiente' order by r.created_at desc limit 200;
end $$;
create or replace function public.admin_resolver_contenido(p_id uuid, p_queda boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v public.contenido_por_revisar;
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_queda is null then raise exception 'Elegí si se queda o se quita'; end if;
  select * into v from contenido_por_revisar where contenido_por_revisar.id = p_id and estado = 'pendiente' for update;
  if not found then raise exception 'Esto ya se resolvió'; end if;
  if p_queda or v.tabla = 'foto' then delete from contenido_por_revisar c where c.id = p_id; return; end if; -- la foto la borra la app del coordinador
  update contenido_por_revisar c set estado = 'quitado' where c.id = p_id;
  case v.tabla
    when 'productos_servicios' then update productos_servicios p set activo = false where p.id = v.ref::uuid;
    when 'venta_garaje' then update venta_garaje g set estado = 'pausado' where g.id = v.ref::uuid;
    when 'trabajos' then update trabajos t set estado = 'cancelado' where t.id = v.ref::uuid;
    when 'anuncios' then update anuncios a set estado = 'terminado' where a.id = v.ref::uuid;
    when 'comercios' then update comercios c set estado_aprobacion = 'pausado' where c.id = v.ref::uuid;
    when 'rutas_ambulantes' then update rutas_ambulantes u set estado_aprobacion = 'pausado' where u.id = v.ref::uuid;
    when 'proveedores' then update proveedores o set estado_aprobacion = 'pausado' where o.id = v.ref::uuid;
    when 'avisos' then delete from avisos s where s.id = v.ref::uuid;
    else null;
  end case;
end $$;
create or replace function public.revisar_texto() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_n jsonb := to_jsonb(new); v_o jsonb; v_t text; v_a text; v public.palabras_vigiladas;
begin
  if auth.uid() is null or es_admin() then return new; end if;
  select string_agg(coalesce(v_n ->> c, ''), E'\n') into v_t from unnest(tg_argv[1:]) c;
  if tg_op = 'UPDATE' then
    v_o := to_jsonb(old);
    -- Lo que el equipo quitó no se vuelve a poner
    if tg_argv[0] = 'publico' and ((v_n ->> 'activo') = 'true' and (v_o ->> 'activo') = 'false' or (v_n ->> 'estado') is distinct from (v_o ->> 'estado'))
       and exists (select 1 from contenido_por_revisar r where r.tabla = tg_table_name and r.ref = v_n ->> 'id' and r.estado = 'quitado') then
      raise exception 'El equipo de Red Vecinal quitó esta publicación. Si es un error, escribinos desde “Reportar un problema”.';
    end if;
    select string_agg(coalesce(v_o ->> c, ''), E'\n') into v_a from unnest(tg_argv[1:]) c;
    if v_a = v_t then return new; end if;
  end if;
  v := palabra_vigilada(v_t);
  if v.palabra is null then return new; end if;
  if v.accion = 'bloquea' then
    raise exception 'No se permite “%” en Red Vecinal. Mirá los productos y conductas prohibidos en las Condiciones.', v.palabra;
  end if;
  if tg_argv[0] = 'publico' then
    insert into contenido_por_revisar (tabla, ref, autor_id, palabra, texto) values (tg_table_name, v_n ->> 'id', auth.uid(), v.palabra, left(v_t, 600))
    on conflict (tabla, ref) do update set autor_id = excluded.autor_id, palabra = excluded.palabra, texto = excluded.texto, created_at = now()
      where contenido_por_revisar.estado = 'pendiente';
  end if;
  return new;
end $$;
create or replace function public.puede_ver_foto_solicitud(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_ruta, '/', 1) = auth.uid()::text
      or exists (select 1 from solicitudes_dias s where p_ruta = any (s.fotos) and s.cliente_id::text = split_part(p_ruta, '/', 1) and s.estado <> 'cancelada' and es_del_equipo(s.comercio_id))
$$;
drop function if exists public.foto_chat_visible(text);
drop function if exists public.fotos_chat_por_borrar();
drop function if exists public.fotos_chat_borradas(text[]);
drop function if exists public.chat_copia(text, text);
drop function if exists public.chat_personas(text, text);
drop function if exists public.contenido_oculto(text, text);
delete from public.contenido_por_revisar where tabla like 'chat\_%' or (palabra is null and tabla <> 'foto');
alter table public.contenido_por_revisar drop column if exists oculto, drop column if exists foto, drop column if exists mensajes;
drop table if exists public.reportes_contenido;
drop table if exists public.fotos_bloqueadas;
alter table public.mensajes_pedido drop column if exists foto_path, drop column if exists foto_oculta;
alter table public.mensajes_dias drop column if exists foto_path, drop column if exists foto_oculta;
alter table public.mensajes_trabajo drop column if exists foto_path, drop column if exists foto_oculta;
alter table public.comercios drop column if exists recibe_fotos;
revoke execute on function public.admin_contenido() from public, anon;
grant execute on function public.admin_contenido() to authenticated;
