-- =============================================================================
-- Migración 050 · Reagendar una cita. Re-ejecutable.
--   · Confirmada: el vecino pide otra hora y la cita sigue a la suya hasta que el negocio acepte.
--   · Sin confirmar: se cambia de una vez y queda igual, por confirmar.
-- =============================================================================
alter table public.citas add column if not exists cambio_fecha date;
alter table public.citas add column if not exists cambio_hora time;
alter table public.citas add column if not exists cambio_estado text;
alter table public.citas add column if not exists cambio_at timestamptz;
alter table public.citas add column if not exists cambio_veces int not null default 0;
alter table public.citas drop constraint if exists citas_cambio_ok;
alter table public.citas add constraint citas_cambio_ok check (cambio_estado is null
  or (cambio_estado in ('pedido','aceptado','rechazado') and cambio_fecha is not null and cambio_hora is not null));

-- ¿Se puede pasar esta cita a esa hora? Si no, dice por qué. Usa el mismo candado que agendar_cita.
create or replace function public.revisar_hora_cita(p_c public.citas, p_fecha date, p_hora time) returns void
language plpgsql security definer set search_path = public as $$
declare v_fin time := p_hora + (p_c.hora_fin - p_c.hora_inicio);
begin
  if p_fecha is null or p_hora is null then raise exception 'Elegí día y hora'; end if;
  if ((p_fecha + p_hora) at time zone 'America/El_Salvador') < now() + interval '15 minutes' then raise exception 'Elegí una hora futura'; end if;
  if p_fecha > hoy_sv() + 60 then raise exception 'Solo se agenda hasta 60 días adelante'; end if;
  if v_fin <= p_hora or not exists (
    select 1 from disponibilidad_servicios d
     where d.comercio_id = p_c.comercio_id and d.activo and d.dia_semana = extract(dow from p_fecha)::int
       and p_hora >= d.hora_inicio and v_fin <= d.hora_fin and p_c.modalidad = any (d.modalidades)
  ) then raise exception 'Ese horario no está disponible'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_c.comercio_id::text || p_fecha::text, 0));
  if exists (select 1 from agenda_ocupada a where a.comercio_id = p_c.comercio_id and a.fecha = p_fecha and a.cita_id <> p_c.id and a.hora_inicio < v_fin and a.hora_fin > p_hora) then
    raise exception 'Esa hora ya está ocupada';
  end if;
end $$;

-- El vecino pide otra hora. Sin fecha: retira lo que había pedido.
create or replace function public.pedir_cambio_cita(p_cita uuid, p_fecha date default null, p_hora time default null) returns public.citas
language plpgsql security definer set search_path = public as $$
declare v public.citas;
begin
  select * into v from citas where id = p_cita for update;
  if not found or v.cliente_id is distinct from auth.uid() then raise exception 'Cita no encontrada'; end if;
  if p_fecha is null then
    update citas set cambio_estado = null, cambio_fecha = null, cambio_hora = null, cambio_at = null where id = p_cita and cambio_estado = 'pedido' returning * into v;
    if not found then raise exception 'Ya te respondieron'; end if;
    return v;
  end if;
  if v.estado not in ('pendiente','confirmada') then raise exception 'Esta cita ya no se puede cambiar'; end if;
  if (v.fecha + v.hora_inicio) at time zone 'America/El_Salvador' <= now() then raise exception 'La hora de esta cita ya pasó'; end if;
  if v.fecha = p_fecha and v.hora_inicio = p_hora then raise exception 'Es la misma hora que ya tenés'; end if;
  if v.cambio_veces >= 5 then raise exception 'Ya cambiaste esta cita varias veces'; end if;
  perform revisar_hora_cita(v, p_fecha, p_hora);
  if v.estado = 'pendiente' then
    update citas set fecha = p_fecha, hora_inicio = p_hora, hora_fin = p_hora + (v.hora_fin - v.hora_inicio), cambio_veces = cambio_veces + 1,
           cambio_estado = null, cambio_fecha = null, cambio_hora = null, cambio_at = now() where id = p_cita returning * into v;
  else
    update citas set cambio_fecha = p_fecha, cambio_hora = p_hora, cambio_estado = 'pedido', cambio_at = now(), cambio_veces = cambio_veces + 1 where id = p_cita returning * into v;
  end if;
  return v;
end $$;

-- El negocio responde. p_fecha y p_hora: lo que vio en su pantalla, por si el vecino lo cambió mientras tanto.
create or replace function public.responder_cambio_cita(p_cita uuid, p_acepta boolean, p_fecha date, p_hora time) returns public.citas
language plpgsql security definer set search_path = public as $$
declare v public.citas;
begin
  select * into v from citas where id = p_cita for update;
  if not found or not (puede_atender(v.comercio_id) or es_admin()) then raise exception 'Cita no encontrada'; end if;
  if v.estado <> 'confirmada' or v.cambio_estado is distinct from 'pedido' then raise exception 'El vecino ya no pide este cambio'; end if;
  if v.cambio_fecha is distinct from p_fecha or v.cambio_hora is distinct from p_hora then raise exception 'El vecino pidió otra hora. Revisala de nuevo'; end if;
  if p_acepta then
    perform revisar_hora_cita(v, v.cambio_fecha, v.cambio_hora);
    update citas set fecha = cambio_fecha, hora_inicio = cambio_hora, hora_fin = cambio_hora + (v.hora_fin - v.hora_inicio), cambio_estado = 'aceptado', cambio_at = now() where id = p_cita returning * into v;
  else
    update citas set cambio_estado = 'rechazado', cambio_at = now() where id = p_cita returning * into v;
  end if;
  return v;
end $$;
revoke execute on function public.revisar_hora_cita(public.citas, date, time) from public, anon, authenticated;
revoke execute on function public.pedir_cambio_cita(uuid, date, time), public.responder_cambio_cita(uuid, boolean, date, time) from public, anon;
grant execute on function public.pedir_cambio_cita(uuid, date, time), public.responder_cambio_cita(uuid, boolean, date, time) to authenticated;
