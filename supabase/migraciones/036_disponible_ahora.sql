-- =============================================================================
-- Migración 036 · "Disponible ahora", "Apartar" y ventas por turnos. Re-ejecutable.
--   · anuncios: un negocio dice "recién hecho", "ya hay" o "por encargo"; un ambulante, "voy pasando".
--     Se quitan solos: 3 h (negocios), 1 h sin moverse (ambulantes) o en la fecha del encargo.
--   · apartados: el vecino asegura lo suyo aunque el ambulante ande en otra zona. Se paga al recibir.
--   · seguidores: a quién avisar en el teléfono ("Avisame").
--   · El ambulante dice en qué zona anda; no se guarda su ubicación por GPS.
-- =============================================================================
create or replace function public.es_medicamento(p_texto text) returns boolean
language sql immutable set search_path = public as $$
  select translate(lower(coalesce(p_texto, '')), 'áéíóúü', 'aeiouu')
     ~ '\m(medicament|antibiotic|acetaminofen|paracetamol|ibuprofen|aspirina|diclofenac|naproxen|amoxicilin|ampicilin|azitromicin|ciprofloxacin|cefalexin|trimetoprim|penicilin|loratadin|cetirizin|clorfeniramin|omeprazol|ranitidin|metformin|losartan|enalapril|dexametason|prednison|betametason|tramadol|clonazepam|diazepam|alprazolam|sildenafil|misoprostol|levonorgestrel|salbutamol|metronidazol|albendazol|ivermectin|panadol|virogrip|tabcin|dolofin|alka.?seltzer)'
$$;
create or replace function public.medicamento_no_permitido() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if es_medicamento(coalesce(new.nombre, '') || ' ' || coalesce(new.descripcion, '')) then raise exception 'No se permite ofrecer medicamentos en la aplicación.'; end if;
  return new;
end $$;

create table if not exists public.anuncios (
  id          uuid primary key default gen_random_uuid(),
  comercio_id uuid references public.comercios(id) on delete cascade,
  ruta_id     uuid references public.rutas_ambulantes(id) on delete cascade,
  tipo        text not null check (tipo in ('recien_hecho','ya_hay','encargo','espacio_libre','voy_pasando')),
  producto    text not null check (char_length(producto) between 2 and 80),
  precio      numeric check (precio is null or (precio > 0 and precio <= 9999)),
  para_fecha  date,
  cantidad    int check (cantidad is null or cantidad >= 0),   -- lo que queda sin apartar ni vender
  max_persona int not null default 5 check (max_persona between 1 and 100),
  zonas       text[] not null default '{}',                    -- recorrido del ambulante, en orden
  zona        text references public.colonias(id),             -- dónde anda ahora
  estado      text not null default 'activo' check (estado in ('activo','terminado')),
  termina_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  constraint anuncio_de_uno check ((comercio_id is null) <> (ruta_id is null)),
  constraint anuncio_ambulante check ((tipo = 'voy_pasando') = (ruta_id is not null)),
  constraint anuncio_ruta_completo check (ruta_id is null or (cantidad is not null and zona is not null))
);
create index if not exists anuncios_vigentes_idx on public.anuncios (termina_at) where estado = 'activo';
create index if not exists anuncios_comercio_idx on public.anuncios (comercio_id);
create index if not exists anuncios_ruta_idx on public.anuncios (ruta_id);
create index if not exists anuncios_zona_idx on public.anuncios (zona);

create table if not exists public.apartados (
  id             uuid primary key default gen_random_uuid(),
  anuncio_id     uuid not null references public.anuncios(id) on delete cascade,
  ruta_id        uuid not null references public.rutas_ambulantes(id) on delete cascade,
  cliente_id     uuid not null references public.perfiles(id) on delete cascade,
  cliente_nombre text,
  producto       text not null,
  precio         numeric,
  cantidad       int not null check (cantidad > 0),
  colonia_id     text not null references public.colonias(id),
  pasaje         text not null,
  casa           text,
  referencia     text,
  estado         text not null default 'apartado' check (estado in ('apartado','entregado','no_salio','cancelado','no_llego')),
  created_at     timestamptz not null default now(),
  resuelto_at    timestamptz
);
create index if not exists apartados_anuncio_idx on public.apartados (anuncio_id);
create index if not exists apartados_ruta_idx on public.apartados (ruta_id, estado);
create index if not exists apartados_cliente_idx on public.apartados (cliente_id, created_at desc);
create index if not exists apartados_colonia_idx on public.apartados (colonia_id);

