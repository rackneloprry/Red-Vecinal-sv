-- =============================================================================
-- Migración 018 · Proveedores que también venden de casa en casa. Re-ejecutable.
-- Ej.: la empresa de agua que surte a tiendas y además pasa por los pasajes vendiendo.
--   · rutas_ambulantes.proveedor_id: la "ruta" (venta a las casas) del mismo proveedor.
--     Nombre, logo, vecindarios y días salen del proveedor; no pide aval (ya verificó su DUI)
--     y se aprueba junto con él: si el proveedor está activo, la ruta también.
--   · ruta_de_proveedor(): el proveedor activa, cambia o quita su venta a las casas.
--   · Categoría de proveedor "agua" (agua purificada).
-- =============================================================================

alter table public.rutas_ambulantes add column if not exists proveedor_id uuid references public.proveedores(id) on delete cascade;
create unique index if not exists rutas_proveedor_idx on public.rutas_ambulantes (proveedor_id) where proveedor_id is not null;

do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.proveedores'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%categoria%';
  if c is not null then execute format('alter table public.proveedores drop constraint %I', c); end if;
end $$;
alter table public.proveedores add constraint proveedores_categoria_check
  check (categoria in ('bebidas','agua','abarrotes','boquitas','lacteos','panaderia','carnes','verduras','limpieza','gas','desechables','otros'));

-- Activar / cambiar / quitar la venta a las casas de un proveedor (solo su dueño)
create or replace function public.ruta_de_proveedor(p_proveedor uuid, p_activa boolean, p_oficio text default null,
  p_hora_inicio time default null, p_hora_fin time default null, p_paradas text[] default '{}')
returns public.rutas_ambulantes
language plpgsql security definer set search_path = public as $$
declare v_p public.proveedores; v_r public.rutas_ambulantes;
begin
  select * into v_p from proveedores where id = p_proveedor and owner_id = auth.uid();
  if not found then raise exception 'Solo el dueño del proveedor'; end if;
  if not p_activa then
    delete from rutas_ambulantes where proveedor_id = v_p.id returning * into v_r;
    return v_r;
  end if;
  if char_length(trim(coalesce(p_oficio, ''))) < 3 then raise exception 'Escribí qué le vendés a las casas'; end if;
  if p_hora_inicio is null or p_hora_fin is null or p_hora_fin <= p_hora_inicio then raise exception 'Revisá las horas en que pasás'; end if;
  insert into rutas_ambulantes (owner_id, proveedor_id, nombre, oficio, descripcion, foto_url, avalado_por, colonias, dias,
                                hora_inicio, hora_fin, paradas, estado_aprobacion)
  values (v_p.owner_id, v_p.id, v_p.nombre, left(trim(p_oficio), 60), v_p.descripcion, v_p.logo_url, 'Proveedor verificado',
          v_p.colonias, case when cardinality(v_p.dias_visita) > 0 then v_p.dias_visita else '{1,2,3,4,5,6}'::smallint[] end,
          p_hora_inicio, p_hora_fin, coalesce((select array_agg(left(trim(x), 60)) from unnest(p_paradas[1:8]) x where trim(x) <> ''), '{}'),
          case when v_p.estado_aprobacion = 'activo' then 'activo' else 'pendiente' end)
  on conflict (proveedor_id) where proveedor_id is not null do update
    set oficio = excluded.oficio, hora_inicio = excluded.hora_inicio, hora_fin = excluded.hora_fin, paradas = excluded.paradas
  returning * into v_r;
  return v_r;
end $$;
revoke execute on function public.ruta_de_proveedor(uuid, boolean, text, time, time, text[]) from public, anon;
grant execute on function public.ruta_de_proveedor(uuid, boolean, text, time, time, text[]) to authenticated;

-- Lo que cambia en el proveedor (aprobación, nombre, logo, vecindarios, días) pasa a su ruta
create or replace function public.sincronizar_ruta_proveedor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update rutas_ambulantes set
    estado_aprobacion = case when new.estado_aprobacion = 'activo' then 'activo' when new.estado_aprobacion = 'pausado' then 'pausado' else 'pendiente' end,
    en_ruta = case when new.estado_aprobacion = 'activo' then en_ruta else false end,
    nombre = new.nombre, foto_url = new.logo_url, colonias = new.colonias,
    dias = case when cardinality(new.dias_visita) > 0 then new.dias_visita else dias end
  where proveedor_id = new.id;
  return null;
end $$;
drop trigger if exists proveedores_sincronizar_ruta on public.proveedores;
create trigger proveedores_sincronizar_ruta after update of estado_aprobacion, nombre, logo_url, colonias, dias_visita on public.proveedores
for each row execute function public.sincronizar_ruta_proveedor();
revoke execute on function public.sincronizar_ruta_proveedor() from public, anon, authenticated;
