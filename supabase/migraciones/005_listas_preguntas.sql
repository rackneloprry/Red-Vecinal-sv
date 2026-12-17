-- =============================================================================
-- Migración 005 · Listas de compra, preguntas a tiendas y "lo más pedido"
-- Requiere 001 a 004. Re-ejecutable. (Una instalación nueva solo necesita schema.sql.)
-- =============================================================================

-- =============================================================================
-- 9e. LISTAS DE COMPRA, PREGUNTAS A TIENDAS Y "LO MÁS PEDIDO"  (migración 005, re-ejecutable)
--   · listas_compra: el espacio personal del vecino para armar listas y compararlas
--     entre negocios (la comparación se hace en el teléfono con el catálogo público).
--   · perfiles.tienda_favorita: "mi tienda de siempre" (va primero al comparar).
--   · preguntas_tienda / respuestas_pregunta: "¿Tenés Maseca?" a una tienda o a las
--     cercanas. Suena en el mostrador; la tienda responde Sí/No con precio y puede
--     agregarlo a su catálogo con un toque.
--   · mas_pedidos(hora) y mis_frecuentes(): para mostrar primero lo que se pide a esa
--     hora y lo que cada vecino pide siempre. Solo devuelven conteos.
-- =============================================================================

alter table public.perfiles add column if not exists tienda_favorita uuid references public.comercios(id) on delete set null;

