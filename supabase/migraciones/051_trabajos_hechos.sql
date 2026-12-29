-- =============================================================================
-- Migración 051 · Trabajos hechos: hasta 10 fotos en el perfil de un oficio. Re-ejecutable.
-- =============================================================================
alter table public.comercios add column if not exists fotos_trabajos text[] not null default '{}';
alter table public.comercios drop constraint if exists comercios_fotos_trabajos_ok;
alter table public.comercios add constraint comercios_fotos_trabajos_ok check (
  cardinality(fotos_trabajos) <= 10 and array_position(fotos_trabajos, null) is null
  and char_length(array_to_string(fotos_trabajos, '')) <= 4000);
