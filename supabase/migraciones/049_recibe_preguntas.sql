-- =============================================================================
-- Migración 049 · Preguntas a las tiendas: el vecino elige a cuáles y cada tienda decide si las recibe. Re-ejecutable.
--   · Ya no hay máximo de 15 tiendas por pregunta.
-- =============================================================================
alter table public.comercios add column if not exists recibe_preguntas boolean not null default true;
alter table public.preguntas_tienda drop constraint if exists preguntas_tienda_comercios_check;
alter table public.preguntas_tienda add constraint preguntas_tienda_comercios_check check (cardinality(comercios) >= 1);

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
  -- Solo frena a un programa que pregunte sin parar: una persona no llega a esto
  if (select count(*) from public.preguntas_tienda where cliente_id = auth.uid() and created_at > now() - interval '1 hour') >= 100 then
    raise exception 'Hiciste muchas preguntas seguidas. Esperá un rato y probá de nuevo.';
  end if;
  select array_agg(distinct c.id) into v_ids
    from public.comercios c
   where c.id = any (coalesce(p_comercios, '{}')) and c.estado_aprobacion = 'activo' and c.owner_id is not null and c.recibe_preguntas;
  if coalesce(cardinality(v_ids), 0) = 0 then raise exception 'Ninguna de esas tiendas recibe preguntas por ahora'; end if;
  insert into public.preguntas_tienda (cliente_id, cliente_nombre, colonia_id, texto, comercios)
  values (auth.uid(), nullif(left(trim(coalesce(p_nombre, '')), 40), ''), p_colonia, trim(p_texto), v_ids)
  returning id into v_id;
  return v_id;
end $$;
