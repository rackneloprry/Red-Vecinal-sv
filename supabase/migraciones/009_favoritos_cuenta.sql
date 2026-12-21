-- Migración 009 · Favoritos (corazón) guardados en la cuenta del vecino. Re-ejecutable.
alter table public.perfiles add column if not exists favoritos uuid[] not null default '{}';
alter table public.perfiles drop constraint if exists perfiles_favoritos_max;
alter table public.perfiles add constraint perfiles_favoritos_max check (cardinality(favoritos) <= 100);
