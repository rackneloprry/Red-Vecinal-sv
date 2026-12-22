-- =============================================================================
-- Migración 025 · Chat dentro del pedido y teléfonos ocultos. Re-ejecutable.
--   · mensajes_pedido: vecino, negocio (dueño y empleados) y repartidor del pedido se
--     escriben (texto o nota de voz) sin salir de la app. Abierto mientras el pedido está
--     activo y hasta 2 horas después de entregado o cancelado; luego queda para leer.
--     El coordinador puede leerlo si hay un reporte.
--   · Audios en el bucket privado "audios" (carpeta = id del pedido): solo los del pedido.
--   · El teléfono del vecino sale de la tabla pedidos (pasa a pedido_contactos): el
--     repartidor y el negocio ya no lo ven en la lista; "Llamar" lo pide a
--     telefono_en_pedido(), que solo responde mientras el pedido está activo.
-- =============================================================================

-- ---------- Teléfonos fuera de pedidos ----------
create table if not exists public.pedido_contactos (
  pedido_id uuid primary key references public.pedidos(id) on delete cascade deferrable initially deferred,
  telefono  text not null
);
alter table public.pedido_contactos enable row level security;
revoke all on public.pedido_contactos from anon, authenticated;

create or replace function public.guardar_contacto_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_tel text := nullif(trim(coalesce(new.cliente_telefono, '')), '');
begin
  if tg_op = 'UPDATE' and v_tel is null then return new; end if;
  -- Pedido que pasa a otra tienda: se usa el último teléfono del mismo vecino
  if v_tel is null and new.cliente_id is not null then
    select pc.telefono into v_tel from pedido_contactos pc join pedidos p on p.id = pc.pedido_id
     where p.cliente_id = new.cliente_id order by p.created_at desc limit 1;
  end if;
  if v_tel is not null then
    insert into pedido_contactos (pedido_id, telefono) values (new.id, left(v_tel, 30))
    on conflict (pedido_id) do update set telefono = excluded.telefono;
  end if;
  new.cliente_telefono := null;
  return new;
end $$;
drop trigger if exists pedidos_guardar_contacto on public.pedidos;
create trigger pedidos_guardar_contacto before insert or update of cliente_telefono on public.pedidos
for each row execute function public.guardar_contacto_pedido();
revoke execute on function public.guardar_contacto_pedido() from public, anon, authenticated;

-- Los pedidos que ya existían
insert into public.pedido_contactos (pedido_id, telefono)
select id, left(trim(cliente_telefono), 30) from public.pedidos where nullif(trim(coalesce(cliente_telefono, '')), '') is not null
on conflict (pedido_id) do nothing;
update public.pedidos set cliente_telefono = null where cliente_telefono is not null;

-- ¿Participa en el pedido? (vecino, negocio, repartidor asignado o coordinador)
create or replace function public.es_participante_pedido(p_pedido uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from pedidos p where p.id = p_pedido
                  and (p.cliente_id = auth.uid() or p.repartidor_id = auth.uid() or public.puede_atender(p.comercio_id)))
      or public.es_admin()