create table if not exists public.seguidores (
  perfil_id   uuid not null references public.perfiles(id) on delete cascade,
  negocio_id  uuid not null,   -- comercio o ruta
  created_at  timestamptz not null default now(),
  primary key (perfil_id, negocio_id)
);
create index if not exists seguidores_negocio_idx on public.seguidores (negocio_id);

alter table public.anuncios enable row level security;
alter table public.apartados enable row level security;
alter table public.seguidores enable row level security;
revoke insert, update, delete, truncate on public.anuncios, public.apartados from anon, authenticated;
revoke all on public.seguidores from anon, authenticated;
grant select, insert, delete on public.seguidores to authenticated;

-- Los terminados se dejan leer hasta su hora para que el cambio llegue en vivo y la app los quite
drop policy if exists anuncios_leer on public.anuncios;
create policy anuncios_leer on public.anuncios for select using (termina_at > now() or puede_atender(comercio_id) or es_dueno_ruta(ruta_id) or es_admin());
drop policy if exists apartados_leer on public.apartados;
create policy apartados_leer on public.apartados for select to authenticated using (cliente_id = (select auth.uid()) or es_dueno_ruta(ruta_id) or es_admin());
drop policy if exists seguidores_mios on public.seguidores;
create policy seguidores_mios on public.seguidores for all to authenticated using (perfil_id = (select auth.uid())) with check (perfil_id = (select auth.uid()));

create or replace function public.publicar_anuncio(p jsonb) returns public.anuncios
language plpgsql security definer set search_path = public as $$
declare v_com uuid := nullif(p->>'comercio_id', '')::uuid; v_ruta uuid := nullif(p->>'ruta_id', '')::uuid; v_tipo text := p->>'tipo'; v_prod text := trim(coalesce(p->>'producto', ''));
        v_fecha date := nullif(p->>'para_fecha', '')::date; v_hoy date := (now() at time zone 'America/El_Salvador')::date; r rutas_ambulantes; v_zonas text[]; v_zona text; a anuncios;
begin
  if auth.uid() is null then raise exception 'Sesión no válida'; end if;
  if char_length(v_prod) not between 2 and 80 then raise exception 'Escribí qué tenés'; end if;
  if es_medicamento(v_prod) then raise exception 'No se permite ofrecer medicamentos en la aplicación.'; end if;
  if v_ruta is not null then
    select * into r from rutas_ambulantes where id = v_ruta and owner_id = auth.uid() and estado_aprobacion = 'activo' for update;
    if not found then raise exception 'Tu ruta no está activa'; end if;
    v_tipo := 'voy_pasando';
    -- Un solo recorrido a la vez: lo demás que lleva sigue el mismo
    select zonas, zona into v_zonas, v_zona from anuncios where ruta_id = v_ruta and estado = 'activo' order by created_at desc limit 1;
    if not found then
      select coalesce(array_agg(z order by o), '{}') into v_zonas from jsonb_array_elements_text(coalesce(p->'zonas', '[]')) with ordinality t(z, o) where z = any (r.colonias);
      if cardinality(v_zonas) = 0 then raise exception 'Elegí por dónde vas a pasar'; end if;
      v_zona := v_zonas[1];
    end if;
    if coalesce((p->>'cantidad')::int, 0) not between 1 and 9999 then raise exception 'Poné cuánto llevás'; end if;
  else
    if not puede_atender(v_com) or not exists (select 1 from comercios where id = v_com and estado_aprobacion = 'activo') then raise exception 'Tu negocio no está activo'; end if;
    if coalesce(v_tipo, '') not in ('recien_hecho','ya_hay','encargo','espacio_libre') then raise exception 'Elegí qué querés anunciar'; end if;
    if v_tipo = 'encargo' and (v_fecha is null or v_fecha < v_hoy or v_fecha > v_hoy + 60) then raise exception 'Elegí para qué día es el encargo'; end if;
    v_zonas := '{}';
  end if;
  if (select count(*) from anuncios where (comercio_id = v_com or ruta_id = v_ruta) and created_at > now() - interval '1 day') >= 15 then raise exception 'Ya hiciste muchos anuncios hoy'; end if;
  if (select count(*) from anuncios where (comercio_id = v_com or ruta_id = v_ruta) and estado = 'activo' and termina_at > now()) >= 6 then raise exception 'Quitá un anuncio antes de poner otro'; end if;
  if v_ruta is null then update anuncios set estado = 'terminado' where comercio_id = v_com and estado = 'activo' and lower(producto) = lower(v_prod); end if;
  insert into anuncios(comercio_id, ruta_id, tipo, producto, precio, para_fecha, cantidad, max_persona, zonas, zona, termina_at)
  values (v_com, v_ruta, v_tipo, v_prod, nullif(p->>'precio', '')::numeric, case when v_tipo = 'encargo' then v_fecha end,
          case when v_ruta is not null then (p->>'cantidad')::int end, least(greatest(coalesce((p->>'max_persona')::int, 5), 1), 100), v_zonas, v_zona,
          case when v_ruta is not null then now() + interval '1 hour' when v_tipo = 'encargo' then (v_fecha::timestamp at time zone 'America/El_Salvador') else now() + interval '3 hours' end)
  returning * into a;
  if a.termina_at <= now() then raise exception 'El encargo tiene que ser para mañana o después'; end if;
  if v_ruta is not null then update rutas_ambulantes set en_ruta = true, parada_actual = (select nombre from colonias where id = v_zona) where id = v_ruta; end if;
  return a;
