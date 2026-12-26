-- =============================================================================
-- Migración 031 · Inteligencia de la Red (solo coordinadores). Re-ejecutable.
--   · admin_panorama: la Red completa en un período, comparada con el período anterior.
--   · admin_ficha_negocio: la operación de un negocio, comparada con la mediana de su rubro.
--   · cortes_estadisticos: informes guardados con huella SHA-256; no se pueden editar ni borrar
--     desde la app.
-- Privacidad: ninguna función devuelve nombres, teléfonos, direcciones, DUI ni identificadores
-- de clientes. Los desgloses (zona, rubro, producto, motivo) con menos de 5 clientes distintos
-- se ocultan; si solo quedara uno oculto, también se oculta el menor de los visibles, para que
-- no se deduzca restando. El fiado no se incluye.
-- =============================================================================

create or replace function public.inteligencia_base(p_desde timestamptz, p_hasta timestamptz, p_demo boolean, p_comercio uuid default null)
returns table(id uuid, comercio_id uuid, cliente_id uuid, colonia_id text, categoria text, estado text, total numeric,
              tipo_entrega text, metodo_pago text, anillo text, cancelado_por text, motivo text, preparado boolean,
              dia date, hora int, minutos numeric)
language sql stable security definer set search_path = public as $$
  select p.id, p.comercio_id, p.cliente_id, p.colonia_id, c.categoria, p.estado, p.total, p.tipo_entrega, p.metodo_pago, p.anillo,
         coalesce(p.cancelado_por, 'sin_dato'),
         -- Solo motivos de la lista de la app: lo que la gente escribe a mano no sale en el informe
         case when split_part(coalesce(p.motivo_cancelacion, ''), ':', 1) = any (array[
             'Me equivoqué en el pedido','Ya no lo necesito','Tarda demasiado','Lo conseguí en otro lado','Cambié la dirección o el pago',
             'Se agotó un producto','Estamos por cerrar','No llegamos a esa dirección','El cliente no responde','El cliente lo pidió','Pago no coincide','Cancelado por el cliente'])
           then split_part(p.motivo_cancelacion, ':', 1) else 'Otro o sin motivo' end,
         p.preparando_at is not null,
         (p.created_at at time zone 'America/El_Salvador')::date,
         extract(hour from p.created_at at time zone 'America/El_Salvador')::int,
         case when p.momento = 'asap' and p.entregado_at > p.created_at then extract(epoch from p.entregado_at - p.created_at) / 60 end
    from pedidos p join comercios c on c.id = p.comercio_id
   where p.created_at >= p_desde and p.created_at < p_hasta
     and (p_comercio is null or p.comercio_id = p_comercio)
     and (p_demo or not (coalesce(p.es_demo, false) or coalesce(c.es_demo, false)))
$$;

-- Recibe [{"clientes": n, ...}] y devuelve solo los grupos publicables
create or replace function public.inteligencia_proteger(p_filas jsonb, p_min int default 5) returns jsonb
language sql immutable set search_path = public as $$
  with f as (
    select x, ord, (x->>'clientes')::int as n from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) with ordinality t(x, ord)
  ), m as (
    select *, count(*) filter (where n < p_min) over () as chicos,
           row_number() over (partition by n >= p_min order by n, ord desc) as pos from f
  ), r as (select x, ord, (n >= p_min and not (chicos = 1 and pos = 1)) as visible from m)
  select jsonb_build_object('filas', coalesce(jsonb_agg(x order by ord) filter (where visible), '[]'::jsonb),
                            'ocultos', count(*) filter (where not visible)) from r
$$;

