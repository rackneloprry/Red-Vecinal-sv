-- Deshace la 042: vuelve a "desde–hasta" (los días sueltos quedan como un rango del primero al último).
-- Después de correr esto, correr otra vez migraciones/041_pedir_dias.sql para que vuelvan sus funciones.
drop function if exists public.proponer_dias(uuid, date[]), public.cambiar_dias(uuid, date[]), public.revisar_lista_dias(uuid, date[], uuid), public.siguientes_libres(uuid, date, int, uuid, boolean, boolean), public.ordenar_dias(date[]);
alter table public.solicitudes_dias drop column if exists dias, drop column if exists prop_dias;
