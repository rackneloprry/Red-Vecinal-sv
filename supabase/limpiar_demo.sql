-- =============================================================================
-- Red Vecinal · BORRAR TODOS LOS DATOS DEMO (antes de lanzar con vecinos reales)
-- Respaldo manual para el SQL Editor. Lo mismo hace el botón "Limpiar datos demo"
-- en el Panel de Coordinador.
-- Borra todo lo marcado es_demo = true y lo que se hizo con negocios demo (pedidos,
-- turnos, fiado, agenda), sin tocar colonias, categorías, subcategorías ni perfiles.
-- =============================================================================
select public.limpiar_datos_demo() as borrado;
