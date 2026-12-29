-- Deshace la 051: se quitan del perfil las fotos de trabajos hechos (los archivos quedan guardados).
alter table public.comercios drop constraint if exists comercios_fotos_trabajos_ok;
alter table public.comercios drop column if exists fotos_trabajos;
