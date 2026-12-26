-- =============================================================================
-- Migración 033 · Autorizaciones y conservación de la identidad. Re-ejecutable.
--   · autorizaciones: quién aceptó, qué versión del texto y cuándo ('datos' e 'identidad').
--   · Sin autorización de 'identidad' no se recibe un DUI.
--   · identidad_archivo: al decidir una verificación autorizada se conserva el nombre, el número
--     de DUI (cifrado en Supabase Vault) y las rutas de las fotos.
--   · Plazos: imágenes 90 días; nombre y DUI hasta 12 meses después de cerrar la cuenta; con un
--     reclamo abierto, hasta resolverlo. Los aplica la función "limpiar-identidad", cada día.
--   · Abrir un DUI o un expediente queda registrado en identidad_accesos.
-- =============================================================================

create table if not exists public.autorizaciones (
  id          uuid primary key default gen_random_uuid(),
  perfil_id   uuid not null references public.perfiles(id) on delete cascade,
  tipo        text not null check (tipo in ('datos','identidad')),
  version     text not null check (char_length(version) between 1 and 20),
  created_at  timestamptz not null default now(),
  retirada_at timestamptz
);
create unique index if not exists autorizaciones_vigente_idx on public.autorizaciones (perfil_id, tipo, version) where retirada_at is null;
alter table public.autorizaciones enable row level security;
drop policy if exists autorizaciones_leer on public.autorizaciones;
create policy autorizaciones_leer on public.autorizaciones for select to authenticated using (perfil_id = (select auth.uid()) or public.es_admin());
revoke insert, update, delete, truncate on public.autorizaciones from anon, authenticated;

create table if not exists public.identidad_archivo (
  id                   uuid primary key default gen_random_uuid(),
  verificacion_id      uuid unique,
  perfil_id            uuid references public.perfiles(id) on delete set null,
  nombre_completo      text not null,
  dui_secreto          uuid,            -- id del secreto en Vault; el número nunca queda en texto aquí
  dui_mascara          text not null,
  dui_hash             text not null,
  resultado            text not null,
  fotos                text[] not null default '{}',
  autorizacion_version text not null,
  autorizada_at        timestamptz not null,
  comercios            uuid[] not null default '{}',
  cerrada_at           timestamptz,
  reclamo_at           timestamptz,
  reclamo_nota         text check (char_length(reclamo_nota) <= 300),
  created_at           timestamptz not null default now()
);
create index if not exists identidad_archivo_perfil_idx on public.identidad_archivo (perfil_id);
create table if not exists public.identidad_accesos (
  id         bigint generated always as identity primary key,
  archivo_id uuid not null references public.identidad_archivo(id) on delete cascade,
  quien      uuid references public.perfiles(id) on delete set null,
  accion     text not null,
  created_at timestamptz not null default now()
);
create index if not exists identidad_accesos_idx on public.identidad_accesos (archivo_id);
alter table public.identidad_archivo enable row level security;
alter table public.identidad_accesos enable row level security;
revoke all on public.identidad_archivo, public.identidad_accesos from anon, authenticated;

create or replace function public.tiene_autorizacion(p_perfil uuid, p_tipo text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from autorizaciones where perfil_id = p_perfil and tipo = p_tipo and retirada_at is null)
$$;

create or replace function public.fotos_dui_de(p_perfil uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(name order by name), '{}') from storage.objects where bucket_id = 'identidad' and name like p_perfil::text || '/dui/%'
$$;

