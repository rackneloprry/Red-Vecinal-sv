-- =============================================================================
-- Migración 045 · El teléfono del vecino solo con su autorización. Re-ejecutable.
--   · Al pedir días o publicar un trabajo, el teléfono es opcional: si no lo autoriza, no se guarda.
--   · Si lo pone, el oficio lo ve igual que antes: solo al aprobar o al aceptarle la visita o el precio.
-- =============================================================================
alter table public.solicitudes_dias_contacto alter column telefono drop not null;
alter table public.trabajos_contacto alter column telefono drop not null;
do $$
declare f text; d text; n text;
begin
  foreach f in array array['solicitar_dias(jsonb)','publicar_trabajo(jsonb)'] loop
    select pg_get_functiondef(('public.' || f)::regprocedure) into d;
    if d not like '%Revisá tu teléfono%' then
      n := replace(d, 'if char_length(regexp_replace(coalesce(c->>''telefono'', ''''), ''\D'', '''', ''g'')) < 8 then', 'if trim(coalesce(c->>''telefono'', '''')) <> '''' and char_length(regexp_replace(c->>''telefono'', ''\D'', '''', ''g'')) < 8 then');
      n := regexp_replace(n, 'Poné tu teléfono: [^'']*', 'Revisá tu teléfono: faltan números');
      n := replace(n, 'left(trim(c->>''telefono''), 20)', 'nullif(left(trim(coalesce(c->>''telefono'', '''')), 20), '''')');
      if n not like '%<> '''' and char_length(regexp_replace(c->>''telefono''%' or n not like '%nullif(left(trim(coalesce(c->>''telefono''%' or n not like '%Revisá tu teléfono%' then raise exception '% cambió: revisar la 045', f; end if;
      execute n;
    end if;
  end loop;
end $$;
