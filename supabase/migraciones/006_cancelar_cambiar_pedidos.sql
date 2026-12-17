-- =============================================================================
-- Migración 006 · Cancelar (con motivo), regresar y cambiar pedidos
-- Requiere 001 a 005. Re-ejecutable. (Una instalación nueva solo necesita schema.sql.)
-- =============================================================================

-- 006: quién canceló, pedidos de cambio/cancelación del cliente y modificaciones
alter table public.pedidos add column if not exists cancelado_por text;
alter table public.pedidos drop constraint if exists pedidos_cancelado_por_check;
alter table public.pedidos add constraint pedidos_cancelado_por_check check (cancelado_por is null or cancelado_por in ('cliente','comercio','repartidor','admin'));
alter table public.pedidos add column if not exists solicitud_cliente text;
alter table public.pedidos drop constraint if exists pedidos_solicitud_cliente_check;
alter table public.pedidos add constraint pedidos_solicitud_cliente_check check (solicitud_cliente is null or solicitud_cliente in ('cancelar','cambiar'));
alter table public.pedidos add column if not exists solicitud_motivo text;
alter table public.pedidos add column if not exists solicitud_at timestamptz;
alter table public.pedidos add column if not exists solicitud_respuesta text;
alter table public.pedidos add column if not exists veces_modificado int not null default 0;
alter table public.pedidos add column if not exists modificado_at timestamptz;
alter table public.pedidos add column if not exists ultimo_cambio text;

-- RPC actualizar_estado_pedido: el negocio siempre da motivo; se guarda quién canceló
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
  if not v_ok then
    if p_estado = 'cancelado' and v_p.cliente_id = v_uid then
      raise exception 'El negocio ya empezó tu pedido. Pedile que lo cancele desde "Pedir un cambio o cancelar".';
    end if;
    raise exception 'No podés cambiar este pedido a "%"', p_estado;
  end if;
  -- 006: el negocio siempre dice por qué cancela (el vecino lo ve)
  if p_estado = 'cancelado' and (v_dueno or v_admin) and v_p.cliente_id <> v_uid and char_length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Contale al vecino por qué cancelás';
  end if;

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
    motivo_cancelacion = case when p_estado = 'cancelado' then left(nullif(trim(p_motivo), ''), 300) else motivo_cancelacion end,
    cancelado_por = case when p_estado <> 'cancelado' then cancelado_por
                         when v_p.cliente_id = v_uid then 'cliente'
                         when v_dueno then 'comercio' when v_rep then 'repartidor' else 'admin' end,
    solicitud_cliente = case when p_estado in ('cancelado','entregado','en_camino') then null else solicitud_cliente end,
    eta_entrega_at = case
      when p_estado = 'listo' and tipo_entrega = 'domicilio' then now() + make_interval(mins => minutos_reparto(anillo))
      when p_estado = 'listo' then now()
      when p_estado = 'en_camino' then now() + make_interval(mins => minutos_reparto(anillo))
      else eta_entrega_at end
  where id = v_p.id
  returning * into v_p;
  return v_p;
end $$;

-- =============================================================================
-- 9f. CANCELAR, REGRESAR Y CAMBIAR PEDIDOS  (migración 006, re-ejecutable)
--   · El vecino cancela solo mientras el pedido está "recibido"; después pide al negocio
--     que lo cancele o que le deje cambiarlo (solicitud_cliente), con su motivo.
--   · El vecino cambia los productos de su pedido mientras está "recibido"
--     (stock, envío gratis y fiado se recalculan en el servidor).
--   · El negocio regresa un pedido un paso (listo → preparando → recibido) para
--     corregir algo, y responde las solicitudes del vecino.
-- =============================================================================

-- El vecino pide cancelar o cambiar un pedido que el negocio ya empezó
create or replace function public.solicitar_cambio_pedido(p_pedido uuid, p_tipo text, p_motivo text)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  if p_tipo not in ('cancelar','cambiar') then raise exception 'Solicitud no válida'; end if;
  if char_length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Contale al negocio qué necesitás'; end if;
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or v_p.cliente_id <> auth.uid() then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado = 'recibido' then raise exception 'Tu pedido todavía no empezó: podés cambiarlo o cancelarlo vos mismo'; end if;
  if v_p.estado not in ('preparando','listo') then raise exception 'Tu pedido ya va en camino o está cerrado'; end if;
  update pedidos set solicitud_cliente = p_tipo, solicitud_motivo = left(trim(p_motivo), 200),
         solicitud_at = now(), solicitud_respuesta = null
   where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- El negocio regresa el pedido un paso para corregir algo