create or replace function public.autorizar(p_tipo text, p_version text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v verificaciones_identidad;
begin
  if v_uid is null then raise exception 'Sesión no válida'; end if;
  insert into autorizaciones(perfil_id, tipo, version) values (v_uid, p_tipo, p_version) on conflict do nothing;
  -- Quien ya estaba verificado y ahora autoriza: se conserva lo que todavía exista
  if p_tipo = 'identidad' and not exists (select 1 from identidad_archivo where perfil_id = v_uid) then
    select * into v from verificaciones_identidad where perfil_id = v_uid and estado = 'aprobada' order by created_at desc limit 1;
    if found then
      insert into identidad_archivo(verificacion_id, perfil_id, nombre_completo, dui_mascara, dui_hash, resultado, fotos, autorizacion_version, autorizada_at)
      values (v.id, v_uid, v.nombre_completo, v.dui_mascara, v.dui_hash, v.estado, fotos_dui_de(v_uid), p_version, now());
    end if;
  end if;
end $$;

create or replace function public.retirar_autorizacion() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sesión no válida'; end if;
  update autorizaciones set retirada_at = now() where perfil_id = auth.uid() and retirada_at is null;
  update perfiles set telefono = null, pasaje = null, casa = null, referencia = null, lat = null, lng = null where id = auth.uid();
end $$;

create or replace function public.identidad_exige_autorizacion() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not tiene_autorizacion(new.perfil_id, 'identidad') then
    raise exception 'Falta la autorización para verificar la identidad. Cierre la aplicación, ábrala de nuevo e intente otra vez.';
  end if;
  return new;
end $$;
drop trigger if exists identidad_exige_autorizacion on public.verificaciones_identidad;
create trigger identidad_exige_autorizacion before insert on public.verificaciones_identidad for each row execute function public.identidad_exige_autorizacion();

-- Al decidir (verificación o reclamo de negocio censado) se archiva antes de borrar el número
create or replace function public.identidad_archivar() returns trigger
language plpgsql security definer set search_path = public as $$
declare a autorizaciones; s uuid;
begin
  if old.estado <> 'pendiente' or new.estado = 'pendiente' then return new; end if;
  select * into a from autorizaciones where perfil_id = old.perfil_id and tipo = 'identidad' and retirada_at is null order by created_at desc limit 1;
  if not found then return new; end if;
  if old.dui is not null then s := vault.create_secret(old.dui, 'dui-' || old.id::text); end if;
  insert into identidad_archivo(verificacion_id, perfil_id, nombre_completo, dui_secreto, dui_mascara, dui_hash, resultado, fotos, autorizacion_version, autorizada_at)
  values (old.id, old.perfil_id, old.nombre_completo, s, old.dui_mascara, old.dui_hash, new.estado,
          array_remove(array[old.foto_frente, old.foto_reverso, old.selfie], null), a.version, a.created_at);
  return new;
end $$;
drop trigger if exists identidad_archivar on public.verificaciones_identidad;
create trigger identidad_archivar before update on public.verificaciones_identidad for each row execute function public.identidad_archivar();

-- Devuelve fotos a borrar solo si no hay autorización para conservarlas
create or replace function public.admin_verificacion(p_id uuid, p_aprobar boolean, p_motivo text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.verificaciones_identidad;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into v from verificaciones_identidad where id = p_id for update;
  if not found then raise exception 'Verificación no encontrada'; end if;
  if v.motivo = 'reclamo' then raise exception 'Los reclamos de negocios se deciden en la pestaña Censo'; end if;
  if v.estado <> 'pendiente' then raise exception 'Esta verificación ya fue decidida'; end if;
  update verificaciones_identidad
     set estado = case when p_aprobar then 'aprobada' else 'rechazada' end,
         motivo_rechazo = case when p_aprobar then null else nullif(left(trim(p_motivo), 200), '') end,
         dui = null, foto_frente = null, foto_reverso = null, selfie = null,
         revisado_por = auth.uid(), revisado_at = now()
   where id = p_id;
  return jsonb_build_object('fotos', case when exists (select 1 from identidad_archivo where verificacion_id = p_id) then '[]'::jsonb
                                          else jsonb_build_array(v.foto_frente, v.foto_reverso, v.selfie) end);
end $$;

create or replace function public.admin_identidades() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nombre', a.nombre_completo, 'mascara', a.dui_mascara, 'resultado', a.resultado, 'creada', a.created_at,
      'cerrada', a.cerrada_at, 'reclamo', a.reclamo_at, 'nota', a.reclamo_nota, 'fotos', cardinality(a.fotos), 'numero', a.dui_secreto is not null,
      'negocios', (select coalesce(jsonb_agg(c.nombre), '[]') from comercios c where c.owner_id = a.perfil_id or c.id = any (a.comercios)))
    order by (a.reclamo_at is not null) desc, a.created_at desc), '[]') from identidad_archivo a);
