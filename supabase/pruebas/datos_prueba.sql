-- Datos de prueba de Red Vecinal. Todo lleva "[PRUEBA]" en el nombre o título.
-- Dueño de todo: la cuenta admin indicada abajo (para atender desde Mostrador/Ambulante/Proveedor).
-- Para borrarlos: supabase/pruebas/borrar_datos_prueba.sql
do $$
declare
  dueno uuid := '79ffc7ee-0bf7-480e-9342-478631b0661b';  -- admin (alex3427al@gmail.com)
  c uuid;
begin
  if exists (select 1 from public.comercios where nombre like '[PRUEBA]%') then
    raise exception 'Ya hay datos de prueba. Borralos primero con borrar_datos_prueba.sql';
  end if;

  -- 1. Pupusería (domicilio + retiro, fiado)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, min_por_pedido, acepta_domicilio, acepta_retiro,
    acepta_efectivo, acepta_transferencia, acepta_fiado, origen, requiere_verificacion, lat, lng)
  values (dueno, '[PRUEBA] Pupusería La Bendición', 'Pupusas de maíz y arroz, recién hechas.', '7000-0001', 'c10-2',
    'Polígono 5, Block C, Senda 4', '', 'comida', 'pupuserias', 'activo', 'abierto', '5pm-9pm', 10, 3, true, true,
    true, true, true, 'registro', false, 13.6596, -89.1838) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden) values
    (c, 'Pupusa revuelta', 0.60, 'producto', null, 1), (c, 'Pupusa de queso', 0.60, 'producto', null, 2),
    (c, 'Pupusa de frijol con queso', 0.60, 'producto', null, 3), (c, 'Pupusa de loroco', 0.75, 'producto', null, 4),
    (c, 'Pupusa de arroz revuelta', 0.70, 'producto', null, 5), (c, 'Horchata (vaso)', 0.75, 'producto', null, 6);
  insert into public.productos_servicios (comercio_id, nombre, descripcion, precio, tipo, es_combo, incluye_envio_gratis, orden) values
    (c, 'Combo familiar', '10 pupusas surtidas + 2 horchatas', 6.50, 'producto', true, true, 7);

  -- 2. Tortillería (con stock limitado)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, min_por_pedido, acepta_domicilio, acepta_retiro,
    acepta_efectivo, origen, requiere_verificacion, lat, lng)
  values (dueno, '[PRUEBA] Tortillería Doña Chepita', 'Tortillas a mano, mañana y tarde.', '7000-0002', 'c10-1',
    'Pasaje 2', 'Casa 14', 'comida', 'tortillas', 'activo', 'abierto', '6am-11am y 3pm-6pm', 5, 1, true, true,
    true, 'registro', false, 13.6581, -89.1826) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden) values
    (c, 'Tortillas (5 por $0.25)', 0.25, 'producto', 200, 1), (c, 'Tortillas grandes (3)', 0.25, 'producto', 80, 2),
    (c, 'Tamal de elote', 0.50, 'producto', 20, 3);

  -- 3. Tiendita (abarrotes)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, tiene_reparto_propio,
    envio_gratis_minimo, acepta_efectivo, acepta_transferencia, datos_transferencia, acepta_fiado, origen, requiere_verificacion, lat, lng)
  values (dueno, '[PRUEBA] Tienda El Buen Precio', 'Abarrotes, bebidas y productos de limpieza.', '7000-0003', 'cenizal',
    'Avenida Cenizal', '#22', 'comida', 'tienditas', 'activo', 'abierto', '7am-8pm', 5, true, true, true,
    5, true, true, 'Banco Agrícola, cuenta de ahorro 000-000000-0 (PRUEBA)', true, 'registro', false, 13.6612, -89.1859) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden) values
    (c, 'Coca-Cola 1.25 L', 1.25, 'producto', 24, 1), (c, 'Arroz 1 lb', 0.65, 'producto', 50, 2),
    (c, 'Frijol rojo 1 lb', 1.10, 'producto', 40, 3), (c, 'Huevos (cartón de 30)', 4.75, 'producto', 10, 4),
    (c, 'Leche Salud 1 L', 1.35, 'producto', 18, 5), (c, 'Jabón de lavar', 0.60, 'producto', 30, 6),
    (c, 'Bolsa de agua (6)', 0.75, 'producto', 60, 7), (c, 'Galletas Pozuelo', 0.25, 'producto', 100, 8);

  -- 4. Pan de la tarde (preventa)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, preventa_horario, horario, tiempo_base_min, acepta_domicilio, acepta_retiro,
    acepta_efectivo, origen, requiere_verificacion, lat, lng)
  values (dueno, '[PRUEBA] Panadería San Antonio', 'Pan francés y dulce, sale a las 4pm.', '7000-0004', 'urb10',
    'Calle Principal', 'Local 3', 'comida', 'pan_tarde', 'activo', 'preventa', 'Sale a las 4:00 p.m.', '4pm-7pm', 0, true, true,
    true, 'registro', false, 13.6568, -89.1812) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden) values
    (c, 'Pan francés (4)', 0.50, 'producto', 120, 1), (c, 'Semita alta', 1.00, 'producto', 15, 2),
    (c, 'Quesadilla salvadoreña', 1.50, 'producto', 10, 3), (c, 'Pan dulce surtido (3)', 0.50, 'producto', 60, 4);

  -- 5. Comida preparada (con fila)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, min_por_pedido, nivel_fila, acepta_domicilio, acepta_retiro,
    acepta_efectivo, origen, requiere_verificacion, lat, lng)
  values (dueno, '[PRUEBA] Comedor Mamá Toya', 'Almuerzos caseros de lunes a sábado.', '7000-0005', 'c10-2',
    'Pasaje 3', 'Casa 8', 'comida', 'comida_preparada', 'activo', 'abierto', '11am-2pm', 15, 4, 'fila', true, true,
    true, 'registro', false, 13.6601, -89.1829) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, descripcion, precio, tipo, stock, orden) values
    (c, 'Almuerzo de pollo guisado', 'Arroz, ensalada, tortillas y fresco', 3.00, 'producto', 25, 1),
    (c, 'Almuerzo de carne asada', 'Arroz, chimol, frijoles y tortillas', 3.50, 'producto', 15, 2),
    (c, 'Sopa de res', null, 3.25, 'producto', 10, 3), (c, 'Fresco de ensalada', null, 0.75, 'producto', null, 4);

  -- 6. Barbería (servicios con turnos)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo,
    agenda_activa, origen, requiere_verificacion, lat, lng)
  values (dueno, '[PRUEBA] Barbería Los Cracks', 'Cortes clásicos y modernos. Reservá tu turno.', '7000-0006', 'c10-1',
    'Pasaje 1', 'Casa 2', 'servicios', 'barberia', 'activo', 'abierto', '9am-7pm', 0, false, true, true,
    true, 'registro', false, 13.6577, -89.1834) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, duracion_min, orden) values
    (c, 'Corte de cabello', 3.00, 'servicio', 30, 1), (c, 'Corte y barba', 4.00, 'servicio', 45, 2),
    (c, 'Corte de niño', 2.50, 'servicio', 30, 3);
  insert into public.disponibilidad_servicios (comercio_id, dia_semana, hora_inicio, hora_fin, modalidades)
  select c, d, '09:00', '18:00', array['en_local'] from generate_series(1, 6) d;

  -- 7. Uñas (turnos en el local y a domicilio)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo,
    agenda_activa, origen, requiere_verificacion, lat, lng)
  values (dueno, '[PRUEBA] Uñas Bellas by Karla', 'Manicure, pedicure y acrílicas. También voy a tu casa.', '7000-0007', 'cenizal',
    'Calle Principal', 'Casa 31', 'servicios', 'unas', 'activo', 'abierto', '10am-6pm', 0, false, true, true,
    true, 'registro', false, 13.6620, -89.1847) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, duracion_min, orden) values
    (c, 'Manicure', 5.00, 'servicio', 45, 1), (c, 'Pedicure', 8.00, 'servicio', 60, 2), (c, 'Uñas acrílicas', 15.00, 'servicio', 90, 3);
  insert into public.disponibilidad_servicios (comercio_id, dia_semana, hora_inicio, hora_fin, modalidades)
  select c, d, '10:00', '18:00', array['en_local','a_domicilio'] from generate_series(2, 6) d;

  -- Rutas de ambulantes
  insert into public.rutas_ambulantes (owner_id, nombre, oficio, descripcion, avalado_por, colonias, dias, hora_inicio, hora_fin,
    paradas, estado_aprobacion, en_ruta, parada_actual)
  values
    (dueno, '[PRUEBA] Don Chico, frutas y verduras', 'Frutas y verduras', 'Pasa con su carretón: tomate, cebolla, guineo, papaya.',
     'Tienda El Buen Precio (prueba)', array['c10-1','c10-2'], array[1,3,5]::smallint[], '07:00', '10:00',
     array['Entrada 1ª Etapa','Cancha 2ª Etapa','Polígono 5'], 'activo', true, 'Cancha 2ª Etapa'),
    (dueno, '[PRUEBA] El camión del gas', 'Gas propano', 'Tambos de 25 y 35 lb. Toca la bocina.',
     'Comedor Mamá Toya (prueba)', array['cenizal','urb10'], array[2,4,6]::smallint[], '08:00', '12:00',
     array['Avenida Cenizal','Calle Principal Urb.'], 'activo', false, null);

  -- Proveedores (para "Comprar para mi negocio")
  insert into public.proveedores (owner_id, nombre, contacto, telefono, categoria, descripcion, productos, colonias, dias_visita,
    pedido_minimo, condiciones, estado_aprobacion, requiere_verificacion)
  values (dueno, '[PRUEBA] Distribuidora La Económica', 'Mario (vendedor)', '7000-0101', 'abarrotes',
    'Abarrotes al por mayor con entrega en la tienda.', 'Arroz, frijol, azúcar, aceite, harina', array['c10-1','c10-2','cenizal','urb10'],
    array[2,5]::smallint[], '$25', 'Pago contra entrega', 'activo', false) returning id into c;
  insert into public.ofertas_proveedor (proveedor_id, insumo, unidad, precio, minimo, vigente_hasta, nota) values
    (c, 'Arroz', 'quintal', 48.00, 1, current_date + 30, 'Precio de prueba'),
    (c, 'Azúcar', 'fardo 25 lb', 11.50, 2, current_date + 30, null);
  insert into public.proveedores (owner_id, nombre, contacto, telefono, categoria, descripcion, productos, colonias, dias_visita,
    pedido_minimo, condiciones, estado_aprobacion, requiere_verificacion)
  values (dueno, '[PRUEBA] Bebidas del Valle', 'Ruta 14', '7000-0102', 'bebidas',
    'Gaseosas, jugos y agua en fardo.', 'Gaseosas, jugos, agua', array['c10-2','cenizal'],
    array[3]::smallint[], '2 fardos', 'Crédito de 8 días a clientes frecuentes', 'activo', false) returning id into c;
  insert into public.ofertas_proveedor (proveedor_id, insumo, unidad, precio, minimo, vigente_hasta) values
    (c, 'Gaseosa 1.25 L', 'fardo de 12', 11.00, 2, current_date + 15);

  -- Venta de garaje
  insert into public.venta_garaje (vendedor_id, vendedor_alias, titulo, descripcion, categoria, estado_articulo, precio, acepta_cambio, colonia_id) values
    (dueno, 'Vecina Marta', '[PRUEBA] Ropero de madera', 'Dos puertas, buen estado.', 'muebles', 'Buen estado', 35, false, 'c10-2'),
    (dueno, 'Vecina Marta', '[PRUEBA] Licuadora Oster', 'Funciona perfecto.', 'electronica', 'Como nuevo', 12, true, 'c10-2'),
    (dueno, 'Don Beto', '[PRUEBA] Juego de llaves', 'Juego de 12 llaves mixtas.', 'herramientas', 'Buen estado', null, true, 'cenizal'),
    (dueno, 'Don Beto', '[PRUEBA] Ropa de niño talla 6', 'Bolsa con 8 piezas.', 'ropa', 'Usado', 5, false, 'urb10');
end $$;
