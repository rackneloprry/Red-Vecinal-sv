-- =============================================================================
-- Migración 056 · Cada persona puede borrar sus propias notificaciones. Re-ejecutable.
-- =============================================================================
grant delete on public.notificaciones to authenticated;
drop policy if exists notificaciones_borrar on public.notificaciones;
create policy notificaciones_borrar on public.notificaciones for delete to authenticated using (perfil_id = (select auth.uid()));
