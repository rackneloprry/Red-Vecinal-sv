-- Deshace la 056: las notificaciones solo se van solas a los 30 días.
drop policy if exists notificaciones_borrar on public.notificaciones;
revoke delete on public.notificaciones from authenticated;
