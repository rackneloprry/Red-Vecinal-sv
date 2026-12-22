-- =============================================================================
-- Migración 021 · Categoría Alquileres y otros rubros que salieron hablando. Re-ejecutable.
--   · Alquileres de lugares (casas, cuartos/mesones, locales, cocheras): se publican como
--     "unidades" (cada cuarto o casa con foto y precio al mes/semana/día) y el vecino
--     contacta por WhatsApp o llamada. La app no cobra ni intermedia.
--   · Alquileres por días (camión/pick-up/microbús, herramientas y maquinaria, trajes):
--     funcionan como los oficios: agenda de días libres/ocupados y contacto directo.
--   · Fletes: viajes y excursiones en microbús; compras al mercado por encargo.
--   · Comida: tortas, licuados y sorbetería.
--   · productos_servicios.periodo: cada cuánto se cobra un alquiler (mes, semana, día, noche).
-- =============================================================================

insert into public.categorias (slug, nombre, icono, pestana_app, orden) values
  ('alquileres', 'Alquileres', 'key-round', 'barrio_servicios', 13)
on conflict (slug) do update set nombre = excluded.nombre, icono = excluded.icono, pestana_app = excluded.pestana_app, orden = excluded.orden, activa = true;

insert into public.subcategorias (categoria_id, slug, nombre, icono, flujo, modalidades, cobro, orden)
select c.id, v.slug, v.nombre, v.icono, v.flujo::public.flujo_tipo, v.modalidades, v.cobro, v.orden
  from (values
  ('alquileres', 'alquiler-casas',        'Casas y apartamentos',               'house',          'encargo',             '{}'::text[], 'precio_fijo', 1),
  ('alquileres', 'alquiler-cuartos',      'Cuartos y mesones',                  'bed-double',     'encargo',             '{}'::text[], 'precio_fijo', 2),
  ('alquileres', 'alquiler-locales',      'Locales y bodegas',                  'warehouse',      'encargo',             '{}'::text[], 'precio_fijo', 3),
  ('alquileres', 'alquiler-cocheras',     'Cocheras y parqueo',                 'car-front',      'encargo',             '{}'::text[], 'precio_fijo', 4),
  ('alquileres', 'alquiler-vehiculos',    'Camiones, pick-up y microbuses',     'truck',          'cotizacion_servicio', array['a_domicilio']::text[], 'cotizacion', 5),
  ('alquileres', 'alquiler-herramientas', 'Herramientas y maquinaria',          'drill',          'cotizacion_servicio', array['retiro_local']::text[], 'cotizacion', 6),
  ('alquileres', 'alquiler-trajes',       'Trajes, vestidos y disfraces',       'shirt',          'cotizacion_servicio', array['retiro_local']::text[], 'cotizacion', 7),
  ('fletes',     'viajes-excursiones',    'Viajes y excursiones en microbús',   'bus',            'cotizacion_servicio', array['a_domicilio']::text[], 'cotizacion', 4),
  ('fletes',     'compras-mercado',       'Compras al mercado por encargo',     'shopping-basket','encargo',             array['a_domicilio']::text[], 'precio_fijo', 5),
  ('alimentos',  'tortas-licuados',       'Tortas, licuados y sorbetería',      'ice-cream-cone', 'carrito_productos',   array['retiro_local','a_domicilio']::text[], 'precio_fijo', 9)
  ) as v(cat, slug, nombre, icono, flujo, modalidades, cobro, orden)
  join public.categorias c on c.slug = v.cat
on conflict (slug) do update set categoria_id = excluded.categoria_id, nombre = excluded.nombre, icono = excluded.icono,
  flujo = excluded.flujo, modalidades = excluded.modalidades, cobro = excluded.cobro, orden = excluded.orden, activa = true;

alter table public.productos_servicios add column if not exists periodo text;
alter table public.productos_servicios drop constraint if exists productos_periodo_check;
alter table public.productos_servicios add constraint productos_periodo_check check (periodo is null or periodo in ('mes','semana','dia','noche'));

-- Arreglo de la 019: el empleado con permiso de inventario también usa +10 / Agotado / Disponible
create or replace function public.ajustar_stock(p_producto uuid, p_modo text, p_cantidad int default 0)
returns public.productos_servicios
language plpgsql security definer set search_path = public as $$
declare v_r public.productos_servicios;
begin
  update productos_servicios ps set stock = case p_modo
      when 'sumar' then greatest(coalesce(ps.stock, 0) + p_cantidad, 0)
      when 'fijar' then greatest(p_cantidad, 0)
      when 'agotado' then 0
      when 'ilimitado' then null
      else ps.stock end
   where ps.id = p_producto
     and (public.es_admin() or public.puede_inventario(ps.comercio_id))
  returning * into v_r;
  if not found then raise exception 'Sin permiso o producto inexistente'; end if;
  return v_r;
end $$;
