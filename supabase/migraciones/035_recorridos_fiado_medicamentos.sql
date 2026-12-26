-- =============================================================================
-- Migración 035 · Re-ejecutable.
--   · admin_recorridos: rubros que compra cada usuario con consentimiento, con un código que cambia
--     cada mes. Uso interno, con finalidad declarada y registro de cada consulta. Es un dato
--     personal seudonimizado: no se exporta ni se comparte.
--   · admin_fiado_totales: comportamiento de pago en conjunto; desde 5 personas y nunca por persona.
--   · Medicamentos: no se pueden publicar (Ley de Medicamentos, art. 79 r).
-- =============================================================================
create table if not exists public.recorridos_clave (mes date primary key, sal text not null);
create table if not exists public.recorridos_accesos (
  id bigint generated always as identity primary key, quien uuid references public.perfiles(id) on delete set null,
  finalidad text not null, created_at timestamptz not null default now());
alter table public.recorridos_clave enable row level security;
alter table public.recorridos_accesos enable row level security;
revoke all on public.recorridos_clave, public.recorridos_accesos from anon, authenticated;

create or replace function public.admin_recorridos(p_dias int default 90, p_finalidad text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d1 timestamptz; d2 timestamptz; v_mes date := date_trunc('month', now() at time zone 'America/El_Salvador')::date; v_sal text;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if coalesce(p_finalidad, '') not in ('mejora','recomendacion','fraude') then raise exception 'Elegí para qué vas a usar los recorridos'; end if;
  insert into recorridos_accesos(quien, finalidad) values (auth.uid(), p_finalidad);
  delete from recorridos_clave where mes < v_mes;
  insert into recorridos_clave values (v_mes, gen_random_uuid()::text) on conflict do nothing;
  select sal into v_sal from recorridos_clave where mes = v_mes;
  select l.d1, l.d2 into d1, d2 from inteligencia_limites(p_dias) l;
  return jsonb_build_object('recorridos', (
    with c as (  -- compras posteriores al consentimiento
      select p.cliente_id, p.created_at, p.colonia_id, coalesce(s.nombre, k.nombre, 'Otro') rubro
        from pedidos p join comercios n on n.id = p.comercio_id left join subcategorias s on s.slug = n.subcategoria left join categorias k on k.slug = n.categoria
       where p.created_at >= d1 and p.created_at < d2 and p.estado <> 'cancelado' and not p.es_demo and not n.es_demo
         and p.created_at >= (select min(a.created_at) from autorizaciones a where a.perfil_id = p.cliente_id and a.tipo = 'datos' and a.retirada_at is null)),
    r as (select cliente_id, rubro, count(*) veces, min(created_at) primera from c group by 1, 2),
    u as (select cliente_id, jsonb_agg(jsonb_build_object('rubro', rubro, 'veces', veces) order by primera) pasos, sum(veces) compras from r group by 1)
    select coalesce(jsonb_agg(jsonb_build_object('codigo', upper(substr(md5(u.cliente_id::text || v_sal), 1, 5)), 'compras', u.compras, 'pasos', u.pasos,
      'zona', (select z.nombre from c join colonias z on z.id = c.colonia_id where c.cliente_id = u.cliente_id group by z.nombre order by count(*) desc limit 1),
      'vende', (select coalesce(jsonb_agg(distinct coalesce(s.nombre, n.subcategoria)), '[]') from comercios n left join subcategorias s on s.slug = n.subcategoria where n.owner_id = u.cliente_id and n.estado_aprobacion = 'activo' and not n.es_demo))
      order by u.compras desc), '[]') from u));
end $$;

create or replace function public.admin_fiado_totales(p_demo boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb; n int;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  select count(distinct cliente_id) into n from cuentas_fiado f where (p_demo or not f.es_demo) and exists (select 1 from movimientos_fiado m where m.cuenta_fiado_id = f.id);
  if n < 5 then return jsonb_build_object('suficiente', false, 'minimo', 5); end if;
  with f as (
    select c.*, m.cargos, m.abonos, m.primer_cargo, m.primer_abono, m.ultimo_abono,
           case c.frecuencia_pago when 'semanal' then 7 when 'quincenal' then 15 when 'mensual' then 31 end plazo
      from cuentas_fiado c join lateral (
        select coalesce(sum(monto) filter (where tipo like 'cargo%'), 0) - coalesce(sum(monto) filter (where tipo = 'anulacion'), 0) cargos, coalesce(sum(monto) filter (where tipo = 'abono'), 0) abonos,
               min(created_at) filter (where tipo like 'cargo%') primer_cargo, min(created_at) filter (where tipo = 'abono') primer_abono, max(created_at) filter (where tipo = 'abono') ultimo_abono
          from movimientos_fiado where cuenta_fiado_id = c.id having count(*) > 0) m on true
     where p_demo or not c.es_demo),
  g as (select *, plazo is not null con_plazo, saldo_actual = 0 or coalesce(ultimo_abono, primer_cargo) >= now() - make_interval(days => plazo) al_dia from f)
  select jsonb_build_object('suficiente', true, 'minimo', 5, 'personas', n,
    -- Al día: sin saldo, o con un abono dentro del plazo acordado
    'al_dia', case when count(distinct cliente_id) filter (where con_plazo) >= 5 then round((count(*) filter (where con_plazo and al_dia))::numeric / count(*) filter (where con_plazo), 2) end,
    'pagado', round(sum(abonos) / nullif(sum(cargos), 0), 2), 'saldo_total', sum(saldo_actual),
    'saldo_tipico', round((percentile_cont(0.5) within group (order by saldo_actual::float8))::numeric, 2),
    'dias_primer_abono', case when count(distinct cliente_id) filter (where primer_abono is not null) >= 5 then round((percentile_cont(0.5) within group (order by (extract(epoch from primer_abono - primer_cargo) / 86400)::float8) filter (where primer_abono is not null))::numeric) end,
    'zonas', inteligencia_proteger((select jsonb_agg(to_jsonb(x) order by x.clientes desc, x.nombre) from (
      select coalesce(max(z.nombre), 'Sin zona') nombre, count(distinct g2.cliente_id) clientes, round(sum(g2.abonos) / nullif(sum(g2.cargos), 0), 2) pagado
        from g g2 left join colonias z on z.id = g2.colonia_id group by g2.colonia_id) x))) into v from g;
  return v;
end $$;

create or replace function public.medicamento_no_permitido() returns trigger
language plpgsql set search_path = public as $$
begin
  if translate(lower(coalesce(new.nombre, '') || ' ' || coalesce(new.descripcion, '')), 'áéíóúü', 'aeiouu')
     ~ '\m(medicament|antibiotic|acetaminofen|paracetamol|ibuprofen|aspirina|diclofenac|naproxen|amoxicilin|ampicilin|azitromicin|ciprofloxacin|cefalexin|trimetoprim|penicilin|loratadin|cetirizin|clorfeniramin|omeprazol|ranitidin|metformin|losartan|enalapril|dexametason|prednison|betametason|tramadol|clonazepam|diazepam|alprazolam|sildenafil|misoprostol|levonorgestrel|salbutamol|metronidazol|albendazol|ivermectin|panadol|virogrip|tabcin|dolofin|alka.?seltzer)'
  then raise exception 'No se permite ofrecer medicamentos en la aplicación.'; end if;
  return new;
end $$;
drop trigger if exists medicamento_no_permitido on public.productos_servicios;
create trigger medicamento_no_permitido before insert or update of nombre, descripcion on public.productos_servicios for each row execute function public.medicamento_no_permitido();

revoke execute on function public.medicamento_no_permitido() from public, anon, authenticated;
revoke execute on function public.admin_recorridos(int, text), public.admin_fiado_totales(boolean) from public, anon;
grant execute on function public.admin_recorridos(int, text), public.admin_fiado_totales(boolean) to authenticated;
