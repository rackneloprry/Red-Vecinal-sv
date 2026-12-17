-- =============================================================================
-- Migración 008 · Tarifas planas por zona ($0.35 / $0.75), calles reales, taxonomía
-- oficial (15 categorías, 71 subcategorías), agenda por días para oficios y datos demo.
-- Requiere 001 a 007. Re-ejecutable. (Una instalación nueva solo necesita schema.sql.)
-- Después: seed_demo.sql para cargar los datos de prueba; limpiar_demo.sql para borrarlos.
-- =============================================================================

-- 008: zona de tarifa. Misma zona = $0.35 (la 1ª y 2ª Etapa se conectan por el túnel bajo
-- Calle Cinco desde Calle Principal: son una sola zona); otra colonia = $0.75.
alter table public.colonias add column if not exists zona_tarifa text;

insert into public.colonias (id, nombre, corto, etiqueta, grupo, pasajes, vecinas, orden, zona_tarifa) values
  ('c10-1', 'Col. 10 de Octubre - 1ª Etapa', '10 de Octubre 1ª Etapa', '1ª Etapa', 'col10',
   array['Calle Principal','Pasaje 1 (Calle Principal)','Pasaje 2 (Calle Principal)','Pasaje 3 (Calle Principal)','Pasaje 4 (Calle Principal)',
         'Pasaje 5 (Calle Principal)','Pasaje 6 (Calle Principal)','Calle B Oriente','Pasaje 1 (Calle B Oriente)','Pasaje 2 (Calle B Oriente)',
         'Acceso Carretera a Zacatecoluca'],
   array['c10-2','cenizal','urb10'], 1, '10-de-octubre'),
  ('c10-2', 'Col. 10 de Octubre - 2ª Etapa', '10 de Octubre 2ª Etapa', '2ª Etapa', 'col10',
   array['Calle C','Avenida Central','Zona Redondel','Túnel / Entrada Calle Principal'],
   array['c10-1','cenizal','urb10'], 2, '10-de-octubre'),
  ('cenizal', 'El Cenizal', 'El Cenizal', 'El Cenizal', 'cenizal',
   array['Avenida Cenizal','Pasaje 1 (Av. Cenizal)','Pasaje 2 (Av. Cenizal)','Pasaje 3 (Av. Cenizal)'],
   array['c10-1','c10-2','urb10'], 3, 'el-cenizal'),
  ('urb10', 'Urb. 10 de Octubre', 'Urb. 10 de Octubre', 'Urb. 10 de Oct.', 'urb10',
   array[]::text[],
   array['c10-1','c10-2','cenizal'], 4, 'urb-10-de-octubre')
on conflict (id) do update set
  nombre = excluded.nombre, corto = excluded.corto, etiqueta = excluded.etiqueta, grupo = excluded.grupo,
  pasajes = excluded.pasajes, vecinas = excluded.vecinas, orden = excluded.orden, zona_tarifa = excluded.zona_tarifa;
update public.colonias set zona_tarifa = id where zona_tarifa is null;
alter table public.colonias alter column zona_tarifa set not null;

-- Anillo de proximidad entre dos colonias: local (misma zona de tarifa) | inter (otra colonia).
-- (El valor 'etapa' ya no se usa: la 1ª y 2ª Etapa son la misma zona.)
create or replace function public.anillo_entre(p_cliente text, p_comercio text) returns text
language sql stable as $$
  select case
    when p_cliente = p_comercio then 'local'
    when (select zona_tarifa from public.colonias where id = p_cliente) = (select zona_tarifa from public.colonias where id = p_comercio) then 'local'
    else 'inter'
  end
$$;

-- Solo dos tarifas: $0.35 misma zona, $0.75 otra colonia
create or replace function public.tarifa_envio(p_anillo text) returns numeric
language sql immutable as $$
  select case when p_anillo in ('local','etapa') then 0.35 else 0.75 end::numeric
$$;

create or replace function public.minutos_reparto(p_anillo text) returns int
language sql immutable as $$
  select case when p_anillo in ('local','etapa') then 8 else 15 end
$$;

-- create or replace borra el search_path endurecido en 002: se vuelve a poner
alter function public.anillo_entre(text, text) set search_path = public;
alter function public.tarifa_envio(text) set search_path = public;
alter function public.minutos_reparto(text) set search_path = public;

