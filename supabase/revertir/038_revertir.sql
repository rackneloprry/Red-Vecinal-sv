-- Deshace la 038. Primero volver a desplegar la función "avisar" anterior. Solo se pierde el historial de avisos.
drop function if exists public.guardar_notificacion(uuid[], jsonb);
drop function if exists public.leer_notificaciones(text, uuid);
drop table if exists public.notificaciones;
