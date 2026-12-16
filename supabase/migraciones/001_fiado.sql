-- =============================================================================
-- Migración 001 · Módulo de Fiado (libreta de crédito digital)
-- Para proyectos que ya ejecutaron schema.sql antes del fiado. Re-ejecutable.
-- (Una instalación nueva solo necesita schema.sql, que ya lo incluye.)
-- =============================================================================

alter table public.comercios add column if not exists acepta_fiado boolean not null default false;

alter table public.pedidos add column if not exists envio_liquidable_comercio numeric(10,2) not null default 0;
alter table public.pedidos drop constraint if exists pedidos_metodo_pago_check;
alter table public.pedidos add constraint pedidos_metodo_pago_check check (metodo_pago in ('efectivo','transferencia','fiado'));

create table if not exists public.cuentas_fiado (
  id                uuid primary key default gen_random_uuid(),
  comercio_id       uuid not null references public.comercios(id) on delete cascade,
  cliente_id        uuid not null references public.perfiles(id) on delete cascade,
  -- Copia de los datos del vecino al solicitar (el comercio no puede leer perfiles ajenos)
  cliente_nombre    text,
  cliente_telefono  text,
  colonia_id        text references public.colonias(id),
  pasaje            text,
  casa              text,
  mensaje_cliente   text check (char_length(mensaje_cliente) <= 300),
  limite_credito    numeric(10,2) not null default 0 check (limite_credito >= 0),
  saldo_actual      numeric(10,2) not null default 0 check (saldo_actual >= 0),
  estado            text not null default 'pendiente' check (estado in ('pendiente','activo','pausado','rechazado')),
  frecuencia_pago   text not null default 'libre' check (frecuencia_pago in ('semanal','quincenal','mensual','libre')),
  notas_comercio    text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint cuenta_unica_por_comercio unique (comercio_id, cliente_id)
);
create index if not exists cuentas_fiado_cliente_idx on public.cuentas_fiado (cliente_id);

create table if not exists public.movimientos_fiado (
  id                uuid primary key default gen_random_uuid(),
  cuenta_fiado_id   uuid not null references public.cuentas_fiado(id) on delete cascade,
  pedido_id         uuid references public.pedidos(id) on delete set null,
  tipo              text not null check (tipo in ('cargo_pedido','cargo_manual','abono','anulacion')),
  monto             numeric(10,2) not null check (monto > 0),
  metodo_abono      text check (metodo_abono in ('efectivo','transferencia')),
  descripcion       text,
  saldo_resultante  numeric(10,2) not null,
  registrado_por    uuid references public.perfiles(id),
  created_at        timestamptz not null default now(),
  constraint metodo_solo_en_abono check ((tipo = 'abono') = (metodo_abono is not null))
);
create index if not exists movimientos_fiado_cuenta_idx on public.movimientos_fiado (cuenta_fiado_id, created_at desc);

drop trigger if exists cuentas_fiado_updated on public.cuentas_fiado;
create trigger cuentas_fiado_updated before update on public.cuentas_fiado
for each row execute function public.set_updated_at();

-- Pedidos: pago con fiado y anulación del cargo al cancelar
create or replace function public.crear_pedido_con_stock(payload jsonb) returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_uid          uuid := auth.uid();
  v_com          public.comercios;
  v_tipo         text := payload ->> 'tipo_entrega';
  v_momento      text := coalesce(payload ->> 'momento', 'asap');
  v_hora         timestamptz := nullif(payload ->> 'hora_programada', '')::timestamptz;
  v_colonia      text := payload ->> 'colonia_id';
  v_metodo       text := payload ->> 'metodo_pago';
  v_paga_con     numeric := nullif(payload ->> 'paga_con', '')::numeric;
  v_item         jsonb;
  v_prod         public.productos_servicios;
  v_cant         int;
  v_subtotal     numeric := 0;
  v_hay_combo_gratis boolean := false;
  v_anillo       text;
  v_tarifa       numeric := 0;
  v_gratis       boolean := false;
  v_costo        numeric := 0;
  v_subsidio     numeric := 0;
  v_quien        text;
  v_total        numeric;
  v_eta_recoger  int;
  v_eta          int;
  v_listo_at     timestamptz;
  v_codigo       text;
  v_pedido       public.pedidos;
  v_lineas       jsonb := '[]'::jsonb;
  v_cuenta       public.cuentas_fiado;
  v_disponible   numeric;
  v_detalle      text;
