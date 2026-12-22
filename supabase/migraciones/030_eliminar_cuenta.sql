-- =============================================================================
-- Migración 030 · Eliminar mi cuenta (requisito de Google Play y App Store). Re-ejecutable.
--   · Los vínculos a perfiles que impedían borrar (pedidos, turnos, revisiones…) pasan a
--     "on delete set null": el registro del negocio queda, sin la persona.
--   · eliminar_datos_de(uid): solo la usa la función "eliminar-cuenta" (servidor). Primero
--     revisa que no haya nada pendiente, luego anonimiza pedidos y turnos, desvincula o borra
--     sus negocios y devuelve las fotos privadas a borrar. Después el servidor borra el usuario
--     y todo lo demás se borra en cascada.
-- =============================================================================

do $$
declare r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tabla, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.confrelid = 'public.perfiles'::regclass and c.confdeltype in ('a','r')
       and array_length(c.conkey, 1) = 1
  loop
    execute format('alter table %s drop constraint %I', r.tabla, r.conname);
    execute format('alter table %s alter column %I drop not null', r.tabla, r.col);
    execute format('alter table %s add constraint %I foreign key (%I) references public.perfiles(id) on delete set null', r.tabla, r.conname, r.col);
  end loop;
end $$;

-- ¿Qué impide borrar la cuenta? null = nada
create or replace function public.pendientes_para_eliminar(p_uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select 'Tenés pedidos en curso. Esperá a que terminen o cancelalos.' where exists
       (select 1 from pedidos where (cliente_id = p_uid or repartidor_id = p_uid) and estado not in ('entregado','cancelado'))),
    (select 'Tu negocio tiene pedidos en curso. Terminalos o cancelalos primero.' where exists
       (select 1 from pedidos p join comercios c on c.id = p.comercio_id where c.owner_id = p_uid and p.estado not in ('entregado','cancelado'))),
    (select 'Tenés turnos pendientes. Cancelalos primero.' where exists
       (select 1 from citas where cliente_id = p_uid and estado in ('pendiente','confirmada','en_atencion'))),
    (select 'Tenés un anticipo sin resolver. Resolvelo primero (o escribinos).' where exists
       (select 1 from anticipos a left join comercios c on c.id = a.comercio_id
         where (a.cliente_id = p_uid or c.owner_id = p_uid) and a.estado in ('solicitado','pagado','confirmado','por_devolver','en_reclamo'))),
    (select 'Tenés una multa pendiente con un negocio. Pagala o pedile que la perdone.' where exists
       (select 1 from penalizaciones where cliente_id = p_uid and estado = 'pendiente')),
    (select 'Tenés saldo pendiente en una libreta de fiado. Pagalo primero.' where exists
       (select 1 from cuentas_fiado where cliente_id = p_uid and saldo_actual > 0))
  )
$$;

create or replace function public.puedo_eliminar_mi_cuenta() returns text
language sql stable security definer set search_path = public as $$
  select public.pendientes_para_eliminar(auth.uid())
$$;

-- Lo hace el servidor (función eliminar-cuenta). Devuelve las rutas de fotos privadas a borrar.
create or replace function public.eliminar_datos_de(p_uid uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare v_no text; v_fotos text[];
begin
  if p_uid is null then raise exception 'Sin usuario'; end if;
  v_no := public.pendientes_para_eliminar(p_uid);
  if v_no is not null then raise exception '%', v_no; end if;

  -- Fotos del DUI (bucket privado "identidad")
  select coalesce(array_agg(x) filter (where x is not null), '{}') into v_fotos
    from verificaciones_identidad v, unnest(array[v.foto_frente, v.foto_reverso, v.selfie]) x
   where v.perfil_id = p_uid;

  -- Pedidos y turnos quedan como registro del negocio, sin datos de la persona
  delete from pedido_contactos where pedido_id in (select id from pedidos where cliente_id = p_uid);
  update pedidos set cliente_nombre = 'Cuenta eliminada', pasaje = '—', casa = '—', referencia = null,
         lat = null, lng = null, nota = null, cliente_telefono = null
   where cliente_id = p_uid;
  update citas set cliente_nombre = 'Cuenta eliminada', cliente_telefono = null where cliente_id = p_uid;
  update pedidos set repartidor_nombre = 'Repartidor' where repartidor_id = p_uid;

  -- Sus negocios: sin historial se borran; con historial quedan pausados y sin dueño
  perform set_config('red.rpc', '1', true);
  delete from comercios c where c.owner_id = p_uid
     and not exists (select 1 from pedidos p where p.comercio_id = c.id)
     and not exists (select 1 from citas t where t.comercio_id = c.id);
  update comercios set owner_id = null, estado_aprobacion = 'pausado', telefono = null, telefono_contacto = null
   where owner_id = p_uid;

  return v_fotos;
end $$;

revoke execute on function public.pendientes_para_eliminar(uuid), public.eliminar_datos_de(uuid) from public, anon, authenticated;
revoke execute on function public.puedo_eliminar_mi_cuenta() from public, anon;
grant execute on function public.puedo_eliminar_mi_cuenta() to authenticated;
