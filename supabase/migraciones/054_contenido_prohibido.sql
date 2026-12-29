-- =============================================================================
-- Migración 054 · Filtro de palabras. Re-ejecutable.
--   · Palabras claras (drogas, armas, pornografía…): no se puede publicar ni mandar por chat.
--   · Palabras dudosas ("mota", "pistola"): se publica, y al coordinador le queda para revisar.
--     En los chats privados no se revisa nada: solo se frenan las claras.
--   · El coordinador cambia la lista y decide si lo dudoso se queda o se quita.
-- =============================================================================
create table if not exists public.palabras_vigiladas (
  palabra    text primary key check (palabra ~ '^[a-z0-9]+( [a-z0-9]+)*$' and char_length(palabra) between 3 and 40),
  accion     text not null check (accion in ('bloquea','revisa')),
  created_at timestamptz not null default now()
);
create table if not exists public.contenido_por_revisar (
  id         uuid primary key default gen_random_uuid(),
  tabla      text not null,
  ref        text not null,  -- id de lo publicado, o la dirección de una foto
  autor_id   uuid references public.perfiles(id) on delete cascade,
  palabra    text,
  texto      text,
  estado     text not null default 'pendiente' check (estado in ('pendiente','quitado')),
  created_at timestamptz not null default now(),
  unique (tabla, ref)
);
create index if not exists contenido_por_revisar_autor_idx on public.contenido_por_revisar (autor_id);
alter table public.palabras_vigiladas enable row level security;
alter table public.contenido_por_revisar enable row level security;
revoke all on public.palabras_vigiladas, public.contenido_por_revisar from anon, authenticated;

-- La lista inicial entra una sola vez: después manda lo que cambie el coordinador
insert into public.palabras_vigiladas (palabra, accion)
select p, a from (
  select unnest(array['marihuana','mariguana','marijuana','cannabis','cocaina','metanfetamina','cristal meth','fentanilo','ketamina','mdma','lsd',
    'porno','pornografia','pornografico','pornografica','onlyfans','only fans','servicio sexual','servicios sexuales','sexoservidora','prostituta','prostitucion','masaje erotico','masajes eroticos',
    'arma de fuego','armas de fuego','municiones','huevos de tortuga','cytotec','misoprostol','pastillas abortivas','dui falso','licencia falsa','titulo falso']) p, 'bloquea' a
  union all
  select unnest(array['mota','porro','hachis','crack','extasis','heroina','weed','pistola','escopeta','rifle','fusil','balas','polvora',
    'sexo','sexual','escort','xxx','erotico','erotica','nudes','desnudo','desnuda','final feliz',
    'medicamento','antibiotico','amoxicilina','tramadol','clonazepam','alprazolam','viagra','sildenafil','esteroide','contrabando','robado','robada']), 'revisa'
) x where not exists (select 1 from public.palabras_vigiladas);

-- Minúsculas, sin tildes y sin letras repetidas ("marihuanaaa")
create or replace function public.texto_llano(t text) returns text language sql immutable set search_path = public as $$
  select regexp_replace(translate(lower(coalesce(t, '')), 'áàäâãéèëêíìïîóòöôõúùüûñ', 'aaaaaeeeeiiiiooooouuuun'), '([a-z])\1+', '\1', 'g')
$$;

-- La primera palabra vigilada del texto; las que bloquean, antes que las dudosas
create or replace function public.palabra_vigilada(t text) returns public.palabras_vigiladas
language plpgsql stable security definer set search_path = public as $$
declare v_llano text := texto_llano(t); v_junto text; v public.palabras_vigiladas;
begin
  if v_llano !~ '[a-z]' then return null; end if;
  -- "m4r1huana", "m a r i h u a n a": números por letras y todo junto, solo para las largas y claras
  v_junto := regexp_replace(texto_llano(translate(lower(coalesce(t, '')), '01345@$', 'oieasas')), '[^a-z]', '', 'g');
  select w.* into v from palabras_vigiladas w
   where v_llano ~ ('\m' || replace(texto_llano(w.palabra), ' ', '\s+') || '(s|es)?\M')
      or (w.accion = 'bloquea' and char_length(w.palabra) >= 8 and w.palabra !~ ' ' and position(texto_llano(w.palabra) in v_junto) > 0)
   order by (w.accion = 'bloquea') desc, char_length(w.palabra) desc limit 1;
  return v;
end $$;

