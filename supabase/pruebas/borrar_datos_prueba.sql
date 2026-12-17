-- Borra todos los datos de prueba (lo que lleva "[P]" en el nombre o título)
-- y todo lo que cuelga de ellos: pedidos, turnos, fiado, mensajes, solicitudes.
begin;
delete from public.pedidos where comercio_id in (select id from public.comercios where nombre like '[P]%');
delete from public.comercios where nombre like '[P]%';          -- productos, turnos, fiado, agenda: en cascada
delete from public.rutas_ambulantes where nombre like '[P]%';   -- solicitudes de parada: en cascada
delete from public.proveedores where nombre like '[P]%';        -- ofertas y solicitudes: en cascada
delete from public.venta_garaje where titulo like '[P]%';       -- mensajes: en cascada
commit;