-- censo_registrar: la categoría sale de la taxonomía
create or replace function public.censo_registrar(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_col   text := payload ->> 'colonia_id';
  v_sub   text := payload ->> 'subcategoria';
  v_cat   text;
  v_com   public.comercios;
  v_cod   text;
  v_pref  text;
  v_item  jsonb;
  v_orden int := 0;
begin
  if not public.es_censista(v_col) then raise exception 'No tenés asignada esta colonia para censar'; end if;
  if char_length(trim(coalesce(payload ->> 'nombre', ''))) < 3 then raise exception 'Falta el nombre del negocio'; end if;
  if char_length(trim(coalesce(payload ->> 'direccion', ''))) < 3 then raise exception 'Falta la dirección'; end if;
  if char_length(regexp_replace(coalesce(payload ->> 'telefono', ''), '[^0-9]', '', 'g')) < 8 then raise exception 'Falta el teléfono del negocio'; end if;
  if char_length(trim(coalesce(payload ->> 'dueno_nombre', ''))) < 3 then raise exception 'Falta el nombre del dueño'; end if;
  if coalesce(payload ->> 'dui_ultimos4', '') !~ '^[0-9]{4}$' then raise exception 'Anotá los últimos 4 dígitos del DUI del dueño'; end if;
  if coalesce((payload ->> 'dui_visto')::boolean, false) is not true then raise exception 'Tenés que ver el DUI del dueño en persona'; end if;
  if coalesce((payload ->> 'consentimiento')::boolean, false) is not true then raise exception 'Falta el permiso del dueño para aparecer en Red Vecinal'; end if;
  select case when c.pestana_app = 'comida_diario' then 'comida' else 'servicios' end into v_cat
    from public.subcategorias sc join public.categorias c on c.id = sc.categoria_id where sc.slug = v_sub and sc.activa;
  if v_cat is null then raise exception 'Elegí el tipo de negocio'; end if;

  insert into comercios (owner_id, nombre, descripcion, telefono, logo_url, colonia_id, pasaje, categoria, subcategoria,
                         horario, estado_aprobacion, estado_tienda, origen, requiere_verificacion, lat, lng)
  values (null, left(trim(payload ->> 'nombre'), 80), nullif(left(trim(payload ->> 'descripcion'), 300), ''),
          trim(payload ->> 'telefono'), nullif(payload ->> 'foto_url', ''), v_col, left(trim(payload ->> 'direccion'), 200),
          v_cat, v_sub, nullif(left(trim(payload ->> 'horario'), 80), ''), 'censo_revision', 'cerrado', 'censo', false,
          public.coord(payload, 'lat'), public.coord(payload, 'lng'))
  returning * into v_com;

  if jsonb_typeof(payload -> 'productos') = 'array' then
    for v_item in select * from jsonb_array_elements(payload -> 'productos') limit 30 loop
      if char_length(trim(coalesce(v_item ->> 'nombre', ''))) >= 2 and coalesce(v_item ->> 'precio', '') ~ '^[0-9]+(\.[0-9]{1,2})?$' then
        insert into productos_servicios (comercio_id, nombre, precio, tipo, duracion_min, orden)
        values (v_com.id, left(trim(v_item ->> 'nombre'), 80), (v_item ->> 'precio')::numeric,
                case when v_cat = 'comida' then 'producto' else 'servicio' end,
                case when v_cat = 'comida' then null else 30 end, v_orden);
        v_orden := v_orden + 1;
      end if;
    end loop;
  end if;

  -- Código para el dueño: 4 letras del nombre + 4 dígitos (TORT-4821)
  v_pref := upper(left(regexp_replace(translate(lower(v_com.nombre), 'áéíóúüñ', 'aeiouun'), '[^a-z]', '', 'g'), 4));
  if char_length(v_pref) < 3 then v_pref := 'RED'; end if;
  loop
    v_cod := v_pref || '-' || lpad((floor(random() * 10000))::int::text, 4, '0');
    exit when not exists (select 1 from censo_registros where codigo_reclamo = v_cod);
  end loop;

  insert into censo_registros (comercio_id, censado_por, dueno_nombre, dui_ultimos4, dui_visto, consentimiento,
                               codigo_reclamo, censista_lat, censista_lng, notas)
  values (v_com.id, v_uid, left(trim(payload ->> 'dueno_nombre'), 80), payload ->> 'dui_ultimos4', true, true,
          v_cod, public.coord(jsonb_build_object('lat', payload -> 'censista_lat'), 'lat'),
          public.coord(jsonb_build_object('lng', payload -> 'censista_lng'), 'lng'), nullif(left(trim(payload ->> 'notas'), 300), ''));

  return jsonb_build_object('comercio_id', v_com.id, 'codigo', v_cod, 'nombre', v_com.nombre);
end $$;

-- =============================================================================
-- 9h. TAXONOMÍA OFICIAL, AGENDA DE OFICIOS Y DATOS DEMO  (migración 008, re-ejecutable)
--   · 15 categorías y 71 subcategorías (San Marcos, San Salvador Sur). comercios.subcategoria
--     guarda la subcategoría principal (slug); comercio_subcategorias permite varias.
--   · Oficios por obra (flujo cotizacion_servicio): días laborales, tarifa de referencia,
--     teléfono y agenda de días ocupados. La nota privada nunca se expone al público.
--   · es_demo en las tablas operativas + limpiar_datos_demo() (solo admin).
-- =============================================================================

do $$ begin
  if not exists (select 1 from pg_type where typname = 'flujo_tipo' and typnamespace = 'public'::regnamespace) then
    create type public.flujo_tipo as enum ('carrito_productos','agenda_citas','cotizacion_servicio','encargo');
  end if;
end $$;

create table if not exists public.categorias (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  nombre      text not null,
  icono       text not null default 'store',
  pestana_app text not null check (pestana_app in ('comida_diario','barrio_servicios','venta_garaje','rutas_hoy')),
  orden       int not null default 0,
  activa      boolean not null default true
);

create table if not exists public.subcategorias (
  id           uuid primary key default gen_random_uuid(),
  categoria_id uuid not null references public.categorias(id) on delete cascade,
  slug         text not null unique,
  nombre       text not null,
  icono        text not null default 'store',
  flujo        public.flujo_tipo not null default 'carrito_productos',
  modalidades  text[] not null default '{}',
  cobro        text not null default 'precio_fijo' check (cobro in ('precio_fijo','cotizacion','mixto')),
  orden        int not null default 0,
  activa       boolean not null default true
);

insert into public.categorias (slug, nombre, icono, pestana_app, orden) values
  ('alimentos', 'Comida y panadería', 'utensils', 'comida_diario', 1),
  ('tienda', 'Tienda y abarrotes del hogar', 'store', 'comida_diario', 2),
  ('libreria', 'Librería, impresiones y trámites', 'printer', 'barrio_servicios', 3),
  ('ropa', 'Ropa, calzado y accesorios', 'shirt', 'barrio_servicios', 4),
  ('oficios', 'Oficios y reparaciones del hogar', 'hammer', 'barrio_servicios', 5),
  ('domesticos', 'Limpieza y servicios domésticos', 'brush', 'barrio_servicios', 6),
  ('costura', 'Costura y confección', 'scissors', 'barrio_servicios', 7),
  ('educacion', 'Tutorías y clases', 'graduation-cap', 'barrio_servicios', 8),
  ('belleza', 'Belleza y cuidado personal', 'sparkles', 'barrio_servicios', 9),
  ('vehiculos', 'Carwash y limpieza vehicular', 'car', 'barrio_servicios', 10),
  ('mascotas', 'Mascotas', 'paw-print', 'barrio_servicios', 11),
  ('eventos', 'Fiestas y eventos', 'party-popper', 'barrio_servicios', 12),
  ('fletes', 'Fletes y mandados', 'truck', 'barrio_servicios', 13),
  ('ambulantes', 'Vendedores y servicios que pasan', 'megaphone', 'rutas_hoy', 14),
  ('circular', 'Ventas de garaje y artículos usados', 'tag', 'venta_garaje', 15)
on conflict (slug) do update set nombre = excluded.nombre, icono = excluded.icono, pestana_app = excluded.pestana_app, orden = excluded.orden, activa = true;

insert into public.subcategorias (categoria_id, slug, nombre, icono, flujo, modalidades, cobro, orden)
select c.id, v.slug, v.nombre, v.icono, v.flujo::public.flujo_tipo, v.modalidades, v.cobro, v.orden
  from (values
  ('alimentos', 'tortilleria-molino', 'Tortillería y molino de nixtamal', 'wheat', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('alimentos', 'pupuseria', 'Pupusería', 'flame', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('alimentos', 'comida-casera', 'Comida casera y almuerzos', 'chef-hat', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'mixto', 3),
  ('alimentos', 'antojitos', 'Antojitos típicos', 'sandwich', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 4),
  ('alimentos', 'tamales', 'Tamales por encargo', 'package', 'encargo', array['por_encargo','retiro_local','a_domicilio']::text[], 'precio_fijo', 5),
  ('alimentos', 'pan-de-la-tarde', 'Pan francés y pan dulce', 'croissant', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 6),
  ('alimentos', 'reposteria', 'Pasteles y repostería', 'cake', 'encargo', array['por_encargo','retiro_local','a_domicilio']::text[], 'cotizacion', 7),
  ('alimentos', 'refrescos-hielo', 'Frescos, minutas, charamuscas y hielo', 'cup-soda', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 8),
  ('tienda', 'tienda', 'Tienda', 'shopping-basket', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('tienda', 'frutas-verduras', 'Frutas y verduras', 'apple', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('tienda', 'pollo-huevos-carnes', 'Pollo, huevos y embutidos caseros', 'egg', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 3),
  ('tienda', 'agua-purificada', 'Agua purificada', 'droplets', 'carrito_productos', array['a_domicilio','retiro_local']::text[], 'precio_fijo', 4),
  ('tienda', 'gas-propano', 'Cilindros de gas', 'flame-kindling', 'carrito_productos', array['a_domicilio']::text[], 'precio_fijo', 5),
  ('tienda', 'limpieza-granel', 'Productos de limpieza a granel', 'spray-can', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 6),
  ('tienda', 'recargas-pagos', 'Recargas y pago de servicios', 'smartphone', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 7),
  ('libreria', 'libreria-escolar', 'Librería escolar', 'book-open', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('libreria', 'impresiones', 'Impresiones y fotocopias', 'printer', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 2),
  ('libreria', 'tramites-digitales', 'Trámites digitales', 'file-text', 'encargo', array['retiro_local','por_encargo']::text[], 'precio_fijo', 3),
  ('libreria', 'diseno-eventos', 'Diseño e impresión para eventos', 'palette', 'encargo', array['por_encargo','retiro_local']::text[], 'cotizacion', 4),
  ('ropa', 'ropa-americana', 'Ropa americana (paca seleccionada)', 'shirt', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('ropa', 'ropa-nueva-catalogo', 'Ropa nueva y por catálogo', 'tags', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 2),
  ('ropa', 'uniformes', 'Uniformes escolares', 'graduation-cap', 'encargo', array['por_encargo','retiro_local']::text[], 'precio_fijo', 3),
  ('ropa', 'calzado', 'Calzado', 'footprints', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 4),
  ('ropa', 'accesorios', 'Accesorios y bisutería', 'gem', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 5),
  ('ropa', 'cosmeticos', 'Cosméticos y perfumes', 'sparkles', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 6),
  ('oficios', 'albanileria', 'Albañilería', 'brick-wall', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 1),
  ('oficios', 'fontaneria', 'Fontanería', 'wrench', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 2),
  ('oficios', 'electricidad', 'Electricista residencial', 'plug-zap', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 3),
  ('oficios', 'pintura', 'Pintura de casas', 'paint-roller', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 4),
  ('oficios', 'jardineria', 'Jardinería y chapoda', 'trees', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 5),
  ('oficios', 'reparacion-electrodomesticos', 'Reparación de electrodomésticos', 'tv', 'cotizacion_servicio', array['visita_tecnica','retiro_local']::text[], 'cotizacion', 6),
  ('oficios', 'reparacion-celulares', 'Reparación de celulares y computadoras', 'smartphone', 'cotizacion_servicio', array['retiro_local','visita_tecnica']::text[], 'cotizacion', 7),
  ('oficios', 'manitas', 'Instalaciones menores (todero)', 'drill', 'cotizacion_servicio', array['visita_tecnica']::text[], 'mixto', 8),
  ('domesticos', 'limpieza-casas', 'Limpieza de casas por día', 'brush', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 1),
  ('domesticos', 'lavado-planchado', 'Lavado y planchado de ropa', 'washing-machine', 'encargo', array['a_domicilio','por_encargo']::text[], 'precio_fijo', 2),
  ('domesticos', 'lavado-muebles', 'Lavado de muebles y colchones', 'sofa', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 3),
  ('domesticos', 'cuido-ninos', 'Cuido de niños', 'baby', 'agenda_citas', array['a_domicilio','cita_local']::text[], 'precio_fijo', 4),
  ('domesticos', 'cuido-adultos', 'Acompañamiento de adultos mayores', 'heart-handshake', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 5),
  ('costura', 'arreglos-ropa', 'Arreglos de ropa', 'scissors', 'encargo', array['por_encargo']::text[], 'precio_fijo', 1),
  ('costura', 'confeccion', 'Confección a la medida', 'ruler', 'cotizacion_servicio', array['por_encargo','cita_local']::text[], 'cotizacion', 2),
  ('costura', 'bordado-sublimado', 'Bordado y sublimado', 'stamp', 'encargo', array['por_encargo']::text[], 'mixto', 3),
  ('educacion', 'refuerzo-escolar', 'Refuerzo escolar', 'pencil', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('educacion', 'clases-particulares', 'Clases particulares', 'book-open-check', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('educacion', 'clases-habilidades', 'Música, computación y manualidades', 'music', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 3),
  ('belleza', 'barberia', 'Barbería', 'scissors', 'agenda_citas', array['cita_local','retiro_local']::text[], 'precio_fijo', 1),
  ('belleza', 'salon-casero', 'Salón de belleza casero', 'wand-sparkles', 'agenda_citas', array['cita_local']::text[], 'mixto', 2),
  ('belleza', 'cortes-domicilio', 'Cortes a domicilio', 'house', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 3),
  ('belleza', 'unas', 'Uñas', 'hand', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 4),
  ('belleza', 'pestanas-cejas', 'Pestañas y cejas', 'eye', 'agenda_citas', array['cita_local']::text[], 'precio_fijo', 5),
  ('belleza', 'maquillaje-peinado', 'Maquillaje y peinado para eventos', 'brush', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 6),
  ('belleza', 'masajes', 'Masajes', 'hand-heart', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 7),
  ('vehiculos', 'carwash-local', 'Carwash de colonia', 'car', 'agenda_citas', array['retiro_local','cita_local']::text[], 'precio_fijo', 1),
  ('vehiculos', 'carwash-domicilio', 'Lavado y detallado a domicilio', 'spray-can', 'agenda_citas', array['a_domicilio']::text[], 'mixto', 2),
  ('mascotas', 'paseo-cuido', 'Paseo y cuido de mascotas', 'dog', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 1),
  ('mascotas', 'bano-corte', 'Baño y corte de mascotas', 'bath', 'agenda_citas', array['cita_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('mascotas', 'concentrado-accesorios', 'Concentrado y accesorios', 'bone', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 3),
  ('eventos', 'alquiler-mobiliario', 'Alquiler de sillas, mesas y toldos', 'armchair', 'cotizacion_servicio', array['a_domicilio']::text[], 'cotizacion', 1),
  ('eventos', 'pinatas', 'Piñatas y dulceros', 'gift', 'encargo', array['por_encargo','retiro_local']::text[], 'cotizacion', 2),
  ('eventos', 'decoracion', 'Decoración con globos', 'party-popper', 'cotizacion_servicio', array['visita_tecnica','por_encargo']::text[], 'cotizacion', 3),
  ('eventos', 'animacion-sonido', 'Sonido, inflables y animación', 'speaker', 'cotizacion_servicio', array['a_domicilio']::text[], 'cotizacion', 4),
  ('fletes', 'fletes-mudanzas', 'Fletes y mudanzas en pick-up', 'truck', 'cotizacion_servicio', array['visita_tecnica']::text[], 'cotizacion', 1),
  ('fletes', 'mandaditos', 'Mandaditos en moto', 'bike', 'encargo', array['a_domicilio']::text[], 'precio_fijo', 2),
  ('fletes', 'transporte-escolar', 'Transporte escolar', 'bus', 'agenda_citas', array['a_domicilio']::text[], 'precio_fijo', 3),
  ('ambulantes', 'zapatero', 'Reparación de calzado', 'footprints', 'encargo', array['a_domicilio','por_encargo']::text[], 'precio_fijo', 1),
  ('ambulantes', 'afilador', 'Afilador', 'pocket-knife', 'encargo', array['a_domicilio']::text[], 'precio_fijo', 2),
  ('ambulantes', 'muebles-hamacas', 'Muebles y hamacas en pick-up', 'sofa', 'carrito_productos', array['a_domicilio']::text[], 'precio_fijo', 3),
  ('ambulantes', 'plantas-tierra', 'Plantas, tierra negra y abono', 'sprout', 'carrito_productos', array['a_domicilio']::text[], 'precio_fijo', 4),
  ('ambulantes', 'chatarra-reciclaje', 'Compra de chatarra y reciclaje', 'recycle', 'encargo', array['a_domicilio']::text[], 'cotizacion', 5),
  ('circular', 'venta-garaje', 'Ventas de garaje', 'tag', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 1),
  ('circular', 'articulos-usados', 'Artículos usados entre vecinos', 'package-open', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 2),
  ('circular', 'regalo-trueque', 'Regalo y trueque', 'repeat', 'carrito_productos', array['retiro_local']::text[], 'precio_fijo', 3)
  ) as v(cat, slug, nombre, icono, flujo, modalidades, cobro, orden)
  join public.categorias c on c.slug = v.cat
on conflict (slug) do update set categoria_id = excluded.categoria_id, nombre = excluded.nombre, icono = excluded.icono,
  flujo = excluded.flujo, modalidades = excluded.modalidades, cobro = excluded.cobro, orden = excluded.orden, activa = true;

-- Por seguridad: no existe "encomiendas"; y "tienda de esquina" ahora es "Tienda"
update public.comercios set subcategoria = 'tienda' where subcategoria = 'tienda-esquina';
delete from public.subcategorias where slug in ('encomiendas','tienda-esquina');

-- Negocios existentes: subcategorías viejas → nuevas
alter table public.comercios drop constraint if exists comercios_subcategoria_check;
update public.comercios set subcategoria = case subcategoria
    when 'tortillas' then 'tortilleria-molino' when 'pan_tarde' then 'pan-de-la-tarde' when 'tienditas' then 'tienda'
    when 'pupuserias' then 'pupuseria' when 'comida_preparada' then 'comida-casera' when 'ropa' then 'ropa-nueva-catalogo'
    when 'costura' then 'arreglos-ropa' when 'pasteles' then 'reposteria' else subcategoria end
 where subcategoria in ('tortillas','pan_tarde','tienditas','pupuserias','comida_preparada','ropa','costura','pasteles');
update public.comercios set subcategoria = 'tienda' where subcategoria not in (select slug from public.subcategorias);
alter table public.comercios drop constraint if exists comercios_subcategoria_fk;
alter table public.comercios add constraint comercios_subcategoria_fk foreign key (subcategoria) references public.subcategorias(slug) on update cascade;

-- Un negocio puede tener varias subcategorías (ej. tienda + recargas + agua)
create table if not exists public.comercio_subcategorias (
  comercio_id     uuid not null references public.comercios(id) on delete cascade,
  subcategoria_id uuid not null references public.subcategorias(id) on delete cascade,
  es_principal    boolean not null default false,
  primary key (comercio_id, subcategoria_id)
);

-- La pestaña (comida/servicios) sale de la subcategoría principal; y la principal queda en la tabla puente
create or replace function public.sincronizar_subcategoria() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_pest text;
begin
  select c.pestana_app into v_pest from subcategorias sc join categorias c on c.id = sc.categoria_id where sc.slug = new.subcategoria;
  if v_pest is null then raise exception 'Tipo de negocio no válido'; end if;
  new.categoria := case when v_pest = 'comida_diario' then 'comida' else 'servicios' end;
  return new;
end $$;
drop trigger if exists comercios_subcategoria on public.comercios;
create trigger comercios_subcategoria before insert or update of subcategoria on public.comercios
for each row execute function public.sincronizar_subcategoria();

create or replace function public.subcategoria_principal() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sub uuid;
begin
  select id into v_sub from subcategorias where slug = new.subcategoria;
  update comercio_subcategorias set es_principal = false where comercio_id = new.id and subcategoria_id <> v_sub and es_principal;
  insert into comercio_subcategorias (comercio_id, subcategoria_id, es_principal) values (new.id, v_sub, true)
  on conflict (comercio_id, subcategoria_id) do update set es_principal = true;
  return null;
end $$;
drop trigger if exists comercios_subcategoria_puente on public.comercios;
create trigger comercios_subcategoria_puente after insert or update of subcategoria on public.comercios
for each row execute function public.subcategoria_principal();

update public.comercios set categoria = case when (select c.pestana_app from public.subcategorias sc join public.categorias c on c.id = sc.categoria_id where sc.slug = comercios.subcategoria) = 'comida_diario' then 'comida' else 'servicios' end;
insert into public.comercio_subcategorias (comercio_id, subcategoria_id, es_principal)
select co.id, sc.id, true from public.comercios co join public.subcategorias sc on sc.slug = co.subcategoria
on conflict (comercio_id, subcategoria_id) do update set es_principal = true;

alter table public.categorias enable row level security;
alter table public.subcategorias enable row level security;
alter table public.comercio_subcategorias enable row level security;
drop policy if exists categorias_leer on public.categorias;
drop policy if exists categorias_admin on public.categorias;
create policy categorias_leer on public.categorias for select using (activa or public.es_admin());
create policy categorias_admin on public.categorias for all using (public.es_admin()) with check (public.es_admin());
drop policy if exists subcategorias_leer on public.subcategorias;
drop policy if exists subcategorias_admin on public.subcategorias;
create policy subcategorias_leer on public.subcategorias for select using (activa or public.es_admin());
create policy subcategorias_admin on public.subcategorias for all using (public.es_admin()) with check (public.es_admin());
drop policy if exists comsub_leer on public.comercio_subcategorias;
drop policy if exists comsub_dueno on public.comercio_subcategorias;
create policy comsub_leer on public.comercio_subcategorias for select using (true);
create policy comsub_dueno on public.comercio_subcategorias for all
  using (public.es_dueno_comercio(comercio_id) or public.es_admin()) with check (public.es_dueno_comercio(comercio_id) or public.es_admin());
grant select on public.categorias, public.subcategorias, public.comercio_subcategorias to anon, authenticated;
grant insert, update, delete on public.categorias, public.subcategorias, public.comercio_subcategorias to authenticated;

-- ---------- Oficios: agenda por días ----------
alter table public.comercios add column if not exists dias_laborales int[] not null default '{1,2,3,4,5,6}';
alter table public.comercios add column if not exists tarifa_referencia text;
alter table public.comercios add column if not exists telefono_contacto text;
alter table public.comercios drop constraint if exists comercios_tarifa_referencia_check;
alter table public.comercios add constraint comercios_tarifa_referencia_check check (tarifa_referencia is null or char_length(tarifa_referencia) <= 60);
alter table public.comercios drop constraint if exists comercios_dias_laborales_check;
alter table public.comercios add constraint comercios_dias_laborales_check check (dias_laborales <@ array[0,1,2,3,4,5,6]);

create table if not exists public.agenda_oficios (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  fecha        date not null,
  estado       text not null default 'ocupado' check (estado in ('ocupado','disponible_extra')),
  nota_privada text check (char_length(nota_privada) <= 200),
  es_demo      boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (comercio_id, fecha)
);
alter table public.agenda_oficios enable row level security;
drop policy if exists agenda_oficios_dueno on public.agenda_oficios;
create policy agenda_oficios_dueno on public.agenda_oficios for all
  using (public.es_dueno_comercio(comercio_id) or public.es_admin()) with check (public.es_dueno_comercio(comercio_id) or public.es_admin());
revoke all on public.agenda_oficios from anon;
grant select, insert, update, delete on public.agenda_oficios to authenticated;

-- Lo que ve el vecino: solo fecha y estado (nunca la nota privada)
create or replace function public.agenda_publica(p_comercios uuid[], p_desde date default current_date, p_dias int default 30)
returns table (comercio_id uuid, fecha date, estado text)
language sql stable security definer set search_path = public as $$
  select a.comercio_id, a.fecha, a.estado
    from agenda_oficios a join comercios c on c.id = a.comercio_id
   where a.comercio_id = any (p_comercios) and c.estado_aprobacion = 'activo'
     and a.fecha between p_desde and p_desde + least(greatest(p_dias, 1), 90)
$$;
revoke execute on function public.agenda_publica(uuid[], date, int) from public;
grant execute on function public.agenda_publica(uuid[], date, int) to anon, authenticated;

-- ---------- Datos demo ----------
alter table public.comercios            add column if not exists es_demo boolean not null default false;
alter table public.productos_servicios  add column if not exists es_demo boolean not null default false;
alter table public.pedidos              add column if not exists es_demo boolean not null default false;
alter table public.citas                add column if not exists es_demo boolean not null default false;
alter table public.cuentas_fiado        add column if not exists es_demo boolean not null default false;
alter table public.venta_garaje         add column if not exists es_demo boolean not null default false;
alter table public.rutas_ambulantes     add column if not exists es_demo boolean not null default false;
alter table public.compras_consolidadas add column if not exists es_demo boolean not null default false;
alter table public.comercios alter column owner_id drop not null;

-- Solo el admin (o el SQL Editor) marca algo como demo
create or replace function public.proteger_es_demo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    new.es_demo := case when tg_op = 'UPDATE' then old.es_demo else false end;
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['comercios','venta_garaje','rutas_ambulantes','productos_servicios'] loop
    execute format('drop trigger if exists %I_es_demo on public.%I', t, t);
    execute format('create trigger %I_es_demo before insert or update of es_demo on public.%I for each row execute function public.proteger_es_demo()', t, t);
  end loop;
end $$;

-- Borra TODO lo demo (y lo que vecinos reales hicieron con negocios demo) sin tocar
-- colonias, categorías, subcategorías ni perfiles. Solo admin (o el SQL Editor).
create or replace function public.limpiar_datos_demo() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  r jsonb := '{}'::jsonb;
  n int;
begin
  if auth.uid() is not null and not public.es_admin() then raise exception 'Solo el coordinador puede limpiar los datos demo'; end if;
  select coalesce(array_agg(id), '{}') into v_ids from comercios where es_demo;

  delete from pedidos where es_demo or comercio_id = any (v_ids);              get diagnostics n = row_count; r := r || jsonb_build_object('pedidos', n);
  delete from citas where es_demo or comercio_id = any (v_ids);                get diagnostics n = row_count; r := r || jsonb_build_object('citas', n);
  delete from cuentas_fiado where es_demo or comercio_id = any (v_ids);        get diagnostics n = row_count; r := r || jsonb_build_object('cuentas_fiado', n);
  delete from agenda_oficios where es_demo or comercio_id = any (v_ids);       get diagnostics n = row_count; r := r || jsonb_build_object('agenda_oficios', n);
  delete from compras_consolidadas where es_demo or comercio_id = any (v_ids); get diagnostics n = row_count; r := r || jsonb_build_object('compras', n);
  delete from preguntas_tienda where comercios <@ v_ids and cardinality(comercios) > 0;
  update preguntas_tienda set comercios = array(select x from unnest(comercios) x where not x = any (v_ids))
   where comercios && v_ids;
  delete from productos_servicios where es_demo or comercio_id = any (v_ids);  get diagnostics n = row_count; r := r || jsonb_build_object('productos', n);
  delete from venta_garaje where es_demo;                                       get diagnostics n = row_count; r := r || jsonb_build_object('venta_garaje', n);
  delete from rutas_ambulantes where es_demo;                                   get diagnostics n = row_count; r := r || jsonb_build_object('rutas', n);
  delete from comercios where es_demo;                                          get diagnostics n = row_count; r := r || jsonb_build_object('comercios', n);
  return r;
end $$;
-- Las funciones de trigger no se llaman por RPC (los triggers igual se disparan)
revoke execute on function public.proteger_es_demo(), public.sincronizar_subcategoria(), public.subcategoria_principal() from public, anon, authenticated;
revoke execute on function public.limpiar_datos_demo() from anon, public;
grant execute on function public.limpiar_datos_demo() to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'agenda_oficios') then
    alter publication supabase_realtime add table public.agenda_oficios;
  end if;
end $$;
-- ============================ FIN 9h =========================================
