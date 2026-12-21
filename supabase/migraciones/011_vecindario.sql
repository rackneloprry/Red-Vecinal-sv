-- =============================================================================
-- Migración 011 · Textos: "vecindario" en lugar de "colonia". Re-ejecutable.
-- En El Salvador mucha gente vive en una residencial o un barrio y no se identifica con
-- "colonia"; los mensajes que ve el vecino dicen "vecindario". Las tablas y columnas no cambian.
-- =============================================================================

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

create or replace function public.validar_distancia_envio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo_entrega = 'domicilio'
     and coalesce(metros_entre_colonias(new.colonia_id, (select colonia_id from comercios where id = new.comercio_id)), 0) > 5000 then
    raise exception 'Este negocio no hace envíos hasta tu vecindario. Podés pasar a traerlo.';
  end if;
  return new;
end $$;

create or replace function public.sugerir_colonia(p_nombre text, p_distrito text, p_lat numeric default null, p_lng numeric default null)
returns public.colonias
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_nombre text := left(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), 80);
  v_col public.colonias;
  v_d public.distritos;
begin
  if v_uid is null then raise exception 'Necesitás una sesión para agregar tu vecindario'; end if;
  if char_length(v_nombre) < 3 then raise exception 'Escribí el nombre de tu residencial, colonia o barrio'; end if;
  select * into v_d from distritos where id = p_distrito;
  if not found then raise exception 'Elegí el distrito o municipio'; end if;
  if (select count(*) from colonias where creada_por = v_uid and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Ya agregaste varios vecindarios hoy. Probá mañana.';
  end if;
  -- Si ya existe con el mismo nombre en ese distrito, se usa esa
  select * into v_col from colonias where distrito_id = p_distrito and normalizar_busqueda(nombre) = normalizar_busqueda(v_nombre) limit 1;
  if found then return v_col; end if;
  insert into colonias (id, nombre, corto, etiqueta, grupo, orden, zona_tarifa, distrito_id, lat, lng, tipo, fuente, creada_por)
  values ('v-' || substr(md5(random()::text || clock_timestamp()::text), 1, 10), v_nombre, v_nombre, v_nombre, 'vecino', 1000,
          'v-' || substr(md5(v_nombre || p_distrito), 1, 10), p_distrito,
          coalesce(p_lat, v_d.lat), coalesce(p_lng, v_d.lng), 'colonia', 'vecino', v_uid)
  returning * into v_col;
  return v_col;
end $$;
