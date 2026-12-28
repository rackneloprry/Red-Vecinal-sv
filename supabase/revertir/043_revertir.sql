-- Deshace la 043. No borra fotos: el espacio "solicitudes" queda privado y cerrado.
-- Después, correr otra vez migraciones/042_dias_sueltos.sql para que solicitar_dias vuelva a la de antes.
drop policy if exists "solicitudes_subir" on storage.objects;
drop policy if exists "solicitudes_leer" on storage.objects;
drop function if exists public.puede_ver_foto_solicitud(text), public.fotos_solicitud(jsonb, uuid);
alter table public.solicitudes_dias drop column if exists fotos;
