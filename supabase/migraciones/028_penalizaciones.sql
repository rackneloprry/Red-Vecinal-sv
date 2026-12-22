-- =============================================================================
-- Migración 028 · Cancelar tarde tiene una multa proporcional al daño. Re-ejecutable.
--   · Solo cuenta lo que el negocio ya estaba preparando para ese vecino
--     (productos que "se preparan al momento" o a la medida). Lo que estaba listo en el
--     estante no genera multa. Si ya iba en camino, también se cobra el envío.
--   · Turnos confirmados: multa si se cancela con menos de 24 h o el mismo día.
--   · Cada negocio fija su política sin pasar los máximos de la red:
--       en preparación ≤ 25 %, en camino ≤ 50 % (+ envío), turno < 24 h ≤ 30 %, mismo día ≤ 50 %.
--   · La multa queda como deuda con ese negocio: si el pedido era al fiado se carga a la
--     libreta; si no, el vecino no puede volver a pedirle hasta que el negocio la marque
--     pagada o la perdone. Las cancelaciones tardías quedan en su historial.
-- =============================================================================

alter table public.productos_servicios add column if not exists requiere_preparacion boolean;
alter table public.comercios add column if not exists politica_cancelacion jsonb;
alter table public.pedidos add column if not exists cancelacion_tardia boolean not null default false;

-- Rubros donde, por defecto, lo que se vende se prepara para cada pedido
create or replace function public.prepara_por_defecto(p_subcategoria text) returns boolean
language sql immutable as $$
  select coalesce(p_subcategoria, '') in ('tortilleria-molino','pupuseria','comida-casera','antojitos','tamales','reposteria','tortas-licuados',
    'confeccion','bordado-sublimado','arreglos-ropa','pinatas','decoracion','regalos-detalles','manualidades-artesanias','impresiones','diseno-eventos')
$$;

-- Topes de la red y política efectiva de un negocio
create or replace function public.politica_cancelacion(p_comercio uuid)
returns table (preparando int, en_camino int, turno_24h int, turno_mismo_dia int)
language sql stable security definer set search_path = public as $$
  select least(coalesce((c.politica_cancelacion ->> 'preparando')::int, 20), 25),
         least(coalesce((c.politica_cancelacion ->> 'en_camino')::int, 40), 50),
         least(coalesce((c.politica_cancelacion ->> 'turno_24h')::int, 30), 30),
         least(coalesce((c.politica_cancelacion ->> 'turno_mismo_dia')::int, 50), 50)
    from comercios c where c.id = p_comercio
$$;

