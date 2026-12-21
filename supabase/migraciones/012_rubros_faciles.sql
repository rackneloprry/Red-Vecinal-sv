-- =============================================================================
-- Migración 012 · Rubros más fáciles de elegir. Re-ejecutable.
--   · Nueva categoría "Regalos, juguetes y variedades" (peluches, regalos, manualidades, bazar).
--   · Categoría "Otro tipo de negocio" con "Vendo otros productos" / "Ofrezco otro servicio":
--     el dueño escribe con sus palabras qué vende (comercios.rubro_texto, ej. "Peluches") y
--     la app muestra ese texto. El coordinador puede pasarlo después a una categoría.
-- =============================================================================

alter table public.comercios add column if not exists rubro_texto text;
alter table public.comercios drop constraint if exists comercios_rubro_texto_check;
alter table public.comercios add constraint comercios_rubro_texto_check check (rubro_texto is null or char_length(rubro_texto) between 2 and 60);

insert into public.categorias (slug, nombre, icono, pestana_app, orden) values
  ('regalos', 'Regalos, juguetes y variedades', 'gift', 'barrio_servicios', 12),
  ('otros', 'Otro tipo de negocio', 'store', 'barrio_servicios', 99)
on conflict (slug) do update set nombre = excluded.nombre, icono = excluded.icono, pestana_app = excluded.pestana_app, orden = excluded.orden, activa = true;

insert into public.subcategorias (categoria_id, slug, nombre, icono, flujo, modalidades, cobro, orden)
select c.id, v.slug, v.nombre, v.icono, v.flujo::public.flujo_tipo, v.modalidades, v.cobro, v.orden
  from (values
  ('regalos', 'peluches-juguetes', 'Peluches y juguetes', 'gift', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 1),
  ('regalos', 'regalos-detalles', 'Regalos, detalles y arreglos', 'gift', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 2),
  ('regalos', 'manualidades-artesanias', 'Manualidades y artesanías', 'palette', 'carrito_productos', array['retiro_local','a_domicilio','por_encargo']::text[], 'precio_fijo', 3),
  ('regalos', 'variedades-bazar', 'Variedades y bazar', 'package-open', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 4),
  ('otros', 'otros-productos', 'Vendo otros productos', 'store', 'carrito_productos', array['retiro_local','a_domicilio']::text[], 'precio_fijo', 1),
  ('otros', 'otros-servicios', 'Ofrezco otro servicio', 'hand', 'encargo', array['a_domicilio','retiro_local','por_encargo']::text[], 'mixto', 2)
  ) as v(cat, slug, nombre, icono, flujo, modalidades, cobro, orden)
  join public.categorias c on c.slug = v.cat
on conflict (slug) do update set categoria_id = excluded.categoria_id, nombre = excluded.nombre, icono = excluded.icono, flujo = excluded.flujo,
  modalidades = excluded.modalidades, cobro = excluded.cobro, orden = excluded.orden, activa = true;

-- Censo: también guarda lo que el dueño escribió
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
  if not public.es_censista(v_col) then raise exception 'No tenés asignado este vecindario para censar'; end if;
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
                         horario, estado_aprobacion, estado_tienda, origen, requiere_verificacion, lat, lng, rubro_texto)
  values (null, left(trim(payload ->> 'nombre'), 80), nullif(left(trim(payload ->> 'descripcion'), 300), ''),
          trim(payload ->> 'telefono'), nullif(payload ->> 'foto_url', ''), v_col, left(trim(payload ->> 'direccion'), 200),
          v_cat, v_sub, nullif(left(trim(payload ->> 'horario'), 80), ''), 'censo_revision', 'cerrado', 'censo', false,
          public.coord(payload, 'lat'), public.coord(payload, 'lng'),
          nullif(left(trim(coalesce(payload ->> 'rubro_texto', '')), 60), ''))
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