end $$;

create or replace function public.terminar_anuncio(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update anuncios set estado = 'terminado' where id = p_id and comercio_id is not null and puede_atender(comercio_id);
  if not found then raise exception 'Ese anuncio no es tuyo'; end if;
end $$;

-- El ambulante cambia de zona (o toca la misma para seguir): se mueve todo lo que lleva
create or replace function public.mover_ruta(p_ruta uuid, p_zona text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not es_dueno_ruta(p_ruta) then raise exception 'Esa ruta no es tuya'; end if;
  update anuncios set zona = p_zona, termina_at = now() + interval '1 hour' where ruta_id = p_ruta and estado = 'activo' and p_zona = any (zonas);
  if not found then raise exception 'Esa zona no está en tu recorrido de hoy'; end if;
  update rutas_ambulantes set parada_actual = (select nombre from colonias where id = p_zona) where id = p_ruta;
end $$;

-- Vendió en la calle (negativo) o corrige lo que lleva (positivo)
create or replace function public.ajustar_anuncio(p_id uuid, p_delta int) returns int
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  update anuncios set cantidad = least(greatest(cantidad + p_delta, 0), 9999), termina_at = greatest(termina_at, now() + interval '1 hour')
   where id = p_id and estado = 'activo' and ruta_id is not null and es_dueno_ruta(ruta_id) returning cantidad into v;
  if not found then raise exception 'Ese anuncio no es tuyo'; end if;
  return v;
end $$;

create or replace function public.apartar(p_anuncio uuid, p_cantidad int, p_direccion jsonb) returns public.apartados
language plpgsql security definer set search_path = public as $$
declare a anuncios; v_uid uuid := auth.uid(); v_col text := p_direccion->>'colonia_id'; r apartados;
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  if not tiene_autorizacion(v_uid, 'datos') then raise exception 'Falta su autorización para tratar sus datos'; end if;
  select * into a from anuncios where id = p_anuncio for update;
  if not found or a.ruta_id is null or a.estado <> 'activo' or a.termina_at <= now() then raise exception 'Ya no está disponible'; end if;
  if es_dueno_ruta(a.ruta_id) then raise exception 'No podés apartar de tu propia venta'; end if;
  if v_col is null or not v_col = any (a.zonas) or array_position(a.zonas, v_col) < array_position(a.zonas, a.zona) then raise exception 'Hoy ya no pasa por tu zona'; end if;
  if char_length(trim(coalesce(p_direccion->>'pasaje', ''))) < 1 then raise exception 'Falta tu dirección'; end if;
  if (select count(*) from apartados where cliente_id = v_uid and estado = 'no_salio' and created_at > now() - interval '30 days') >= 2 then
    raise exception 'No podés apartar por ahora: dos veces no saliste a recibir'; end if;
  if coalesce(p_cantidad, 0) < 1 then raise exception 'Poné cuántos querés'; end if;
  if p_cantidad > a.cantidad then raise exception 'Solo quedan %', a.cantidad; end if;
  if p_cantidad + coalesce((select sum(cantidad) from apartados where anuncio_id = a.id and cliente_id = v_uid and estado = 'apartado'), 0) > a.max_persona then
    raise exception 'Se pueden apartar hasta % por persona', a.max_persona; end if;
  update anuncios set cantidad = cantidad - p_cantidad where id = a.id;
  insert into apartados(anuncio_id, ruta_id, cliente_id, cliente_nombre, producto, precio, cantidad, colonia_id, pasaje, casa, referencia)
  values (a.id, a.ruta_id, v_uid, left(nullif(trim(p_direccion->>'nombre'), ''), 60), a.producto, a.precio, p_cantidad, v_col, left(trim(p_direccion->>'pasaje'), 120), left(p_direccion->>'casa', 40), left(p_direccion->>'referencia', 200))
  returning * into r;
  return r;
end $$;

-- entregado / no_salio: el vendedor. cancelado: el vecino. Lo que no se entregó vuelve a la venta.
create or replace function public.resolver_apartado(p_id uuid, p_estado text) returns void
language plpgsql security definer set search_path = public as $$
declare r apartados;
begin
  select * into r from apartados where id = p_id for update;
  if not found or r.estado <> 'apartado' then raise exception 'Ese apartado ya se resolvió'; end if;
  if not ((p_estado in ('entregado','no_salio') and es_dueno_ruta(r.ruta_id)) or (p_estado = 'cancelado' and r.cliente_id = auth.uid())) then raise exception 'No podés hacer ese cambio'; end if;
  update apartados set estado = p_estado, resuelto_at = now() where id = p_id;
  if p_estado <> 'entregado' then update anuncios set cantidad = cantidad + r.cantidad where id = r.anuncio_id and estado = 'activo'; end if;
end $$;

-- "Hoy no llego" a una zona (p_zona) o "Terminé por hoy" (p_zona null). Devuelve lo que quedó sin entregar.
create or replace function public.no_llego(p_ruta uuid, p_zona text default null) returns uuid[]
language plpgsql security definer set search_path = public as $$
declare v uuid[];
begin
  if not es_dueno_ruta(p_ruta) then raise exception 'Esa ruta no es tuya'; end if;
  with x as (update apartados set estado = 'no_llego', resuelto_at = now() where ruta_id = p_ruta and estado = 'apartado' and (p_zona is null or colonia_id = p_zona) returning id, anuncio_id, cantidad),
       s as (update anuncios a set cantidad = a.cantidad + t.n from (select anuncio_id, sum(cantidad)::int n from x group by 1) t where a.id = t.anuncio_id)
  select coalesce(array_agg(id), '{}') into v from x;
  if p_zona is null then
    update anuncios set estado = 'terminado' where ruta_id = p_ruta and estado = 'activo';
    update rutas_ambulantes set en_ruta = false, parada_actual = null where id = p_ruta;
  else
    if exists (select 1 from anuncios where ruta_id = p_ruta and estado = 'activo' and zona = p_zona) then raise exception 'Estás en esa zona. Pasá a la siguiente o terminá por hoy'; end if;
    update anuncios set zonas = array_remove(zonas, p_zona) where ruta_id = p_ruta and estado = 'activo';
  end if;
  return v;
end $$;

-- Ventas que no pasan por pedidos: turnos completados y apartados entregados (para Inteligencia)
create or replace function public.admin_otras_ventas(p_dias int default 30, p_demo boolean default false, p_comercio uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d1 timestamptz; d2 timestamptz;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select l.d1, l.d2 into d1, d2 from inteligencia_limites(p_dias) l;
  return jsonb_build_object(
    'turnos', (select jsonb_build_object('total', count(*), 'completados', count(*) filter (where t.estado = 'completada'), 'cancelados', count(*) filter (where t.estado = 'cancelada'),
        'ventas', coalesce(sum(t.precio) filter (where t.estado = 'completada'), 0))
      from citas t join comercios c on c.id = t.comercio_id where t.created_at >= d1 and t.created_at < d2 and (p_comercio is null or c.id = p_comercio) and (p_demo or not (c.es_demo or coalesce(t.es_demo, false)))),
    'apartados', case when p_comercio is null then (select jsonb_build_object('total', count(*), 'entregados', count(*) filter (where x.estado = 'entregado'), 'no_salio', count(*) filter (where x.estado = 'no_salio'),
        'no_llego', count(*) filter (where x.estado = 'no_llego'), 'ventas', coalesce(sum(x.precio * x.cantidad) filter (where x.estado = 'entregado'), 0))
      from apartados x join rutas_ambulantes r on r.id = x.ruta_id where x.created_at >= d1 and x.created_at < d2 and (p_demo or not r.es_demo)) end);
end $$;

revoke execute on function public.es_medicamento(text) from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array['publicar_anuncio(jsonb)','terminar_anuncio(uuid)','mover_ruta(uuid, text)','ajustar_anuncio(uuid, int)','apartar(uuid, int, jsonb)','resolver_apartado(uuid, text)','no_llego(uuid, text)','admin_otras_ventas(int, boolean, uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['anuncios','apartados'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = f) then
      execute format('alter publication supabase_realtime add table public.%I', f);
    end if;
  end loop;
end $$;