end $$;

create or replace function public.admin_identidad_abrir(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a identidad_archivo;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into a from identidad_archivo where id = p_id;
  if not found then raise exception 'Registro no encontrado'; end if;
  insert into identidad_accesos(archivo_id, quien, accion) values (p_id, auth.uid(), 'abrió la identidad');
  return jsonb_build_object('dui', (select decrypted_secret from vault.decrypted_secrets where id = a.dui_secreto), 'fotos', to_jsonb(a.fotos));
end $$;

create or replace function public.admin_identidad_reclamo(p_id uuid, p_abierto boolean, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_abierto and char_length(trim(coalesce(p_nota, ''))) < 5 then raise exception 'Escribí de qué trata el reclamo o la denuncia'; end if;
  update identidad_archivo set reclamo_at = case when p_abierto then coalesce(reclamo_at, now()) end, reclamo_nota = case when p_abierto then left(trim(p_nota), 300) else reclamo_nota end where id = p_id;
  if not found then raise exception 'Registro no encontrado'; end if;
  insert into identidad_accesos(archivo_id, quien, accion) values (p_id, auth.uid(), case when p_abierto then 'abrió reclamo' else 'cerró reclamo' end);
end $$;

-- Expediente para la autoridad: solo con un reclamo abierto. Sin datos de contacto de otras personas.
create or replace function public.admin_expediente(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a identidad_archivo; v_neg uuid[]; v_ped uuid[];
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select * into a from identidad_archivo where id = p_id;
  if not found then raise exception 'Registro no encontrado'; end if;
  if a.reclamo_at is null then raise exception 'Primero abrí un reclamo sobre este registro'; end if;
  insert into identidad_accesos(archivo_id, quien, accion) values (p_id, auth.uid(), 'descargó el expediente');
  select coalesce(array_agg(id), '{}') into v_neg from comercios where owner_id = a.perfil_id or id = any (a.comercios);
  select coalesce(array_agg(id), '{}') into v_ped from pedidos where comercio_id = any (v_neg) or cliente_id = a.perfil_id or repartidor_id = a.perfil_id;
  return jsonb_build_object('generado', now(), 'motivo', a.reclamo_nota, 'reclamo_abierto', a.reclamo_at,
    'persona', jsonb_build_object('nombre', a.nombre_completo, 'dui', coalesce((select decrypted_secret from vault.decrypted_secrets where id = a.dui_secreto), a.dui_mascara),
      'verificacion', a.resultado, 'verificada', a.created_at, 'autorizacion_version', a.autorizacion_version, 'autorizada', a.autorizada_at, 'cuenta_cerrada', a.cerrada_at,
      'correo', (select email from auth.users where id = a.perfil_id), 'telefono', (select telefono from perfiles where id = a.perfil_id)),
    'negocios', (select coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'telefono', telefono, 'registrado', created_at, 'estado', estado_aprobacion)), '[]') from comercios where id = any (v_neg)),
    'pedidos', (select coalesce(jsonb_agg(jsonb_build_object('codigo', codigo_retiro, 'fecha', created_at, 'estado', estado, 'total', total, 'pago', metodo_pago, 'cancelado_por', cancelado_por, 'motivo', motivo_cancelacion) order by created_at), '[]') from pedidos where id = any (v_ped)),
    'mensajes', (select coalesce(jsonb_agg(jsonb_build_object('pedido', p.codigo_retiro, 'fecha', m.created_at, 'rol', m.rol, 'texto', coalesce(m.texto, '[nota de voz]')) order by m.created_at), '[]') from mensajes_pedido m join pedidos p on p.id = m.pedido_id where m.pedido_id = any (v_ped)));
end $$;

