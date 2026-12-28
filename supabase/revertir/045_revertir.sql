-- Deshace la 045: el teléfono vuelve a ser obligatorio. A quienes no lo dieron se les pone "No autorizado".
-- Después, correr otra vez 040, 042, 043 y 044 para que vuelvan sus funciones.
update public.solicitudes_dias_contacto set telefono = 'No autorizado' where telefono is null;
update public.trabajos_contacto set telefono = 'No autorizado' where telefono is null;
alter table public.solicitudes_dias_contacto alter column telefono set not null;
alter table public.trabajos_contacto alter column telefono set not null;
