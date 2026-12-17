-- =============================================================================
-- Migración 007 · La tienda edita el pedido y traspaso de pedidos cancelados a otras tiendas
-- Requiere 001 a 006. Re-ejecutable. (Una instalación nueva solo necesita schema.sql.)
-- =============================================================================

-- =============================================================================
-- 9g. LA TIENDA EDITA EL PEDIDO Y TRASPASO A OTRAS TIENDAS  (migración 007, re-ejecutable)
--   · comercio_editar_pedido: la tienda quita productos o baja cantidades (nunca sube
--     el total sin permiso del vecino). Stock, fiado y vuelto se recalculan.
--   · Traspaso: cuando una tienda cancela, puede ofrecer el pedido a tiendas cercanas.
--     Las que lo pueden hacer dan su precio; el vecino elige una y se crea el pedido
--     nuevo en esa tienda (suena en su mostrador). Antes de aceptar, la tienda candidata
--     solo ve los productos y la colonia, no la dirección ni el teléfono.
-- =============================================================================

alter table public.pedidos add column if not exists buscando_otra_tienda boolean not null default false;
alter table public.pedidos add column if not exists traspasado_a uuid references public.pedidos(id) on delete set null;
alter table public.pedidos add column if not exists traspasado_de uuid references public.pedidos(id) on delete set null;

