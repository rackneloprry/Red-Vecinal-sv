-- =============================================================================
-- Migración 053 · Revisión de seguridad. Re-ejecutable.
--   · Los datos bancarios del negocio pasan a comercios_privado: ya no salen en el catálogo.
--     Se piden de uno en uno, con sesión, si el negocio acepta transferencias.
--   · Tope de pedidos y citas por persona y hora (contra pedidos falsos).
--   · Nadie puede listar los archivos de imagenes-red; cada foto se sigue viendo con su dirección.
--   · Limpieza diaria de visitas sin cuenta: vacías y sin usarse en 60 días.
-- =============================================================================
alter table public.comercios_privado add column if not exists datos_transferencia text;
-- El teléfono lo sigue leyendo quien ya podía; los datos bancarios, solo con la función
revoke select on public.comercios_privado from anon, authenticated;
grant select (comercio_id, telefono) on public.comercios_privado to authenticated;

-- Igual que en la 046, y ahora también con los datos bancarios. '' = el dueño los borró.
create or replace function public.guardar_telefono_negocio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if nullif(trim(coalesce(new.telefono, '')), '') is not null then
    insert into comercios_privado(comercio_id, telefono) values (new.id, left(trim(new.telefono), 30))
    on conflict (comercio_id) do update set telefono = excluded.telefono;
  end if;
  new.telefono := null;
  if new.datos_transferencia is not null then
    insert into comercios_privado(comercio_id, datos_transferencia) values (new.id, nullif(left(trim(new.datos_transferencia), 1000), ''))
    on conflict (comercio_id) do update set datos_transferencia = excluded.datos_transferencia;
  end if;
  new.datos_transferencia := null;
  -- El dueño eliminó su cuenta: su número y sus datos bancarios se borran
  if tg_op = 'UPDATE' and old.owner_id is not null and new.owner_id is null then delete from comercios_privado where comercio_id = new.id; end if;
  return new;
end $$;
revoke execute on function public.guardar_telefono_negocio() from public, anon, authenticated;

select set_config('red.rpc', '1', true);
update public.comercios set datos_transferencia = datos_transferencia where datos_transferencia is not null;
select set_config('red.rpc', '', true);

create or replace function public.datos_transferencia_de(p_comercio uuid) returns text
language sql stable security definer set search_path = public as $$
  select v.datos_transferencia from comercios_privado v join comercios c on c.id = v.comercio_id
   where c.id = p_comercio and auth.uid() is not null
     and ((c.estado_aprobacion = 'activo' and c.acepta_transferencia) or c.owner_id = auth.uid() or es_admin())
$$;
revoke execute on function public.datos_transferencia_de(uuid) from public, anon;
grant execute on function public.datos_transferencia_de(uuid) to authenticated;

-- Tope por persona: 10 por hora en total y 4 sin responder en el mismo negocio
create or replace function public.limitar_por_persona() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hora int; v_espera int;
begin
  if new.cliente_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('tope' || new.cliente_id::text, 0));
  if tg_table_name = 'pedidos' then
    if (to_jsonb(new) ->> 'traspasado_de') is not null then return new; end if; -- pasar un pedido a otra tienda no es uno nuevo
    select count(*), count(*) filter (where comercio_id = new.comercio_id and estado = 'recibido') into v_hora, v_espera
      from pedidos where cliente_id = new.cliente_id and created_at > now() - interval '1 hour';
    if v_espera >= 4 then raise exception 'Ya tenés 4 pedidos esperando respuesta de este negocio. Esperá a que los vea.'; end if;
    if v_hora >= 10 then raise exception 'Hiciste muchos pedidos en la última hora. Esperá un rato para hacer otro.'; end if;
  else
    select count(*), count(*) filter (where comercio_id = new.comercio_id and estado = 'pendiente') into v_hora, v_espera
      from citas where cliente_id = new.cliente_id and created_at > now() - interval '1 hour';
    if v_espera >= 4 then raise exception 'Ya tenés 4 citas esperando respuesta de este negocio. Esperá a que las vea.'; end if;
    if v_hora >= 10 then raise exception 'Agendaste muchas citas en la última hora. Esperá un rato para agendar otra.'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.limitar_por_persona() from public, anon, authenticated;
drop trigger if exists aa_tope_pedidos on public.pedidos;
create trigger aa_tope_pedidos before insert on public.pedidos for each row execute function public.limitar_por_persona();
drop trigger if exists aa_tope_citas on public.citas;
create trigger aa_tope_citas before insert on public.citas for each row execute function public.limitar_por_persona();

-- Ver una foto por su dirección no pasa por esta regla (el bucket es público); esto solo evita el listado
drop policy if exists "imagenes_red_leer" on storage.objects;
create policy "imagenes_red_leer" on storage.objects for select to authenticated
  using (bucket_id = 'imagenes-red' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Visitas sin cuenta que no dejaron nada y no se usan hace 60 días. Con cualquier dato a su nombre, no se tocan.
create or replace function public.limpiar_visitas(p_tope int default 500) returns int
language plpgsql security definer set search_path = public as $$
declare v_u uuid; v_r record; v_hay boolean; v_n int := 0;
begin
  for v_u in
    select u.id from auth.users u join perfiles p on p.id = u.id
     where u.is_anonymous and u.email is null and u.created_at < now() - interval '60 days' and p.rol = 'cliente'
       and not exists (select 1 from auth.sessions s where s.user_id = u.id
             and greatest(s.created_at, coalesce((to_jsonb(s) ->> 'updated_at')::timestamptz, s.created_at)) > now() - interval '60 days')
       and not exists (select 1 from storage.objects o where o.name like u.id::text || '/%')
     order by u.created_at limit p_tope
  loop
    v_hay := false;
    for v_r in
      select k.conrelid::regclass as tabla, a.attname as columna from pg_constraint k
        join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
       where k.contype = 'f' and k.connamespace = 'public'::regnamespace and k.conrelid <> 'public.perfiles'::regclass
         and k.confrelid in ('public.perfiles'::regclass, 'auth.users'::regclass)
    loop
      execute format('select exists (select 1 from %s where %I = $1)', v_r.tabla, v_r.columna) into v_hay using v_u;
      exit when v_hay;
    end loop;
    if not v_hay then delete from auth.users where id = v_u; v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;
revoke execute on function public.limpiar_visitas(int) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('limpiar-visitas', '40 9 * * *', 'select public.limpiar_visitas()');
  end if;
end $$;

-- Avisos del revisor de Supabase: ruta fija en dos funciones
alter function public.proteger_valoracion() set search_path = public;
alter function public.prepara_por_defecto(text) set search_path = public;