begin
  if v_uid is null then raise exception 'Necesitás una sesión para pedir'; end if;
  if v_tipo not in ('domicilio','retiro') then raise exception 'Tipo de entrega inválido'; end if;
  if v_momento not in ('asap','programado') then raise exception 'Momento inválido'; end if;
  if v_metodo not in ('efectivo','transferencia','fiado') then raise exception 'Método de pago inválido'; end if;
  if coalesce(trim(payload ->> 'pasaje'), '') = '' or coalesce(trim(payload ->> 'casa'), '') = '' then
    raise exception 'Falta tu pasaje y número de casa';
  end if;
  if not exists (select 1 from colonias where id = v_colonia) then raise exception 'Colonia inválida'; end if;
  if jsonb_typeof(payload -> 'items') <> 'array' or jsonb_array_length(payload -> 'items') = 0 then
    raise exception 'El pedido no tiene productos';
  end if;

  select * into v_com from comercios where id = (payload ->> 'comercio_id')::uuid;
  if not found or v_com.estado_aprobacion <> 'activo' then raise exception 'Comercio no disponible'; end if;
  if v_momento = 'asap' and v_com.estado_tienda in ('cerrado','agotado') then
    raise exception '% está % ahora. Podés programar tu pedido.', v_com.nombre, v_com.estado_tienda;
  end if;
  if v_momento = 'programado' and (v_hora is null or v_hora < now() + interval '15 minutes') then
    raise exception 'La hora programada debe ser al menos 15 minutos después de ahora';
  end if;
  if v_tipo = 'domicilio' and not v_com.acepta_domicilio then raise exception 'Este comercio no hace envíos a domicilio'; end if;
  if v_tipo = 'retiro' and not v_com.acepta_retiro then raise exception 'Este comercio no acepta retiro en local'; end if;
  if v_metodo = 'efectivo' and not v_com.acepta_efectivo then raise exception 'Este comercio no acepta efectivo'; end if;
  if v_metodo = 'transferencia' and not v_com.acepta_transferencia then raise exception 'Este comercio no acepta transferencias'; end if;
  if v_metodo = 'fiado' then
    if not public.es_cuenta_real() then raise exception 'Iniciá sesión para pagar con fiado'; end if;
    if not v_com.acepta_fiado then raise exception 'Este comercio ya no está dando fiado'; end if;
    -- Bloquea la cuenta: dos pedidos simultáneos no pueden pasarse del límite
    select * into v_cuenta from cuentas_fiado where comercio_id = v_com.id and cliente_id = v_uid for update;
    if not found or v_cuenta.estado <> 'activo' then
      raise exception 'No tenés crédito activo con %', v_com.nombre;
    end if;
  end if;

  -- Productos: bloqueo de fila + descuento atómico de stock (sin sobreventa)
  for v_item in select * from jsonb_array_elements(payload -> 'items') loop
    v_cant := (v_item ->> 'cantidad')::int;
    if v_cant is null or v_cant < 1 or v_cant > 99 then raise exception 'Cantidad inválida'; end if;

    select * into v_prod from productos_servicios
     where id = (v_item ->> 'producto_id')::uuid and comercio_id = v_com.id
     for update;
    if not found or not v_prod.activo or v_prod.tipo <> 'producto' then
      raise exception 'Un producto ya no está disponible';
    end if;
    if v_prod.stock is not null then
      if v_prod.stock < v_cant then
        raise exception 'Solo quedan % de "%"', v_prod.stock, v_prod.nombre;
      end if;
      update productos_servicios set stock = stock - v_cant where id = v_prod.id;
    end if;

    v_subtotal := v_subtotal + v_prod.precio * v_cant;
    if v_prod.incluye_envio_gratis then v_hay_combo_gratis := true; end if;
    v_lineas := v_lineas || jsonb_build_object('producto_id', v_prod.id, 'nombre', v_prod.nombre,
                  'precio', v_prod.precio, 'cantidad', v_cant);
  end loop;

  -- Envío y reglas de envío gratis (validadas aquí, nunca en el cliente)
  v_anillo := anillo_entre(v_colonia, v_com.colonia_id);
  if v_tipo = 'domicilio' then
    v_tarifa := tarifa_envio(v_anillo);
    v_gratis := (v_com.envio_gratis_siempre
                 or (v_com.envio_gratis_minimo is not null and v_subtotal >= v_com.envio_gratis_minimo)
                 or v_hay_combo_gratis)
                and (not v_com.envio_gratis_solo_local or v_anillo = 'local');
    if v_gratis then v_costo := 0; v_subsidio := v_tarifa; else v_costo := v_tarifa; v_subsidio := 0; end if;
    v_quien := case when v_com.tiene_reparto_propio then 'comercio_propio' else 'repartidor_red' end;
  else
    v_quien := 'cliente_retira';
  end if;

  v_total := v_subtotal + v_costo;

  if v_metodo = 'efectivo' and v_paga_con is not null and v_paga_con < v_total then
    raise exception 'El monto con que pagás ($%) es menor al total ($%)', v_paga_con, v_total;
  end if;
  if v_metodo = 'transferencia' and coalesce(payload ->> 'comprobante_url', '') = '' then
    raise exception 'Subí la foto del comprobante de transferencia';
  end if;
  if v_metodo = 'fiado' then
    v_disponible := v_cuenta.limite_credito - v_cuenta.saldo_actual;
    if v_total > v_disponible then
      raise exception 'Tu crédito disponible es $% y el pedido es $%. Te faltan $% (podés pagar con otro método).',
        to_char(greatest(v_disponible, 0), 'FM999990.00'), to_char(v_total, 'FM999990.00'), to_char(v_total - greatest(v_disponible, 0), 'FM999990.00');
    end if;
  end if;

  -- ETA honesta: tiempo base + cola real + ajuste manual de fila (+ reparto)
  v_eta_recoger := v_com.tiempo_base_min
                   + ceil(v_com.pedidos_activos * v_com.min_por_pedido)::int
                   + case v_com.nivel_fila when 'fila' then 10 when 'lleno' then 20 else 0 end;
  v_eta := v_eta_recoger + case when v_tipo = 'domicilio' then minutos_reparto(v_anillo) else 0 end;
  v_listo_at := case when v_momento = 'programado'
                     then v_hora - make_interval(mins => case when v_tipo = 'domicilio' then minutos_reparto(v_anillo) else 0 end)
                     else now() + make_interval(mins => v_eta_recoger) end;

  -- Código de retiro de 4 caracteres fáciles de dictar (sin 0/O, 1/I/L, 5/S, 2/Z, 8/B)
  select string_agg(substr('ACDEFGHJKMNPQRTUVWXY34679', 1 + floor(random() * 25)::int, 1), '')
    into v_codigo from generate_series(1, 4);

  insert into pedidos (
    comercio_id, cliente_id, cliente_nombre, cliente_telefono, colonia_id, pasaje, casa, referencia,
    tipo_entrega, momento, hora_programada, codigo_retiro, anillo, tarifa_envio_base, costo_envio_cliente,
    subsidio_envio_comercio, quien_reparte, subtotal, total, metodo_pago, paga_con, vuelto,
    comprobante_url, envio_liquidable_comercio, eta_minutos, eta_listo_at, eta_entrega_at, nota
  ) values (
    v_com.id, v_uid, nullif(trim(payload ->> 'cliente_nombre'), ''), nullif(trim(payload ->> 'cliente_telefono'), ''),
    v_colonia, trim(payload ->> 'pasaje'), trim(payload ->> 'casa'), nullif(trim(payload ->> 'referencia'), ''),
    v_tipo, v_momento, case when v_momento = 'programado' then v_hora end, v_codigo, v_anillo, v_tarifa, v_costo,
    v_subsidio, v_quien, v_subtotal, v_total, v_metodo,
    case when v_metodo = 'efectivo' then v_paga_con end,
    case when v_metodo = 'efectivo' and v_paga_con is not null then v_paga_con - v_total end,
    case when v_metodo = 'transferencia' then nullif(payload ->> 'comprobante_url', '') end,
    -- Si el cliente no paga en efectivo al repartidor, el comercio le liquida la tarifa
    case when v_quien = 'repartidor_red' and v_metodo in ('transferencia','fiado') then v_tarifa else 0 end,
    v_eta, v_listo_at,
    case when v_tipo = 'domicilio' then v_listo_at + make_interval(mins => minutos_reparto(v_anillo)) else v_listo_at end,
    nullif(trim(payload ->> 'nota'), '')
  ) returning * into v_pedido;

  insert into pedido_items (pedido_id, producto_id, nombre, precio_unitario, cantidad, subtotal)
  select v_pedido.id, (l ->> 'producto_id')::uuid, l ->> 'nombre', (l ->> 'precio')::numeric,
         (l ->> 'cantidad')::int, (l ->> 'precio')::numeric * (l ->> 'cantidad')::int
  from jsonb_array_elements(v_lineas) l;

  -- Fiado: carga el total a la libreta con el desglose del pedido
  if v_metodo = 'fiado' then
    select string_agg((l ->> 'cantidad') || '× ' || (l ->> 'nombre'), ', ') into v_detalle from jsonb_array_elements(v_lineas) l;
    update cuentas_fiado set saldo_actual = saldo_actual + v_total where id = v_cuenta.id
      returning * into v_cuenta;
    insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
    values (v_cuenta.id, v_pedido.id, 'cargo_pedido', v_total,
            'Pedido #' || v_codigo || ': ' || v_detalle ||
            case when v_costo > 0 then ' + envío $' || to_char(v_costo, 'FM990.00') else '' end,
            v_cuenta.saldo_actual, v_uid);
  end if;

  -- Guarda la dirección en el perfil para autocompletar la próxima vez
  update perfiles set colonia_id = v_colonia, pasaje = trim(payload ->> 'pasaje'), casa = trim(payload ->> 'casa'),
         referencia = coalesce(nullif(trim(payload ->> 'referencia'), ''), referencia),
         nombre = coalesce(nombre, nullif(trim(payload ->> 'cliente_nombre'), ''))
   where id = v_uid;

  return v_pedido;
