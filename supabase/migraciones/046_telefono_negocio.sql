-- =============================================================================
-- Migración 046 · El teléfono de registro del negocio es privado. Re-ejecutable.
--   · Al registrarse se le dijo al dueño que ese número lo ve solo el equipo de la Red: ahora es cierto.
--   · comercios.telefono pasa solo a comercios_privado, también si lo manda una versión vieja de la app.
--   · Lo público es comercios.telefono_contacto: el dueño decide si lo pone y lo quita cuando quiera.
-- =============================================================================
create table if not exists public.comercios_privado (
  comercio_id uuid primary key references public.comercios(id) on delete cascade deferrable initially deferred,
  telefono    text
);
alter table public.comercios_privado enable row level security;
revoke all on public.comercios_privado from anon, authenticated;
grant select on public.comercios_privado to authenticated;
drop policy if exists comercios_privado_leer on public.comercios_privado;
create policy comercios_privado_leer on public.comercios_privado for select to authenticated using (
  exists (select 1 from public.comercios c where c.id = comercio_id and c.owner_id = (select auth.uid()))
  or public.es_admin()
  or exists (select 1 from public.censo_registros r where r.comercio_id = comercios_privado.comercio_id and r.censado_por = (select auth.uid())));

create or replace function public.guardar_telefono_negocio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if nullif(trim(coalesce(new.telefono, '')), '') is not null then
    insert into comercios_privado(comercio_id, telefono) values (new.id, left(trim(new.telefono), 30))
    on conflict (comercio_id) do update set telefono = excluded.telefono;
  end if;
  new.telefono := null;
  -- El dueño eliminó su cuenta: su número se borra
  if tg_op = 'UPDATE' and old.owner_id is not null and new.owner_id is null then delete from comercios_privado where comercio_id = new.id; end if;
  return new;
end $$;
revoke execute on function public.guardar_telefono_negocio() from public, anon, authenticated;
drop trigger if exists zz_telefono_negocio on public.comercios;
create trigger zz_telefono_negocio before insert or update on public.comercios for each row execute function public.guardar_telefono_negocio();

-- Lo que ya había: a lo privado. Los negocios de ejemplo siguen mostrando su número inventado.
select set_config('red.rpc', '1', true);
update public.comercios set telefono_contacto = telefono where es_demo and telefono is not null and nullif(telefono_contacto, '') is null;
update public.comercios set telefono = telefono where telefono is not null;
select set_config('red.rpc', '', true);

-- Funciones del equipo que usaban el número
do $$
declare d text; n text;
begin
  select pg_get_functiondef('public.censo_duplicados(text, numeric, numeric)'::regprocedure) into d;
  n := replace(d, 'coalesce(c.telefono, '''')', 'coalesce((select v.telefono from comercios_privado v where v.comercio_id = c.id), '''')');
  if n <> d then execute n; elsif d not like '%comercios_privado%' then raise exception 'censo_duplicados cambió: revisar la 046'; end if;
  select pg_get_functiondef('public.admin_expediente(uuid)'::regprocedure) into d;
  n := replace(d, '''nombre'', nombre, ''telefono'', telefono, ''registrado''', '''nombre'', nombre, ''telefono'', (select v.telefono from comercios_privado v where v.comercio_id = comercios.id), ''registrado''');
  if n <> d then execute n; elsif d not like '%comercios_privado%' then raise exception 'admin_expediente cambió: revisar la 046'; end if;
end $$;
