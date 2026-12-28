-- =============================================================================
-- Deshace la migración 036 ("Disponible ahora"). Re-ejecutable y sin borrar datos:
-- los anuncios, apartados y seguidores pasan al esquema privado respaldo_036.
-- Orden completo para volver atrás:
--   1. Página: en Vercel, "Instant Rollback" a la versión anterior (o revertir el commit en main).
--   2. Este archivo, en el editor SQL de Supabase.
--   3. Avisos: git show origin/respaldo-antes-disponible-ahora:supabase/functions/avisar/index.ts > supabase/functions/avisar/index.ts
--      y luego: supabase functions deploy avisar
-- =============================================================================
begin;
do $$
declare t text;
begin
  foreach t in array array['anuncios','apartados'] loop
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;

drop function if exists public.publicar_anuncio(jsonb);
drop function if exists public.terminar_anuncio(uuid);
drop function if exists public.mover_ruta(uuid, text);
drop function if exists public.ajustar_anuncio(uuid, int);
drop function if exists public.apartar(uuid, int, jsonb);
drop function if exists public.resolver_apartado(uuid, text);
drop function if exists public.no_llego(uuid, text);
drop function if exists public.admin_otras_ventas(int, boolean, uuid);

-- El bloqueo de medicamentos queda como en la migración 035
create or replace function public.medicamento_no_permitido() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if translate(lower(coalesce(new.nombre, '') || ' ' || coalesce(new.descripcion, '')), 'áéíóúü', 'aeiouu')
     ~ '\m(medicament|antibiotic|acetaminofen|paracetamol|ibuprofen|aspirina|diclofenac|naproxen|amoxicilin|ampicilin|azitromicin|ciprofloxacin|cefalexin|trimetoprim|penicilin|loratadin|cetirizin|clorfeniramin|omeprazol|ranitidin|metformin|losartan|enalapril|dexametason|prednison|betametason|tramadol|clonazepam|diazepam|alprazolam|sildenafil|misoprostol|levonorgestrel|salbutamol|metronidazol|albendazol|ivermectin|panadol|virogrip|tabcin|dolofin|alka.?seltzer)'
  then raise exception 'No se permite ofrecer medicamentos en la aplicación.'; end if;
  return new;
end $$;
drop function if exists public.es_medicamento(text);

create schema if not exists respaldo_036;
revoke all on schema respaldo_036 from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['apartados','anuncios','seguidores'] loop
    if to_regclass('public.' || t) is not null then
      if to_regclass('respaldo_036.' || t) is not null then execute format('alter table respaldo_036.%I rename to %I', t, t || to_char(clock_timestamp(), '_YYMMDDHH24MISS')); end if;
      execute format('alter table public.%I set schema respaldo_036', t);
    end if;
  end loop;
end $$;
commit;
