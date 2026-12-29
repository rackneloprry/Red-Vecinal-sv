-- Deshace la 053: los datos bancarios vuelven a comercios (los ve cualquiera), sin topes ni limpieza.
create or replace function public.guardar_telefono_negocio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if nullif(trim(coalesce(new.telefono, '')), '') is not null then
    insert into comercios_privado(comercio_id, telefono) values (new.id, left(trim(new.telefono), 30))
    on conflict (comercio_id) do update set telefono = excluded.telefono;
  end if;
  new.telefono := null;
  if tg_op = 'UPDATE' and old.owner_id is not null and new.owner_id is null then delete from comercios_privado where comercio_id = new.id; end if;
  return new;
end $$;
select set_config('red.rpc', '1', true);
update public.comercios c set datos_transferencia = v.datos_transferencia from public.comercios_privado v where v.comercio_id = c.id and v.datos_transferencia is not null;
select set_config('red.rpc', '', true);
drop function if exists public.datos_transferencia_de(uuid);
alter table public.comercios_privado drop column if exists datos_transferencia;
grant select on public.comercios_privado to authenticated;
drop trigger if exists aa_tope_pedidos on public.pedidos;
drop trigger if exists aa_tope_citas on public.citas;
drop function if exists public.limitar_por_persona();
drop policy if exists "imagenes_red_leer" on storage.objects;
create policy "imagenes_red_leer" on storage.objects for select using (bucket_id = 'imagenes-red');
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job where jobname = 'limpiar-visitas';
  end if;
end $$;
drop function if exists public.limpiar_visitas(int);
