-- =============================================================================
-- Migración 002 · Endurecer seguridad (recomendaciones del Security Advisor)
-- Re-ejecutable. Ya incluida al final de schema.sql para instalaciones nuevas.
-- =============================================================================

-- 1) search_path fijo en funciones auxiliares
alter function public.anillo_entre(text, text) set search_path = public;
alter function public.tarifa_envio(text) set search_path = public;
alter function public.minutos_reparto(text) set search_path = public;
alter function public.es_cuenta_real() set search_path = public;
alter function public.set_updated_at() set search_path = public;
alter function public.proteger_perfil() set search_path = public;
alter function public.proteger_comercio() set search_path = public;
alter function public.proteger_ruta() set search_path = public;

-- 2) Las RPC de acciones solo para sesiones (invitado anónimo de Supabase o cuenta real).
--    Las funciones es_admin(), es_dueno_comercio(), etc. se dejan ejecutables porque
--    las usan las políticas RLS al leer el catálogo.
do $$
declare f text;
begin
  foreach f in array array[
    'public.actualizar_estado_cita(uuid, text)',
    'public.actualizar_estado_pedido(uuid, text, text)',
    'public.admin_estado_comercio(uuid, text)',
    'public.admin_estado_ruta(uuid, text, text)',
    'public.admin_perfiles()',
    'public.admin_rol_perfil(uuid, text, text)',
    'public.ajustar_stock(uuid, text, integer)',
    'public.demanda_consolidada()',
    'public.marcar_pago_verificado(uuid, boolean)',
    'public.soltar_entrega(uuid)',
    'public.tomar_entrega(uuid)'
  ] loop
    execute format('revoke execute on function %s from anon, public', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  -- 3) Funciones de trigger: nadie las llama por la API
  foreach f in array array['public.handle_new_user()', 'public.recalcular_carga()', 'public.sincronizar_agenda()'] loop
    execute format('revoke execute on function %s from anon, authenticated, public', f);
  end loop;
end $$;
