-- =============================================================================
-- Migración 022 · Perfil del negocio y reseñas. Re-ejecutable.
--   · comercios: lo_especial (qué lo hace distinto), horario_semana (horas por día, como
--     Google: [{abre,cierra}|null] × 7, empezando en domingo), contacto para pedidos grandes.
--   · resenas: estrellas 1–5 y comentario; una por persona y negocio (se puede cambiar).
--     Solo con cuenta, nunca del dueño ni de sus empleados. Se marca "Compró por la app"
--     cuando la persona tiene un pedido entregado o una cita completada ahí.
--     El dueño responde; no puede borrar reseñas. Cualquiera puede reportar una reseña y
--     el coordinador la oculta si no cumple.
--   · valoracion/num_resenas en comercios: los mantiene la base, nadie los edita a mano.
-- =============================================================================

alter table public.comercios add column if not exists lo_especial text;
alter table public.comercios add column if not exists horario_semana jsonb;
alter table public.comercios add column if not exists telefono_mayoreo text;
alter table public.comercios add column if not exists nota_mayoreo text;
alter table public.comercios add column if not exists valoracion numeric(2,1);
alter table public.comercios add column if not exists num_resenas int not null default 0;
alter table public.comercios drop constraint if exists comercios_lo_especial_check;
alter table public.comercios add constraint comercios_lo_especial_check check (lo_especial is null or char_length(lo_especial) <= 160);
alter table public.comercios drop constraint if exists comercios_nota_mayoreo_check;
alter table public.comercios add constraint comercios_nota_mayoreo_check check (nota_mayoreo is null or char_length(nota_mayoreo) <= 200);
alter table public.comercios drop constraint if exists comercios_telefono_mayoreo_check;
alter table public.comercios add constraint comercios_telefono_mayoreo_check check (telefono_mayoreo is null or char_length(telefono_mayoreo) <= 20);
alter table public.comercios drop constraint if exists comercios_horario_semana_check;
alter table public.comercios add constraint comercios_horario_semana_check check (horario_semana is null or (jsonb_typeof(horario_semana) = 'array' and jsonb_array_length(horario_semana) = 7));

-- valoracion y num_resenas solo los cambia la base (al escribir/ocultar reseñas)
create or replace function public.proteger_valoracion() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('red.resenas', true), '') <> '1' then
    new.valoracion := old.valoracion;
    new.num_resenas := old.num_resenas;
  end if;
  return new;
end $$;
drop trigger if exists comercios_proteger_valoracion on public.comercios;
create trigger comercios_proteger_valoracion before update on public.comercios
for each row execute function public.proteger_valoracion();

create table if not exists public.resenas (
  id           uuid primary key default gen_random_uuid(),
  comercio_id  uuid not null references public.comercios(id) on delete cascade,
  autor_id     uuid not null references public.perfiles(id) on delete cascade,
  estrellas    smallint not null check (estrellas between 1 and 5),
  texto        text check (texto is null or char_length(texto) <= 500),
  verificada   boolean not null default false,
  respuesta    text check (respuesta is null or char_length(respuesta) <= 300),
  respuesta_at timestamptz,
  oculta       boolean not null default false,
  reportes     int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (comercio_id, autor_id)
);
create index if not exists resenas_comercio_idx on public.resenas (comercio_id, created_at desc) where not oculta;
alter table public.resenas enable row level security;
-- Sin acceso directo: se lee y escribe con las funciones de abajo (no se exponen datos del autor)
revoke all on public.resenas from anon, authenticated;

