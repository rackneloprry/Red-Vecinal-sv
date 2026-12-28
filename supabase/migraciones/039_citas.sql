-- =============================================================================
-- Migración 039 · "Cita" en vez de "turno" en los mensajes de la base. Re-ejecutable.
-- Solo cambia el texto que lee la persona: "turno" queda para la fila; "cita" es día y hora fijos.
-- =============================================================================
do $$
declare f record; d text; n text;
begin
  for f in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
            where s.nspname = 'public' and p.proname in ('costo_cancelar_cita','cancelar_cita_cliente','cita_cancelacion_directa','pendientes_para_eliminar') loop
    d := pg_get_functiondef(f.oid);
    n := replace(replace(replace(replace(replace(d, 'Turno no encontrado', 'Cita no encontrada'), 'no confirmó tu turno', 'no confirmó tu cita'),
           'Cancelar este turno ahora', 'Cancelar esta cita ahora'), 'Usá "Cancelar turno" para verlo', 'Usá "Cancelar cita" para verlo'), 'Tenés turnos pendientes. Cancelalos', 'Tenés citas pendientes. Cancelalas');
    if n <> d then execute n; end if;
  end loop;
end $$;
