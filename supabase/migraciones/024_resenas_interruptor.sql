-- =============================================================================
-- Migración 024 · Interruptor general de reseñas. Re-ejecutable.
--   · config_red.resenas_activas (empieza apagado): con false nadie ve estrellas ni
--     reseñas y nadie puede escribir una. El coordinador lo enciende desde Admin → Reseñas.
--     Las reseñas que ya existan se conservan.
-- =============================================================================

insert into public.config_red (clave, valor) values ('resenas_activas', 'false')
on conflict (clave) do nothing;

create or replace function public.admin_config(p_clave text, p_valor jsonb) returns public.config_red
language plpgsql security definer set search_path = public as $$
declare v public.config_red;
begin
  if not public.es_admin() then raise exception 'Solo coordinadores'; end if;
  if p_clave not in ('anunciantes_activos', 'soporte_whatsapp', 'resenas_publicas', 'resenas_para_comercios', 'resenas_activas') then raise exception 'Ajuste desconocido'; end if;
  if p_clave = 'soporte_whatsapp' and not (p_valor = 'null'::jsonb or (jsonb_typeof(p_valor) = 'string' and p_valor #>> '{}' ~ '^[0-9]{8,15}$')) then
    raise exception 'Escribí el número con código de país, solo números (ej. 50370000000)';
  end if;
  if p_clave in ('resenas_publicas', 'resenas_para_comercios', 'resenas_activas') and jsonb_typeof(p_valor) <> 'boolean' then raise exception 'Valor no válido'; end if;
  insert into config_red (clave, valor, updated_at) values (p_clave, p_valor, now())
  on conflict (clave) do update set valor = excluded.valor, updated_at = now()
  returning * into v;
  return v;
end $$;

-- Con las reseñas apagadas no se puede escribir ninguna
create or replace function public.escribir_resena(p_comercio uuid, p_estrellas int, p_texto text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_verif boolean;
begin
  if not public.config_bool('resenas_activas') then raise exception 'Las reseñas no están disponibles por ahora'; end if;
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
