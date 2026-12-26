-- =============================================================================
-- Migración 032 · Desde dónde entra la gente (solo totales por día). Re-ejecutable.
--   · registrar_visita: la app la llama al abrir. Cuenta una visita por cuenta y día, y suma a
--     totales separados (país, ciudad, aparato, procedencia). No guarda IP ni combina los totales.
--   · visitas_marca: evita contar dos veces a alguien el mismo día. Es un código del día que se
--     borra con la primera visita del día siguiente; no sirve para seguir a nadie entre días.
--   · admin_accesos: lo ve el coordinador. País y ciudad con menos de 5 visitantes van a "Otras".
--   · Los robots se cuentan aparte. Las visitas del coordinador no cuentan.
-- =============================================================================

create table if not exists public.visitas_diarias (
  dia       date not null,
  dimension text not null check (dimension in ('tipo','aparato','origen','pais','pais_nueva','ciudad','ciudad_nueva')),
  valor     text not null check (char_length(valor) between 1 and 80),
  n         int  not null default 0,
  primary key (dia, dimension, valor)
);
create table if not exists public.visitas_marca (dia date not null, marca text not null, primary key (dia, marca));
alter table public.visitas_diarias enable row level security;
alter table public.visitas_marca enable row level security;
revoke all on public.visitas_diarias, public.visitas_marca from anon, authenticated;

create or replace function public.es_robot(p_navegador text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p_navegador, '') = '' or p_navegador ~* 'bot\M|crawl|spider|headless|python|curl|wget|node-fetch|axios|lighthouse|support\.google\.com/webmasters'
$$;