create table if not exists public.listas_compra (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nombre      text not null check (char_length(trim(nombre)) between 1 and 40),
  -- [{ "texto": "huevos", "cantidad": 12 }]
  items       jsonb not null default '[]'::jsonb
              check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 60 and octet_length(items::text) <= 8000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists listas_compra_owner_idx on public.listas_compra (owner_id, updated_at desc);

drop trigger if exists listas_compra_updated on public.listas_compra;
create trigger listas_compra_updated before update on public.listas_compra
for each row execute function public.set_updated_at();

-- El dueño no se puede cambiar
create or replace function public.proteger_lista() returns trigger
language plpgsql set search_path = public as $$
begin
  new.owner_id := old.owner_id;
  return new;
end $$;
drop trigger if exists listas_compra_proteger on public.listas_compra;
create trigger listas_compra_proteger before update on public.listas_compra
for each row execute function public.proteger_lista();

-- Máximo 20 listas por persona
create or replace function public.limite_listas() returns trigger
language plpgsql set search_path = public as $$
begin
  if (select count(*) from public.listas_compra where owner_id = new.owner_id) >= 20 then
    raise exception 'Llegaste al máximo de 20 listas. Borrá alguna para crear otra.';
  end if;
  return new;
end $$;
drop trigger if exists listas_compra_limite on public.listas_compra;
create trigger listas_compra_limite before insert on public.listas_compra
for each row execute function public.limite_listas();

-- ---------- Preguntas a tiendas ----------
create table if not exists public.preguntas_tienda (
  id              uuid primary key default gen_random_uuid(),
  cliente_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  cliente_nombre  text check (char_length(cliente_nombre) <= 40),
  colonia_id      text not null references public.colonias(id),
  texto           text not null check (char_length(trim(texto)) between 2 and 200),
  comercios       uuid[] not null check (cardinality(comercios) between 1 and 15),
  created_at      timestamptz not null default now(),
  expira_at       timestamptz not null default now() + interval '3 hours'
);
create index if not exists preguntas_cliente_idx on public.preguntas_tienda (cliente_id, created_at desc);
create index if not exists preguntas_comercios_idx on public.preguntas_tienda using gin (comercios);

create table if not exists public.respuestas_pregunta (
  pregunta_id  uuid not null references public.preguntas_tienda(id) on delete cascade,
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  tiene        boolean not null,
  precio       numeric(10,2) check (precio is null or (precio >= 0 and precio <= 9999)),
  nota         text check (char_length(nota) <= 120),
  producto_id  uuid references public.productos_servicios(id) on delete set null,
  created_at   timestamptz not null default now(),
  primary key (pregunta_id, comercio_id)
);

-- ¿Alguno de los comercios de la pregunta es mío?
create or replace function public.pregunta_es_para_mi(p_comercios uuid[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.comercios c where c.id = any (p_comercios) and c.owner_id = auth.uid())
$$;

-- El vecino pregunta a una tienda o a varias. Devuelve el id de la pregunta.
create or replace function public.preguntar_tiendas(p_texto text, p_comercios uuid[], p_colonia text, p_nombre text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Abrí la app de nuevo para continuar'; end if;
  if char_length(trim(coalesce(p_texto, ''))) < 2 then raise exception 'Escribí qué estás buscando'; end if;
  if char_length(p_texto) > 200 then raise exception 'La pregunta es muy larga (máximo 200 letras)'; end if;
  if not exists (select 1 from public.colonias where id = p_colonia) then raise exception 'Colonia no válida'; end if;
  if (select count(*) from public.preguntas_tienda where cliente_id = auth.uid() and created_at > now() - interval '1 hour') >= 15 then
    raise exception 'Hiciste muchas preguntas seguidas. Esperá un rato y probá de nuevo.';
  end if;
  select array_agg(distinct c.id) into v_ids
    from public.comercios c
   where c.id = any (coalesce(p_comercios, '{}')) and c.estado_aprobacion = 'activo' and c.owner_id is not null;
  if coalesce(cardinality(v_ids), 0) = 0 then raise exception 'No hay tiendas activas a quién preguntar'; end if;
  if cardinality(v_ids) > 15 then v_ids := v_ids[1:15]; end if;
  insert into public.preguntas_tienda (cliente_id, cliente_nombre, colonia_id, texto, comercios)
  values (auth.uid(), nullif(left(trim(coalesce(p_nombre, '')), 40), ''), p_colonia, trim(p_texto), v_ids)
  returning id into v_id;
  return v_id;
end $$;

-- La tienda responde. Si tiene y da precio, puede agregarlo a su catálogo en el mismo paso.
create or replace function public.responder_pregunta(p_pregunta uuid, p_comercio uuid, p_tiene boolean,
  p_precio numeric default null, p_nota text default null, p_agregar_nombre text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_preg public.preguntas_tienda;
  v_prod uuid;
begin
  if not public.es_dueno_comercio(p_comercio) then raise exception 'Solo el dueño del negocio puede responder'; end if;
  select * into v_preg from public.preguntas_tienda where id = p_pregunta;
  if not found or not (p_comercio = any (v_preg.comercios)) then raise exception 'Esta pregunta no es para tu negocio'; end if;
  if v_preg.expira_at < now() then raise exception 'La pregunta ya venció'; end if;
  if p_precio is not null and (p_precio < 0 or p_precio > 9999) then raise exception 'Precio no válido'; end if;
  if p_tiene and p_precio is not null and char_length(trim(coalesce(p_agregar_nombre, ''))) >= 2 then
    insert into public.productos_servicios (comercio_id, nombre, precio, tipo, orden)
    values (p_comercio, left(trim(p_agregar_nombre), 100), round(p_precio, 2), 'producto', 999)
    returning id into v_prod;
  end if;
  insert into public.respuestas_pregunta (pregunta_id, comercio_id, tiene, precio, nota, producto_id)
  values (p_pregunta, p_comercio, p_tiene, case when p_tiene then round(p_precio, 2) end, nullif(left(trim(coalesce(p_nota, '')), 120), ''), v_prod)
  on conflict (pregunta_id, comercio_id) do update
    set tiene = excluded.tiene, precio = excluded.precio, nota = excluded.nota,
        producto_id = coalesce(excluded.producto_id, public.respuestas_pregunta.producto_id), created_at = now();
  return jsonb_build_object('producto_id', v_prod);
end $$;

-- ---------- "Lo más pedido" ----------
-- Productos más pedidos en la Red en una franja de ±2 horas (hora de El Salvador), últimos 60 días.
create or replace function public.mas_pedidos(p_hora int)
returns table (producto_id uuid, veces bigint)
language sql stable security definer set search_path = public as $$
  select i.producto_id, count(distinct p.id) as veces
    from public.pedido_items i
    join public.pedidos p on p.id = i.pedido_id
   where i.producto_id is not null
     and p.estado <> 'cancelado'
     and p.created_at > now() - interval '60 days'
     and least(abs(extract(hour from p.created_at at time zone 'America/El_Salvador')::int - p_hora),
               24 - abs(extract(hour from p.created_at at time zone 'America/El_Salvador')::int - p_hora)) <= 2
   group by i.producto_id
   order by veces desc
   limit 300
$$;

-- Lo que este vecino pide seguido (últimos 120 días)
create or replace function public.mis_frecuentes()
returns table (producto_id uuid, veces bigint, ultima timestamptz)
language sql stable security definer set search_path = public as $$
  select i.producto_id, count(distinct p.id), max(p.created_at)
    from public.pedido_items i
    join public.pedidos p on p.id = i.pedido_id
   where p.cliente_id = auth.uid() and i.producto_id is not null
     and p.estado <> 'cancelado' and p.created_at > now() - interval '120 days'
   group by i.producto_id
   order by 2 desc, 3 desc
   limit 100
$$;

-- ---------- RLS ----------
alter table public.listas_compra enable row level security;
alter table public.preguntas_tienda enable row level security;
alter table public.respuestas_pregunta enable row level security;

drop policy if exists listas_leer on public.listas_compra;
drop policy if exists listas_crear on public.listas_compra;
drop policy if exists listas_editar on public.listas_compra;
drop policy if exists listas_borrar on public.listas_compra;
create policy listas_leer on public.listas_compra for select using (owner_id = auth.uid());
create policy listas_crear on public.listas_compra for insert with check (owner_id = auth.uid());
create policy listas_editar on public.listas_compra for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy listas_borrar on public.listas_compra for delete using (owner_id = auth.uid());

-- Preguntas: las ve quien pregunta, las tiendas a las que se preguntó y el admin. Se crean solo por RPC.
drop policy if exists preguntas_leer on public.preguntas_tienda;
drop policy if exists preguntas_borrar on public.preguntas_tienda;
create policy preguntas_leer on public.preguntas_tienda for select
  using (cliente_id = auth.uid() or public.pregunta_es_para_mi(comercios) or public.es_admin());
create policy preguntas_borrar on public.preguntas_tienda for delete using (cliente_id = auth.uid() or public.es_admin());

-- Respuestas: las ve quien preguntó, la tienda que respondió y el admin. Se crean solo por RPC.
drop policy if exists respuestas_leer on public.respuestas_pregunta;
create policy respuestas_leer on public.respuestas_pregunta for select using (
  public.es_dueno_comercio(comercio_id) or public.es_admin()
  or exists (select 1 from public.preguntas_tienda pt where pt.id = pregunta_id and pt.cliente_id = auth.uid())
);

revoke all on public.listas_compra, public.preguntas_tienda, public.respuestas_pregunta from anon;
grant select, insert, update, delete on public.listas_compra to authenticated;
grant select, delete on public.preguntas_tienda to authenticated;
grant select on public.respuestas_pregunta to authenticated;

-- ---------- Permisos de RPC ----------
do $$
declare f text;
begin
  foreach f in array array[
    'public.preguntar_tiendas(text, uuid[], text, text)',
    'public.responder_pregunta(uuid, uuid, boolean, numeric, text, text)',
    'public.mas_pedidos(int)',
    'public.mis_frecuentes()',
    'public.pregunta_es_para_mi(uuid[])'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------- Realtime ----------
do $$
declare t text;
begin
  foreach t in array array['listas_compra','preguntas_tienda','respuestas_pregunta'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
-- ============================ FIN 9e =========================================
