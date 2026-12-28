-- =============================================================================
-- Deshace la 039: vuelve a decir turno.
-- Solo cambia el texto que lee la persona: "turno" queda para la fila; "cita" es día y hora fijos.
-- =============================================================================
do $$
declare f record; d text; n text;
begin
  for f in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
            where s.nspname = 'public' and p.proname in ('costo_cancelar_cita','cancelar_cita_cliente','cita_cancelacion_directa','pendientes_para_eliminar') loop
    d := pg_get_functiondef(f.oid);
    n := replace(replace(replace(replace(replace(d, 'Cita no encontrada', 'Turno no encontrado'), 'no confirmó tu cita', 'no confirmó tu turno'),
           'Cancelar esta cita ahora', 'Cancelar este turno ahora'), 'Usá "Cancelar cita" para verlo', 'Usá "Cancelar turno" para verlo'), 'Tenés citas pendientes. Cancelalas', 'Tenés turnos pendientes. Cancelalos');
    if n <> d then execute n; end if;
  end loop;
end $$;
