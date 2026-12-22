-- =============================================================================
-- Migración 019 · Empleados de un negocio. Re-ejecutable.
-- Un matrimonio con local de licuados y papelería tiene empleados que atienden con su
-- propio teléfono. El dueño invita con un enlace (red-vecinal.online/equipo?e=CODIGO) a un
-- negocio. El empleado puede: ver y atender pedidos, responder preguntas y traspasos,
-- atender turnos (citas), abrir/cerrar la tienda y poner la fila. Con permiso, también el
-- inventario y precios. NO puede: datos del negocio, fiado, compras a proveedores, números,
-- invitaciones ni empleados. El dueño lo quita cuando quiera (y el empleado puede salirse).
-- =============================================================================

create table if not exists public.empleados_comercio (
  id               uuid primary key default gen_random_uuid(),
  comercio_id      uuid not null references public.comercios(id) on delete cascade,
  user_id          uuid references public.perfiles(id) on delete cascade,
  nombre           text not null check (char_length(trim(nombre)) between 2 and 60),
  codigo           text unique,
  puede_inventario boolean not null default false,
  estado           text not null default 'invitado' check (estado in ('invitado','activo')),
  invitado_por     uuid references public.perfiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  aceptado_at      timestamptz
);
create unique index if not exists empleados_unico_idx on public.empleados_comercio (comercio_id, user_id) where user_id is not null;
create index if not exists empleados_user_idx on public.empleados_comercio (user_id) where estado = 'activo';
alter table public.empleados_comercio enable row level security;
drop policy if exists empleados_leer on public.empleados_comercio;
create policy empleados_leer on public.empleados_comercio for select
  using (public.es_dueno_comercio(comercio_id) or user_id = auth.uid() or public.es_admin());
-- Sin insert/update/delete directos: todo pasa por las funciones de abajo.