create or replace function public.recalcular_valoracion(p_comercio uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('red.resenas', '1', true);
  update comercios c set
    valoracion = (select round(avg(estrellas)::numeric, 1) from resenas r where r.comercio_id = c.id and not r.oculta),
    num_resenas = (select count(*) from resenas r where r.comercio_id = c.id and not r.oculta)
  where c.id = p_comercio;
  perform set_config('red.resenas', '', true);
end $$;
revoke execute on function public.recalcular_valoracion(uuid) from public, anon, authenticated;

-- Reseñas visibles de un negocio: primer nombre e inicial del autor, nada más
create or replace function public.resenas_de(p_comercio uuid)
returns table (id uuid, autor text, estrellas smallint, texto text, verificada boolean, respuesta text,
               respuesta_at timestamptz, created_at timestamptz, updated_at timestamptz, es_mia boolean)
language sql stable security definer set search_path = public as $$
  select r.id,
         coalesce(nullif(split_part(trim(coalesce(p.nombre, '')), ' ', 1), '') ||
                  coalesce(' ' || nullif(left(split_part(trim(coalesce(p.nombre, '')), ' ', 2), 1), '') || '.', ''), 'Vecino'),
         r.estrellas, r.texto, r.verificada, r.respuesta, r.respuesta_at, r.created_at, r.updated_at, r.autor_id = auth.uid()
    from resenas r join perfiles p on p.id = r.autor_id
   where r.comercio_id = p_comercio and (not r.oculta or r.autor_id = auth.uid())
   order by (r.autor_id = auth.uid()) desc, (r.texto is not null) desc, r.created_at desc
   limit 100
$$;

create or replace function public.escribir_resena(p_comercio uuid, p_estrellas int, p_texto text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_verif boolean;
begin
  if not public.es_cuenta_real() then raise exception 'Para dejar una reseña, entrá con tu cuenta de Google'; end if;
  if p_estrellas is null or p_estrellas not between 1 and 5 then raise exception 'Elegí de 1 a 5 estrellas'; end if;
  if not exists (select 1 from comercios where id = p_comercio and estado_aprobacion = 'activo') then raise exception 'Negocio no encontrado'; end if;
  if public.puede_atender(p_comercio) then raise exception 'No podés reseñar tu propio negocio'; end if;
  if (select count(*) from resenas where autor_id = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'Escribiste muchas reseñas hoy. Probá mañana.'; end if;
  v_verif := exists (select 1 from pedidos where comercio_id = p_comercio and cliente_id = v_uid and estado = 'entregado')
          or exists (select 1 from citas where comercio_id = p_comercio and cliente_id = v_uid and estado = 'completada');
  insert into resenas (comercio_id, autor_id, estrellas, texto, verificada)
  values (p_comercio, v_uid, p_estrellas, nullif(left(trim(coalesce(p_texto, '')), 500), ''), v_verif)
  on conflict (comercio_id, autor_id) do update
    set estrellas = excluded.estrellas, texto = excluded.texto, verificada = excluded.verificada, updated_at = now();
  perform public.recalcular_valoracion(p_comercio);
end $$;

create or replace function public.borrar_mi_resena(p_comercio uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from resenas where comercio_id = p_comercio and autor_id = auth.uid();
  perform public.recalcular_valoracion(p_comercio);
end $$;

-- El dueño responde (una respuesta por reseña, la puede cambiar o quitar)
create or replace function public.responder_resena(p_resena uuid, p_texto text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update resenas r set respuesta = nullif(left(trim(coalesce(p_texto, '')), 300), ''),
         respuesta_at = case when nullif(trim(coalesce(p_texto, '')), '') is null then null else now() end
   where r.id = p_resena and public.es_dueno_comercio(r.comercio_id);
  if not found then raise exception 'Solo el dueño del negocio responde'; end if;
end $$;

-- Reportar una reseña (ofensiva, falsa, con datos personales). Queda para el coordinador.
create or replace function public.reportar_resena(p_resena uuid, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_r public.resenas;
begin
  if auth.uid() is null then raise exception 'Necesitás una sesión'; end if;
  select * into v_r from resenas where id = p_resena;
  if not found then raise exception 'Reseña no encontrada'; end if;
  update resenas set reportes = reportes + 1 where id = p_resena;
  insert into reportes (perfil_id, tipo, mensaje, contexto)
  values (auth.uid(), 'otro', left('Reseña reportada: ' || coalesce(nullif(trim(p_motivo), ''), 'sin motivo'), 1000),
          jsonb_build_object('resena_id', v_r.id, 'comercio_id', v_r.comercio_id, 'estrellas', v_r.estrellas, 'texto', left(coalesce(v_r.texto, ''), 500)));
end $$;

-- El coordinador oculta o vuelve a mostrar una reseña
create or replace function public.admin_ocultar_resena(p_resena uuid, p_oculta boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_c uuid;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  update resenas set oculta = p_oculta where id = p_resena returning comercio_id into v_c;
  if v_c is null then raise exception 'Reseña no encontrada'; end if;
  perform public.recalcular_valoracion(v_c);
end $$;

revoke execute on function public.resenas_de(uuid), public.escribir_resena(uuid, int, text), public.borrar_mi_resena(uuid),
  public.responder_resena(uuid, text), public.reportar_resena(uuid, text), public.admin_ocultar_resena(uuid, boolean) from public;
grant execute on function public.resenas_de(uuid) to anon, authenticated;
grant execute on function public.escribir_resena(uuid, int, text), public.borrar_mi_resena(uuid), public.responder_resena(uuid, text),
  public.reportar_resena(uuid, text), public.admin_ocultar_resena(uuid, boolean) to authenticated;
revoke execute on function public.escribir_resena(uuid, int, text), public.borrar_mi_resena(uuid), public.responder_resena(uuid, text),
  public.reportar_resena(uuid, text), public.admin_ocultar_resena(uuid, boolean) from anon;
