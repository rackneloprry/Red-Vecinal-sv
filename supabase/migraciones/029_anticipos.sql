-- =============================================================================
-- Migración 029 · Anticipos protegidos SIN custodia. Re-ejecutable.
--   Red Vecinal NO guarda el dinero: el vecino le paga el anticipo directo al negocio.
--   La app lo registra y protege al vecino así:
--   · Solo lo puede pedir un negocio activo cuyo dueño verificó su identidad con DUI, y
--     que no tenga devoluciones de anticipo vencidas.
--   · Tope: config_red.anticipo_max_pct (30 %) del pedido y anticipo_max_monto ($50).
--   · Solo con el pedido en "Recibido". El vecino puede no aceptarlo.
--   · Al entregar, el anticipo se descuenta de lo que se cobra.
--   · Si el pedido se cancela, el negocio tiene 48 h para devolverlo (si el vecino canceló
--     tarde, primero se descuenta la multa). Si no, el coordinador lo resuelve y puede
--     pausar el negocio. Cualquiera de los dos puede abrir un reclamo.
-- =============================================================================

insert into public.config_red (clave, valor) values ('anticipo_max_pct', '30'), ('anticipo_max_monto', '50')
on conflict (clave) do nothing;

alter table public.pedidos add column if not exists anticipo_pagado numeric(10,2) not null default 0;

create table if not exists public.anticipos (
  id              uuid primary key default gen_random_uuid(),
  pedido_id       uuid not null unique references public.pedidos(id) on delete cascade,
  comercio_id     uuid not null references public.comercios(id) on delete cascade,
  cliente_id      uuid not null references public.perfiles(id) on delete cascade,
  monto           numeric(10,2) not null check (monto > 0 and monto <= 9999),
  nota            text check (char_length(nota) <= 200),
  estado          text not null default 'solicitado' check (estado in
                    ('solicitado','pagado','confirmado','aplicado','por_devolver','devuelto','en_reclamo','rechazado','cancelado','resuelto')),
  metodo          text check (metodo in ('efectivo','transferencia')),
  monto_devolver  numeric(10,2) not null default 0,
  devolver_antes  timestamptz,
  reclamo         text check (char_length(reclamo) <= 400),
  reclamo_por     text check (reclamo_por in ('cliente','comercio')),
  estado_previo   text,
  resolucion      text check (char_length(resolucion) <= 300),
  created_at      timestamptz not null default now(),
  actualizado_at  timestamptz not null default now()
);
create index if not exists anticipos_comercio_idx on public.anticipos (comercio_id, estado);
create index if not exists anticipos_cliente_idx on public.anticipos (cliente_id, estado);
alter table public.anticipos enable row level security;
drop policy if exists anticipos_leer on public.anticipos;
create policy anticipos_leer on public.anticipos for select
  using (cliente_id = auth.uid() or public.puede_atender(comercio_id) or public.es_admin());
revoke insert, update, delete on public.anticipos from anon, authenticated;