-- La tienda quita productos o baja cantidades. p_items: [{ "id": <pedido_items.id>, "cantidad": n }] (0 = quitar)
create or replace function public.comercio_editar_pedido(p_pedido uuid, p_items jsonb, p_motivo text default null)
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
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.es_dueno_comercio(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo el negocio puede editar el pedido'; end if;
  if v_p.estado not in ('recibido','preparando','listo') then raise exception 'Este pedido ya salió o está cerrado'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Cambios no válidos'; end if;

  for v_it in select * from pedido_items where pedido_id = v_p.id for update loop
    select (x ->> 'cantidad')::int into v_nueva from jsonb_array_elements(p_items) x where (x ->> 'id')::uuid = v_it.id;
    if v_nueva is null or v_nueva = v_it.cantidad then continue; end if;
    if v_nueva < 0 or v_nueva > v_it.cantidad then raise exception 'Solo podés quitar productos o bajar cantidades. Para agregar, que el vecino cambie su pedido.'; end if;
    -- Devuelve al inventario lo que se quita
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
  v_total := v_subtotal + v_p.costo_envio_cliente;   -- el envío nunca sube
  v_delta := v_total - v_p.total;                     -- siempre <= 0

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
end $$;

-- ---------- Traspaso a otras tiendas ----------
create table if not exists public.ofertas_traspaso (
  id            uuid primary key default gen_random_uuid(),
  pedido_id     uuid not null references public.pedidos(id) on delete cascade,
  comercio_id   uuid not null references public.comercios(id) on delete cascade,
  estado        text not null default 'pendiente' check (estado in ('pendiente','acepta','rechaza','elegida','cerrada')),
  total         numeric(10,2) check (total is null or (total > 0 and total <= 9999)),
  nota          text check (char_length(nota) <= 120),
  created_at    timestamptz not null default now(),
  respondida_at timestamptz,
  expira_at     timestamptz not null default now() + interval '30 minutes',
  unique (pedido_id, comercio_id)
);
create index if not exists ofertas_traspaso_comercio_idx on public.ofertas_traspaso (comercio_id, created_at desc);

-- La tienda que canceló ofrece el pedido a las tiendas cercanas (hasta 8). Devuelve a cuántas.
create or replace function public.ofrecer_pedido_a_otras(p_pedido uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_p public.pedidos;
  v_n int;
  v_vecinas text[];
  v_grupo text;
begin
  select * into v_p from pedidos where id = p_pedido for update;
  if not found then raise exception 'Pedido no encontrado'; end if;
  if not (public.es_dueno_comercio(v_p.comercio_id) or public.es_admin()) then raise exception 'Solo la tienda del pedido puede ofrecerlo'; end if;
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
end $$;

-- Lo que ve la tienda candidata: productos, colonia y tipo de entrega (sin dirección ni teléfono)
create or replace function public.traspasos_para_mi(p_comercio uuid)
returns table (oferta_id uuid, estado text, total numeric, nota text, created_at timestamptz, expira_at timestamptz,
               colonia_id text, tipo_entrega text, items jsonb, subtotal_original numeric)
language sql stable security definer set search_path = public as $$
  select o.id, o.estado, o.total, o.nota, o.created_at, o.expira_at, p.colonia_id, p.tipo_entrega,
         coalesce((select jsonb_agg(jsonb_build_object('nombre', i.nombre, 'cantidad', i.cantidad)) from pedido_items i where i.pedido_id = p.id), '[]'::jsonb),
         p.subtotal
    from ofertas_traspaso o join pedidos p on p.id = o.pedido_id
   where o.comercio_id = p_comercio and public.es_dueno_comercio(p_comercio)
     and o.estado in ('pendiente','acepta') and o.expira_at > now() and p.traspasado_a is null
   order by o.created_at desc
$$;

-- La tienda candidata responde: "lo puedo hacer por $X" o "no puedo"
create or replace function public.responder_traspaso(p_oferta uuid, p_acepta boolean, p_total numeric default null, p_nota text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_o public.ofertas_traspaso;
begin
  select * into v_o from ofertas_traspaso where id = p_oferta for update;
  if not found or not public.es_dueno_comercio(v_o.comercio_id) then raise exception 'Oferta no encontrada'; end if;
  if v_o.estado not in ('pendiente','acepta') or v_o.expira_at < now() then raise exception 'Este pedido ya no está disponible'; end if;
  if p_acepta and (p_total is null or p_total <= 0 or p_total > 9999) then raise exception 'Escribí cuánto le cobrarías'; end if;
  update ofertas_traspaso set estado = case when p_acepta then 'acepta' else 'rechaza' end,
         total = case when p_acepta then round(p_total, 2) end,
         nota = nullif(left(trim(coalesce(p_nota, '')), 120), ''), respondida_at = now()
   where id = v_o.id;
end $$;

-- El vecino elige una tienda: se crea el pedido nuevo allí (pago en efectivo al recibir)
create or replace function public.elegir_traspaso(p_oferta uuid) returns public.pedidos
language plpgsql security definer set search_path = public as $$
declare
  v_o      public.ofertas_traspaso;
  v_p      public.pedidos;
  v_com    public.comercios;
  v_anillo text;
  v_tarifa numeric := 0;
  v_quien  text;
  v_eta    int;
  v_codigo text;
  v_factor numeric;
  v_nuevo  public.pedidos;
begin
  select * into v_o from ofertas_traspaso where id = p_oferta for update;
  if not found then raise exception 'Oferta no encontrada'; end if;
  select * into v_p from pedidos where id = v_o.pedido_id for update;
  if v_p.cliente_id <> auth.uid() then raise exception 'Oferta no encontrada'; end if;
  if v_p.traspasado_a is not null then raise exception 'Ya elegiste otra tienda para este pedido'; end if;
  if v_o.estado <> 'acepta' or v_o.expira_at < now() then raise exception 'Esa tienda ya no lo puede tomar. Elegí otra.'; end if;
  select * into v_com from comercios where id = v_o.comercio_id;
  if v_com.estado_aprobacion <> 'activo' then raise exception 'Esa tienda ya no está disponible'; end if;

  v_anillo := anillo_entre(v_p.colonia_id, v_com.colonia_id);
  if v_p.tipo_entrega = 'domicilio' then
    v_tarifa := tarifa_envio(v_anillo);
    v_quien := case when v_com.tiene_reparto_propio then 'comercio_propio' else 'repartidor_red' end;
  else v_quien := 'cliente_retira'; end if;
  v_eta := v_com.tiempo_base_min + ceil(v_com.pedidos_activos * v_com.min_por_pedido)::int
           + case v_com.nivel_fila when 'fila' then 10 when 'lleno' then 20 else 0 end;
  select string_agg(substr('ACDEFGHJKMNPQRTUVWXY34679', 1 + floor(random() * 25)::int, 1), '') into v_codigo from generate_series(1, 4);

  insert into pedidos (comercio_id, cliente_id, cliente_nombre, cliente_telefono, colonia_id, pasaje, casa, referencia, lat, lng,
    tipo_entrega, momento, codigo_retiro, anillo, tarifa_envio_base, costo_envio_cliente, subsidio_envio_comercio, quien_reparte,
    subtotal, total, metodo_pago, envio_liquidable_comercio, eta_minutos, eta_listo_at, eta_entrega_at, nota, traspasado_de)
  values (v_com.id, v_p.cliente_id, v_p.cliente_nombre, v_p.cliente_telefono, v_p.colonia_id, v_p.pasaje, v_p.casa, v_p.referencia, v_p.lat, v_p.lng,
    v_p.tipo_entrega, 'asap', v_codigo, v_anillo, v_tarifa, v_tarifa, 0, v_quien,
    v_o.total, v_o.total + v_tarifa, 'efectivo', 0,
    v_eta + case when v_p.tipo_entrega = 'domicilio' then minutos_reparto(v_anillo) else 0 end,
    now() + make_interval(mins => v_eta),
    now() + make_interval(mins => v_eta + case when v_p.tipo_entrega = 'domicilio' then minutos_reparto(v_anillo) else 0 end),
    left('Pedido traspasado: otra tienda no lo pudo atender. Se paga en efectivo al recibir.' ||
         case when v_p.metodo_pago = 'transferencia' then ' (La transferencia anterior la devuelve la otra tienda.)' else '' end ||
         coalesce(' Nota del cliente: ' || v_p.nota, '') || coalesce(' Tu nota: ' || v_o.nota, ''), 500),
    v_p.id)
  returning * into v_nuevo;

  -- Mismos productos; los precios se ajustan al total que dio la tienda
  v_factor := case when v_p.subtotal > 0 then v_o.total / v_p.subtotal else 1 end;
  insert into pedido_items (pedido_id, producto_id, nombre, precio_unitario, cantidad, subtotal)
  select v_nuevo.id, null, i.nombre, round(i.precio_unitario * v_factor, 2), i.cantidad, round(i.precio_unitario * v_factor, 2) * i.cantidad
    from pedido_items i where i.pedido_id = v_p.id;

  update ofertas_traspaso set estado = case when id = v_o.id then 'elegida' else 'cerrada' end where pedido_id = v_p.id;
  update pedidos set traspasado_a = v_nuevo.id, buscando_otra_tienda = false where id = v_p.id;
  return v_nuevo;
end $$;

alter table public.ofertas_traspaso enable row level security;
drop policy if exists traspaso_leer on public.ofertas_traspaso;
create policy traspaso_leer on public.ofertas_traspaso for select using (
  public.es_dueno_comercio(comercio_id) or public.es_admin()
  or exists (select 1 from public.pedidos p where p.id = pedido_id and p.cliente_id = auth.uid())
);
revoke all on public.ofertas_traspaso from anon;
grant select on public.ofertas_traspaso to authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.comercio_editar_pedido(uuid, jsonb, text)',
    'public.ofrecer_pedido_a_otras(uuid)',
    'public.traspasos_para_mi(uuid)',
    'public.responder_traspaso(uuid, boolean, numeric, text)',
    'public.elegir_traspaso(uuid)'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ofertas_traspaso') then
    alter publication supabase_realtime add table public.ofertas_traspaso;
  end if;
end $$;
-- ============================ FIN 9g =========================================