-- ¿Puede atender este negocio? (dueño o empleado activo)
create or replace function public.puede_atender(p_comercio uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_dueno_comercio(p_comercio)
      or exists (select 1 from public.empleados_comercio e where e.comercio_id = p_comercio and e.user_id = auth.uid() and e.estado = 'activo')
$$;
-- ¿Puede tocar inventario y precios? (dueño o empleado con ese permiso)
create or replace function public.puede_inventario(p_comercio uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.es_dueno_comercio(p_comercio)
      or exists (select 1 from public.empleados_comercio e where e.comercio_id = p_comercio and e.user_id = auth.uid() and e.estado = 'activo' and e.puede_inventario)
$$;

create or replace function public.pregunta_es_para_mi(p_comercios uuid[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.comercios c where c.id = any (p_comercios) and c.owner_id = auth.uid())
      or exists (select 1 from public.empleados_comercio e where e.comercio_id = any (p_comercios) and e.user_id = auth.uid() and e.estado = 'activo')
$$;

-- Lecturas que necesita el empleado
drop policy if exists pedidos_leer on public.pedidos;
create policy pedidos_leer on public.pedidos for select using (
  cliente_id = auth.uid()
  or public.puede_atender(comercio_id)
  or public.es_admin()
  or (public.es_repartidor() and quien_reparte = 'repartidor_red' and tipo_entrega = 'domicilio'
      and (repartidor_id is null or repartidor_id = auth.uid()))
);
drop policy if exists citas_leer on public.citas;
create policy citas_leer on public.citas for select using (cliente_id = auth.uid() or public.puede_atender(comercio_id) or public.es_admin());
drop policy if exists traspaso_leer on public.ofertas_traspaso;
create policy traspaso_leer on public.ofertas_traspaso for select using (
  public.puede_atender(comercio_id) or public.es_admin()
  or exists (select 1 from public.pedidos p where p.id = pedido_id and p.cliente_id = auth.uid()));
drop policy if exists respuestas_leer on public.respuestas_pregunta;
create policy respuestas_leer on public.respuestas_pregunta for select using (
  public.puede_atender(comercio_id) or public.es_admin()
  or exists (select 1 from public.preguntas_tienda pt where pt.id = pregunta_id and pt.cliente_id = auth.uid()));
-- Horarios de turnos: el empleado puede bloquear o abrir espacios
drop policy if exists disp_crear on public.disponibilidad_servicios;
drop policy if exists disp_editar on public.disponibilidad_servicios;
drop policy if exists disp_borrar on public.disponibilidad_servicios;
create policy disp_crear on public.disponibilidad_servicios for insert with check (public.puede_atender(comercio_id) or public.es_admin());
create policy disp_editar on public.disponibilidad_servicios for update using (public.puede_atender(comercio_id) or public.es_admin());
create policy disp_borrar on public.disponibilidad_servicios for delete using (public.puede_atender(comercio_id) or public.es_admin());
-- Inventario y precios: solo con permiso
drop policy if exists productos_crear on public.productos_servicios;
drop policy if exists productos_editar on public.productos_servicios;
drop policy if exists productos_borrar on public.productos_servicios;
create policy productos_crear on public.productos_servicios for insert with check (public.puede_inventario(comercio_id) or public.es_admin());
create policy productos_editar on public.productos_servicios for update using (public.puede_inventario(comercio_id) or public.es_admin());
create policy productos_borrar on public.productos_servicios for delete using (public.puede_inventario(comercio_id) or public.es_admin());

-- Abrir/cerrar la tienda y la fila, sin poder tocar el resto de los datos del negocio
create or replace function public.estado_mostrador(p_comercio uuid, p_estado_tienda text default null, p_nivel_fila text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.puede_atender(p_comercio) then raise exception 'Solo quien atiende el negocio'; end if;
  update comercios set estado_tienda = coalesce(p_estado_tienda, estado_tienda), nivel_fila = coalesce(p_nivel_fila, nivel_fila) where id = p_comercio;
end $$;

-- Invitar (solo el dueño). Devuelve el código del enlace.
create or replace function public.invitar_empleado(p_comercio uuid, p_nombre text, p_inventario boolean default false)
returns public.empleados_comercio language plpgsql security definer set search_path = public as $$
declare v_cod text; v_e public.empleados_comercio;
begin
  if not public.es_dueno_comercio(p_comercio) then raise exception 'Solo el dueño del negocio'; end if;
  if char_length(trim(coalesce(p_nombre, ''))) < 2 then raise exception 'Escribí el nombre de la persona'; end if;
  if (select count(*) from empleados_comercio where comercio_id = p_comercio) >= 30 then raise exception 'Llegaste al máximo de 30 personas'; end if;
  loop
    v_cod := (select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + floor(random() * 31)::int, 1), '') from generate_series(1, 8));
    exit when not exists (select 1 from empleados_comercio where codigo = v_cod);
  end loop;
  insert into empleados_comercio (comercio_id, nombre, codigo, puede_inventario, invitado_por)
  values (p_comercio, left(trim(p_nombre), 60), v_cod, coalesce(p_inventario, false), auth.uid()) returning * into v_e;
  return v_e;
end $$;

-- Lo que ve quien abre el enlace (aunque todavía no tenga cuenta): solo el nombre del negocio
create or replace function public.info_empleo(p_codigo text)
returns table (negocio text, para text, vigente boolean) language sql stable security definer set search_path = public as $$
  select c.nombre, e.nombre, e.created_at > now() - interval '14 days'
    from empleados_comercio e join comercios c on c.id = e.comercio_id
   where e.codigo = upper(trim(p_codigo)) and e.estado = 'invitado'
$$;

create or replace function public.aceptar_empleo(p_codigo text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_e public.empleados_comercio;
begin
  if not public.es_cuenta_real() then raise exception 'Primero conectá tu cuenta de Google'; end if;
  select * into v_e from empleados_comercio where codigo = upper(trim(p_codigo)) and estado = 'invitado' for update;
  if not found then raise exception 'Este enlace ya se usó o el dueño lo quitó. Pedile uno nuevo.'; end if;
  if v_e.created_at <= now() - interval '14 days' then raise exception 'Este enlace venció. Pedile uno nuevo al dueño.'; end if;
  if public.es_dueno_comercio(v_e.comercio_id) then raise exception 'Este negocio ya es tuyo'; end if;
  if exists (select 1 from empleados_comercio where comercio_id = v_e.comercio_id and user_id = auth.uid()) then
    delete from empleados_comercio where id = v_e.id;          -- ya trabajaba ahí: el enlace sobra
    return v_e.comercio_id;
  end if;
  update empleados_comercio set user_id = auth.uid(), estado = 'activo', codigo = null, aceptado_at = now() where id = v_e.id;
  return v_e.comercio_id;
end $$;

-- Quitar a alguien (el dueño) o salirse (el mismo empleado)
create or replace function public.quitar_empleado(p_empleado uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from empleados_comercio e where e.id = p_empleado and (public.es_dueno_comercio(e.comercio_id) or e.user_id = auth.uid());
  if not found then raise exception 'No encontramos a esa persona'; end if;
end $$;

create or replace function public.permiso_inventario_empleado(p_empleado uuid, p_puede boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update empleados_comercio e set puede_inventario = p_puede where e.id = p_empleado and public.es_dueno_comercio(e.comercio_id);
  if not found then raise exception 'Solo el dueño del negocio'; end if;
end $$;

revoke execute on function public.estado_mostrador(uuid, text, text) from public, anon;
revoke execute on function public.invitar_empleado(uuid, text, boolean) from public, anon;
revoke execute on function public.aceptar_empleo(text) from public, anon;
revoke execute on function public.quitar_empleado(uuid) from public, anon;
revoke execute on function public.permiso_inventario_empleado(uuid, boolean) from public, anon;
grant execute on function public.estado_mostrador(uuid, text, text), public.invitar_empleado(uuid, text, boolean),
  public.aceptar_empleo(text), public.quitar_empleado(uuid), public.permiso_inventario_empleado(uuid, boolean) to authenticated;
grant execute on function public.info_empleo(text) to anon, authenticated;

-- Las acciones del Mostrador aceptan también al empleado (mismo código de antes; solo cambia
-- "es el dueño" por "puede atender")
CREATE OR REPLACE FUNCTION public.actualizar_estado_pedido(p_pedido uuid, p_estado text, p_motivo text DEFAULT NULL::text)
 RETURNS pedidos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  v_dueno := public.puede_atender(v_p.comercio_id);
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
  if p_estado = 'cancelado' and (v_dueno or v_admin) and v_p.cliente_id <> v_uid and char_length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Contale al vecino por qué cancelás';
  end if;

  if p_estado = 'cancelado' then
    update productos_servicios ps set stock = ps.stock + i.cantidad
      from pedido_items i
     where i.pedido_id = v_p.id and i.producto_id = ps.id and ps.stock is not null;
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
end $function$;

CREATE OR REPLACE FUNCTION public.actualizar_estado_cita(p_cita uuid, p_estado text)
 RETURNS citas
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_c     public.citas;
  v_dueno boolean;
  v_ok    boolean;
begin
  select * into v_c from citas where id = p_cita for update;
  if not found then raise exception 'Cita no encontrada'; end if;
  if v_c.estado in ('completada','cancelada') then raise exception 'La cita ya está cerrada'; end if;
  v_dueno := public.puede_atender(v_c.comercio_id) or public.es_admin();

  v_ok := case p_estado
    when 'confirmada'  then v_dueno and v_c.estado = 'pendiente'
    when 'en_atencion' then v_dueno and v_c.estado in ('pendiente','confirmada')
    when 'completada'  then v_dueno and v_c.estado in ('confirmada','en_atencion')
    when 'cancelada'   then v_dueno or (v_c.cliente_id = auth.uid() and v_c.estado in ('pendiente','confirmada'))
    else false end;
  if not v_ok then raise exception 'No podés cambiar esta cita a "%"', p_estado; end if;

  update citas set estado = p_estado,
         cancelada_por = case when p_estado = 'cancelada' then case when v_dueno then 'comercio' else 'cliente' end end
   where id = p_cita returning * into v_c;
  return v_c;
end $function$;

CREATE OR REPLACE FUNCTION public.marcar_pago_verificado(p_pedido uuid, p_ok boolean)
 RETURNS pedidos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_p public.pedidos;
begin
  update pedidos p set pago_verificado = p_ok
   where p.id = p_pedido and (public.es_admin() or public.puede_atender(p.comercio_id))
  returning * into v_p;
  if not found then raise exception 'Sin permiso'; end if;
  return v_p;
end $function$;

CREATE OR REPLACE FUNCTION public.comercio_editar_pedido(p_pedido uuid, p_items jsonb, p_motivo text DEFAULT NULL::text)
 RETURNS pedidos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede editar el pedido'; end if;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Este pedido ya salió o está cerrado'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Cambios no válidos'; end if;

  for v_it in select * from pedido_items where pedido_id = v_p.id for update loop
    select (x ->> 'cantidad')::int into v_nueva from jsonb_array_elements(p_items) x where (x ->> 'id')::uuid = v_it.id;
    if v_nueva is null or v_nueva = v_it.cantidad then continue; end if;
    if v_nueva < 0 or v_nueva > v_it.cantidad then raise exception 'Solo podés quitar productos o bajar cantidades. Para agregar, que el vecino cambie su pedido.'; end if;
    if v_it.producto_id is not null then
      update productos_servicios set stock = stock + (v_it.cantidad - v_nueva) where id = v_it.producto_id and stock is not null;
    end if;
    v_quitado := v_quitado || case when v_quitado = '' then '' else ', ' end ||
                 case when v_nueva = 0 then 'sin ' || v_it.nombre else v_nueva || '× ' || v_it.nombre || ' (eran ' || v_it.cantidad || ')' end;
    if v_nueva = 0 then delete from pedido_items where id = v_it.id;
    else update pedido_items set cantidad = v_nueva, subtotal = precio_unitario * v_nueva where id = v_it.id; end if;
  end loop;

  if v_quitado = '' then raise exception 'No cambiaste nada'; end if;
  if not exists (select 1 from pedido_items where pedido_id = v_p.id) then
    raise exception 'Si no queda ningún producto, mejor cancelá el pedido';
  end if;

  select coalesce(sum(subtotal), 0) into v_subtotal from pedido_items where pedido_id = v_p.id;
  v_total := v_subtotal + v_p.costo_envio_cliente;
  v_delta := v_total - v_p.total;

  if v_p.metodo_pago = 'fiado' and v_delta < 0 then
    select * into v_cuenta from cuentas_fiado where comercio_id = v_p.comercio_id and cliente_id = v_p.cliente_id for update;
    if found then
      update cuentas_fiado set saldo_actual = greatest(saldo_actual + v_delta, 0) where id = v_cuenta.id returning * into v_cuenta;
      insert into movimientos_fiado (cuenta_fiado_id, pedido_id, tipo, monto, descripcion, saldo_resultante, registrado_por)
      values (v_cuenta.id, v_p.id, 'anulacion', abs(v_delta), 'Pedido #' || v_p.codigo_retiro || ': el negocio quitó ' || v_quitado, v_cuenta.saldo_actual, auth.uid());
    end if;
  end if;

  update pedidos set subtotal = v_subtotal, total = v_total,
         vuelto = case when metodo_pago = 'efectivo' and paga_con is not null then paga_con - v_total else vuelto end,
         modificado_at = now(),
         ultimo_cambio = left('El negocio cambió tu pedido: ' || v_quitado || coalesce(' — ' || nullif(trim(p_motivo), ''), '') ||
                         case when metodo_pago = 'transferencia' and v_delta < 0 then ' (te devuelve $' || to_char(-v_delta, 'FM990.00') || ')' else '' end, 300)
   where id = v_p.id returning * into v_p;
  return v_p;
end $function$;

CREATE OR REPLACE FUNCTION public.ofrecer_pedido_a_otras(p_pedido uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_p public.pedidos;
  v_n int;
  v_vecinas text[];
  v_grupo text;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.puede_atender(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo la tienda del pedido puede ofrecerlo'; end if;
  select coalesce(vecinas, '{}'), grupo into v_vecinas, v_grupo from colonias where id = v_p.colonia_id;
  if v_p.estado <> 'cancelado' then raise exception 'Primero cancelá el pedido'; end if;
  if v_p.traspasado_a is not null then raise exception 'Este pedido ya pasó a otra tienda'; end if;

  insert into ofertas_traspaso (pedido_id, comercio_id)
  select v_p.id, c.id
    from comercios c
   where c.id <> v_p.comercio_id and c.estado_aprobacion = 'activo' and c.owner_id is not null
     and c.categoria = 'comida' and c.estado_tienda <> 'cerrado'
     and (c.colonia_id = v_p.colonia_id
          or (select grupo from colonias where id = c.colonia_id) = v_grupo
          or c.colonia_id = any (v_vecinas))
     and (v_p.tipo_entrega = 'retiro' or c.acepta_domicilio)
   order by case anillo_entre(v_p.colonia_id, c.colonia_id) when 'local' then 0 when 'etapa' then 1 else 2 end,
            (c.subcategoria = (select subcategoria from comercios where id = v_p.comercio_id)) desc
   limit 8
  on conflict (pedido_id, comercio_id) do nothing;
  get diagnostics v_n = row_count;
  update pedidos set buscando_otra_tienda = v_n > 0 where id = v_p.id;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION public.responder_pregunta(p_pregunta uuid, p_comercio uuid, p_tiene boolean, p_precio numeric DEFAULT NULL::numeric, p_nota text DEFAULT NULL::text, p_agregar_nombre text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_preg public.preguntas_tienda;
  v_prod uuid;
begin
  if not public.puede_atender(p_comercio) then raise exception 'Solo el negocio puede responder'; end if;
  select * into v_preg from public.preguntas_tienda where id = p_pregunta;
  if not found or not (p_comercio = any (v_preg.comercios)) then raise exception 'Esta pregunta no es para tu negocio'; end if;
  if v_preg.expira_at < now() then raise exception 'La pregunta ya venció'; end if;
  if p_precio is not null and (p_precio < 0 or p_precio > 9999) then raise exception 'Precio no válido'; end if;
  -- Agregar el producto al inventario solo si quien responde puede tocar el inventario
  if p_tiene and p_precio is not null and char_length(trim(coalesce(p_agregar_nombre, ''))) >= 2 and public.puede_inventario(p_comercio) then
    insert into public.productos_servicios (comercio_id, nombre, precio, tipo, orden)
    values (p_comercio, left(trim(p_agregar_nombre), 100), round(p_precio, 2), 'producto', 999)
    returning id into v_prod;
  end if;
  insert into public.respuestas_pregunta (pregunta_id, comercio_id, tiene, precio, nota, producto_id)
  values (p_pregunta, p_comercio, p_tiene, case when p_tiene then round(p_precio, 2) end, nullif(left(trim(coalesce(p_nota, '')), 120), ''), v_prod)
  on conflict (pregunta_id, comercio_id) do update
    set tiene = excluded.tiene, precio = excluded.precio, nota = excluded.nota,
        producto_id = coalesce(excluded.producto_id, public.respuestas_pregunta.producto_id), created_at = now();
  return jsonb_build_object('producto_id', v_prod);
end $function$;

CREATE OR REPLACE FUNCTION public.responder_traspaso(p_oferta uuid, p_acepta boolean, p_total numeric DEFAULT NULL::numeric, p_nota text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_o public.ofertas_traspaso;
begin
  select * into v_o from ofertas_traspaso where id = p_oferta for update;
  if not found or not public.puede_atender(v_o.comercio_id) then raise exception 'Oferta no encontrada'; end if;
  if v_o.estado not in ('pendiente','acepta') or v_o.expira_at < now() then raise exception 'Este pedido ya no está disponible'; end if;
  if p_acepta and (p_total is null or p_total <= 0 or p_total > 9999) then raise exception 'Escribí cuánto le cobrarías'; end if;
  update ofertas_traspaso set estado = case when p_acepta then 'acepta' else 'rechaza' end,
         total = case when p_acepta then round(p_total, 2) end,
         nota = nullif(left(trim(coalesce(p_nota, '')), 120), ''), respondida_at = now()
   where id = v_o.id;
end $function$;

CREATE OR REPLACE FUNCTION public.traspasos_para_mi(p_comercio uuid)
 RETURNS TABLE(oferta_id uuid, estado text, total numeric, nota text, created_at timestamp with time zone, expira_at timestamp with time zone, colonia_id text, tipo_entrega text, items jsonb, subtotal_original numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.id, o.estado, o.total, o.nota, o.created_at, o.expira_at, p.colonia_id, p.tipo_entrega,
         coalesce((select jsonb_agg(jsonb_build_object('nombre', i.nombre, 'cantidad', i.cantidad)) from pedido_items i where i.pedido_id = p.id), '[]'::jsonb),
         p.subtotal
    from ofertas_traspaso o join pedidos p on p.id = o.pedido_id
   where o.comercio_id = p_comercio and public.puede_atender(p_comercio)
     and o.estado in ('pendiente','acepta') and o.expira_at > now() and p.traspasado_a is null
   order by o.created_at desc
$function$;
