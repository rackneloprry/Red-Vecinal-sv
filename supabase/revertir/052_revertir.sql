-- Deshace la 052: vuelve a calificar cualquiera con cuenta y ya no se puede apelar. Lo que se quitó sigue oculto.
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
drop function if exists public.mi_resena_estado(uuid);
drop function if exists public.resenas_del_negocio(uuid);
drop function if exists public.apelar_resena(uuid, text, text);
drop function if exists public.admin_apelaciones();
drop function if exists public.admin_resolver_apelacion(uuid, boolean);
drop function if exists public.veces_atendido(uuid, uuid);
drop table if exists public.apelaciones_resena;
