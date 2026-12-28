-- =============================================================================
-- Migración 047 · Servicios por grupos ("Fontanería": fugas, grifos…). Re-ejecutable.
--   · productos_servicios.grupo: opcional, lo escribe el negocio.
--   · Servicios y precios inventados, solo en los negocios de ejemplo (es_demo).
-- =============================================================================
alter table public.productos_servicios add column if not exists grupo text;
alter table public.productos_servicios drop constraint if exists productos_servicios_grupo_largo;
alter table public.productos_servicios add constraint productos_servicios_grupo_largo check (grupo is null or char_length(grupo) between 2 and 40);

insert into public.productos_servicios (comercio_id, nombre, descripcion, precio, tipo, orden, grupo, es_demo)
select c.id, v.nombre, v.descripcion, v.precio, 'servicio', v.orden, v.grupo, true
from public.comercios c
join (values
  ('fontaneria', 'Fontanería',   'Revisión y diagnóstico',         'Se descuenta si hace el trabajo',      5.00, 1),
  ('fontaneria', 'Fontanería',   'Reparar fuga de agua',           'Tubería a la vista',                  12.00, 2),
  ('fontaneria', 'Fontanería',   'Cambiar grifo o chorro',         'No incluye el grifo',                  8.00, 3),
  ('fontaneria', 'Fontanería',   'Instalar lavamanos',             'No incluye el lavamanos',             25.00, 4),
  ('fontaneria', 'Fontanería',   'Instalar inodoro',               'No incluye el inodoro',               30.00, 5),
  ('fontaneria', 'Fontanería',   'Destapar cañería',               null,                                  15.00, 6),
  ('fontaneria', 'Electricidad', 'Cambiar tomacorriente o switch', 'No incluye la pieza',                  6.00, 7),
  ('fontaneria', 'Electricidad', 'Instalar lámpara',               'No incluye la lámpara',                8.00, 8),
  ('fontaneria', 'Electricidad', 'Instalar ventilador de techo',   'No incluye el ventilador',            18.00, 9),
  ('fontaneria', 'Electricidad', 'Cambiar breaker',                'No incluye el breaker',               12.00, 10),
  ('fontaneria', 'Electricidad', 'Instalación nueva',              'Según la cantidad de puntos',          0.00, 11),
  ('albanileria', 'Paredes y repello', 'Repellar pared',     'Por metro cuadrado, sin materiales',        4.00, 1),
  ('albanileria', 'Paredes y repello', 'Afinar pared',       'Por metro cuadrado, sin materiales',        3.00, 2),
  ('albanileria', 'Paredes y repello', 'Levantar pared de bloque', 'Por metro cuadrado, sin materiales', 10.00, 3),
  ('albanileria', 'Pisos y aceras',    'Pegar cerámica',     'Por metro cuadrado, sin materiales',        6.00, 4),
  ('albanileria', 'Pisos y aceras',    'Hacer acera',        'Por metro cuadrado, sin materiales',        8.00, 5),
  ('albanileria', 'Techos',            'Reparar goteras',    'Según el daño',                            20.00, 6),
  ('albanileria', 'Techos',            'Cambiar lámina',     'Por lámina, sin materiales',                5.00, 7),
  ('albanileria', 'Remodelación',      'Remodelar baño',     'Se cotiza después de ver el lugar',         0.00, 8),
  ('albanileria', 'Remodelación',      'Ampliar un cuarto',  'Se cotiza después de ver el lugar',         0.00, 9),
  ('fletes-mudanzas', 'Fletes',   'Flete dentro de San Marcos', 'Un viaje',                               5.00, 1),
  ('fletes-mudanzas', 'Fletes',   'Flete a San Salvador',       'Un viaje',                              15.00, 2),
  ('fletes-mudanzas', 'Fletes',   'Acarreo de materiales',      'Arena, grava, cemento o bloque',        10.00, 3),
  ('fletes-mudanzas', 'Mudanzas', 'Mudanza pequeña',            'Un viaje, con un ayudante',             25.00, 4),
  ('fletes-mudanzas', 'Mudanzas', 'Mudanza de casa completa',   'Según viajes y distancia',               0.00, 5),
  ('alquiler-mobiliario', 'Sillas y mesas',    'Silla plástica', 'Por día, cada una',                     0.50, 1),
  ('alquiler-mobiliario', 'Sillas y mesas',    'Mesa plegable',  'Por día, cada una',                     3.00, 2),
  ('alquiler-mobiliario', 'Sillas y mesas',    'Mantel',         'Por día, cada uno',                     1.50, 3),
  ('alquiler-mobiliario', 'Toldos',            'Toldo pequeño',  'Por día, armado incluido',             25.00, 4),
  ('alquiler-mobiliario', 'Toldos',            'Toldo grande',   'Por día, armado incluido',             45.00, 5)
) as v(sub, grupo, nombre, descripcion, precio, orden) on v.sub = c.subcategoria
where c.es_demo and not exists (select 1 from public.productos_servicios p where p.comercio_id = c.id);
