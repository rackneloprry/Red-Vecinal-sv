-- Deshace la 046: el número de registro vuelve a la tabla de negocios (y vuelve a poder leerse).
drop trigger if exists zz_telefono_negocio on public.comercios;
drop function if exists public.guardar_telefono_negocio();
select set_config('red.rpc', '1', true);
update public.comercios c set telefono = v.telefono from public.comercios_privado v where v.comercio_id = c.id and c.telefono is null;
select set_config('red.rpc', '', true);
do $$ declare d text; begin
  select pg_get_functiondef('public.censo_duplicados(text, numeric, numeric)'::regprocedure) into d;
  execute replace(d, '(select v.telefono from comercios_privado v where v.comercio_id = c.id)', 'c.telefono');
  select pg_get_functiondef('public.admin_expediente(uuid)'::regprocedure) into d;
  execute replace(d, '(select v.telefono from comercios_privado v where v.comercio_id = comercios.id)', 'telefono');
end $$;
drop table if exists public.comercios_privado;