-- Argumentos: 'publico' | 'chat' y las columnas de texto que se miran
create or replace function public.revisar_texto() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_n jsonb := to_jsonb(new); v_o jsonb; v_t text; v_a text; v public.palabras_vigiladas;
begin
  if auth.uid() is null or es_admin() then return new; end if;
  select string_agg(coalesce(v_n ->> c, ''), E'\n') into v_t from unnest(tg_argv[1:]) c;
  if tg_op = 'UPDATE' then
    v_o := to_jsonb(old);
    -- Lo que el equipo quitó no se vuelve a poner
    if tg_argv[0] = 'publico' and ((v_n ->> 'activo') = 'true' and (v_o ->> 'activo') = 'false' or (v_n ->> 'estado') is distinct from (v_o ->> 'estado'))
       and exists (select 1 from contenido_por_revisar r where r.tabla = tg_table_name and r.ref = v_n ->> 'id' and r.estado = 'quitado') then
      raise exception 'El equipo de Red Vecinal quitó esta publicación. Si es un error, escribinos desde “Reportar un problema”.';
    end if;
    select string_agg(coalesce(v_o ->> c, ''), E'\n') into v_a from unnest(tg_argv[1:]) c;
    if v_a = v_t then return new; end if;
  end if;
  v := palabra_vigilada(v_t);
  if v.palabra is null then return new; end if;
  if v.accion = 'bloquea' then
    raise exception 'No se permite “%” en Red Vecinal. Mirá los productos y conductas prohibidos en las Condiciones.', v.palabra;
  end if;
  if tg_argv[0] = 'publico' then
    insert into contenido_por_revisar (tabla, ref, autor_id, palabra, texto) values (tg_table_name, v_n ->> 'id', auth.uid(), v.palabra, left(v_t, 600))
    on conflict (tabla, ref) do update set autor_id = excluded.autor_id, palabra = excluded.palabra, texto = excluded.texto, created_at = now()
      where contenido_por_revisar.estado = 'pendiente';
  end if;
  return new;
end $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('comercios', 'publico', 'nombre,descripcion,lo_especial,rubro_texto,tarifa_referencia,nota_mayoreo'), ('productos_servicios', 'publico', 'nombre,descripcion,grupo'),
    ('venta_garaje', 'publico', 'titulo,descripcion,vendedor_alias'), ('trabajos', 'publico', 'descripcion,medidas'), ('anuncios', 'publico', 'producto'),
    ('rutas_ambulantes', 'publico', 'nombre,oficio,descripcion'), ('proveedores', 'publico', 'nombre,descripcion,productos'), ('avisos', 'publico', 'marca,titulo,texto'),
    ('mensajes_pedido', 'chat', 'texto'), ('mensajes_trabajo', 'chat', 'texto'), ('mensajes_dias', 'chat', 'texto'), ('mensajes_consulta', 'chat', 'texto'), ('mensajes_garaje', 'chat', 'texto'),
    ('preguntas_tienda', 'chat', 'texto'), ('respuestas_pregunta', 'chat', 'nota'), ('solicitudes_dias', 'chat', 'descripcion'), ('propuestas', 'chat', 'nota'),
    ('pedidos', 'chat', 'nota'), ('citas', 'chat', 'nota'), ('resenas', 'chat', 'texto,respuesta')) v(tabla, modo, cols)
  loop
    execute format('drop trigger if exists ab_revisar_texto on public.%I', r.tabla);
    execute format('create trigger ab_revisar_texto before insert or update on public.%I for each row execute function public.revisar_texto(%L, %s)',
      r.tabla, r.modo, (select string_agg(quote_literal(c), ', ') from unnest(string_to_array(r.cols, ',')) c));
  end loop;
end $$;