create or replace function public.inteligencia_resumen(p_desde timestamptz, p_hasta timestamptz, p_demo boolean, p_comercio uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  with b as (select * from inteligencia_base(p_desde, p_hasta, p_demo, p_comercio)),
  k as (select cliente_id, count(*) filter (where estado = 'entregado') e from b where cliente_id is not null group by 1)
  select jsonb_build_object(
    'pedidos', count(*), 'entregados', count(*) filter (where estado = 'entregado'), 'cancelados', count(*) filter (where estado = 'cancelado'),
    'tarde', count(*) filter (where estado = 'cancelado' and preparado),
    'ventas', coalesce(sum(total) filter (where estado = 'entregado'), 0),
    'perdido', coalesce(sum(total) filter (where estado = 'cancelado'), 0),
    'ticket', round(avg(total) filter (where estado = 'entregado'), 2),
    'minutos', round(percentile_cont(0.5) within group (order by minutos::float8) filter (where estado = 'entregado')::numeric),
    'domicilio', count(*) filter (where tipo_entrega = 'domicilio'),
    'negocios', count(distinct comercio_id),
    'clientes', (select count(*) from k), 'recurrentes', (select count(*) from k where e >= 2)) from b
$$;

create or replace function public.inteligencia_limites(p_dias int) returns table(d0 timestamptz, d1 timestamptz, d2 timestamptz)
language sql stable set search_path = public as $$
  -- d1..d2 = período; d0..d1 = período anterior del mismo largo
  select d2 - make_interval(days => 2 * n), d2 - make_interval(days => n), d2
    from (select least(greatest(coalesce(p_dias, 30), 1), 730) n, now() d2) x
$$;

create or replace function public.admin_panorama(p_dias int default 30, p_demo boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d0 timestamptz; d1 timestamptz; d2 timestamptz; r jsonb;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select l.d0, l.d1, l.d2 into d0, d1, d2 from inteligencia_limites(p_dias) l;
  r := jsonb_build_object('desde', d1, 'hasta', d2, 'demo', p_demo, 'minimo', 5,
    'resumen', inteligencia_resumen(d1, d2, p_demo), 'previo', inteligencia_resumen(d0, d1, p_demo));

  r := r || jsonb_build_object('serie', (select coalesce(jsonb_agg(to_jsonb(x) order by x.dia), '[]') from (
      select dia, count(*) pedidos, count(*) filter (where estado = 'entregado') entregados, count(*) filter (where estado = 'cancelado') cancelados,
             coalesce(sum(total) filter (where estado = 'entregado'), 0) ventas
        from inteligencia_base(d1, d2, p_demo) group by 1) x),
    'horas', (select coalesce(jsonb_agg(to_jsonb(x) order by x.hora), '[]') from (
      select hora, count(*) pedidos from inteligencia_base(d1, d2, p_demo) group by 1) x),
    'rubros', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.nombre) from (
      select coalesce(max(k.nombre), b.categoria) nombre, count(*) pedidos, count(*) filter (where estado = 'entregado') entregados,
             count(*) filter (where estado = 'cancelado') cancelados, coalesce(sum(total) filter (where estado = 'entregado'), 0) ventas,
             count(distinct comercio_id) negocios, count(distinct cliente_id) clientes
        from inteligencia_base(d1, d2, p_demo) b left join categorias k on k.slug = b.categoria group by b.categoria) x)),
    'zonas', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.nombre) from (
      select max(col.nombre) nombre, count(*) pedidos, count(*) filter (where b.anillo = 'inter') fuera,
             coalesce(sum(total) filter (where estado = 'entregado'), 0) ventas, count(distinct cliente_id) clientes,
             (select count(*) from comercios c where c.colonia_id = b.colonia_id and c.estado_aprobacion = 'activo' and (p_demo or not c.es_demo)) negocios
        from inteligencia_base(d1, d2, p_demo) b left join colonias col on col.id = b.colonia_id group by b.colonia_id) x)),
    'productos', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.unidades desc, x.nombre) from (
      select min(trim(i.nombre)) nombre, sum(i.cantidad) unidades, sum(i.subtotal) ventas, count(distinct b.cliente_id) clientes,
             count(distinct b.comercio_id) negocios
        from inteligencia_base(d1, d2, p_demo) b join pedido_items i on i.pedido_id = b.id
       where b.estado = 'entregado' group by lower(trim(i.nombre)) order by 2 desc limit 100) x)),
    'cancelado_por', (select coalesce(jsonb_object_agg(cancelado_por, n), '{}') from (
      select cancelado_por, count(*) n from inteligencia_base(d1, d2, p_demo) where estado = 'cancelado' group by 1) x),
    'motivos', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.nombre) from (
      select motivo nombre, count(*) pedidos, sum(total) monto, count(distinct cliente_id) clientes
        from inteligencia_base(d1, d2, p_demo) where estado = 'cancelado' group by 1) x)));

  r := r || jsonb_build_object('demanda', jsonb_build_object(
      'preguntas', (select count(*) from preguntas_tienda where created_at >= d1 and created_at < d2),
      'sin_respuesta', (select count(*) from preguntas_tienda t where created_at >= d1 and created_at < d2
                          and not exists (select 1 from respuestas_pregunta x where x.pregunta_id = t.id)),
      'nadie_tiene', (select count(*) from preguntas_tienda t where created_at >= d1 and created_at < d2
                          and exists (select 1 from respuestas_pregunta x where x.pregunta_id = t.id)
                          and not exists (select 1 from respuestas_pregunta x where x.pregunta_id = t.id and x.tiene))),
    'oferta', jsonb_build_object(
      'negocios_activos', (select count(*) from comercios c where estado_aprobacion = 'activo' and (p_demo or not c.es_demo)),
      'productos', (select count(*) from productos_servicios s join comercios c on c.id = s.comercio_id where s.activo and c.estado_aprobacion = 'activo' and (p_demo or not c.es_demo)),
      'agotados', (select count(*) from productos_servicios s join comercios c on c.id = s.comercio_id where s.activo and s.stock = 0 and c.estado_aprobacion = 'activo' and (p_demo or not c.es_demo))),
    -- Cada teléfono que abre la app sin cuenta crea una sesión de invitado: mide cuánta gente nueva llega
    'embudo', jsonb_build_object(
      'nuevos', (select count(*) from auth.users where created_at >= d1 and created_at < d2),
      'nuevos_que_pidieron', (select count(*) from auth.users u where created_at >= d1 and created_at < d2 and exists (select 1 from inteligencia_base(d1, d2, p_demo) b where b.cliente_id = u.id))),
    'conflictos', jsonb_build_object(
      'reportes_abiertos', (select count(*) from reportes where estado <> 'resuelto'),
      'anticipos_en_reclamo', (select count(*) from anticipos where estado = 'en_reclamo'),
      'devoluciones_vencidas', (select count(*) from anticipos where estado = 'por_devolver' and devolver_antes < now()),
      'multas_pendientes', (select count(*) from penalizaciones where estado = 'pendiente')));

  -- Señales por negocio: para atenderlas en el panel; no entran en los cortes guardados
  r := r || jsonb_build_object('senales', (select coalesce(jsonb_agg(to_jsonb(s) order by s.orden, s.nombre), '[]') from (
    with n as (
      select c.id, c.nombre, c.created_at,
             (select count(*) from productos_servicios x where x.comercio_id = c.id and x.activo) prod,
             (select count(*) from productos_servicios x where x.comercio_id = c.id and x.activo and x.stock = 0) agot,
             count(b.id) ped, count(b.id) filter (where b.estado = 'cancelado') can
        from comercios c left join inteligencia_base(d1, d2, p_demo) b on b.comercio_id = c.id
       where c.estado_aprobacion = 'activo' and (p_demo or not c.es_demo) group by c.id)
    select 1 orden, id, nombre, 'cancela' tipo, can valor, ped total from n where ped >= 5 and can::numeric / ped > 0.25
    union all select 2, id, nombre, 'sin_productos', 0, 0 from n where prod = 0
    union all select 3, id, nombre, 'agotados', agot, prod from n where agot > 0
    union all select 4, id, nombre, 'sin_pedidos', 0, 0 from n where ped = 0 and prod > 0 and created_at < d2 - interval '7 days') s));
  return r;
