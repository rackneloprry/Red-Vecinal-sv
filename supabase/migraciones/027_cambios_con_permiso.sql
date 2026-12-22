-- =============================================================================
-- Migración 027 · Nadie cambia un pedido sin permiso del vecino. Re-ejecutable.
--   · El negocio (dueño o empleados) ya no cambia el pedido: PROPONE el cambio y el vecino
--     lo acepta, lo rechaza o prefiere cambiarlo él mismo. Solo el coordinador lo aplica directo.
--   · El vecino cambia su pedido solo mientras está "Recibido" y dentro de un tiempo máximo
--     (config_red.minutos_cambio_cliente, 10 por defecto). Después, o si ya está "En
--     preparación", tiene que pedírselo al negocio; si el negocio acepta, le abre otra ventana.
--   · Con una propuesta sin responder el pedido no puede salir ni entregarse.
-- =============================================================================

alter table public.pedidos add column if not exists propuesta_comercio jsonb;
alter table public.pedidos add column if not exists cambio_autorizado_hasta timestamptz;

insert into public.config_red (clave, valor) values ('minutos_cambio_cliente', '10')
on conflict (clave) do nothing;

create or replace function public.minutos_cambio_cliente() returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select case when jsonb_typeof(valor) = 'number' then (valor #>> '{}')::int end from config_red where clave = 'minutos_cambio_cliente'), 10)
$$;

-- ¿Hasta cuándo puede el vecino cambiar su pedido él solo?
create or replace function public.cambio_cliente_hasta(p public.pedidos) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when p.estado <> 'recibido' then null
              else greatest(p.created_at + make_interval(mins => public.minutos_cambio_cliente()), coalesce(p.cambio_autorizado_hasta, '-infinity'::timestamptz)) end
$$;

-- ---------- El vecino cambia su pedido (con tiempo máximo) ----------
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
  if not found or not (v_p.cliente_id = auth.uid() or public.es_admin()) then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado <> 'recibido' then
    raise exception 'El negocio ya empezó tu pedido. Pedile un cambio desde "Pedir un cambio o cancelar".';
  end if;
  if not public.es_admin() and now() > public.cambio_cliente_hasta(v_p) then
    raise exception 'Ya pasó el tiempo para cambiar tu pedido. Pedile el cambio al negocio desde "Pedir un cambio o cancelar".';
  end if;
  if v_p.propuesta_comercio is not null then raise exception 'El negocio te propuso un cambio. Respondelo primero.'; end if;
  if v_p.veces_modificado >= 5 then raise exception 'Ya cambiaste este pedido 5 veces. Si necesitás otra cosa, cancelalo y hacé uno nuevo.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pedido no puede quedar vacío. Si ya no lo querés, cancelalo.';
  end if;
  if jsonb_array_length(p_items) > 40 then raise exception 'Demasiados productos'; end if;
  select * into v_com from comercios where id = v_p.comercio_id;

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

  if v_p.tipo_entrega = 'domicilio' then
    v_gratis := (v_com.envio_gratis_siempre
                 or (v_com.envio_gratis_minimo is not null and v_subtotal >= v_com.envio_gratis_minimo)
                 or v_combo)
                and (not v_com.envio_gratis_solo_local or v_p.anillo = 'local');
    if v_gratis then v_costo := 0; v_subsidio := v_p.tarifa_envio_base; else v_costo := v_p.tarifa_envio_base; v_subsidio := 0; end if;
  end if;
  v_total := v_subtotal + v_costo;
  select string_agg((l ->> 'cantidad') || '× ' || (l ->> 'nombre'), ', ') into v_detalle from jsonb_array_elements(v_lineas) l;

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
    ultimo_cambio = left(case when public.es_admin() and v_p.cliente_id <> auth.uid() then 'La coordinación cambió el pedido: ' else 'El cliente cambió el pedido: ' end || v_detalle ||
                    case when v_p.metodo_pago = 'transferencia' and v_total > v_p.total
                         then ' (el total subió $' || to_char(v_total - v_p.total, 'FM990.00') || ': cobrale la diferencia)' else '' end, 300)
  where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- ---------- El vecino pide permiso (ahora también en "Recibido" si se le acabó el tiempo) ----------
create or replace function public.solicitar_cambio_pedido(p_pedido uuid, p_tipo text, p_motivo text)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  if p_tipo not in ('cancelar','cambiar') then raise exception 'Solicitud no válida'; end if;
  if char_length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'Contale al negocio qué necesitás'; end if;
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or v_p.cliente_id <> auth.uid() then raise exception 'Pedido no encontrado'; end if;
  if v_p.estado = 'recibido' and (p_tipo = 'cancelar' or now() <= public.cambio_cliente_hasta(v_p)) then
    raise exception 'Tu pedido todavía no empezó: podés cambiarlo o cancelarlo vos mismo';
  end if;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Tu pedido ya va en camino o está cerrado'; end if;
  update pedidos set solicitud_cliente = p_tipo, solicitud_motivo = left(trim(p_motivo), 200),
         solicitud_at = now(), solicitud_respuesta = null
   where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- ---------- El negocio responde: si acepta un cambio, le abre al vecino otra ventana ----------
create or replace function public.responder_solicitud_pedido(p_pedido uuid, p_aceptar boolean, p_respuesta text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede responder'; end if;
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
    if v_p.estado not in ('recibido','preparando','listo') then raise exception 'El pedido ya no se puede cambiar'; end if;
    update pedidos set estado = 'recibido', preparando_at = null, listo_at = null, solicitud_cliente = null, propuesta_comercio = null,
           cambio_autorizado_hasta = now() + make_interval(mins => public.minutos_cambio_cliente()),
           solicitud_respuesta = left(coalesce(nullif(trim(p_respuesta), ''), 'Listo, ya podés cambiar tu pedido'), 200),
           ultimo_cambio = 'El negocio aceptó que el cliente cambie el pedido', modificado_at = now()
     where id = v_p.id returning * into v_p;
  end if;
  return v_p;
end $$;

-- ---------- Aplicar un cambio del negocio (solo por dentro: con permiso del vecino o del coordinador) ----------
create or replace function public.aplicar_cambio_comercio(p_pedido uuid, p_items jsonb, p_motivo text, p_quien text)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p        public.pedidos;
  v_it       public.pedido_items;
  v_nueva    int;
  v_quitado  text := '';
  v_subtotal numeric;
  v_total    numeric;
  v_delta    numeric;
  v_cuenta   public.cuentas_fiado;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Este pedido ya salió o está cerrado'; end if;
  for v_it in select * from pedido_items where pedido_id = v_p.id for update loop
    select (x ->> 'cantidad')::int into v_nueva from jsonb_array_elements(p_items) x where (x ->> 'id')::uuid = v_it.id;
    if v_nueva is null or v_nueva = v_it.cantidad then continue; end if;
    if v_nueva < 0 or v_nueva > v_it.cantidad then raise exception 'Solo se pueden quitar productos o bajar cantidades'; end if;
    if v_it.producto_id is not null then
      update productos_servicios set stock = stock + (v_it.cantidad - v_nueva) where id = v_it.producto_id and stock is not null;
    end if;
    v_quitado := v_quitado || case when v_quitado = '' then '' else ', ' end ||
                 case when v_nueva = 0 then 'sin ' || v_it.nombre else v_nueva || '× ' || v_it.nombre || ' (eran ' || v_it.cantidad || ')' end;
    if v_nueva = 0 then delete from pedido_items where id = v_it.id;
    else update pedido_items set cantidad = v_nueva, subtotal = precio_unitario * v_nueva where id = v_it.id; end if;
  end loop;
  if v_quitado = '' then raise exception 'No hay nada que cambiar'; end if;
  if not exists (select 1 from pedido_items where pedido_id = v_p.id) then raise exception 'Si no queda ningún producto, mejor cancelá el pedido'; end if;

  select coalesce(sum(subtotal), 0) into v_subtotal from pedido_items where pedido_id = v_p.id;
  v_total := v_subtotal + v_p.costo_envio_cliente;
  v_delta := v_total - v_p.total;
  if v_p.metodo_pago = 'fiado' and v_delta < 0 then
    select * into v_cuenta from cuentas_fiado where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id for update;
    if found then
      update cuentas_fiado set saldo_actual = greatest(saldo_actual + v_delta, 0) where id = v_cuenta.id returning * into v_cuenta;
      insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
      values (v_cuenta.id, v_p.id, 'anulacion', abs(v_delta), 'Pedido #' || v_p.codigo_retiro || ': se quitó ' || v_quitado, v_cuenta.saldo_actual, auth.uid());
    end if;
  end if;
  update pedidos set subtotal = v_subtotal, total = v_total, propuesta_comercio = null,
         vuelto = case when metodo_pago = 'efectivo' and paga_con is not null then paga_con - v_total else vuelto end,
         modificado_at = now(),
         ultimo_cambio = left(p_quien || ': ' || v_quitado || coalesce(' — ' || nullif(trim(p_motivo), ''), '') ||
                         case when metodo_pago = 'transferencia' and v_delta < 0 then ' (te devuelve $' || to_char(-v_delta, 'FM990.00') || ')' else '' end, 300)
   where id = v_p.id returning * into v_p;
  return v_p;
end $$;
revoke execute on function public.aplicar_cambio_comercio(uuid, jsonb, text, text) from public, anon, authenticated;

-- ---------- El negocio PROPONE el cambio (el pedido no cambia hasta que el vecino acepte) ----------
create or replace function public.comercio_editar_pedido(p_pedido uuid, p_items jsonb, p_motivo text default null)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_p       public.pedidos;
  v_it      public.pedido_items;
  v_nueva   int;
  v_detalle text := '';
  v_menos   numeric := 0;
  v_quedan  int := 0;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede proponer cambios'; end if;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Este pedido ya salió o está cerrado'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Cambios no válidos'; end if;
  if public.es_admin() or v_p.cliente_id = auth.uid() then
    return public.aplicar_cambio_comercio(p_pedido, p_items, p_motivo, case when public.es_admin() then 'La coordinación cambió el pedido' else 'El negocio cambió tu pedido' end);
  end if;
  if v_p.propuesta_comercio is not null then raise exception 'Ya le mandaste una propuesta al vecino. Esperá su respuesta.'; end if;
  for v_it in select * from pedido_items where pedido_id = v_p.id loop
    select (x ->> 'cantidad')::int into v_nueva from jsonb_array_elements(p_items) x where (x ->> 'id')::uuid = v_it.id;
    if v_nueva is null then v_nueva := v_it.cantidad; end if;
    if v_nueva < 0 or v_nueva > v_it.cantidad then raise exception 'Solo podés quitar productos o bajar cantidades. Para agregar, que el vecino cambie su pedido.'; end if;
    if v_nueva > 0 then v_quedan := v_quedan + 1; end if;
    if v_nueva <> v_it.cantidad then
      v_menos := v_menos + v_it.precio_unitario * (v_it.cantidad - v_nueva);
      v_detalle := v_detalle || case when v_detalle = '' then '' else ', ' end ||
                   case when v_nueva = 0 then 'sin ' || v_it.nombre else v_nueva || '× ' || v_it.nombre || ' (eran ' || v_it.cantidad || ')' end;
    end if;
  end loop;
  if v_detalle = '' then raise exception 'No cambiaste nada'; end if;
  if v_quedan = 0 then raise exception 'Si no queda ningún producto, mejor cancelá el pedido'; end if;
  update pedidos set
    propuesta_comercio = jsonb_build_object('items', p_items, 'detalle', v_detalle, 'motivo', nullif(left(trim(coalesce(p_motivo, '')), 200), ''),
                                            'total_nuevo', round(v_p.total - v_menos, 2), 'at', now(), 'por', auth.uid()),
    ultimo_cambio = left('El negocio propone: ' || v_detalle || ' (esperando que el vecino acepte)', 300),
    modificado_at = now()
  where id = v_p.id returning * into v_p;
  return v_p;
end $$;

-- ---------- El vecino responde la propuesta ----------
-- p_respuesta: 'aceptar' | 'rechazar' | 'cambiar_yo' (el vecino cambia su pedido él mismo)
create or replace function public.responder_propuesta_pedido(p_pedido uuid, p_respuesta text)
returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_prop jsonb;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found or not (v_p.cliente_id = auth.uid() or public.es_admin()) then raise exception 'Pedido no encontrado'; end if;
  v_prop := v_p.propuesta_comercio;
  if v_prop is null then raise exception 'Este pedido no tiene propuestas pendientes'; end if;
  if p_respuesta = 'aceptar' then
    return public.aplicar_cambio_comercio(p_pedido, v_prop -> 'items', v_prop ->> 'motivo', 'Cambio aceptado por el vecino');
  elsif p_respuesta = 'rechazar' then
    update pedidos set propuesta_comercio = null, modificado_at = now(),
           ultimo_cambio = left('El cliente no aceptó el cambio (' || (v_prop ->> 'detalle') || '). Escribile por el chat o cancelá el pedido.', 300)
     where id = v_p.id returning * into v_p;
  elsif p_respuesta = 'cambiar_yo' then
    if v_p.estado not in ('recibido','preparando','listo') then raise exception 'El pedido ya no se puede cambiar'; end if;
    update pedidos set estado = 'recibido', preparando_at = null, listo_at = null, propuesta_comercio = null, solicitud_cliente = null,
           cambio_autorizado_hasta = now() + make_interval(mins => public.minutos_cambio_cliente()), modificado_at = now(),
           ultimo_cambio = 'El cliente va a cambiar su pedido (el negocio se lo propuso)'
     where id = v_p.id returning * into v_p;
  else
    raise exception 'Respuesta no válida';
  end if;
  return v_p;
end $$;

-- ---------- Con una propuesta pendiente el pedido no sale ----------
create or replace function public.pedido_propuesta_pendiente() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.estado is distinct from old.estado then
    if old.propuesta_comercio is not null and new.propuesta_comercio is not null and new.estado in ('en_camino','entregado') then
      raise exception 'El vecino todavía no respondió el cambio que le propusiste. Esperá su respuesta o escribile por el chat.';
    end if;
    if new.estado = 'cancelado' then new.propuesta_comercio := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists pedidos_propuesta_pendiente on public.pedidos;
create trigger pedidos_propuesta_pendiente before update of estado on public.pedidos
for each row execute function public.pedido_propuesta_pendiente();

-- ---------- Ajuste del coordinador: minutos para que el vecino cambie su pedido ----------
create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos', 'soporte_whatsapp', 'resenas_publicas', 'resenas_para_comercios', 'resenas_activas', 'minutos_cambio_cliente') then raise exception 'Ajuste desconocido'; end if;
  if p_clave = 'soporte_whatsapp' and not (p_valor = 'null'::jsonb or (jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '^[0-9]{8,15}$')) then
    raise exception 'Escribí el número con código de país, solo números (ej. 50370000000)';
  end if;
  if p_clave in ('resenas_publicas', 'resenas_para_comercios', 'resenas_activas') and jsonb_typeof(p_valor) <> 'boolean' then raise exception 'Valor no válido'; end if;
  if p_clave = 'minutos_cambio_cliente' and not (jsonb_typeof(p_valor) = 'number' and (p_valor #>> '{}')::numeric between 0 and 60 and (p_valor #>> '{}')::numeric = floor((p_valor #>> '{}')::numeric)) then
    raise exception 'Elegí entre 0 y 60 minutos';
  end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;

revoke execute on function public.minutos_cambio_cliente(), public.cambio_cliente_hasta(public.pedidos),
  public.responder_propuesta_pedido(uuid, text), public.modificar_pedido(uuid, jsonb), public.solicitar_cambio_pedido(uuid, text, text),
  public.responder_solicitud_pedido(uuid, boolean, text), public.comercio_editar_pedido(uuid, jsonb, text), public.admin_config(text, jsonb) from public, anon;
grant execute on function public.minutos_cambio_cliente(), public.cambio_cliente_hasta(public.pedidos),
  public.responder_propuesta_pedido(uuid, text), public.modificar_pedido(uuid, jsonb), public.solicitar_cambio_pedido(uuid, text, text),
  public.responder_solicitud_pedido(uuid, boolean, text), public.comercio_editar_pedido(uuid, jsonb, text), public.admin_config(text, jsonb) to authenticated;
revoke execute on function public.pedido_propuesta_pendiente() from public, anon, authenticated;

-- ---------- Chat: la misma cuenta puede ser vecino y dueño (escribe "como" la pantalla en que está) ----------
drop function if exists public.enviar_mensaje_pedido(uuid, text, text, int);
create or replace function public.enviar_mensaje_pedido(p_pedido uuid, p_texto text default null, p_audio text default null, p_duracion int default null, p_rol text default null)
returns public.mensajes_pedido language plpgsql security definer set search_path = public as $$
declare v_p public.pedidos; v_rol text; v_m public.mensajes_pedido; v_nombre text;
begin
  select * into v_p from pedidos where id = p_pedido;
  if not found then raise exception 'Pedido no encontrado'; end if;
  v_rol := case
    when p_rol = 'cliente' and v_p.cliente_id = auth.uid() then 'cliente'
    when p_rol = 'comercio' and public.puede_atender(v_p.comercio_id) then 'comercio'
    when p_rol = 'repartidor' and v_p.repartidor_id = auth.uid() then 'repartidor'
    when p_rol is not null and p_rol not in ('cliente','comercio','repartidor') then null
    when v_p.cliente_id = auth.uid() then 'cliente'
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
revoke execute on function public.enviar_mensaje_pedido(uuid, text, text, int, text) from public, anon;
grant execute on function public.enviar_mensaje_pedido(uuid, text, text, int, text) to authenticated;