create or replace function public.revertir_estado_pedido(p_pedido uuid, p_motivo text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p public.pedidos;
  v_nuevo text;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.es_dueno_comercio(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede regresar el pedido'; end if;
  v_nuevo := case v_p.estado when 'preparando' then 'recibido' when 'listo' then 'preparando' end;
  if v_nuevo is null then raise exception 'Este pedido ya no se puede regresar (ya salió o está cerrado)'; end if;
  update pedidos set estado = v_nuevo,
         preparando_at = case when v_nuevo = 'recibido' then null else preparando_at end,
         listo_at = null,
         ultimo_cambio = left('El negocio lo regresó a "' || case v_nuevo when 'recibido' then 'Recibido' else 'En preparación' end || '"'
                         || coalesce(': ' || nullif(trim(p_motivo), ''), ''), 300),
         modificado_at = now()
   where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- El negocio responde la solicitud del vecino
create or replace function public.responder_solicitud_pedido(p_pedido uuid, p_aceptar boolean, p_respuesta text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.es_dueno_comercio(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede responder'; end if;
  if v_p.solicitud_cliente is null then raise exception 'Este pedido no tiene solicitudes pendientes'; end if;
  if not p_aceptar then
    update pedidos set solicitud_cliente = null,
           solicitud_respuesta = left(coalesce(nullif(trim(p_respuesta), ''), 'El negocio no pudo aceptarlo'), 200)
     where id = v_p.id returning * into v_p;
    return v_p;
  end if;
  if v_p.solicitud_cliente = 'cancelar' then
    perform public.actualizar_estado_pedido(v_p.id, 'cancelado', 'Cancelado a pedido del cliente: ' || coalesce(v_p.solicitud_motivo, ''));
    update pedidos set cancelado_por = 'cliente', solicitud_cliente = null where id = v_p.id returning * into v_p;
  else
    if v_p.estado not in ('preparando','listo') then raise exception 'El pedido ya no se puede cambiar'; end if;
    update pedidos set estado = 'recibido', preparando_at = null, listo_at = null, solicitud_cliente = null,
           solicitud_respuesta = left(coalesce(nullif(trim(p_respuesta), ''), 'Listo, ya podés cambiar tu pedido'), 200),
           ultimo_cambio = 'El negocio aceptó que el cliente cambie el pedido', modificado_at = now()
     where id = v_p.id returning * into v_p;
  end if;
  return v_p;
end $$;

-- El vecino cambia los productos de su pedido mientras está "recibido"
create or replace function public.modificar_pedido(p_pedido uuid, p_items jsonb)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p        public.pedidos;
  v_com      public.comercios;
  v_item     jsonb;
  v_prod     public.productos_servicios;
  v_cant     int;
  v_subtotal numeric := 0;
  v_combo    boolean := false;
  v_lineas   jsonb := '[]'::jsonb;
  v_gratis   boolean := false;
  v_costo    numeric := 0;
  v_subsidio numeric := 0;
  v_total    numeric;
  v_cuenta   public.cuentas_fiado;
  v_delta    numeric;
  v_detalle  text;
  v_paga     numeric;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or v_p.cliente_id <> auth.uid() then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado <> 'recibido' then
    raise exception 'El negocio ya empezó tu pedido. Pedile un cambio desde "Pedir un cambio o cancelar".';
  end if;
  if v_p.veces_modificado >= 5 then raise exception 'Ya cambiaste este pedido 5 veces. Si necesitás otra cosa, cancelalo y hacé uno nuevo.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no puede quedar vacío. Si ya no lo querés, cancelalo.';
  end if;
  if jsonb_array_length(p_items) > 40 then raise exception 'Demasiados productos'; end if;
  select * into v_com from comercios where id = v_p.comercio_id;

  -- Devuelve el stock del pedido anterior
  update productos_servicios ps set stock = ps.stock + i.cantidad
    from pedido_items i
   where i.pedido_id = v_p.id and i.producto_id = ps.id and ps.stock is not null;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_cant := (v_item ->> 'cantidad')::int;
    if v_cant is null or v_cant < 1 or v_cant > 99 then raise exception 'Cantidad inválida'; end if;
    select * into v_prod from productos_servicios
     where id = (v_item ->> 'producto_id')::uuid and comercio_id = v_com.id for update;
    if not found or not v_prod.activo or v_prod.tipo <> 'producto' then raise exception 'Un producto ya no está disponible'; end if;
    if v_prod.stock is not null then
      if v_prod.stock < v_cant then raise exception 'Solo quedan % de "%"', v_prod.stock, v_prod.nombre; end if;
      update productos_servicios set stock = stock - v_cant where id = v_prod.id;
    end if;
    v_subtotal := v_subtotal + v_prod.precio * v_cant;
    if v_prod.incluye_envio_gratis then v_combo := true; end if;
    v_lineas := v_lineas || jsonb_build_object('producto_id', v_prod.id, 'nombre', v_prod.nombre, 'precio', v_prod.precio, 'cantidad', v_cant);
  end loop;

  -- Envío gratis: mismas reglas que al crear el pedido
  if v_p.tipo_entrega = 'domicilio' then
    v_gratis := (v_com.envio_gratis_siempre
                 or (v_com.envio_gratis_minimo is not null and v_subtotal >= v_com.envio_gratis_minimo)
                 or v_combo)
                and (not v_com.envio_gratis_solo_local or v_p.anillo = 'local');
    if v_gratis then v_costo := 0; v_subsidio := v_p.tarifa_envio_base; else v_costo := v_p.tarifa_envio_base; v_subsidio := 0; end if;
  end if;
  v_total := v_subtotal + v_costo;
  select string_agg((l ->> 'cantidad') || '× ' || (l ->> 'nombre'), ', ') into v_detalle from jsonb_array_elements(v_lineas) l;

  -- Fiado: ajusta la libreta por la diferencia
  v_delta := v_total - v_p.total;
  if v_p.metodo_pago = 'fiado' and v_delta <> 0 then
    select * into v_cuenta from cuentas_fiado where comercio_id = v_com.id and cliente_id = v_p.cliente_id for update;
    if not found then raise exception 'No se encontró tu cuenta de fiado'; end if;
    if v_delta > 0 and v_delta > v_cuenta.limite_credito - v_cuenta.saldo_actual then
      raise exception 'Con el cambio te pasás de tu crédito disponible ($%). Quitá algo o cancelá y pagá con otro método.',
        to_char(greatest(v_cuenta.limite_credito - v_cuenta.saldo_actual, 0), 'FM999990.00');
    end if;
    update cuentas_fiado set saldo_actual = greatest(saldo_actual + v_delta, 0) where id = v_cuenta.id returning * into v_cuenta;
    insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
    values (v_cuenta.id, v_p.id, case when v_delta > 0 then 'cargo_pedido' else 'anulacion' end, abs(v_delta),
            'Pedido #' || v_p.codigo_retiro || ' cambiado: ' || v_detalle, v_cuenta.saldo_actual, auth.uid());
  end if;

  delete from pedido_items where pedido_id = v_p.id;
  insert into pedido_items (pedido_id, producto_id, nombre, precio_unitario, cantidad, subtotal)
  select v_p.id, (l ->> 'producto_id')::uuid, l ->> 'nombre', (l ->> 'precio')::numeric,
         (l ->> 'cantidad')::int, (l ->> 'precio')::numeric * (l ->> 'cantidad')::int
    from jsonb_array_elements(v_lineas) l;

  v_paga := case when v_p.metodo_pago = 'efectivo' and v_p.paga_con >= v_total then v_p.paga_con end;
  update pedidos set
    subtotal = v_subtotal, total = v_total, costo_envio_cliente = v_costo, subsidio_envio_comercio = v_subsidio,
    paga_con = v_paga, vuelto = case when v_paga is not null then v_paga - v_total end,
    pago_verificado = case when metodo_pago = 'transferencia' and v_total <> v_p.total then false else pago_verificado end,
    veces_modificado = veces_modificado + 1, modificado_at = now(), solicitud_cliente = null,
    ultimo_cambio = left('El cliente cambió el pedido: ' || v_detalle ||
                    case when v_p.metodo_pago = 'transferencia' and v_total > v_p.total
                         then ' (el total subió $' || to_char(v_total - v_p.total, 'FM990.00') || ': cobrale la diferencia)' else '' end, 300)
  where id = v_p.id returning * into v_p;
  return v_p;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.solicitar_cambio_pedido(uuid, text, text)',
    'public.revertir_estado_pedido(uuid, text)',
    'public.responder_solicitud_pedido(uuid, boolean, text)',
    'public.modificar_pedido(uuid, jsonb)'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
-- ============================ FIN 9f =========================================