end $$;

create or replace function public.admin_ficha_negocio(p_comercio uuid, p_dias int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d0 timestamptz; d1 timestamptz; d2 timestamptz; c comercios%rowtype; a jsonb; b0 jsonb;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into c from comercios where id = p_comercio;
  if not found then raise exception 'Ese negocio no existe'; end if;
  select l.d0, l.d1, l.d2 into d0, d1, d2 from inteligencia_limites(p_dias) l;
  a := inteligencia_resumen(d1, d2, true, p_comercio);
  b0 := inteligencia_resumen(d0, d1, true, p_comercio);
  -- Con menos de 5 clientes no se dice cuántos son ni cuántos volvieron
  if (a->>'clientes')::int < 5 then a := a || '{"clientes":null,"recurrentes":null}'; end if;
  if (b0->>'clientes')::int < 5 then b0 := b0 || '{"clientes":null,"recurrentes":null}'; end if;
  return jsonb_build_object('desde', d1, 'hasta', d2, 'minimo', 5, 'nombre', c.nombre, 'es_demo', c.es_demo,
    'rubro', (select nombre from categorias where slug = c.categoria), 'zona', (select nombre from colonias where id = c.colonia_id),
    'estado', c.estado_aprobacion, 'desde_red', c.created_at, 'valoracion', c.valoracion, 'num_resenas', c.num_resenas,
    'resumen', a, 'previo', b0,
    'serie', (select coalesce(jsonb_agg(to_jsonb(x) order by x.dia), '[]') from (
      select dia, count(*) pedidos, count(*) filter (where estado = 'entregado') entregados, count(*) filter (where estado = 'cancelado') cancelados,
             coalesce(sum(total) filter (where estado = 'entregado'), 0) ventas from inteligencia_base(d1, d2, true, p_comercio) group by 1) x),
    'horas', (select coalesce(jsonb_agg(to_jsonb(x) order by x.hora), '[]') from (select hora, count(*) pedidos from inteligencia_base(d1, d2, true, p_comercio) group by 1) x),
    'productos', (select coalesce(jsonb_agg(to_jsonb(x) order by x.unidades desc, x.nombre), '[]') from (
      select min(trim(i.nombre)) nombre, sum(i.cantidad) unidades, sum(i.subtotal) ventas
        from inteligencia_base(d1, d2, true, p_comercio) b join pedido_items i on i.pedido_id = b.id
       where b.estado = 'entregado' group by lower(trim(i.nombre)) order by 2 desc limit 10) x),
    'cancelado_por', (select coalesce(jsonb_object_agg(cancelado_por, n), '{}') from (
      select cancelado_por, count(*) n from inteligencia_base(d1, d2, true, p_comercio) where estado = 'cancelado' group by 1) x),
    'motivos', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.nombre) from (
      select motivo nombre, count(*) pedidos, sum(total) monto, count(distinct cliente_id) clientes
        from inteligencia_base(d1, d2, true, p_comercio) where estado = 'cancelado' group by 1) x)),
    'inventario', (select jsonb_build_object('activos', count(*) filter (where activo), 'agotados', count(*) filter (where activo and stock = 0),
        'sin_foto', count(*) filter (where activo and imagen_url is null)) from productos_servicios where comercio_id = p_comercio),
    'citas', (select jsonb_build_object('total', count(*), 'completadas', count(*) filter (where estado = 'completada'), 'canceladas', count(*) filter (where estado = 'cancelada'))
        from citas where comercio_id = p_comercio and created_at >= d1 and created_at < d2),
    'equipo', (select count(*) from empleados_comercio where comercio_id = p_comercio and estado = 'activo'),
    -- Mediana del rubro; solo si hay al menos 3 negocios más con 5 pedidos o más
    'rubro_mediana', (select case when count(*) >= 3 then jsonb_build_object('negocios', count(*),
        'cumplimiento', round(percentile_cont(0.5) within group (order by cum)::numeric, 3), 'ticket', round(percentile_cont(0.5) within group (order by tic)::numeric, 2),
        'minutos', round(percentile_cont(0.5) within group (order by mins)::numeric)) end
      from (select comercio_id, (count(*) filter (where estado = 'entregado'))::float8 / nullif(count(*) filter (where estado in ('entregado','cancelado')), 0) cum,
                   (avg(total) filter (where estado = 'entregado'))::float8 tic, percentile_cont(0.5) within group (order by minutos::float8) mins
              from inteligencia_base(d1, d2, c.es_demo) b where categoria = c.categoria and comercio_id <> p_comercio
             group by 1 having count(*) >= 5) q));