create or replace function public.guardar_politica_cancelacion(p_comercio uuid, p_politica jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v int; topes jsonb := '{"preparando":25,"en_camino":50,"turno_24h":30,"turno_mismo_dia":50}';
begin
  if not (public.es_dueno_comercio(p_comercio) or public.es_admin()) then raise exception 'Solo el dueño cambia la política de cancelación'; end if;
  for k in select jsonb_object_keys(topes) loop
    if not (p_politica ? k) or jsonb_typeof(p_politica -> k) <> 'number' then raise exception 'Falta el porcentaje de "%"', k; end if;
    v := (p_politica ->> k)::numeric;
    if v < 0 or v > (topes ->> k)::int then raise exception 'El máximo permitido para "%" es % %%', k, topes ->> k; end if;
  end loop;
  update comercios set politica_cancelacion = jsonb_build_object(
    'preparando', (p_politica ->> 'preparando')::int, 'en_camino', (p_politica ->> 'en_camino')::int,
    'turno_24h', (p_politica ->> 'turno_24h')::int, 'turno_mismo_dia', (p_politica ->> 'turno_mismo_dia')::int)
  where id = p_comercio;
end $$;

-- ---------- Multas ----------
create table if not exists public.penalizaciones (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  cliente_id   uuid not null references public.perfiles(id) on delete cascade,
  pedido_id    uuid references public.pedidos(id) on delete set null,
  cita_id      uuid references public.citas(id) on delete set null,
  monto        numeric(10,2) not null check (monto > 0 and monto <= 9999),
  detalle      text not null check (char_length(detalle) <= 300),
  estado       text not null default 'pendiente' check (estado in ('pendiente','pagada','perdonada','en_libreta')),
  created_at   timestamptz not null default now(),
  resuelta_at  timestamptz,
  resuelta_por uuid references public.perfiles(id) on delete set null
);
create index if not exists penalizaciones_cliente_idx on public.penalizaciones (cliente_id, estado);
create index if not exists penalizaciones_comercio_idx on public.penalizaciones (comercio_id, estado, created_at desc);
alter table public.penalizaciones enable row level security;
drop policy if exists penalizaciones_leer on public.penalizaciones;
create policy penalizaciones_leer on public.penalizaciones for select
  using (cliente_id = auth.uid() or public.puede_atender(comercio_id) or public.es_admin());
revoke insert, update, delete on public.penalizaciones from anon, authenticated;

-- ¿Cuánto cuesta cancelar este pedido ahora?
create or replace function public.costo_cancelar_pedido(p_pedido uuid)
returns table (monto numeric, base numeric, porcentaje int, envio numeric, detalle text)
language plpgsql stable security definer set search_path = public as $$
declare v_p public.pedidos; v_pol record; v_base numeric := 0; v_pct int := 0; v_env numeric := 0; v_items text;
begin
  select * into v_p from pedidos where id = p_pedido;
  if not found or not (v_p.cliente_id = auth.uid() or public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado not in ('preparando','listo','en_camino') then
    return query select 0::numeric, 0::numeric, 0, 0::numeric, 'Sin costo: el negocio todavía no empezó tu pedido'::text; return;
  end if;
  select * into v_pol from public.politica_cancelacion(v_p.comercio_id);
  select coalesce(sum(i.subtotal), 0), string_agg(i.cantidad || '× ' || i.nombre, ', ')
    into v_base, v_items
    from pedido_items i
    left join productos_servicios ps on ps.id = i.producto_id
    join comercios c on c.id = v_p.comercio_id
   where i.pedido_id = v_p.id and coalesce(ps.requiere_preparacion, public.prepara_por_defecto(c.subcategoria));
  v_pct := case when v_p.estado = 'en_camino' then v_pol.en_camino else v_pol.preparando end;
  if v_p.estado = 'en_camino' and v_p.tipo_entrega = 'domicilio' then v_env := coalesce(v_p.tarifa_envio_base, 0); end if;
  return query select round(v_base * v_pct / 100.0 + v_env, 2), v_base, v_pct, v_env,
    case when v_base = 0 and v_env = 0 then 'Sin costo: lo que pediste no se prepara al momento'
         else left(concat_ws(' + ',
                case when v_base > 0 then v_pct || ' % de lo que ya estaban preparando (' || v_items || ')' end,
                case when v_env > 0 then 'el envío, porque ya iba en camino' end), 300) end;
end $$;

-- El vecino cancela tarde (en preparación, listo o en camino) aceptando la multa
create or replace function public.cancelar_pedido_tarde(p_pedido uuid, p_motivo text, p_monto_visto numeric)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_c record; v_cuenta public.cuentas_fiado; v_cuenta_id uuid; v_saldo numeric;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or v_p.cliente_id <> auth.uid() then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado = 'recibido' then raise exception 'Tu pedido todavía no empezó: cancelalo sin costo'; end if;
  if v_p.estado not in ('preparando','listo','en_camino') then raise exception 'Este pedido ya está cerrado'; end if;
  if char_length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Contale al negocio por qué cancelás'; end if;
  select * into v_c from public.costo_cancelar_pedido(p_pedido);
  if round(coalesce(p_monto_visto, -1), 2) <> v_c.monto then raise exception 'El costo de cancelar cambió a $%. Revisalo antes de confirmar.', to_char(v_c.monto, 'FM990.00'); end if;

  -- Devuelve stock y anula el cargo del pedido en la libreta (igual que cualquier cancelación)
  update productos_servicios ps set stock = ps.stock + i.cantidad
    from pedido_items i where i.pedido_id = v_p.id and i.producto_id = ps.id and ps.stock is not null;
  if v_p.metodo_pago = 'fiado' then
    update cuentas_fiado set saldo_actual = greatest(saldo_actual - v_p.total, 0)
     where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id returning id, saldo_actual into v_cuenta_id, v_saldo;
    if v_cuenta_id is not null then
      insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
      values (v_cuenta_id, v_p.id, 'anulacion', v_p.total, 'Pedido #' || v_p.codigo_retiro || ' cancelado: se anula el cargo', v_saldo, auth.uid());
    end if;
  end if;

  update pedidos set estado = 'cancelado', cancelado_at = now(), cancelado_por = 'cliente', cancelacion_tardia = true,
         motivo_cancelacion = left(trim(p_motivo), 300), solicitud_cliente = null, propuesta_comercio = null
   where id = v_p.id returning * into v_p;

  if v_c.monto > 0 then
    if v_p.metodo_pago = 'fiado' and v_cuenta_id is not null then
      update cuentas_fiado set saldo_actual = saldo_actual + v_c.monto where id = v_cuenta_id returning * into v_cuenta;
      insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
      values (v_cuenta_id, v_p.id, 'cargo_manual', v_c.monto, left('Multa por cancelar tarde el pedido #' || v_p.codigo_retiro || ': ' || v_c.detalle, 300), v_cuenta.saldo_actual, auth.uid());
      insert into penalizaciones (comercio_id, cliente_id, pedido_id, monto, detalle, estado, resuelta_at)
      values (v_p.comercio_id, v_p.cliente_id, v_p.id, v_c.monto, v_c.detalle, 'en_libreta', now());
    else
      insert into penalizaciones (comercio_id, cliente_id, pedido_id, monto, detalle)
      values (v_p.comercio_id, v_p.cliente_id, v_p.id, v_c.monto, v_c.detalle);
    end if;
  end if;
  return v_p;
end $$;

-- ¿Cuánto cuesta cancelar este turno?
create or replace function public.costo_cancelar_cita(p_cita uuid)
returns table (monto numeric, porcentaje int, detalle text)
language plpgsql stable security definer set search_path = public as $$
declare v_c public.citas; v_pol record; v_inicio timestamptz; v_pct int := 0;
begin
  select * into v_c from citas where id = p_cita;
  if not found or not (v_c.cliente_id = auth.uid() or public.puede_atender(v_c.comercio_id) or public.es_admin()) then raise exception 'Turno no encontrado'; end if;
  if v_c.estado <> 'confirmada' then
    return query select 0::numeric, 0, 'Sin costo: el negocio todavía no confirmó tu turno'::text; return;
  end if;
  select * into v_pol from public.politica_cancelacion(v_c.comercio_id);
  v_inicio := (v_c.fecha + v_c.hora_inicio) at time zone 'America/El_Salvador';
  if v_c.fecha <= (now() at time zone 'America/El_Salvador')::date then v_pct := v_pol.turno_mismo_dia;
  elsif v_inicio - now() < interval '24 hours' then v_pct := v_pol.turno_24h; end if;
  return query select round(coalesce(v_c.precio, 0) * v_pct / 100.0, 2), v_pct,
    case when v_pct = 0 then 'Sin costo: faltan más de 24 horas' 
         else v_pct || ' % del servicio por cancelar ' || case when v_c.fecha <= (now() at time zone 'America/El_Salvador')::date then 'el mismo día' else 'con menos de 24 horas' end end;
end $$;

create or replace function public.cancelar_cita_cliente(p_cita uuid, p_monto_visto numeric)
returns public.citas
language plpgsql security definer set search_path = public as $$
declare v_c public.citas; v_costo record;
begin
  select * into v_c from citas where id = p_cita for update;
  if not found or v_c.cliente_id <> auth.uid() then raise exception 'Turno no encontrado'; end if;
  select * into v_costo from public.costo_cancelar_cita(p_cita);
  if round(coalesce(p_monto_visto, -1), 2) <> v_costo.monto then raise exception 'El costo de cancelar cambió a $%. Revisalo antes de confirmar.', to_char(v_costo.monto, 'FM990.00'); end if;
  perform set_config('rv.cancelar_cita', p_cita::text, true);
  v_c := public.actualizar_estado_cita(p_cita, 'cancelada');
  perform set_config('rv.cancelar_cita', '', true);
  if v_costo.monto > 0 then
    insert into penalizaciones (comercio_id, cliente_id, cita_id, monto, detalle)
    values (v_c.comercio_id, v_c.cliente_id, v_c.id, v_costo.monto, left(v_costo.detalle || ' (' || v_c.servicio_nombre || ')', 300));
  end if;
  return v_c;
end $$;

-- Con una cita confirmada, el vecino cancela solo por cancelar_cita_cliente (para ver la multa)
create or replace function public.cita_cancelacion_directa() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.estado = 'cancelada' and old.estado = 'confirmada' and new.cancelada_por = 'cliente'
     and coalesce(current_setting('rv.cancelar_cita', true), '') <> new.id::text
     and exists (select 1 from public.costo_cancelar_cita(new.id) c where c.monto > 0) then
    raise exception 'Cancelar este turno ahora tiene un costo. Usá "Cancelar turno" para verlo.';
  end if;
  return new;
end $$;
drop trigger if exists citas_cancelacion_directa on public.citas;
create trigger citas_cancelacion_directa before update of estado on public.citas
for each row execute function public.cita_cancelacion_directa();

-- El negocio cobra o perdona la multa
create or replace function public.resolver_penalizacion(p_id uuid, p_estado text) returns void
language plpgsql security definer set search_path = public as $$
declare v public.penalizaciones;
begin
  if p_estado not in ('pagada','perdonada') then raise exception 'Estado no válido'; end if;
  select * into v from penalizaciones where id = p_id for update;
  if not found or not (public.puede_atender(v.comercio_id) or public.es_admin()) then raise exception 'Multa no encontrada'; end if;
  if v.estado <> 'pendiente' then raise exception 'Esta multa ya se resolvió'; end if;
  update penalizaciones set estado = p_estado, resuelta_at = now(), resuelta_por = auth.uid() where id = p_id;
end $$;

-- Con una multa pendiente no se le puede volver a pedir a ese negocio
create or replace function public.bloquear_pedido_con_multa() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_m numeric;
begin
  select sum(monto) into v_m from penalizaciones where cliente_id = new.cliente_id and comercio_id = new.comercio_id and estado = 'pendiente';
  if v_m > 0 then
    raise exception 'Tenés una multa pendiente de $% con este negocio por cancelar tarde. Pagásela y ellos la marcan como pagada (o pueden perdonarla).', to_char(v_m, 'FM990.00');
  end if;
  return new;
end $$;
drop trigger if exists pedidos_bloquear_con_multa on public.pedidos;
create trigger pedidos_bloquear_con_multa before insert on public.pedidos
for each row execute function public.bloquear_pedido_con_multa();
drop trigger if exists citas_bloquear_con_multa on public.citas;
create trigger citas_bloquear_con_multa before insert on public.citas
for each row execute function public.bloquear_pedido_con_multa();

-- Historial del vecino para el negocio que lo atiende: cancelaciones tardías en 90 días
create or replace function public.historial_cancelaciones(p_pedido uuid)
returns table (tardias int, multas_pendientes int)
language sql stable security definer set search_path = public as $$
  select (select count(*)::int from pedidos x where x.cliente_id = p.cliente_id and x.cancelacion_tardia and x.cancelado_at > now() - interval '90 days')
       + (select count(*)::int from penalizaciones z where z.cliente_id = p.cliente_id and z.cita_id is not null and z.created_at > now() - interval '90 days'),
         (select count(*)::int from penalizaciones z where z.cliente_id = p.cliente_id and z.estado = 'pendiente')
    from pedidos p
   where p.id = p_pedido and (p.cliente_id = auth.uid() or public.puede_atender(p.comercio_id) or public.es_admin())
$$;

revoke execute on function public.prepara_por_defecto(text), public.politica_cancelacion(uuid), public.guardar_politica_cancelacion(uuid, jsonb),
  public.costo_cancelar_pedido(uuid), public.cancelar_pedido_tarde(uuid, text, numeric), public.costo_cancelar_cita(uuid),
  public.cancelar_cita_cliente(uuid, numeric), public.resolver_penalizacion(uuid, text), public.historial_cancelaciones(uuid) from public, anon;
grant execute on function public.prepara_por_defecto(text), public.politica_cancelacion(uuid), public.guardar_politica_cancelacion(uuid, jsonb),
  public.costo_cancelar_pedido(uuid), public.cancelar_pedido_tarde(uuid, text, numeric), public.costo_cancelar_cita(uuid),
  public.cancelar_cita_cliente(uuid, numeric), public.resolver_penalizacion(uuid, text), public.historial_cancelaciones(uuid) to authenticated;
revoke execute on function public.bloquear_pedido_con_multa(), public.cita_cancelacion_directa() from public, anon, authenticated;
