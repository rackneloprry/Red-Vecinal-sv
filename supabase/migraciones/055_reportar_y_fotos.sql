-- =============================================================================
-- Migración 055 · Reportar contenido y fotos en el chat. Re-ejecutable.
--   · Cualquiera reporta una publicación, un negocio o un chat. Con 3 cuentas distintas la
--     publicación se oculta hasta que el coordinador decida (un negocio entero, nunca solo).
--   · Si se reporta un chat, el coordinador ve sus últimos 20 mensajes hasta que resuelve.
--   · Fotos en los chats de pedidos, días y trabajos: con cuenta, 10 por día, solo las ven los del chat
--     y se borran 30 días después de terminado el trato.
--   · Suspender una cuenta: no publica, no pide y no escribe.
-- =============================================================================
create table if not exists public.reportes_contenido (
  id            uuid primary key default gen_random_uuid(),
  tabla         text not null,
  ref           text not null,
  reportado_por uuid not null references public.perfiles(id) on delete cascade,
  motivo        text not null check (motivo in ('ilegal','sexual','estafa','acoso','otro')),
  detalle       text check (char_length(detalle) <= 300),
  con_cuenta    boolean not null,
  visto         boolean not null default false,
  created_at    timestamptz not null default now()
);
create unique index if not exists reportes_contenido_uno on public.reportes_contenido (tabla, ref, reportado_por) where not visto;
create index if not exists reportes_contenido_quien on public.reportes_contenido (reportado_por, created_at desc);
create table if not exists public.fotos_bloqueadas (
  de_id      uuid not null references public.perfiles(id) on delete cascade,
  para_id    uuid references public.perfiles(id) on delete cascade, -- null: no manda fotos a nadie
  created_at timestamptz not null default now()
);
create unique index if not exists fotos_bloqueadas_uno on public.fotos_bloqueadas (de_id, coalesce(para_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.reportes_contenido enable row level security;
alter table public.fotos_bloqueadas enable row level security;
revoke all on public.reportes_contenido, public.fotos_bloqueadas from anon, authenticated;

alter table public.contenido_por_revisar add column if not exists oculto boolean not null default false;
alter table public.contenido_por_revisar add column if not exists foto text;
alter table public.contenido_por_revisar add column if not exists mensajes jsonb;
alter table public.contenido_por_revisar drop constraint if exists contenido_por_revisar_autor_id_fkey;
alter table public.contenido_por_revisar add constraint contenido_por_revisar_autor_id_fkey foreign key (autor_id) references public.perfiles(id) on delete set null;
create index if not exists contenido_oculto_idx on public.contenido_por_revisar (tabla, ref) where oculto;

alter table public.comercios add column if not exists recibe_fotos boolean not null default true;
do $$ declare t text; begin
  foreach t in array array['mensajes_pedido','mensajes_dias','mensajes_trabajo'] loop
    execute format('alter table public.%I add column if not exists foto_path text', t);
    execute format('alter table public.%I add column if not exists foto_oculta boolean not null default false', t);
    execute format('create index if not exists %I on public.%I (foto_path) where foto_path is not null', t || '_foto_idx', t);
  end loop;
end $$;

-- Quiénes están en un chat. Primero el vecino, segundo el dueño del negocio (o quien vende en garaje)
create or replace function public.chat_personas(p_tabla text, p_ref text) returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare v_a uuid; v_c uuid; v_r uuid; v uuid[];
begin
  if p_ref !~ '^[0-9a-f-]{36}(:[0-9a-f-]{36})?$' then return '{}'; end if;
  case p_tabla
    when 'chat_pedido' then select cliente_id, comercio_id, repartidor_id into v_a, v_c, v_r from pedidos where id = p_ref::uuid;
    when 'chat_dias' then select cliente_id, comercio_id into v_a, v_c from solicitudes_dias where id = p_ref::uuid;
    when 'chat_consulta' then select cliente_id, comercio_id into v_a, v_c from consultas where id = p_ref::uuid;
    when 'chat_trabajo' then
      v_c := split_part(p_ref, ':', 2)::uuid;
      select cliente_id into v_a from trabajos where id = split_part(p_ref, ':', 1)::uuid;
      if not exists (select 1 from mensajes_trabajo where trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id = v_c)
         and not exists (select 1 from propuestas where trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id = v_c) then return '{}'; end if;
    when 'chat_garaje' then
      if not exists (select 1 from mensajes_garaje where articulo_id = split_part(p_ref, ':', 1)::uuid and comprador_id = split_part(p_ref, ':', 2)::uuid) then return '{}'; end if;
      select vendedor_id into v_r from venta_garaje where id = split_part(p_ref, ':', 1)::uuid;
      return array[split_part(p_ref, ':', 2)::uuid, v_r];
    else return '{}';
  end case;
  if v_c is null then return '{}'; end if;
  select array[v_a, (select owner_id from comercios where id = v_c), v_r] || coalesce(array_agg(user_id), '{}') into v from empleados_comercio where comercio_id = v_c and estado = 'activo';
  return v;
end $$;

-- Los últimos mensajes de un chat reportado (sin las fotos: solo la que se reportó)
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

create or replace function public.reportar_contenido(p_tabla text, p_ref text, p_motivo text, p_detalle text default null, p_mensaje uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_contra uuid; v_texto text; v_foto text; v_autor uuid; v_pers uuid[]; v_id uuid; v_n int; v_chat boolean := p_tabla like 'chat\_%'; v_estado text;
begin
  if v_uid is null then raise exception 'Necesitás una sesión para reportar'; end if;
  if p_motivo is null or p_motivo not in ('ilegal','sexual','estafa','acoso','otro') then raise exception 'Elegí un motivo'; end if;
  if p_motivo = 'otro' and char_length(trim(coalesce(p_detalle, ''))) < 5 then raise exception 'Contanos qué pasó'; end if;
  if p_ref is null or p_ref !~ '^[0-9a-f-]{36}(:[0-9a-f-]{36})?$' then raise exception 'No se encontró'; end if;
  if (select count(*) from reportes_contenido where reportado_por = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'Hiciste muchos reportes hoy. Probá mañana.'; end if;
  if v_chat then
    v_pers := chat_personas(p_tabla, p_ref);
    if not coalesce(v_uid = any (v_pers), false) then raise exception 'Este chat no es tuyo'; end if;
    if p_mensaje is not null then
      case p_tabla
        when 'chat_pedido' then update mensajes_pedido set foto_oculta = true where id = p_mensaje and pedido_id = p_ref::uuid and foto_path is not null and autor_id <> v_uid returning autor_id, foto_path into v_autor, v_foto;
        when 'chat_dias' then update mensajes_dias set foto_oculta = true where id = p_mensaje and solicitud_id = p_ref::uuid and foto_path is not null and autor_id <> v_uid returning autor_id, foto_path into v_autor, v_foto;
        when 'chat_trabajo' then update mensajes_trabajo set foto_oculta = true where id = p_mensaje and trabajo_id = split_part(p_ref, ':', 1)::uuid and comercio_id = split_part(p_ref, ':', 2)::uuid and foto_path is not null and autor_id <> v_uid returning autor_id, foto_path into v_autor, v_foto;
        else null;
      end case;
      if v_foto is null then raise exception 'No se encontró la foto'; end if;
      insert into fotos_bloqueadas (de_id, para_id) values (v_autor, v_uid) on conflict do nothing;
    end if;
    v_contra := coalesce(v_autor, case when v_uid = v_pers[1] then v_pers[2] else v_pers[1] end);
  else
    case p_tabla
      when 'productos_servicios' then select c.owner_id, concat_ws(E'\n', p.nombre, p.descripcion, '(' || c.nombre || ')') into v_contra, v_texto from productos_servicios p join comercios c on c.id = p.comercio_id where p.id = p_ref::uuid and p.activo;
      when 'comercios' then select owner_id, concat_ws(E'\n', nombre, descripcion, lo_especial) into v_contra, v_texto from comercios where id = p_ref::uuid and estado_aprobacion = 'activo';
      when 'venta_garaje' then select vendedor_id, concat_ws(E'\n', titulo, descripcion) into v_contra, v_texto from venta_garaje where id = p_ref::uuid and estado = 'activo';
      when 'trabajos' then select cliente_id, descripcion into v_contra, v_texto from trabajos where id = p_ref::uuid and estado = 'abierto';
      when 'rutas_ambulantes' then select owner_id, concat_ws(E'\n', nombre, oficio, descripcion) into v_contra, v_texto from rutas_ambulantes where id = p_ref::uuid and estado_aprobacion = 'activo';
      else raise exception 'Eso no se puede reportar aquí';
    end case;
    if v_texto is null then raise exception 'Esto ya no está publicado'; end if;
    if exists (select 1 from reportes_contenido where tabla = p_tabla and ref = p_ref and reportado_por = v_uid and created_at > now() - interval '30 days') then raise exception 'Ya lo reportaste. El equipo lo está viendo.'; end if;
  end if;
  if v_contra = v_uid then raise exception 'Esto es tuyo'; end if;

  insert into reportes_contenido (tabla, ref, reportado_por, motivo, detalle, con_cuenta) values (p_tabla, p_ref, v_uid, p_motivo, nullif(left(trim(coalesce(p_detalle, '')), 300), ''), es_cuenta_real())
  on conflict (tabla, ref, reportado_por) where not visto do update set motivo = excluded.motivo, detalle = coalesce(excluded.detalle, reportes_contenido.detalle);
  insert into contenido_por_revisar as r (tabla, ref, autor_id, texto, foto, mensajes)
  values (p_tabla, p_ref, v_contra, left(v_texto, 600), v_foto, case when v_chat then chat_copia(p_tabla, p_ref) end)
  on conflict (tabla, ref) do update set foto = coalesce(excluded.foto, r.foto), mensajes = excluded.mensajes, autor_id = coalesce(excluded.autor_id, r.autor_id), created_at = now() where r.estado = 'pendiente'
  returning id, estado into v_id, v_estado;
  if v_id is null then return null; end if; -- ya se había quitado

  if not v_chat and p_tabla not in ('comercios','rutas_ambulantes') then
    select count(*) into v_n from reportes_contenido where tabla = p_tabla and ref = p_ref and con_cuenta and not visto;
    if v_n >= 3 and not (select oculto from contenido_por_revisar where id = v_id) then
      if p_tabla = 'productos_servicios' then update productos_servicios set activo = false where id = p_ref::uuid;
      elsif p_tabla = 'venta_garaje' then update venta_garaje set estado = 'pausado' where id = p_ref::uuid; end if;
      update contenido_por_revisar set oculto = true where id = v_id;
    end if;
  end if;
  return v_id;
end $$;

-- Un trabajo oculto por reportes solo lo ven su dueño y el coordinador
create or replace function public.contenido_oculto(p_tabla text, p_ref text) returns boolean
language sql stable security definer set search_path = public as $$ select exists (select 1 from contenido_por_revisar where tabla = p_tabla and ref = p_ref and oculto) $$;
drop policy if exists trabajos_no_ocultos on public.trabajos;
create policy trabajos_no_ocultos on public.trabajos as restrictive for select to authenticated using (cliente_id = (select auth.uid()) or (select public.es_admin()) or not public.contenido_oculto('trabajos', id::text));

-- Igual que en la 054, y además: cuentas suspendidas y lo que está oculto mientras se revisa
create or replace function public.revisar_texto() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_n jsonb := to_jsonb(new); v_o jsonb; v_t text; v_a text; v public.palabras_vigiladas; v_cambia boolean := false;
begin
  if auth.uid() is null or es_admin() then return new; end if;
  select string_agg(coalesce(v_n ->> c, ''), E'\n') into v_t from unnest(tg_argv[1:]) c;
  if tg_op = 'UPDATE' then
    v_o := to_jsonb(old);
    v_cambia := tg_argv[0] = 'publico' and ((v_n ->> 'activo') = 'true' and (v_o ->> 'activo') = 'false' or (v_n ->> 'estado') is distinct from (v_o ->> 'estado'));
    if v_cambia and exists (select 1 from contenido_por_revisar r where r.tabla = tg_table_name and r.ref = v_n ->> 'id' and r.estado = 'quitado') then
      raise exception 'El equipo de Red Vecinal quitó esta publicación. Si es un error, escribinos desde “Reportar un problema”.';
    end if;
    if v_cambia and exists (select 1 from contenido_por_revisar r where r.tabla = tg_table_name and r.ref = v_n ->> 'id' and r.oculto) then
      raise exception 'Varias personas reportaron esta publicación. No se ve hasta que el equipo la revise.';
    end if;
  end if;
  if (tg_op = 'INSERT' or v_cambia) and exists (select 1 from perfiles where id = auth.uid() and estado = 'pausado') then
    raise exception 'Tu cuenta está suspendida. Si es un error, escribinos desde “Reportar un problema”.';
  end if;
  if tg_op = 'UPDATE' then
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

-- ---------- Fotos en el chat ----------
create or replace function public.enviar_foto_chat(p_tabla text, p_ref text, p_ruta text, p_rol text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_pers uuid[]; v_com uuid; v_id uuid; v_txt constant text := '📷 Foto';
begin
  if not es_cuenta_real() then raise exception 'Para mandar fotos, entrá con tu cuenta de Google'; end if;
  if p_tabla is null or p_tabla not in ('chat_pedido','chat_dias','chat_trabajo') then raise exception 'En este chat no se mandan fotos'; end if;
  if p_ruta is null or p_ruta !~ ('^' || v_uid::text || '/chat/[A-Za-z0-9-]+\.(webp|jpg)$') or not exists (select 1 from storage.objects where bucket_id = 'solicitudes' and name = p_ruta) then raise exception 'Foto no válida'; end if;
  v_pers := chat_personas(p_tabla, p_ref);
  if not coalesce(v_uid = any (v_pers), false) then raise exception 'Este chat no es tuyo'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fotos' || v_uid::text, 0));
  if exists (select 1 from fotos_bloqueadas where de_id = v_uid and (para_id is null or para_id = any (v_pers))) then raise exception 'No podés mandar fotos en este chat'; end if;
  v_com := case p_tabla when 'chat_pedido' then (select comercio_id from pedidos where id = p_ref::uuid) when 'chat_dias' then (select comercio_id from solicitudes_dias where id = p_ref::uuid) else split_part(p_ref, ':', 2)::uuid end;
  if v_uid = v_pers[1] and not (select recibe_fotos from comercios where id = v_com) then raise exception 'Este negocio no recibe fotos'; end if;
  if (select count(*) from mensajes_pedido where autor_id = v_uid and foto_path is not null and created_at > now() - interval '1 day')
     + (select count(*) from mensajes_dias where autor_id = v_uid and foto_path is not null and created_at > now() - interval '1 day')
     + (select count(*) from mensajes_trabajo where autor_id = v_uid and foto_path is not null and created_at > now() - interval '1 day') >= 10 then raise exception 'Llegaste a las 10 fotos de hoy'; end if;
  -- El mensaje pasa por las reglas de siempre de cada chat
  case p_tabla
    when 'chat_pedido' then select (enviar_mensaje_pedido(p_ref::uuid, v_txt, null, null, p_rol)).id into v_id; update mensajes_pedido set foto_path = p_ruta where id = v_id;
    when 'chat_dias' then select (enviar_mensaje_dias(p_ref::uuid, v_txt)).id into v_id; update mensajes_dias set foto_path = p_ruta where id = v_id;
    else select (enviar_mensaje_trabajo(split_part(p_ref, ':', 1)::uuid, v_com, v_txt)).id into v_id; update mensajes_trabajo set foto_path = p_ruta where id = v_id;
  end case;
  return v_id;
end $$;

-- ¿Puedo ver esta foto de un chat? Los del chat, mientras no esté reportada; el coordinador, solo si la reportaron
create or replace function public.foto_chat_visible(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from mensajes_pedido m where m.foto_path = p_ruta and not m.foto_oculta and auth.uid() = any (chat_personas('chat_pedido', m.pedido_id::text)))
      or exists (select 1 from mensajes_dias m where m.foto_path = p_ruta and not m.foto_oculta and auth.uid() = any (chat_personas('chat_dias', m.solicitud_id::text)))
      or exists (select 1 from mensajes_trabajo m where m.foto_path = p_ruta and not m.foto_oculta and auth.uid() = any (chat_personas('chat_trabajo', m.trabajo_id::text || ':' || m.comercio_id::text)))
      or (es_admin() and exists (select 1 from contenido_por_revisar r where r.foto = p_ruta and r.estado = 'pendiente'))
$$;
create or replace function public.puede_ver_foto_solicitud(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_ruta, '/', 1) = auth.uid()::text
      or exists (select 1 from solicitudes_dias s where p_ruta = any (s.fotos) and s.cliente_id::text = split_part(p_ruta, '/', 1) and s.estado <> 'cancelada' and es_del_equipo(s.comercio_id))
      or (split_part(p_ruta, '/', 2) = 'chat' and foto_chat_visible(p_ruta))
$$;

-- Las fotos que ya vencieron, las reportadas que ya se resolvieron y las que se subieron y no se mandaron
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
create or replace function public.fotos_chat_borradas(p_rutas text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  update mensajes_pedido set foto_path = null, texto = '📷 La foto ya se borró' where foto_path = any (p_rutas);
  update mensajes_dias set foto_path = null, texto = '📷 La foto ya se borró' where foto_path = any (p_rutas);
  update mensajes_trabajo set foto_path = null, texto = '📷 La foto ya se borró' where foto_path = any (p_rutas);
end $$;

-- ---------- Coordinador ----------
drop function if exists public.admin_contenido();
create or replace function public.admin_contenido()
returns table (id uuid, tabla text, ref text, palabra text, texto text, created_at timestamptz, autor text, autor_id uuid, oculto boolean, foto text, mensajes jsonb, reportes jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  return query select r.id, r.tabla, r.ref, r.palabra, r.texto, r.created_at, coalesce(p.nombre, 'Sin nombre'), r.autor_id, r.oculto, r.foto, r.mensajes,
      (select jsonb_agg(jsonb_build_object('motivo', c.motivo, 'detalle', c.detalle, 'con_cuenta', c.con_cuenta) order by c.created_at) from reportes_contenido c where c.tabla = r.tabla and c.ref = r.ref and not c.visto)
    from contenido_por_revisar r left join perfiles p on p.id = r.autor_id where r.estado = 'pendiente' order by r.oculto desc, r.created_at desc limit 200;
end $$;

create or replace function public.admin_resolver_contenido(p_id uuid, p_queda boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v public.contenido_por_revisar;
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_queda is null then raise exception 'Elegí si se queda o se quita'; end if;
  select * into v from contenido_por_revisar where contenido_por_revisar.id = p_id and estado = 'pendiente' for update;
  if not found then raise exception 'Esto ya se resolvió'; end if;
  if not p_queda and v.tabla like 'chat\_%' then
    if v.foto is null then raise exception 'Un chat no se quita: elegí “Está bien” o suspendé la cuenta'; end if;
    insert into fotos_bloqueadas (de_id, para_id) values (v.autor_id, null) on conflict do nothing; -- ya no manda fotos a nadie
  end if;
  update reportes_contenido c set visto = true where c.tabla = v.tabla and c.ref = v.ref and not c.visto;
  if p_queda or v.tabla = 'foto' or v.tabla like 'chat\_%' then
    delete from contenido_por_revisar c where c.id = p_id;
    if p_queda and v.oculto then
      if v.tabla = 'productos_servicios' then update productos_servicios p set activo = true where p.id = v.ref::uuid;
      elsif v.tabla = 'venta_garaje' then update venta_garaje g set estado = 'activo' where g.id = v.ref::uuid and g.estado = 'pausado'; end if;
    end if;
    return;
  end if;
  update contenido_por_revisar c set estado = 'quitado', oculto = false where c.id = p_id;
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

-- Suspender: la cuenta no publica, no pide y no escribe; lo suyo deja de verse. Se reactiva en Personas.
create or replace function public.admin_suspender(p_perfil uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_perfil = auth.uid() or exists (select 1 from perfiles where id = p_perfil and rol = 'admin') then raise exception 'A un coordinador no se le suspende aquí'; end if;
  update perfiles set estado = 'pausado' where id = p_perfil;
  if not found then raise exception 'Esa cuenta ya no existe'; end if;
  update comercios set estado_aprobacion = 'pausado' where owner_id = p_perfil and estado_aprobacion = 'activo';
  update venta_garaje set estado = 'pausado' where vendedor_id = p_perfil and estado = 'activo';
  update trabajos set estado = 'cancelado' where cliente_id = p_perfil and estado = 'abierto';
  update rutas_ambulantes set estado_aprobacion = 'pausado' where owner_id = p_perfil and estado_aprobacion = 'activo';
  update proveedores set estado_aprobacion = 'pausado' where owner_id = p_perfil and estado_aprobacion = 'activo';
  update anuncios set estado = 'terminado' where estado = 'activo' and (comercio_id in (select id from comercios where owner_id = p_perfil) or ruta_id in (select id from rutas_ambulantes where owner_id = p_perfil));
  update reportes_contenido c set visto = true from contenido_por_revisar r where r.autor_id = p_perfil and r.estado = 'pendiente' and c.tabla = r.tabla and c.ref = r.ref;
  delete from contenido_por_revisar where autor_id = p_perfil and estado = 'pendiente' and (tabla = 'foto' or tabla like 'chat\_%');
  update contenido_por_revisar set estado = 'quitado', oculto = false where autor_id = p_perfil and estado = 'pendiente';
end $$;

revoke execute on function public.chat_personas(text, text), public.chat_copia(text, text), public.fotos_chat_por_borrar(), public.fotos_chat_borradas(text[]), public.revisar_texto() from public, anon, authenticated;
revoke execute on function public.reportar_contenido(text, text, text, text, uuid), public.enviar_foto_chat(text, text, text, text), public.foto_chat_visible(text), public.contenido_oculto(text, text),
  public.admin_contenido(), public.admin_resolver_contenido(uuid, boolean), public.admin_suspender(uuid) from public, anon;
grant execute on function public.reportar_contenido(text, text, text, text, uuid), public.enviar_foto_chat(text, text, text, text), public.foto_chat_visible(text), public.contenido_oculto(text, text),
  public.admin_contenido(), public.admin_resolver_contenido(uuid, boolean), public.admin_suspender(uuid) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.fotos_chat_por_borrar(), public.fotos_chat_borradas(text[]) to service_role;
end if; end $$;
