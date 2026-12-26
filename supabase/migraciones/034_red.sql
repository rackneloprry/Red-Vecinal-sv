-- =============================================================================
-- Migración 034 · Mapa de la Red: cómo se relacionan zonas, comercios, productos y ambulantes.
-- Solo coordinadores. Re-ejecutable. No devuelve personas: cada relación necesita 3 clientes
-- distintos. Es una vista interna: los cortes e informes para terceros usan 5 (migración 031).
-- =============================================================================
create or replace function public.admin_red(p_dias int default 90, p_demo boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d1 timestamptz; d2 timestamptz;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select l.d1, l.d2 into d1, d2 from inteligencia_limites(p_dias) l;
  return jsonb_build_object('minimo', 3,
    'compradores', (select count(distinct cliente_id) from inteligencia_base(d1, d2, p_demo)),
    -- Zona de quien compra → comercio
    'flujos', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.pedidos desc, x.zona, x.comercio) from (
      select coalesce(z.nombre, 'Sin zona') zona, c.nombre comercio, count(*) pedidos, count(distinct b.cliente_id) clientes,
             round(count(*)::numeric / sum(count(*)) over (partition by b.colonia_id), 2) parte
        from inteligencia_base(d1, d2, p_demo) b join comercios c on c.id = b.comercio_id left join colonias z on z.id = b.colonia_id
       group by b.colonia_id, z.nombre, c.id) x), 3),
    -- Lo que más consume cada zona
    'consumo', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.zona, x.unidades desc, x.producto) from (
      select coalesce(max(z.nombre), 'Sin zona') zona, min(trim(i.nombre)) producto, sum(i.cantidad) unidades, count(distinct b.cliente_id) clientes
        from inteligencia_base(d1, d2, p_demo) b join pedido_items i on i.pedido_id = b.id left join colonias z on z.id = b.colonia_id
       where b.estado = 'entregado' group by b.colonia_id, lower(trim(i.nombre))) x), 3),
    -- Productos que compran las mismas personas
    'juntos', inteligencia_proteger((with t as (
        select distinct b.cliente_id, lower(trim(i.nombre)) k, initcap(lower(trim(i.nombre))) nombre
          from inteligencia_base(d1, d2, p_demo) b join pedido_items i on i.pedido_id = b.id where b.estado = 'entregado' and b.cliente_id is not null),
      n as (select k, count(*) n from t group by k)
      select jsonb_agg(to_jsonb(x) order by x.clientes desc, x.a, x.b) from (
        select a.nombre a, b.nombre b, count(*) clientes, round(count(*)::numeric / least(max(na.n), max(nb.n)), 2) parte
          from t a join t b on b.cliente_id = a.cliente_id and b.k > a.k join n na on na.k = a.k join n nb on nb.k = b.k
         group by a.k, b.k, a.nombre, b.nombre order by 3 desc limit 200) x), 3),
    -- Comercios con clientela en común
    'compartida', inteligencia_proteger((with t as (select distinct cliente_id, comercio_id from inteligencia_base(d1, d2, p_demo) where cliente_id is not null)
      select jsonb_agg(to_jsonb(x) order by x.clientes desc, x.a, x.b) from (
        select ca.nombre a, cb.nombre b, count(*) clientes from t a join t b on b.cliente_id = a.cliente_id and b.comercio_id > a.comercio_id
          join comercios ca on ca.id = a.comercio_id join comercios cb on cb.id = b.comercio_id group by ca.id, cb.id) x), 3),
    -- Dueños de negocios: qué rubros compran quienes tienen el mismo tipo de negocio
    'perfiles', inteligencia_proteger((with t as (
        select distinct b.cliente_id, coalesce(s.nombre, c.subcategoria) perfil, coalesce(k.nombre, b.categoria) compra
          from inteligencia_base(d1, d2, p_demo) b join comercios c on c.owner_id = b.cliente_id and c.estado_aprobacion = 'activo' and c.id <> b.comercio_id and (p_demo or not c.es_demo)
          left join subcategorias s on s.slug = c.subcategoria left join categorias k on k.slug = b.categoria),
      n as (select perfil, count(distinct cliente_id) n from t group by 1)
      select jsonb_agg(to_jsonb(x) order by x.perfil, x.clientes desc, x.compra) from (
        select t.perfil, t.compra, count(*) clientes, round(count(*)::numeric / n.n, 2) parte from t join n using (perfil) group by t.perfil, t.compra, n.n) x), 3),
    'ambulantes', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.solicitudes desc, x.zona) from (
      select coalesce(max(z.nombre), 'Sin zona') zona, r.oficio, count(*) solicitudes, count(distinct s.cliente_id) clientes
        from solicitudes_parada s join rutas_ambulantes r on r.id = s.ruta_id left join colonias z on z.id = s.colonia_id
       where s.created_at >= d1 and s.created_at < d2 and (p_demo or not r.es_demo) group by s.colonia_id, r.oficio) x), 3),
    -- Cadena de invitaciones: cuántas personas hay a cada paso de quien empezó
    'invitaciones', (with recursive v as (select distinct invitador_id de, perfil_id a from invitaciones_vecinos where invitador_id is not null and perfil_id is not null and invitador_id <> perfil_id),
      r as (select v.a, 1 paso, array[v.de, v.a] camino from v where not exists (select 1 from v p where p.a = v.de)
            union all select v.a, r.paso + 1, r.camino || v.a from r join v on v.de = r.a where not v.a = any (r.camino) and r.paso < 20),
      m as (select a, min(paso) paso from r group by a), g as (select paso, count(*) personas from m group by paso)
      select coalesce(jsonb_agg(to_jsonb(g) order by paso), '[]') from g));
end $$;
revoke execute on function public.admin_red(int, boolean) from public, anon;
grant execute on function public.admin_red(int, boolean) to authenticated;