$$;
create or replace function public.es_participante_pedido_txt(p_pedido text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_pedido ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then public.es_participante_pedido(p_pedido::uuid) else false end
$$;

-- Teléfonos para "Llamar", solo con el pedido activo
create or replace function public.telefono_en_pedido(p_pedido uuid)
returns table (quien text, nombre text, telefono text)
language plpgsql stable security definer set search_path = public as $$
declare v_p public.pedidos; v_c public.comercios;
begin
  select * into v_p from pedidos where id = p_pedido;
  if not found or v_p.estado in ('entregado','cancelado') then return; end if;
  select * into v_c from comercios where id = v_p.comercio_id;
  -- Negocio y repartidor ven el del vecino
  if public.puede_atender(v_p.comercio_id) or (v_p.repartidor_id = auth.uid() and v_p.estado in ('listo','en_camino')) then
    return query select 'cliente'::text, coalesce(v_p.cliente_nombre, 'Vecino'), pc.telefono from pedido_contactos pc where pc.pedido_id = v_p.id;
  end if;
  -- El vecino ve el del negocio y, si ya va en camino, el del repartidor
  if v_p.cliente_id = auth.uid() then
    return query select 'comercio'::text, v_c.nombre, coalesce(nullif(v_c.telefono_contacto, ''), v_c.telefono) where coalesce(nullif(v_c.telefono_contacto, ''), v_c.telefono) is not null;
    if v_p.repartidor_id is not null and v_p.estado in ('listo','en_camino') then
      return query select 'repartidor'::text, coalesce(v_p.repartidor_nombre, 'Repartidor'), pr.telefono from perfiles pr where pr.id = v_p.repartidor_id and pr.telefono is not null;
    end if;
  end if;
  -- El negocio también puede llamar al repartidor
  if public.puede_atender(v_p.comercio_id) and v_p.repartidor_id is not null then
    return query select 'repartidor'::text, coalesce(v_p.repartidor_nombre, 'Repartidor'), pr.telefono from perfiles pr where pr.id = v_p.repartidor_id and pr.telefono is not null;
  end if;
end $$;

-- ---------- Chat ----------
create table if not exists public.mensajes_pedido (
  id          uuid primary key default gen_random_uuid(),
  pedido_id   uuid not null references public.pedidos(id) on delete cascade,
  autor_id    uuid not null references public.perfiles(id) on delete cascade,
  rol         text not null check (rol in ('cliente','comercio','repartidor','coordinador')),
  autor       text,
  texto       text check (texto is null or char_length(texto) between 1 and 500),
  audio_path  text check (audio_path is null or char_length(audio_path) <= 200),
  duracion_s  smallint check (duracion_s is null or duracion_s between 1 and 120),
  created_at  timestamptz not null default now(),
  constraint mensaje_con_algo check (texto is not null or audio_path is not null)
);
create index if not exists mensajes_pedido_idx on public.mensajes_pedido (pedido_id, created_at);
alter table public.mensajes_pedido enable row level security;
drop policy if exists mensajes_pedido_leer on public.mensajes_pedido;
create policy mensajes_pedido_leer on public.mensajes_pedido for select using (public.es_participante_pedido(pedido_id));
revoke insert, update, delete on public.mensajes_pedido from anon, authenticated;

create table if not exists public.lecturas_pedido (
  pedido_id    uuid not null references public.pedidos(id) on delete cascade,
  perfil_id    uuid not null references public.perfiles(id) on delete cascade,
  leido_hasta  timestamptz not null default now(),
  primary key (pedido_id, perfil_id)
);
alter table public.lecturas_pedido enable row level security;
drop policy if exists lecturas_pedido_leer on public.lecturas_pedido;
create policy lecturas_pedido_leer on public.lecturas_pedido for select using (perfil_id = auth.uid());
revoke insert, update, delete on public.lecturas_pedido from anon, authenticated;

create or replace function public.chat_pedido_abierto(p_pedido uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from pedidos p where p.id = p_pedido
                  and (p.estado not in ('entregado','cancelado')
                       or coalesce(p.entregado_at, p.cancelado_at, p.created_at) > now() - interval '2 hours'))
$$;

create or replace function public.enviar_mensaje_pedido(p_pedido uuid, p_texto text default null, p_audio text default null, p_duracion int default null)
returns public.mensajes_pedido language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_rol text; v_m public.mensajes_pedido; v_nombre text;
begin
  select * into v_p from pedidos where id = p_pedido;
  if not found then raise exception 'Pedido no encontrado'; end if;
  v_rol := case when v_p.cliente_id = auth.uid() then 'cliente'
                when public.puede_atender(v_p.comercio_id) then 'comercio'
                when v_p.repartidor_id = auth.uid() then 'repartidor'
                when public.es_admin() then 'coordinador' end;
  if v_rol is null then raise exception 'Este pedido no es tuyo'; end if;
  if not public.chat_pedido_abierto(p_pedido) then raise exception 'Este pedido ya terminó: el chat quedó cerrado'; end if;
  if nullif(trim(coalesce(p_texto, '')), '') is null and p_audio is null then raise exception 'Escribí un mensaje'; end if;
  if p_audio is not null and p_audio !~ ('^' || p_pedido::text || '/[A-Za-z0-9._-]+$') then raise exception 'Audio no válido'; end if;
  if (select count(*) from mensajes_pedido where autor_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Estás mandando muchos mensajes seguidos. Esperá un momento.';
  end if;
  v_nombre := case v_rol when 'comercio' then (select nombre from comercios where id = v_p.comercio_id)
                         when 'repartidor' then coalesce(v_p.repartidor_nombre, 'Repartidor')
                         when 'cliente' then coalesce(nullif(split_part(trim(coalesce(v_p.cliente_nombre, '')), ' ', 1), ''), 'Vecino')
                         else 'Red Vecinal' end;
  insert into mensajes_pedido (pedido_id, autor_id, rol, autor, texto, audio_path, duracion_s)
  values (p_pedido, auth.uid(), v_rol, v_nombre, nullif(left(trim(coalesce(p_texto, '')), 500), ''), p_audio, least(greatest(coalesce(p_duracion, 1), 1), 120))
  returning * into v_m;
  insert into lecturas_pedido (pedido_id, perfil_id, leido_hasta) values (p_pedido, auth.uid(), now())
  on conflict (pedido_id, perfil_id) do update set leido_hasta = now();
  return v_m;
end $$;

create or replace function public.marcar_chat_leido(p_pedido uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_participante_pedido(p_pedido) then return; end if;
  insert into lecturas_pedido (pedido_id, perfil_id, leido_hasta) values (p_pedido, auth.uid(), now())
  on conflict (pedido_id, perfil_id) do update set leido_hasta = now();
end $$;

-- Mensajes sin leer de mis pedidos de los últimos 2 días (para los globitos)
create or replace function public.chats_sin_leer()
returns table (pedido_id uuid, sin_leer int)
language sql stable security definer set search_path = public as $$
  select m.pedido_id, count(*)::int
    from mensajes_pedido m
    join pedidos p on p.id = m.pedido_id
    left join lecturas_pedido l on l.pedido_id = m.pedido_id and l.perfil_id = auth.uid()
   where m.autor_id <> auth.uid() and m.created_at > now() - interval '2 days'
     and (p.cliente_id = auth.uid() or p.repartidor_id = auth.uid() or public.puede_atender(p.comercio_id))
     and m.created_at > coalesce(l.leido_hasta, 'epoch'::timestamptz)
   group by m.pedido_id
$$;

revoke execute on function public.es_participante_pedido(uuid), public.es_participante_pedido_txt(text), public.telefono_en_pedido(uuid),
  public.chat_pedido_abierto(uuid), public.enviar_mensaje_pedido(uuid, text, text, int), public.marcar_chat_leido(uuid), public.chats_sin_leer() from public, anon;
grant execute on function public.es_participante_pedido(uuid), public.es_participante_pedido_txt(text), public.telefono_en_pedido(uuid),
  public.chat_pedido_abierto(uuid), public.enviar_mensaje_pedido(uuid, text, text, int), public.marcar_chat_leido(uuid), public.chats_sin_leer() to authenticated;

-- ---------- Notas de voz: bucket privado ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('audios', 'audios', false, 2097152, array['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/aac','audio/x-m4a'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/aac','audio/x-m4a'];
drop policy if exists "audios_subir" on storage.objects;
drop policy if exists "audios_leer" on storage.objects;
create policy "audios_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'audios' and public.es_participante_pedido_txt((storage.foldername(name))[1]));
create policy "audios_leer" on storage.objects for select to authenticated
  using (bucket_id = 'audios' and public.es_participante_pedido_txt((storage.foldername(name))[1]));

-- ---------- Realtime ----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'mensajes_pedido') then
    alter publication supabase_realtime add table public.mensajes_pedido;
  end if;
end $$;