-- Al eliminar la cuenta: la identidad autorizada pasa a su plazo de 12 meses; lo demás se borra
create or replace function public.eliminar_datos_de(p_uid uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare v_no text; v_fotos text[];
begin
  if p_uid is null then raise exception 'Sin usuario'; end if;
  v_no := public.pendientes_para_eliminar(p_uid);
  if v_no is not null then raise exception '%', v_no; end if;

  update identidad_archivo set cerrada_at = now(), comercios = (select coalesce(array_agg(id), '{}') from comercios where owner_id = p_uid) where perfil_id = p_uid;
  -- Todo lo privado de la persona (capturas y fotos), menos las imágenes que siguen en plazo
  select coalesce(array_agg(name), '{}') into v_fotos from storage.objects o
   where bucket_id = 'identidad' and name like p_uid::text || '/%'
     and not exists (select 1 from identidad_archivo a where a.perfil_id = p_uid and o.name = any (a.fotos));

  delete from pedido_contactos where pedido_id in (select id from pedidos where cliente_id = p_uid);
  update pedidos set cliente_nombre = 'Cuenta eliminada', pasaje = '—', casa = '—', referencia = null,
         lat = null, lng = null, nota = null, cliente_telefono = null
   where cliente_id = p_uid;
  update citas set cliente_nombre = 'Cuenta eliminada', cliente_telefono = null where cliente_id = p_uid;
  update pedidos set repartidor_nombre = 'Repartidor' where repartidor_id = p_uid;

  perform set_config('red.rpc', '1', true);
  delete from comercios c where c.owner_id = p_uid
     and not exists (select 1 from pedidos p where p.comercio_id = c.id)
     and not exists (select 1 from citas t where t.comercio_id = c.id);
  update comercios set owner_id = null, estado_aprobacion = 'pausado', telefono = null, telefono_contacto = null
   where owner_id = p_uid;
  return v_fotos;
end $$;

-- ── Vencimientos: los usa la función "limpiar-identidad" ──
create or replace function public.identidad_por_borrar() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(name), '{}') from storage.objects o
   where bucket_id = 'identidad' and name like '%/dui/%' and created_at < now() - interval '90 days'
     and not exists (select 1 from identidad_archivo a where a.reclamo_at is not null and o.name = any (a.fotos))
     and not exists (select 1 from verificaciones_identidad v where v.estado = 'pendiente' and o.name in (v.foto_frente, v.foto_reverso, v.selfie))
$$;

create or replace function public.identidad_vencer() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  -- Rutas cuyo archivo ya no existe
  update identidad_archivo a set fotos = (select coalesce(array_agg(f), '{}') from unnest(a.fotos) f where exists (select 1 from storage.objects o where o.bucket_id = 'identidad' and o.name = f))
   where cardinality(fotos) > 0;
  with v as (delete from identidad_archivo where reclamo_at is null and cerrada_at < now() - interval '12 months' and cardinality(fotos) = 0 returning dui_secreto),
       s as (delete from vault.secrets where id in (select dui_secreto from v where dui_secreto is not null))
  select count(*) into n from v;
  return n;
end $$;

revoke execute on function public.tiene_autorizacion(uuid, text), public.fotos_dui_de(uuid), public.identidad_exige_autorizacion(), public.identidad_archivar(),
  public.eliminar_datos_de(uuid), public.identidad_por_borrar(), public.identidad_vencer() from public, anon, authenticated;
revoke execute on function public.autorizar(text, text), public.retirar_autorizacion(), public.admin_verificacion(uuid, boolean, text), public.admin_identidades(),
  public.admin_identidad_abrir(uuid), public.admin_identidad_reclamo(uuid, boolean, text), public.admin_expediente(uuid) from public, anon;
grant execute on function public.autorizar(text, text), public.retirar_autorizacion(), public.admin_verificacion(uuid, boolean, text), public.admin_identidades(),
  public.admin_identidad_abrir(uuid), public.admin_identidad_reclamo(uuid, boolean, text), public.admin_expediente(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.eliminar_datos_de(uuid), public.identidad_por_borrar(), public.identidad_vencer() to service_role;
  end if;
end $$;