create or replace function public.config_num(p_clave text, p_defecto numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select case when jsonb_typeof(valor) = 'number' then (valor #>> '{}')::numeric end from config_red where clave = p_clave), p_defecto)
$$;

-- ¿Puede este negocio pedir anticipos? Devuelve el motivo si no.
create or replace function public.anticipo_no_permitido(p_comercio uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when c.estado_aprobacion <> 'activo' then 'Tu negocio no está activo'
    when not public.persona_verificada(c.owner_id, true) then 'Para pedir anticipos, el dueño tiene que verificar su identidad con DUI'
    when exists (select 1 from anticipos a where a.comercio_id = c.id and a.estado = 'por_devolver' and a.devolver_antes < now())
      then 'Tenés un anticipo sin devolver a tiempo. Devolvelo antes de pedir otro.'
    when exists (select 1 from anticipos a where a.comercio_id = c.id and a.estado = 'en_reclamo')
      then 'Tenés un reclamo de anticipo abierto. Esperá que Red Vecinal lo resuelva.'
  end
  from comercios c where c.id = p_comercio
$$;

create or replace function public.solicitar_anticipo(p_pedido uuid, p_monto numeric, p_nota text default null) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_no text; v_max numeric; v_a public.anticipos;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or not public.es_dueno_comercio(v_p.comercio_id) then raise exception 'Solo el dueño del negocio pide anticipos'; end if;
  if v_p.estado <> 'recibido' then raise exception 'El anticipo se pide antes de empezar el pedido'; end if;
  if v_p.cliente_id is null then raise exception 'Este pedido no tiene un vecino con cuenta'; end if;
  v_no := public.anticipo_no_permitido(v_p.comercio_id);
  if v_no is not null then raise exception '%', v_no; end if;
  v_max := least(round(v_p.total * public.config_num('anticipo_max_pct', 30) / 100.0, 2), public.config_num('anticipo_max_monto', 50));
  if p_monto is null or p_monto <= 0 then raise exception 'Escribí el monto del anticipo'; end if;
  if p_monto > v_max then raise exception 'El anticipo máximo para este pedido es $%', to_char(v_max, 'FM990.00'); end if;
  if exists (select 1 from anticipos where pedido_id = p_pedido and estado not in ('rechazado','cancelado')) then raise exception 'Este pedido ya tiene un anticipo'; end if;
  delete from anticipos where pedido_id = p_pedido;
  insert into anticipos (pedido_id, comercio_id, cliente_id, monto, nota)
  values (p_pedido, v_p.comercio_id, v_p.cliente_id, round(p_monto, 2), nullif(left(trim(coalesce(p_nota, '')), 200), ''))
  returning * into v_a;
  return v_a;
end $$;

-- El vecino: "Ya lo pagué" o "No quiero dar anticipo"
create or replace function public.responder_anticipo(p_anticipo uuid, p_pague boolean, p_metodo text default null) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos;
begin
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found or v_a.cliente_id <> auth.uid() then raise exception 'Anticipo no encontrado'; end if;
  if v_a.estado <> 'solicitado' then raise exception 'Este anticipo ya se respondió'; end if;
  if p_pague then
    if p_metodo not in ('efectivo','transferencia') then raise exception 'Decí cómo lo pagaste'; end if;
    update anticipos set estado = 'pagado', metodo = p_metodo, actualizado_at = now() where id = p_anticipo returning * into v_a;
  else
    update anticipos set estado = 'rechazado', actualizado_at = now() where id = p_anticipo returning * into v_a;
  end if;
  return v_a;
end $$;

-- El negocio: confirma que le llegó (o dice que no le llegó y se abre un reclamo)
create or replace function public.confirmar_anticipo(p_anticipo uuid, p_recibido boolean) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos;
begin
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found or not public.puede_atender(v_a.comercio_id) then raise exception 'Anticipo no encontrado'; end if;
  if v_a.estado <> 'pagado' then raise exception 'El vecino todavía no marcó este anticipo como pagado'; end if;
  if p_recibido then
    update anticipos set estado = 'confirmado', actualizado_at = now() where id = p_anticipo returning * into v_a;
    update pedidos set anticipo_pagado = v_a.monto where id = v_a.pedido_id;
  else
    update anticipos set estado = 'en_reclamo', estado_previo = 'pagado', reclamo_por = 'comercio',
           reclamo = 'El negocio dice que no recibió el anticipo', actualizado_at = now() where id = p_anticipo returning * into v_a;
  end if;
  return v_a;
end $$;

-- El negocio: "Ya lo devolví"
create or replace function public.marcar_anticipo_devuelto(p_anticipo uuid) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos;
begin
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found or not (public.puede_atender(v_a.comercio_id) or public.es_admin()) then raise exception 'Anticipo no encontrado'; end if;
  if v_a.estado <> 'por_devolver' then raise exception 'Este anticipo no está por devolver'; end if;
  update anticipos set estado = 'devuelto', actualizado_at = now() where id = p_anticipo returning * into v_a;
  return v_a;
end $$;

-- Cualquiera de los dos abre un reclamo
create or replace function public.reclamar_anticipo(p_anticipo uuid, p_texto text) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos; v_quien text;
begin
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found then raise exception 'Anticipo no encontrado'; end if;
  v_quien := case when v_a.cliente_id = auth.uid() then 'cliente' when public.puede_atender(v_a.comercio_id) then 'comercio' end;
  if v_quien is null then raise exception 'Anticipo no encontrado'; end if;
  if v_a.estado not in ('pagado','confirmado','por_devolver','devuelto','aplicado') then raise exception 'Este anticipo no se puede reclamar'; end if;
  if char_length(trim(coalesce(p_texto, ''))) < 5 then raise exception 'Contanos qué pasó'; end if;
  update anticipos set estado = 'en_reclamo', estado_previo = v_a.estado, reclamo_por = v_quien, reclamo = left(trim(p_texto), 400), actualizado_at = now()
   where id = p_anticipo returning * into v_a;
  return v_a;
end $$;

-- El coordinador resuelve: 'devolver' (el negocio tiene 48 h), 'a_favor_comercio', 'devuelto'. Puede pausar el negocio.
create or replace function public.admin_resolver_anticipo(p_anticipo uuid, p_decision text, p_nota text, p_pausar boolean default false) returns public.anticipos
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into v_a from anticipos where id = p_anticipo for update;
  if not found then raise exception 'Anticipo no encontrado'; end if;
  if char_length(trim(coalesce(p_nota, ''))) < 3 then raise exception 'Escribí cómo se resolvió'; end if;
  if p_decision = 'devolver' then
    update anticipos set estado = 'por_devolver', monto_devolver = case when monto_devolver > 0 then monto_devolver else monto end,
           devolver_antes = now() + interval '48 hours', resolucion = left(trim(p_nota), 300), actualizado_at = now()
     where id = p_anticipo returning * into v_a;
  elsif p_decision = 'a_favor_comercio' then
    update anticipos set estado = 'resuelto', monto_devolver = 0, resolucion = left(trim(p_nota), 300), actualizado_at = now()
     where id = p_anticipo returning * into v_a;
    update pedidos set anticipo_pagado = v_a.monto where id = v_a.pedido_id and estado not in ('cancelado');
  elsif p_decision = 'devuelto' then
    update anticipos set estado = 'devuelto', resolucion = left(trim(p_nota), 300), actualizado_at = now() where id = p_anticipo returning * into v_a;
  else
    raise exception 'Decisión no válida';
  end if;
  if p_pausar then update comercios set estado_aprobacion = 'pausado' where id = v_a.comercio_id; end if;
  return v_a;
end $$;

-- Cambios del pedido → estado del anticipo
create or replace function public.anticipo_sigue_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado is not distinct from old.estado then return new; end if;
  if new.estado = 'entregado' then
    update anticipos set estado = 'aplicado', actualizado_at = now() where pedido_id = new.id and estado in ('pagado','confirmado');
    update anticipos set estado = 'cancelado', actualizado_at = now() where pedido_id = new.id and estado = 'solicitado';
  elsif new.estado = 'cancelado' then
    update anticipos set estado = 'por_devolver', monto_devolver = monto, devolver_antes = now() + interval '48 hours', actualizado_at = now()
     where pedido_id = new.id and estado in ('pagado','confirmado');
    update anticipos set estado = 'cancelado', actualizado_at = now() where pedido_id = new.id and estado = 'solicitado';
  end if;
  return new;
end $$;
drop trigger if exists pedidos_anticipo on public.pedidos;
create trigger pedidos_anticipo after update of estado on public.pedidos
for each row execute function public.anticipo_sigue_pedido();

-- Multa por cancelar tarde: se cobra primero del anticipo
create or replace function public.anticipo_cubre_multa() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_a public.anticipos; v_usa numeric;
begin
  if new.pedido_id is null or new.estado <> 'pendiente' then return new; end if;
  select * into v_a from anticipos where pedido_id = new.pedido_id and estado = 'por_devolver' for update;
  if not found then return new; end if;
  v_usa := least(v_a.monto_devolver, new.monto);
  if v_usa >= new.monto then
    new.estado := 'pagada'; new.resuelta_at := now();
    new.detalle := left(new.detalle || ' (cobrada del anticipo)', 300);
  else
    new.monto := new.monto - v_usa;
    new.detalle := left(new.detalle || ' (se descontaron $' || to_char(v_usa, 'FM990.00') || ' del anticipo)', 300);
  end if;
  update anticipos set monto_devolver = monto_devolver - v_usa,
         estado = case when monto_devolver - v_usa <= 0 then 'aplicado' else 'por_devolver' end, actualizado_at = now()
   where id = v_a.id;
  return new;
end $$;
drop trigger if exists penalizaciones_anticipo on public.penalizaciones;
create trigger penalizaciones_anticipo before insert on public.penalizaciones
for each row execute function public.anticipo_cubre_multa();

-- Ajustes del coordinador
create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos', 'soporte_whatsapp', 'resenas_publicas', 'resenas_para_comercios', 'resenas_activas', 'minutos_cambio_cliente',
                     'anticipo_max_pct', 'anticipo_max_monto') then raise exception 'Ajuste desconocido'; end if;
  if p_clave = 'soporte_whatsapp' and not (p_valor = 'null'::jsonb or (jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '^[0-9]{8,15}$')) then
    raise exception 'Escribí el número con código de país, solo números (ej. 50370000000)';
  end if;
  if p_clave in ('resenas_publicas', 'resenas_para_comercios', 'resenas_activas') and jsonb_typeof(p_valor) <> 'boolean' then raise exception 'Valor no válido'; end if;
  if p_clave = 'minutos_cambio_cliente' and not (jsonb_typeof(p_valor) = 'number' and (p_valor #>> '{}')::numeric between 0 and 60 and (p_valor #>> '{}')::numeric = floor((p_valor #>> '{}')::numeric)) then
    raise exception 'Elegí entre 0 y 60 minutos';
  end if;
  if p_clave = 'anticipo_max_pct' and not (jsonb_typeof(p_valor) = 'number' and (p_valor #>> '{}')::numeric between 0 and 50) then raise exception 'Elegí entre 0 y 50 %%'; end if;
  if p_clave = 'anticipo_max_monto' and not (jsonb_typeof(p_valor) = 'number' and (p_valor #>> '{}')::numeric between 0 and 500) then raise exception 'Elegí entre $0 y $500'; end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;

revoke execute on function public.config_num(text, numeric), public.anticipo_no_permitido(uuid), public.solicitar_anticipo(uuid, numeric, text),
  public.responder_anticipo(uuid, boolean, text), public.confirmar_anticipo(uuid, boolean), public.marcar_anticipo_devuelto(uuid),
  public.reclamar_anticipo(uuid, text), public.admin_resolver_anticipo(uuid, text, text, boolean), public.admin_config(text, jsonb) from public, anon;
grant execute on function public.config_num(text, numeric), public.anticipo_no_permitido(uuid), public.solicitar_anticipo(uuid, numeric, text),
  public.responder_anticipo(uuid, boolean, text), public.confirmar_anticipo(uuid, boolean), public.marcar_anticipo_devuelto(uuid),
  public.reclamar_anticipo(uuid, text), public.admin_resolver_anticipo(uuid, text, text, boolean), public.admin_config(text, jsonb) to authenticated;
revoke execute on function public.anticipo_sigue_pedido(), public.anticipo_cubre_multa() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'anticipos') then
    alter publication supabase_realtime add table public.anticipos;
  end if;
end $$;
