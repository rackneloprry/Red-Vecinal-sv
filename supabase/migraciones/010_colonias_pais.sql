-- =============================================================================
-- Migración 010 · Colonias de todo El Salvador. Re-ejecutable.
--   · distritos: los 262 distritos (antiguos municipios) con su municipio (44) y
--     departamento (14), y un punto central. Fuente: catálogo de Hacienda (códigos) y
--     geoBoundaries (puntos).
--   · colonias: además de las 4 de la Red, colonias/residenciales/barrios/caseríos de
--     OpenStreetMap (© colaboradores de OpenStreetMap, ODbL) y las que sugieren los vecinos.
--     servicio = true cuando la colonia ya tiene negocios en Red Vecinal (la app solo
--     descarga esas al abrir; las demás se buscan con buscar_colonias()).
--   · Envío: misma colonia o misma zona de tarifa, o a menos de 1.5 km → $0.35; más lejos
--     → $0.75; a más de 5 km el negocio no hace envío a domicilio (sí se puede pasar a traer).
-- Los datos (distritos y colonias) se cargan aparte con supabase/datos/colonias_sv.sql.
-- =============================================================================

create table if not exists public.distritos (
  id           text primary key,                 -- 'sv' + depto + municipio + distrito (códigos de Hacienda)
  nombre       text not null,
  municipio    text not null,
  departamento text not null,
  lat          numeric(9,6),
  lng          numeric(9,6)
);
alter table public.distritos enable row level security;
drop policy if exists distritos_leer on public.distritos;
create policy distritos_leer on public.distritos for select using (true);
grant select on public.distritos to anon, authenticated;

alter table public.colonias add column if not exists distrito_id text references public.distritos(id);
alter table public.colonias add column if not exists lat numeric(9,6);
alter table public.colonias add column if not exists lng numeric(9,6);
alter table public.colonias add column if not exists tipo text not null default 'colonia';
alter table public.colonias add column if not exists fuente text not null default 'red';
alter table public.colonias add column if not exists servicio boolean not null default false;
alter table public.colonias add column if not exists busqueda text not null default '';
alter table public.colonias add column if not exists creada_por uuid references auth.users(id) on delete set null;
alter table public.colonias add column if not exists created_at timestamptz not null default now();
alter table public.colonias drop constraint if exists colonias_fuente_check;
alter table public.colonias add constraint colonias_fuente_check check (fuente in ('red','osm','vecino'));
alter table public.colonias drop constraint if exists colonias_tipo_check;
alter table public.colonias add constraint colonias_tipo_check check (tipo in ('colonia','caserío','pueblo','ciudad'));
create index if not exists colonias_distrito_idx on public.colonias (distrito_id);
create index if not exists colonias_servicio_idx on public.colonias (servicio) where servicio;

