-- Deshace la 041 sin borrar las solicitudes: pasan a un esquema privado. Los días aprobados quedan ocupados.
do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'solicitudes_dias') then alter publication supabase_realtime drop table public.solicitudes_dias; end if;
end $$;
drop trigger if exists agenda_dia_aprobado on public.agenda_oficios;
drop policy if exists solicitudes_dias_leer on public.solicitudes_dias;
drop policy if exists solicitudes_dias_contacto_leer on public.solicitudes_dias_contacto;
create or replace function public.agenda_publica(p_comercios uuid[], p_desde date default current_date, p_dias int default 30)
returns table (comercio_id uuid, fecha date, estado text)
language sql stable security definer set search_path = public as $$
  select a.comercio_id, a.fecha, a.estado
    from agenda_oficios a join comercios c on c.id = a.comercio_id
   where a.comercio_id = any (p_comercios) and c.estado_aprobacion = 'activo'
     and a.fecha between p_desde and p_desde + least(greatest(p_dias, 1), 90)
$$;
do $$ declare d text; begin
  select pg_get_functiondef('public.pendientes_para_eliminar(uuid)'::regprocedure) into d;
  execute regexp_replace(d, '\(select ''Tenés días aprobados.*?s\.hasta >= hoy_sv\(\)\)\),', '');
end $$;
drop function if exists public.solicitar_dias(jsonb), public.aprobar_dias(uuid, boolean), public.proponer_dias(uuid, date, date), public.aceptar_dias(uuid), public.cambiar_dias(uuid, date, date), public.cancelar_dias(uuid, text),
  public.dias_pedidos(uuid), public.ve_contacto_dias(uuid), public.ocupar_dias(uuid), public.soltar_dias(uuid), public.siguientes_dias(uuid, date, int, uuid, boolean), public.revisar_dias(uuid, date, date, uuid),
  public.dias_de_trabajo(uuid, date, date), public.dia_tomado(uuid, date, uuid), public.dia_trabaja(uuid, date), public.hoy_sv(), public.agenda_dia_aprobado();
alter table public.agenda_oficios drop column if exists solicitud_id, drop column if exists era_extra;
create schema if not exists respaldo_041;
revoke all on schema respaldo_041 from public, anon, authenticated;
alter table public.solicitudes_dias_contacto set schema respaldo_041;
alter table public.solicitudes_dias set schema respaldo_041;