create or replace function public.registrar_visita(p_pais text default null, p_ciudad text default null, p_origen text default 'directo', p_automatico boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_hoy date := (now() at time zone 'America/El_Salvador')::date; v_ua text; v_nueva boolean; v_pais text; v_ciudad text; v_marca text;
begin
  if v_uid is null then return; end if;
  if exists (select 1 from perfiles where id = v_uid and rol = 'admin') then return; end if;
  select (created_at at time zone 'America/El_Salvador')::date = v_hoy into v_nueva from auth.users where id = v_uid;
  if v_nueva is null then return; end if;

  delete from visitas_marca where dia < v_hoy;
  v_marca := md5(v_uid::text || v_hoy::text);
  insert into visitas_marca(dia, marca) values (v_hoy, v_marca) on conflict do nothing;
  if not found then return; end if;

  v_ua := coalesce(nullif(current_setting('request.headers', true), '')::json->>'user-agent', '');
  if p_automatico or es_robot(v_ua) then
    insert into visitas_diarias values (v_hoy, 'tipo', 'robot', 1) on conflict (dia, dimension, valor) do update set n = visitas_diarias.n + 1;
    return;
  end if;
  v_pais := case when p_pais ~ '^[A-Z]{2}$' then p_pais else 'Sin dato' end;
  v_ciudad := case when v_pais <> 'Sin dato' and trim(p_ciudad) ~ '^[[:alpha:]][[:alpha:] .''’-]{1,59}$' then trim(p_ciudad) || ', ' || v_pais else 'Sin dato' end;

  insert into visitas_diarias(dia, dimension, valor, n)
  select v_hoy, d, x, 1 from (values
    ('tipo', case when v_nueva then 'nueva' else 'recurrente' end),
    ('aparato', case when v_ua ~* 'iphone|ipad' then 'iPhone o iPad' when v_ua ~* 'android' then 'Android' else 'Computadora' end),
    ('origen', case when p_origen in ('whatsapp','facebook','instagram','tiktok','google','otro_sitio','invitacion','app_instalada','directo') then p_origen else 'directo' end),
    ('pais', v_pais), ('ciudad', v_ciudad),
    (case when v_nueva then 'pais_nueva' end, v_pais), (case when v_nueva then 'ciudad_nueva' end, v_ciudad)) t(d, x)
   where d is not null
   order by d, x
  on conflict (dia, dimension, valor) do update set n = visitas_diarias.n + 1;
end $$;

-- Un lugar se nombra solo si seguro hubo 5 visitantes distintos: 5 nuevos en el período o 5 en un mismo día
create or replace function public.accesos_lugares(p_dimension text, p_desde date, p_hasta date, p_min int default 5) returns jsonb
language sql stable security definer set search_path = public as $$
  with v as (select valor, sum(n) visitas, max(n) pico from visitas_diarias where dimension = p_dimension and dia between p_desde and p_hasta group by 1),
  w as (select valor, sum(n) nuevas from visitas_diarias where dimension = p_dimension || '_nueva' and dia between p_desde and p_hasta group by 1),
  g as (select case when v.valor = 'Sin dato' then 'Sin dato' when greatest(pico, coalesce(nuevas, 0)) >= p_min then v.valor else 'Otras' end nombre, visitas from v left join w using (valor)),
  s as (select nombre, sum(visitas) visitas from g group by 1)
  select coalesce(jsonb_agg(to_jsonb(s) order by (nombre in ('Otras','Sin dato')), visitas desc, nombre), '[]') from s
$$;

create or replace function public.admin_accesos(p_dias int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d1 timestamptz; d2 timestamptz; a date; b date;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select l.d1, l.d2 into d1, d2 from inteligencia_limites(p_dias) l;
  a := (d1 at time zone 'America/El_Salvador')::date; b := (d2 at time zone 'America/El_Salvador')::date;
  return (
    with u as (
      select x.id, (select s.user_agent from auth.sessions s where s.user_id = x.id order by s.created_at limit 1) ua
        from auth.users x join perfiles p on p.id = x.id where x.created_at >= d1 and x.created_at < d2 and p.rol <> 'admin'
    ), c as (select id, ua, (ua is not null and es_robot(ua)) robot, coalesce(ua ~* 'iphone|ipad|android', false) tel from u)
    select jsonb_build_object(
      'llegada', jsonb_build_object('nuevos', count(*) filter (where not robot), 'telefonos', count(*) filter (where not robot and tel), 'robots', count(*) filter (where robot),
        'pidieron', count(*) filter (where not robot and exists (select 1 from inteligencia_base(d1, d2, false) i where i.cliente_id = c.id))),
      'cuenta_desde', (select min(dia) from visitas_diarias),
      'tipo', (select coalesce(jsonb_object_agg(valor, n), '{}') from (select valor, sum(n) n from visitas_diarias where dimension = 'tipo' and dia between a and b group by 1) x),
      'aparato', (select coalesce(jsonb_agg(to_jsonb(x) order by visitas desc, nombre), '[]') from (select valor nombre, sum(n) visitas from visitas_diarias where dimension = 'aparato' and dia between a and b group by 1) x),
      'origen', (select coalesce(jsonb_agg(to_jsonb(x) order by visitas desc, nombre), '[]') from (select valor nombre, sum(n) visitas from visitas_diarias where dimension = 'origen' and dia between a and b group by 1) x),
      'paises', accesos_lugares('pais', a, b), 'ciudades', accesos_lugares('ciudad', a, b),
      'serie', (select coalesce(jsonb_agg(to_jsonb(x) order by dia), '[]') from (
        select dia, coalesce(sum(n) filter (where valor = 'nueva'), 0) nuevas, coalesce(sum(n) filter (where valor = 'recurrente'), 0) recurrentes
          from visitas_diarias where dimension = 'tipo' and dia between a and b group by 1) x))
    from c);
end $$;

-- El corte lleva los accesos sin robots en lugar del conteo anterior
create or replace function public.admin_guardar_corte(p_dias int default 30) returns public.cortes_estadisticos
language plpgsql security definer set search_path = public as $$
declare v jsonb; t text; r public.cortes_estadisticos;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  v := (public.admin_panorama(p_dias, false) - 'senales' - 'embudo') || jsonb_build_object('accesos', public.admin_accesos(p_dias));
  t := v::text;
  insert into cortes_estadisticos(desde, hasta, contenido, huella)
  values ((v->>'desde')::timestamptz, (v->>'hasta')::timestamptz, t, encode(sha256(convert_to(t, 'UTF8')), 'hex')) returning * into r;
  return r;
end $$;

revoke execute on function public.es_robot(text), public.accesos_lugares(text, date, date, int) from public, anon, authenticated;
revoke execute on function public.registrar_visita(text, text, text, boolean), public.admin_accesos(int), public.admin_guardar_corte(int) from public, anon;
grant execute on function public.registrar_visita(text, text, text, boolean), public.admin_accesos(int), public.admin_guardar_corte(int) to authenticated;
