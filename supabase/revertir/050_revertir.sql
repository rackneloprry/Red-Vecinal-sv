-- Deshace la 050: las citas quedan a la hora que tienen y ya no se puede pedir otra.
drop function if exists public.pedir_cambio_cita(uuid, date, time);
drop function if exists public.responder_cambio_cita(uuid, boolean, date, time);
drop function if exists public.revisar_hora_cita(public.citas, date, time);
alter table public.citas drop constraint if exists citas_cambio_ok;
alter table public.citas drop column if exists cambio_fecha, drop column if exists cambio_hora, drop column if exists cambio_estado, drop column if exists cambio_at, drop column if exists cambio_veces;