end $$;

create or replace function public.actualizar_estado_pedido(p_pedido uuid, p_estado text, p_motivo text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p       public.pedidos;
  v_uid     uuid := auth.uid();
  v_dueno   boolean;
  v_admin   boolean := public.es_admin();
  v_rep     boolean;
  v_ok      boolean := false;
  v_cuenta_id uuid;
  v_saldo   numeric;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado in ('entregado','cancelado') then raise exception 'El pedido ya está cerrado'; end if;

  v_dueno := exists (select 1 from comercios where id = v_p.comercio_id and owner_id = v_uid);
  v_rep := v_p.quien_reparte = 'repartidor_red' and v_p.repartidor_id = v_uid;

  v_ok := v_admin or case p_estado
    when 'preparando' then v_dueno and v_p.estado = 'recibido'
    when 'listo'      then v_dueno and v_p.estado in ('recibido','preparando')
    when 'en_camino'  then v_p.estado = 'listo' and (
                             (v_dueno and v_p.quien_reparte = 'comercio_propio') or v_rep)
    when 'entregado'  then (v_dueno and v_p.quien_reparte = 'cliente_retira' and v_p.estado = 'listo')
                        or (v_dueno and v_p.quien_reparte = 'comercio_propio' and v_p.estado = 'en_camino')
                        or (v_rep and v_p.estado = 'en_camino')
    when 'cancelado'  then v_dueno or (v_p.cliente_id = v_uid and v_p.estado = 'recibido')
    else false
  end;
  if not v_ok then raise exception 'No podés cambiar este pedido a "%"', p_estado; end if;

  if p_estado = 'cancelado' then
    -- Devuelve el stock reservado
    update productos_servicios ps set stock = ps.stock + i.cantidad
      from pedido_items i
     where i.pedido_id = v_p.id and i.producto_id = ps.id and ps.stock is not null;
    -- Si era fiado, se anula el cargo en la libreta
    if v_p.metodo_pago = 'fiado' then
      update cuentas_fiado set saldo_actual = greatest(saldo_actual - v_p.total, 0)
       where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id
      returning id, saldo_actual into v_cuenta_id, v_saldo;
      if v_cuenta_id is not null then
        insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
        values (v_cuenta_id, v_p.id, 'anulacion', v_p.total, 'Pedido #' || v_p.codigo_retiro || ' cancelado: se anula el cargo', v_saldo, v_uid);
      end if;
    end if;
  end if;

  update pedidos set
    estado = p_estado,
    preparando_at = case when p_estado = 'preparando' then now() else preparando_at end,
    listo_at      = case when p_estado = 'listo' then now() else listo_at end,
    en_camino_at  = case when p_estado = 'en_camino' then now() else en_camino_at end,
    entregado_at  = case when p_estado = 'entregado' then now() else entregado_at end,
    cancelado_at  = case when p_estado = 'cancelado' then now() else cancelado_at end,
    motivo_cancelacion = case when p_estado = 'cancelado' then nullif(trim(p_motivo), '') else motivo_cancelacion end,
    eta_entrega_at = case
      when p_estado = 'listo' and tipo_entrega = 'domicilio' then now() + make_interval(mins => minutos_reparto(anillo))
      when p_estado = 'listo' then now()
      when p_estado = 'en_camino' then now() + make_interval(mins => minutos_reparto(anillo))
      else eta_entrega_at end
  where id = v_p.id
  returning * into v_p;
  return v_p;
end $$;

-- El vecino (con cuenta iniciada) pide crédito de confianza a un comercio
create or replace function public.solicitar_fiado(p_comercio uuid, p_mensaje text default null)
returns public.cuentas_fiado
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_per  public.perfiles;
  v_com  public.comercios;
  v_c    public.cuentas_fiado;
begin
  if not public.es_cuenta_real() then raise exception 'Iniciá sesión para solicitar crédito'; end if;
  select * into v_com from comercios where id = p_comercio;
  if not found or v_com.estado_aprobacion <> 'activo' or not v_com.acepta_fiado then
    raise exception 'Este comercio no está dando fiado';
  end if;
  if v_com.owner_id = v_uid then raise exception 'No podés pedirte fiado a vos mismo'; end if;
  select * into v_per from perfiles where id = v_uid;

  select * into v_c from cuentas_fiado where comercio_id = p_comercio and cliente_id = v_uid for update;
  if found then
    if v_c.estado = 'rechazado' and v_c.updated_at < now() - interval '7 days' then
      update cuentas_fiado set estado = 'pendiente', mensaje_cliente = nullif(trim(p_mensaje), '')
       where id = v_c.id returning * into v_c;
      return v_c;
    end if;
    raise exception '%', case v_c.estado
      when 'pendiente' then 'Tu solicitud ya está en revisión'
      when 'rechazado' then 'Tu solicitud fue rechazada. Podés volver a intentarlo en unos días.'
      else 'Ya tenés una libreta con este comercio' end;
  end if;

  insert into cuentas_fiado (comercio_id, cliente_id, cliente_nombre, cliente_telefono, colonia_id, pasaje, casa, mensaje_cliente)
  values (p_comercio, v_uid, v_per.nombre, v_per.telefono, v_per.colonia_id, v_per.pasaje, v_per.casa, nullif(trim(p_mensaje), ''))
  returning * into v_c;
  return v_c;
end $$;

-- El comercio aprueba, rechaza, pausa, reactiva o cambia el límite
create or replace function public.gestionar_cuenta_fiado(
  p_cuenta uuid, p_estado text, p_limite numeric default null, p_frecuencia text default null, p_notas text default null)
returns public.cuentas_fiado
language plpgsql security definer set search_path = public as $$
declare v_c public.cuentas_fiado;
begin
  select * into v_c from cuentas_fiado where id = p_cuenta for update;
  if not found then raise exception 'Cuenta no encontrada'; end if;
  if not (public.es_admin() or exists (select 1 from comercios where id = v_c.comercio_id and owner_id = auth.uid())) then
    raise exception 'Sin permiso';
  end if;
  if p_estado not in ('activo','pausado','rechazado') then raise exception 'Estado inválido'; end if;
  if p_estado = 'rechazado' and v_c.estado <> 'pendiente' then raise exception 'Solo se rechazan solicitudes pendientes. Usá Pausar.'; end if;
  if p_estado = 'activo' and coalesce(p_limite, v_c.limite_credito) <= 0 then raise exception 'Asigná un límite de crédito mayor a $0'; end if;
  if p_limite is not null and p_limite < 0 then raise exception 'Límite inválido'; end if;

  update cuentas_fiado set
    estado = p_estado,
    limite_credito = coalesce(p_limite, limite_credito),
    frecuencia_pago = coalesce(nullif(p_frecuencia, ''), frecuencia_pago),
    notas_comercio = coalesce(p_notas, notas_comercio)
  where id = p_cuenta returning * into v_c;
  return v_c;
end $$;

-- Cargo manual (compra presencial) o abono, en una sola transacción
create or replace function public.registrar_movimiento_fiado(
  p_cuenta uuid, p_tipo text, p_monto numeric, p_metodo text default null,
  p_descripcion text default null, p_validar_limite boolean default true)
returns public.movimientos_fiado
language plpgsql security definer set search_path = public as $$
declare
  v_c       public.cuentas_fiado;
  v_monto   numeric := round(p_monto, 2);
  v_desc    text := nullif(trim(p_descripcion), '');
  v_m       public.movimientos_fiado;
begin
  if p_tipo not in ('cargo_manual','abono') then raise exception 'Tipo de movimiento inválido'; end if;
  if v_monto is null or v_monto <= 0 then raise exception 'El monto debe ser mayor a $0'; end if;

  select * into v_c from cuentas_fiado where id = p_cuenta for update;
  if not found then raise exception 'Cuenta no encontrada'; end if;
  if not (public.es_admin() or exists (select 1 from comercios where id = v_c.comercio_id and owner_id = auth.uid())) then
    raise exception 'Sin permiso';
  end if;

  if p_tipo = 'cargo_manual' then
    if v_c.estado <> 'activo' then raise exception 'La libreta no está activa'; end if;
    if p_validar_limite and v_c.saldo_actual + v_monto > v_c.limite_credito then
      raise exception 'Supera el límite: disponible $%', to_char(v_c.limite_credito - v_c.saldo_actual, 'FM999990.00');
    end if;
    update cuentas_fiado set saldo_actual = saldo_actual + v_monto where id = v_c.id returning * into v_c;
  else
    if coalesce(p_metodo, '') not in ('efectivo','transferencia') then raise exception 'Indicá si el abono fue en efectivo o transferencia'; end if;
    if v_c.saldo_actual <= 0 then raise exception 'Esta libreta no tiene saldo pendiente'; end if;
    if v_monto > v_c.saldo_actual then
      v_desc := coalesce(v_desc || ' · ', '') || 'Ajustado al saldo (entregó $' || to_char(v_monto, 'FM999990.00') || ')';
      v_monto := v_c.saldo_actual;
    end if;
    update cuentas_fiado set saldo_actual = saldo_actual - v_monto where id = v_c.id returning * into v_c;
  end if;

  insert into movimientos_fiado (cuenta_fiado_id, tipo, monto, metodo_abono, descripcion, saldo_resultante, registrado_por)
  values (v_c.id, p_tipo, v_monto, case when p_tipo = 'abono' then p_metodo end, v_desc, v_c.saldo_actual, auth.uid())
  returning * into v_m;
  return v_m;
end $$;

-- Seguridad: solo lectura desde la app; todo cambio pasa por RPC
alter table public.cuentas_fiado     enable row level security;
alter table public.movimientos_fiado enable row level security;
drop policy if exists fiado_cuentas_leer on public.cuentas_fiado;
drop policy if exists fiado_movimientos_leer on public.movimientos_fiado;
create policy fiado_cuentas_leer on public.cuentas_fiado for select
  using (cliente_id = auth.uid() or public.es_dueno_comercio(comercio_id) or public.es_admin());
create policy fiado_movimientos_leer on public.movimientos_fiado for select
  using (exists (select 1 from public.cuentas_fiado c where c.id = cuenta_fiado_id));

revoke execute on function public.solicitar_fiado(uuid, text) from anon, public;
revoke execute on function public.gestionar_cuenta_fiado(uuid, text, numeric, text, text) from anon, public;
revoke execute on function public.registrar_movimiento_fiado(uuid, text, numeric, text, text, boolean) from anon, public;
grant execute on function public.solicitar_fiado(uuid, text) to authenticated;
grant execute on function public.gestionar_cuenta_fiado(uuid, text, numeric, text, text) to authenticated;
grant execute on function public.registrar_movimiento_fiado(uuid, text, numeric, text, text, boolean) to authenticated;

-- Realtime
do $$
declare t text;
begin
  foreach t in array array['cuentas_fiado','movimientos_fiado'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
