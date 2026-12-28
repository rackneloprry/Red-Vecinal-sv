-- =============================================================================
-- Migración 043 · Fotos en la solicitud de días. Re-ejecutable.
--   · Espacio privado "solicitudes": cada quien sube en su carpeta (máximo 4 por solicitud).
--   · Las abren solo quien las subió y el oficio al que se las mandó, desde que las recibe.
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('solicitudes', 'solicitudes', false, 2097152, array['image/webp','image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/webp','image/jpeg'];

alter table public.solicitudes_dias add column if not exists fotos text[] not null default '{}';

create or replace function public.puede_ver_foto_solicitud(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_ruta, '/', 1) = auth.uid()::text
      or exists (select 1 from solicitudes_dias s where p_ruta = any (s.fotos) and s.cliente_id::text = split_part(p_ruta, '/', 1) and s.estado <> 'cancelada' and es_del_equipo(s.comercio_id))
$$;
-- Solo fotos de la carpeta de quien pide, máximo 4
create or replace function public.fotos_solicitud(p jsonb, p_uid uuid) returns text[]
language plpgsql immutable set search_path = public as $$
declare v text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(nullif(p, 'null'), '[]')) x), '{}');
begin
  if cardinality(v) > 4 then raise exception 'Se pueden mandar hasta 4 fotos'; end if;
  if exists (select 1 from unnest(v) x where split_part(x, '/', 1) <> p_uid::text) then raise exception 'Esa foto no es tuya. Subila de nuevo'; end if;
  return v;
end $$;

do $$
declare d text; n text;
begin
  revoke execute on function public.puede_ver_foto_solicitud(text) from public, anon;
  grant execute on function public.puede_ver_foto_solicitud(text) to authenticated;
  revoke execute on function public.fotos_solicitud(jsonb, uuid) from public, anon, authenticated;
  -- solicitar_dias también guarda las fotos
  select pg_get_functiondef('public.solicitar_dias(jsonb)'::regprocedure) into d;
  if d not like '%fotos_solicitud(%' then
    n := replace(replace(d, 'descripcion, dias, desde, hasta)', 'descripcion, dias, desde, hasta, fotos)'), 'v_dias[cardinality(v_dias)]) returning', 'v_dias[cardinality(v_dias)], fotos_solicitud(p->''fotos'', v_uid)) returning');
    if n not like '%hasta, fotos)%' or n not like '%fotos_solicitud(%' then raise exception 'solicitar_dias cambió: revisar la 043'; end if;
    execute n;
  end if;
end $$;

drop policy if exists "solicitudes_subir" on storage.objects;
drop policy if exists "solicitudes_leer" on storage.objects;
create policy "solicitudes_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'solicitudes' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "solicitudes_leer" on storage.objects for select to authenticated
  using (bucket_id = 'solicitudes' and public.puede_ver_foto_solicitud(name));