end $$;

-- ── Cortes: la foto fija de un informe ──
create table if not exists public.cortes_estadisticos (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  desde      timestamptz not null,
  hasta      timestamptz not null,
  contenido  text not null,   -- texto exacto sobre el que se calcula la huella
  huella     text not null
);
alter table public.cortes_estadisticos enable row level security;
drop policy if exists cortes_leer on public.cortes_estadisticos;
create policy cortes_leer on public.cortes_estadisticos for select to authenticated using (public.es_admin());
revoke insert, update, delete, truncate on public.cortes_estadisticos from anon, authenticated;

create or replace function public.corte_inalterable() returns trigger
language plpgsql set search_path = public as $$ begin raise exception 'Los cortes estadísticos no se modifican ni se borran'; end $$;
drop trigger if exists corte_inalterable on public.cortes_estadisticos;
create trigger corte_inalterable before update or delete on public.cortes_estadisticos for each row execute function public.corte_inalterable();

create or replace function public.admin_guardar_corte(p_dias int default 30) returns public.cortes_estadisticos
language plpgsql security definer set search_path = public as $$
declare v jsonb; t text; r public.cortes_estadisticos;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  v := public.admin_panorama(p_dias, false) - 'senales';  -- nunca con datos demo ni nombres de negocios
  t := v::text;
  insert into cortes_estadisticos(desde, hasta, contenido, huella)
  values ((v->>'desde')::timestamptz, (v->>'hasta')::timestamptz, t, encode(sha256(convert_to(t, 'UTF8')), 'hex')) returning * into r;
  return r;
end $$;

revoke execute on function public.inteligencia_base(timestamptz, timestamptz, boolean, uuid), public.inteligencia_resumen(timestamptz, timestamptz, boolean, uuid),
  public.inteligencia_proteger(jsonb, int), public.inteligencia_limites(int), public.corte_inalterable() from public, anon, authenticated;
revoke execute on function public.admin_panorama(int, boolean), public.admin_ficha_negocio(uuid, int), public.admin_guardar_corte(int) from public, anon;
grant execute on function public.admin_panorama(int, boolean), public.admin_ficha_negocio(uuid, int), public.admin_guardar_corte(int) to authenticated;