-- Texto para buscar: minúsculas, sin tildes, solo letras y números
create or replace function public.normalizar_busqueda(t text) returns text
language sql immutable set search_path = public as $$
  select trim(regexp_replace(lower(translate(coalesce(t, ''), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun')), '[^a-z0-9]+', ' ', 'g'))
$$;

create or replace function public.colonia_busqueda() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_d public.distritos;
begin
  select * into v_d from distritos where id = new.distrito_id;
  new.busqueda := normalizar_busqueda(concat_ws(' ', new.nombre, v_d.nombre, v_d.municipio, v_d.departamento));
  return new;
end $$;
drop trigger if exists colonias_busqueda on public.colonias;
create trigger colonias_busqueda before insert or update of nombre, distrito_id on public.colonias
for each row execute function public.colonia_busqueda();
revoke execute on function public.colonia_busqueda() from public, anon, authenticated;

-- Las 4 colonias de la Red: San Marcos (San Salvador Sur)
insert into public.distritos (id, nombre, municipio, departamento, lat, lng)
values ('sv062412', 'San Marcos', 'San Salvador Sur', 'San Salvador', 13.662620, -89.205380)
on conflict (id) do nothing;
update public.colonias set distrito_id = 'sv062412', servicio = true, fuente = 'red', tipo = 'colonia',
  lat = coalesce(lat, case id when 'c10-1' then 13.659500 when 'c10-2' then 13.657500 when 'cenizal' then 13.662000 when 'urb10' then 13.656000 end),
  lng = coalesce(lng, case id when 'c10-1' then -89.182900 when 'c10-2' then -89.183200 when 'cenizal' then -89.185000 when 'urb10' then -89.181200 end)
 where id in ('c10-1','c10-2','cenizal','urb10');

-- Distancia aproximada en metros (suficiente para colonias)
create or replace function public.metros_entre(lat1 numeric, lng1 numeric, lat2 numeric, lng2 numeric) returns numeric
language sql immutable set search_path = public as $$
  select case when lat1 is null or lat2 is null then null else
    round(111320 * sqrt(power(lat2 - lat1, 2) + power((lng2 - lng1) * cos(radians((lat1 + lat2) / 2)), 2))) end
$$;

create or replace function public.metros_entre_colonias(a text, b text) returns numeric
language sql stable set search_path = public as $$
  select public.metros_entre(x.lat, x.lng, y.lat, y.lng) from colonias x, colonias y where x.id = a and y.id = b
$$;

-- Anillo: local = misma colonia, misma zona de tarifa o (fuera de las 4 colonias originales) a menos de 1.5 km; inter = más lejos
create or replace function public.anillo_entre(p_cliente text, p_comercio text) returns text
language sql stable set search_path = public as $$
  select case
    when p_cliente = p_comercio then 'local'
    when (select zona_tarifa from colonias where id = p_cliente) = (select zona_tarifa from colonias where id = p_comercio) then 'local'
    -- Entre las colonias originales de la Red se respetan sus zonas; la distancia aplica a las demás
    when (select bool_and(fuente = 'red') from colonias where id in (p_cliente, p_comercio)) then 'inter'
    when coalesce(public.metros_entre_colonias(p_cliente, p_comercio), 1e9) <= 1500 then 'local'
    else 'inter'
  end
$$;

-- A más de 5 km no hay envío a domicilio
create or replace function public.validar_distancia_envio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo_entrega = 'domicilio'
     and coalesce(metros_entre_colonias(new.colonia_id, (select colonia_id from comercios where id = new.comercio_id)), 0) > 5000 then
    raise exception 'Este negocio no hace envíos hasta tu colonia. Podés pasar a traerlo.';
  end if;
  return new;
end $$;
drop trigger if exists pedidos_distancia_envio on public.pedidos;
create trigger pedidos_distancia_envio before insert on public.pedidos
for each row execute function public.validar_distancia_envio();
revoke execute on function public.validar_distancia_envio() from public, anon, authenticated;

-- Cuando un negocio se registra en una colonia, esa colonia pasa a "con servicio"
create or replace function public.marcar_colonia_servicio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update colonias set servicio = true where id = new.colonia_id and not servicio;
  return null;
end $$;
drop trigger if exists comercios_colonia_servicio on public.comercios;
create trigger comercios_colonia_servicio after insert or update of colonia_id on public.comercios
for each row execute function public.marcar_colonia_servicio();
revoke execute on function public.marcar_colonia_servicio() from public, anon, authenticated;
update public.colonias set servicio = true where id in (select distinct colonia_id from public.comercios) and not servicio;

-- Buscar colonias por nombre (todas las palabras), con las de servicio y las más cercanas primero
create or replace function public.buscar_colonias(p_texto text, p_lat numeric default null, p_lng numeric default null, p_limite int default 20)
returns table (id text, nombre text, tipo text, servicio boolean, lat numeric, lng numeric, distrito_id text,
               distrito text, municipio text, departamento text, metros numeric)
language sql stable security definer set search_path = public as $$
  with q as (select array_remove(string_to_array(normalizar_busqueda(p_texto), ' '), '') as p)
  select c.id, c.nombre, c.tipo, c.servicio, c.lat, c.lng, c.distrito_id, d.nombre, d.municipio, d.departamento,
         metros_entre(p_lat, p_lng, c.lat, c.lng)
    from colonias c left join distritos d on d.id = c.distrito_id, q
   where cardinality(q.p) > 0 and char_length(array_to_string(q.p, '')) >= 2
     and not exists (select 1 from unnest(q.p) w where position(w in c.busqueda) = 0)
   order by c.servicio desc,
            (position(q.p[1] in normalizar_busqueda(c.nombre)) = 0),
            metros_entre(p_lat, p_lng, c.lat, c.lng) nulls last,
            char_length(c.nombre)
   limit least(greatest(coalesce(p_limite, 20), 1), 50)
$$;

-- Lo más cercano a un punto (GPS o ubicación aproximada por internet)
create or replace function public.colonias_cerca(p_lat numeric, p_lng numeric, p_limite int default 10)
returns table (id text, nombre text, tipo text, servicio boolean, lat numeric, lng numeric, distrito_id text,
               distrito text, municipio text, departamento text, metros numeric)
language sql stable security definer set search_path = public as $$
  select c.id, c.nombre, c.tipo, c.servicio, c.lat, c.lng, c.distrito_id, d.nombre, d.municipio, d.departamento,
         metros_entre(p_lat, p_lng, c.lat, c.lng) as m
    from colonias c left join distritos d on d.id = c.distrito_id
   where c.lat between p_lat - 0.08 and p_lat + 0.08 and c.lng between p_lng - 0.08 and p_lng + 0.08
   order by m
   limit least(greatest(coalesce(p_limite, 10), 1), 30)
$$;

create or replace function public.distritos_cerca(p_lat numeric, p_lng numeric, p_limite int default 8)
returns table (id text, nombre text, municipio text, departamento text, metros numeric)
language sql stable security definer set search_path = public as $$
  select d.id, d.nombre, d.municipio, d.departamento, metros_entre(p_lat, p_lng, d.lat, d.lng) as m
    from distritos d where d.lat is not null order by m limit least(greatest(coalesce(p_limite, 8), 1), 20)
$$;

create or replace function public.colonias_de_distrito(p_distrito text)
returns table (id text, nombre text, tipo text, servicio boolean, lat numeric, lng numeric)
language sql stable security definer set search_path = public as $$
  select c.id, c.nombre, c.tipo, c.servicio, c.lat, c.lng from colonias c
   where c.distrito_id = p_distrito
   order by c.servicio desc, (c.tipo = 'colonia') desc, c.nombre
   limit 300
$$;

-- "No aparece mi colonia": el vecino la agrega (queda marcada como sugerida por un vecino)
create or replace function public.sugerir_colonia(p_nombre text, p_distrito text, p_lat numeric default null, p_lng numeric default null)
returns public.colonias
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_nombre text := left(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), 80);
  v_col public.colonias;
  v_d public.distritos;
begin
  if v_uid is null then raise exception 'Necesitás una sesión para agregar tu colonia'; end if;
  if char_length(v_nombre) < 3 then raise exception 'Escribí el nombre de tu colonia'; end if;
  select * into v_d from distritos where id = p_distrito;
  if not found then raise exception 'Elegí el distrito o municipio'; end if;
  if (select count(*) from colonias where creada_por = v_uid and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Ya agregaste varias colonias hoy. Probá mañana.';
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

revoke execute on function public.buscar_colonias(text, numeric, numeric, int), public.colonias_cerca(numeric, numeric, int),
  public.distritos_cerca(numeric, numeric, int), public.colonias_de_distrito(text), public.sugerir_colonia(text, text, numeric, numeric) from public;
grant execute on function public.buscar_colonias(text, numeric, numeric, int), public.colonias_cerca(numeric, numeric, int),
  public.distritos_cerca(numeric, numeric, int), public.colonias_de_distrito(text) to anon, authenticated;
revoke execute on function public.sugerir_colonia(text, text, numeric, numeric) from anon;
grant execute on function public.sugerir_colonia(text, text, numeric, numeric) to authenticated;
