-- =============================================================================
-- Migración 052 · Apelar reseñas, y solo califica quien ya compró por la app. Re-ejecutable.
--   · El negocio apela una vez por reseña. Sigue contando hasta que el coordinador decide.
--   · El negocio no ve quién la escribió; la fecha va por semana, para que no se pueda deducir.
-- =============================================================================
create table if not exists public.apelaciones_resena (
  id           uuid primary key default gen_random_uuid(),
  resena_id    uuid not null unique references public.resenas(id) on delete cascade,
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  motivo       text not null check (motivo in ('falsa','ofensiva','competencia','otro_negocio','otro')),
  detalle      text check (char_length(detalle) between 1 and 300),
  estado       text not null default 'pendiente' check (estado in ('pendiente','se_queda','se_quita','corregida')),
  creada_por   uuid references public.perfiles(id) on delete set null,
  resuelta_por uuid references public.perfiles(id) on delete set null,
  resuelta_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists apelaciones_resena_comercio_idx on public.apelaciones_resena (comercio_id);
create index if not exists apelaciones_resena_creada_idx on public.apelaciones_resena (creada_por);
create index if not exists apelaciones_resena_resuelta_idx on public.apelaciones_resena (resuelta_por);
alter table public.apelaciones_resena enable row level security; -- sin políticas: solo por las funciones de abajo
revoke all on public.apelaciones_resena from anon, authenticated;

-- Cuántas veces ese negocio le entregó, atendió o terminó un trabajo a esa persona
create or replace function public.veces_atendido(p_comercio uuid, p_persona uuid) returns int
language sql stable security definer set search_path = public as $$
  select ((select count(*) from pedidos where comercio_id = p_comercio and cliente_id = p_persona and estado = 'entregado')
        + (select count(*) from citas where comercio_id = p_comercio and cliente_id = p_persona and estado = 'completada')
        + (select count(*) from solicitudes_dias where comercio_id = p_comercio and cliente_id = p_persona and estado = 'aprobada' and hasta < hoy_sv())
        + (select count(*) from trabajos t join propuestas x on x.trabajo_id = t.id and x.estado = 'aceptada' where x.comercio_id = p_comercio and t.cliente_id = p_persona and t.estado = 'terminado'))::int
$$;

-- Para el perfil del negocio: ¿puedo calificar?, ¿quitaron la mía?
create or replace function public.mi_resena_estado(p_comercio uuid) returns table (puede boolean, quitada boolean, corregida boolean)
language sql stable security definer set search_path = public as $$
  select veces_atendido(p_comercio, auth.uid()) > 0 or exists (select 1 from resenas where comercio_id = p_comercio and autor_id = auth.uid()),
         coalesce((select oculta from resenas where comercio_id = p_comercio and autor_id = auth.uid()), false),
         exists (select 1 from resenas r join apelaciones_resena a on a.resena_id = r.id where r.comercio_id = p_comercio and r.autor_id = auth.uid() and a.estado = 'corregida')
$$;

create or replace function public.escribir_resena(p_comercio uuid, p_estrellas int, p_texto text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_r public.resenas; v_texto text := nullif(left(trim(coalesce(p_texto, '')), 500), '');
begin
  if not public.config_bool('resenas_activas') then raise exception 'Las reseñas no están disponibles por ahora'; end if;
  if not public.es_cuenta_real() then raise exception 'Para dejar una reseña, entrá con tu cuenta de Google'; end if;
  if p_estrellas is null or p_estrellas not between 1 and 5 then raise exception 'Elegí de 1 a 5 estrellas'; end if;
  if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo') then raise exception 'Negocio no encontrado'; end if;
  if public.puede_atender(p_comercio) then raise exception 'No podés reseñar tu propio negocio'; end if;
  if (select count(*) from resenas where autor_id = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'Escribiste muchas reseñas hoy. Probá mañana.'; end if;
  select * into v_r from resenas where comercio_id = p_comercio and autor_id = v_uid for update;
  if v_r.id is null and veces_atendido(p_comercio, v_uid) = 0 then raise exception 'Podés calificarlo después de recibir un pedido, una cita o un trabajo por la app'; end if;
  insert into resenas (comercio_id, autor_id, estrellas, texto, verificada)
  values (p_comercio, v_uid, p_estrellas, v_texto, veces_atendido(p_comercio, v_uid) > 0)
  on conflict (comercio_id, autor_id) do update
    set estrellas = excluded.estrellas, texto = excluded.texto, verificada = excluded.verificada, updated_at = now();
  if v_r.id is not null and (v_r.estrellas <> p_estrellas or v_r.texto is distinct from v_texto) then
    -- Si se la habían quitado, el coordinador la revisa antes de que vuelva a contar
    update apelaciones_resena set estado = 'corregida', updated_at = now() where resena_id = v_r.id and estado = 'se_quita' and v_r.oculta;
    -- Si se había quedado y ahora dice otra cosa, el negocio la puede volver a apelar
    delete from apelaciones_resena where resena_id = v_r.id and estado = 'se_queda';
  end if;
  perform public.recalcular_valoracion(p_comercio);
end $$;

-- Lo que ve el negocio de cada calificación. El comentario, solo si el coordinador los habilitó.
create or replace function public.resenas_del_negocio(p_comercio uuid)
returns table (id uuid, estrellas smallint, semana date, compro boolean, texto text, hay_texto boolean, respuesta text, puede_responder boolean, apelacion text, quitada boolean)
language plpgsql stable security definer set search_path = public as $$
declare v_ver boolean := public.comentarios_visibles(p_comercio);
begin
  if not (puede_atender(p_comercio) or es_admin()) then raise exception 'Solo el negocio ve sus reseñas'; end if;
  return query select r.id, r.estrellas, date_trunc('week', r.updated_at at time zone 'America/El_Salvador')::date, r.verificada,
         case when v_ver then r.texto end, r.texto is not null, case when v_ver then r.respuesta end, v_ver, a.estado, r.oculta
    from resenas r left join apelaciones_resena a on a.resena_id = r.id
   where r.comercio_id = p_comercio and (not r.oculta or a.id is not null)
   order by date_trunc('week', r.updated_at) desc, r.id limit 100;
end $$;

create or replace function public.apelar_resena(p_resena uuid, p_motivo text, p_detalle text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_r public.resenas; v_id uuid;
begin
  select * into v_r from resenas where id = p_resena for update;
  if not found or not es_dueno_comercio(v_r.comercio_id) then raise exception 'Solo el dueño del negocio puede apelar'; end if;
  if v_r.oculta then raise exception 'Esta reseña ya no se muestra'; end if;
  if p_motivo is null or p_motivo not in ('falsa','ofensiva','competencia','otro_negocio','otro') then raise exception 'Elegí un motivo'; end if;
  if p_motivo = 'otro' and char_length(trim(coalesce(p_detalle, ''))) < 5 then raise exception 'Contanos qué pasó'; end if;
  insert into apelaciones_resena (resena_id, comercio_id, motivo, detalle, creada_por)
  values (v_r.id, v_r.comercio_id, p_motivo, nullif(left(trim(coalesce(p_detalle, '')), 300), ''), auth.uid())
  on conflict (resena_id) do nothing returning id into v_id;
  if v_id is null then raise exception 'Esta reseña ya la apelaste'; end if;
  return v_id;
end $$;

create or replace function public.admin_apelaciones()
returns table (id uuid, comercio text, motivo text, detalle text, estado text, created_at timestamptz, autor text, compras int, estrellas smallint, texto text, resena_at timestamptz, quitada boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  return query select a.id, c.nombre, a.motivo, a.detalle, a.estado, a.created_at, coalesce(p.nombre, 'Vecino'), veces_atendido(r.comercio_id, r.autor_id), r.estrellas, r.texto, r.updated_at, r.oculta
    from apelaciones_resena a join resenas r on r.id = a.resena_id join comercios c on c.id = a.comercio_id join perfiles p on p.id = r.autor_id
   order by (a.estado in ('pendiente','corregida')) desc, a.updated_at desc limit 200;
end $$;

create or replace function public.admin_resolver_apelacion(p_id uuid, p_queda boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v public.apelaciones_resena;
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_queda is null then raise exception 'Elegí si se queda o se quita'; end if;
  update apelaciones_resena set estado = case when p_queda then 'se_queda' else 'se_quita' end, resuelta_por = auth.uid(), resuelta_at = now(), updated_at = now()
   where id = p_id and estado in ('pendiente','corregida') returning * into v;
  if not found then raise exception 'Esta apelación ya se resolvió'; end if;
  update resenas set oculta = not p_queda where id = v.resena_id;
  perform recalcular_valoracion(v.comercio_id);
end $$;

revoke execute on function public.veces_atendido(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.mi_resena_estado(uuid), public.resenas_del_negocio(uuid), public.apelar_resena(uuid, text, text), public.admin_apelaciones(), public.admin_resolver_apelacion(uuid, boolean) from public, anon;
grant execute on function public.mi_resena_estado(uuid), public.resenas_del_negocio(uuid), public.apelar_resena(uuid, text, text), public.admin_apelaciones(), public.admin_resolver_apelacion(uuid, boolean) to authenticated;