-- La foto se subió sin que el filtro pudiera revisarla (sin señal, teléfono viejo): la mira el coordinador
create or replace function public.foto_sin_revisar(p_url text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_url is null or char_length(p_url) > 400 or p_url !~ ('^https://[a-z0-9.-]+/storage/v1/object/public/imagenes-red/' || auth.uid()::text || '/[A-Za-z0-9/._-]+$') then
    raise exception 'Foto no válida';
  end if;
  if (select count(*) from contenido_por_revisar where autor_id = auth.uid() and tabla = 'foto') >= 60 then return; end if;
  insert into contenido_por_revisar (tabla, ref, autor_id, texto) values ('foto', p_url, auth.uid(), 'Foto que el filtro no pudo revisar') on conflict (tabla, ref) do nothing;
end $$;

drop function if exists public.admin_contenido(); -- la 055 le agrega columnas
create or replace function public.admin_contenido()
returns table (id uuid, tabla text, ref text, palabra text, texto text, created_at timestamptz, autor text, autor_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  return query select r.id, r.tabla, r.ref, r.palabra, r.texto, r.created_at, coalesce(p.nombre, 'Sin nombre'), r.autor_id
    from contenido_por_revisar r left join perfiles p on p.id = r.autor_id where r.estado = 'pendiente' order by r.created_at desc limit 200;
end $$;

-- Se queda: se borra de la lista. Se quita: deja de verse y el dueño no lo puede volver a poner.
create or replace function public.admin_resolver_contenido(p_id uuid, p_queda boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v public.contenido_por_revisar;
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_queda is null then raise exception 'Elegí si se queda o se quita'; end if;
  select * into v from contenido_por_revisar where contenido_por_revisar.id = p_id and estado = 'pendiente' for update;
  if not found then raise exception 'Esto ya se resolvió'; end if;
  if p_queda or v.tabla = 'foto' then delete from contenido_por_revisar c where c.id = p_id; return; end if; -- la foto la borra la app del coordinador
  update contenido_por_revisar c set estado = 'quitado' where c.id = p_id;
  case v.tabla
    when 'productos_servicios' then update productos_servicios p set activo = false where p.id = v.ref::uuid;
    when 'venta_garaje' then update venta_garaje g set estado = 'pausado' where g.id = v.ref::uuid;
    when 'trabajos' then update trabajos t set estado = 'cancelado' where t.id = v.ref::uuid;
    when 'anuncios' then update anuncios a set estado = 'terminado' where a.id = v.ref::uuid;
    when 'comercios' then update comercios c set estado_aprobacion = 'pausado' where c.id = v.ref::uuid;
    when 'rutas_ambulantes' then update rutas_ambulantes u set estado_aprobacion = 'pausado' where u.id = v.ref::uuid;
    when 'proveedores' then update proveedores o set estado_aprobacion = 'pausado' where o.id = v.ref::uuid;
    when 'avisos' then delete from avisos s where s.id = v.ref::uuid;
    else null;
  end case;
end $$;

create or replace function public.admin_palabras() returns setof public.palabras_vigiladas
language plpgsql stable security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  return query select * from palabras_vigiladas order by accion, palabra;
end $$;
-- p_accion null: la quita de la lista
create or replace function public.admin_palabra(p_palabra text, p_accion text) returns void
language plpgsql security definer set search_path = public as $$
declare v text := trim(regexp_replace(translate(lower(coalesce(p_palabra, '')), 'áàäâãéèëêíìïîóòöôõúùüûñ', 'aaaaaeeeeiiiiooooouuuun'), '\s+', ' ', 'g'));
begin
  if not es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_accion is null then delete from palabras_vigiladas where palabra = v; return; end if;
  if v !~ '^[a-z0-9]+( [a-z0-9]+)*$' or char_length(v) not between 3 and 40 then raise exception 'Escribí una palabra o frase de 3 a 40 letras, sin signos'; end if;
  insert into palabras_vigiladas (palabra, accion) values (v, p_accion) on conflict (palabra) do update set accion = excluded.accion;
end $$;

-- El coordinador puede borrar una foto pública
drop policy if exists "imagenes_red_admin_ver" on storage.objects;
create policy "imagenes_red_admin_ver" on storage.objects for select to authenticated using (bucket_id = 'imagenes-red' and (select public.es_admin()));
drop policy if exists "imagenes_red_admin_borrar" on storage.objects;
create policy "imagenes_red_admin_borrar" on storage.objects for delete to authenticated using (bucket_id = 'imagenes-red' and (select public.es_admin()));

revoke execute on function public.texto_llano(text), public.palabra_vigilada(text), public.revisar_texto() from public, anon, authenticated;
revoke execute on function public.foto_sin_revisar(text), public.admin_contenido(), public.admin_resolver_contenido(uuid, boolean), public.admin_palabras(), public.admin_palabra(text, text) from public, anon;
grant execute on function public.foto_sin_revisar(text), public.admin_contenido(), public.admin_resolver_contenido(uuid, boolean), public.admin_palabras(), public.admin_palabra(text, text) to authenticated;
