-- Deshace la 047: borra los servicios inventados de los negocios de ejemplo y quita los grupos.
delete from public.productos_servicios p using public.comercios c where c.id = p.comercio_id and c.es_demo and p.grupo is not null
  and c.subcategoria in ('fontaneria', 'albanileria', 'fletes-mudanzas', 'alquiler-mobiliario');
alter table public.productos_servicios drop constraint if exists productos_servicios_grupo_largo;
alter table public.productos_servicios drop column if exists grupo;
