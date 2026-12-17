-- =============================================================================
-- Red Vecinal · DATOS DEMO para probar toda la app en vivo
-- Ejecutar en el SQL Editor DESPUÉS de schema.sql. Es idempotente: primero borra
-- los demos anteriores y vuelve a cargar todo. Todo lleva es_demo = true.
-- Para borrarlos antes de lanzar: limpiar_demo.sql o el botón en Panel de Coordinador.
--
-- 17 negocios: 7 en la 1ª Etapa y 6 en la 2ª Etapa de la Col. 10 de Octubre (misma
-- zona, envío $0.35) y 4 en colonias vecinas (envío $0.75), con productos, horarios de
-- turnos, agenda de oficios, venta de garaje, 2 vendedores ambulantes y compras al
-- por mayor. Dueño: el primer coordinador (admin), para poder atenderlos desde el
-- Modo Mostrador.
-- =============================================================================
do $$
declare
  dueno uuid := (select id from public.perfiles where rol = 'admin' order by created_at limit 1);
  c uuid;
  hoy date := (now() at time zone 'America/El_Salvador')::date;

  -- Crea un negocio demo con sus subcategorías extra
  -- (se usa como bloque repetido; ver cada sección abajo)
begin
  perform public.limpiar_datos_demo();

  -- ===================== COL. 10 DE OCTUBRE — 1ª ETAPA =====================

  -- 1. Tortillería y Molino Doña Rosita
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, min_por_pedido, acepta_domicilio, acepta_retiro,
    acepta_efectivo, acepta_transferencia, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Tortillería y Molino Doña Rosita', 'Tortillas a mano y masa del molino de nixtamal, mañana y tarde.', '7101-0001',
    'c10-1', 'Calle Principal', '12', 'comida', 'tortilleria-molino', 'activo', 'abierto', '5am-11am y 3pm-7pm', 5, 1,
    true, true, true, false, true, false, 13.6595, -89.1829) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden, es_demo) values
    (c, 'Tortillas (10 por $0.50)', 0.50, 'producto', 120, 1, true),
    (c, 'Tortillas grandes (5 por $0.50)', 0.50, 'producto', 60, 2, true),
    (c, 'Masa de maíz (libra)', 0.60, 'producto', 40, 3, true),
    (c, 'Moler maíz propio (por libra)', 0.15, 'producto', null, 4, true),
    (c, 'Tamal de elote', 0.50, 'producto', 25, 5, true);

  -- 2. Tienda y Variedades La Bendición (tienda + agua + recargas)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, min_por_pedido, acepta_domicilio, acepta_retiro, tiene_reparto_propio,
    envio_gratis_minimo, envio_gratis_solo_local, acepta_efectivo, acepta_transferencia, datos_transferencia, acepta_fiado, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Tienda y Variedades La Bendición', 'Abarrotes, bebidas, agua purificada y recargas. Fiamos a clientes de confianza.', '7101-0002',
    'c10-1', 'Pasaje 3 (Calle Principal)', '7', 'comida', 'tienda', 'activo', 'abierto', '6am-9pm', 5, 1, true, true, true,
    4.00, true, true, true, 'Banco Agrícola · cuenta DEMO 000-000000-0', true, true, false, 13.6599, -89.1835) returning id into c;
  insert into public.comercio_subcategorias (comercio_id, subcategoria_id)
    select c, id from public.subcategorias where slug in ('agua-purificada','recargas-pagos');
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden, es_demo) values
    (c, 'Coca-Cola 1.25 L', 1.25, 'producto', 24, 1, true),
    (c, 'Huevos (cartón de 30)', 4.75, 'producto', 10, 2, true),
    (c, 'Arroz 1 lb', 0.65, 'producto', 50, 3, true),
    (c, 'Frijol rojo 1 lb', 1.10, 'producto', 40, 4, true),
    (c, 'Garrafón de agua purificada 5 gal', 1.50, 'producto', 15, 5, true),
    (c, 'Recarga Tigo / Claro / Digicel $1', 1.00, 'producto', null, 6, true);

  -- 3. Panadería El Buen Aroma (preventa de la tarde)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, preventa_horario, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Panadería El Buen Aroma', 'Pan francés y pan dulce de horno de leña. Apartalo antes de que salga.', '7101-0003',
    'c10-1', 'Calle B Oriente', '4', 'comida', 'pan-de-la-tarde', 'activo', 'preventa', 'Sale a las 4:00 p.m.', '3pm-8pm', 0, true, true, true, true, false, 13.6588, -89.1838) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden, es_demo) values
    (c, 'Pan francés (4 por $0.50)', 0.50, 'producto', 150, 1, true),
    (c, 'Semita alta', 1.00, 'producto', 20, 2, true),
    (c, 'Quesadilla salvadoreña', 1.50, 'producto', 12, 3, true),
    (c, 'Pan dulce surtido (3 por $0.50)', 0.50, 'producto', 80, 4, true),
    (c, 'Torta de yema', 0.35, 'producto', 30, 5, true);

  -- 4. Librería e Impresiones El Estudiante (librería + impresiones + trámites)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo, acepta_transferencia, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Librería e Impresiones El Estudiante', 'Útiles escolares, impresiones, anillados y trámites en línea.', '7101-0004',
    'c10-1', 'Pasaje 1 (Calle Principal)', '3', 'servicios', 'libreria-escolar', 'activo', 'abierto', '7am-6pm', 5, true, true, true, true, true, false, 13.6597, -89.1825) returning id into c;
  insert into public.comercio_subcategorias (comercio_id, subcategoria_id)
    select c, id from public.subcategorias where slug in ('impresiones','tramites-digitales');
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden, es_demo) values
    (c, 'Impresión blanco y negro (página)', 0.10, 'producto', null, 1, true),
    (c, 'Impresión a color (página)', 0.25, 'producto', null, 2, true),
    (c, 'Anillado', 1.50, 'producto', null, 3, true),
    (c, 'Cuaderno universitario 100 hojas', 1.25, 'producto', 30, 4, true),
    (c, 'Solvencia o antecedentes en línea (trámite)', 2.00, 'producto', null, 5, true);

  -- 5. Barbería Estilo Urbano (turnos)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo, agenda_activa, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Barbería Estilo Urbano', 'Cortes clásicos, fade y barba. Reservá tu turno.', '7101-0005',
    'c10-1', 'Pasaje 2 (Calle B Oriente)', '9', 'servicios', 'barberia', 'activo', 'abierto', '9am-7pm', 0, false, true, true, true, true, false, 13.6585, -89.1842) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, duracion_min, orden, es_demo) values
    (c, 'Corte de cabello', 3.00, 'servicio', 30, 1, true),
    (c, 'Corte y barba', 4.50, 'servicio', 45, 2, true),
    (c, 'Corte de niño', 2.50, 'servicio', 30, 3, true),
    (c, 'Diseño / rayitas', 1.00, 'servicio', 15, 4, true);
  insert into public.disponibilidad_servicios (comercio_id, dia_semana, hora_inicio, hora_fin, modalidades)
    select c, d, '09:00', '19:00', array['en_local'] from generate_series(1, 6) d;

  -- 6. Don Roberto — Albañilería y Remodelaciones (agenda por días)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, telefono_contacto, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, acepta_domicilio, acepta_retiro, acepta_efectivo, dias_laborales, tarifa_referencia, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Don Roberto — Albañilería y Remodelaciones', 'Pisos, repellos, muros, baños y techos. 20 años de experiencia.', '7101-0006', '7101-0006',
    'c10-1', 'Pasaje 5 (Calle Principal)', '15', 'servicios', 'albanileria', 'activo', 'abierto', '7am-4pm', false, true, true,
    '{1,2,3,4,5,6}', '$25 / día', true, false, 13.6601, -89.1822) returning id into c;
  insert into public.agenda_oficios (comercio_id, fecha, estado, nota_privada, es_demo) values
    (c, hoy + 1, 'ocupado', 'Repello donde Doña Ana, Pasaje 4', true),
    (c, hoy + 2, 'ocupado', 'Repello donde Doña Ana (2º día)', true),
    (c, hoy + 4, 'ocupado', 'Piso de baño, 2ª Etapa', true);

  -- 7. Ropa Americana La Esquina (ropa americana + calzado)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Ropa Americana La Esquina', 'Paca seleccionada, ropa de niño y calzado usado en buen estado.', '7101-0007',
    'c10-1', 'Calle Principal', '28', 'servicios', 'ropa-americana', 'activo', 'abierto', '8am-6pm', 0, true, true, true, true, false, 13.6592, -89.1832) returning id into c;
  insert into public.comercio_subcategorias (comercio_id, subcategoria_id) select c, id from public.subcategorias where slug = 'calzado';
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden, es_demo) values
    (c, 'Camisa americana de adulto', 2.00, 'producto', 40, 1, true),
    (c, 'Pantalón de lona', 4.00, 'producto', 25, 2, true),
    (c, 'Ropa de niño (pieza)', 1.00, 'producto', 60, 3, true),
    (c, 'Tenis usados', 7.00, 'producto', 10, 4, true);

  -- ===================== COL. 10 DE OCTUBRE — 2ª ETAPA =====================

  -- 8. Pupusería El Túnel (combo con envío gratis, reparto propio, con fila)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, min_por_pedido, nivel_fila, acepta_domicilio, acepta_retiro, tiene_reparto_propio,
    acepta_efectivo, acepta_transferencia, acepta_fiado, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Pupusería El Túnel', 'Pupusas de maíz y arroz en comal de barro. A la entrada del túnel.', '7102-0008',
    'c10-2', 'Túnel / Entrada Calle Principal', '', 'comida', 'pupuseria', 'activo', 'abierto', '4pm-10pm', 10, 3, 'fila',
    true, true, true, true, true, false, true, false, 13.6578, -89.1836) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, descripcion, precio, tipo, es_combo, incluye_envio_gratis, orden, es_demo) values
    (c, 'Pupusa revuelta', null, 0.60, 'producto', false, false, 1, true),
    (c, 'Pupusa de queso con loroco', null, 0.75, 'producto', false, false, 2, true),
    (c, 'Pupusa de frijol con queso', null, 0.60, 'producto', false, false, 3, true),
    (c, 'Pupusa de arroz revuelta', null, 0.70, 'producto', false, false, 4, true),
    (c, 'Horchata (vaso)', null, 0.75, 'producto', false, false, 5, true),
    (c, 'Combo Familiar', '12 pupusas surtidas + 1 litro de horchata · envío gratis', 7.50, 'producto', true, true, 6, true);

  -- 9. Comedor Casero Doña Marta (almuerzos + tamales por encargo)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, min_por_pedido, acepta_domicilio, acepta_retiro, acepta_efectivo, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Comedor Casero Doña Marta', 'Almuerzos de lunes a sábado y tamales por encargo para el fin de semana.', '7102-0009',
    'c10-2', 'Calle C', '21', 'comida', 'comida-casera', 'activo', 'abierto', '11am-2pm', 15, 3, true, true, true, true, false, 13.6572, -89.1828) returning id into c;
  insert into public.comercio_subcategorias (comercio_id, subcategoria_id) select c, id from public.subcategorias where slug = 'tamales';
  insert into public.productos_servicios (comercio_id, nombre, descripcion, precio, tipo, stock, orden, es_demo) values
    (c, 'Almuerzo de pollo guisado', 'Arroz, ensalada, tortillas y fresco', 3.00, 'producto', 25, 1, true),
    (c, 'Almuerzo de carne asada', 'Arroz, chimol, frijoles y tortillas', 3.50, 'producto', 15, 2, true),
    (c, 'Sopa de res', null, 3.25, 'producto', 10, 3, true),
    (c, 'Tamales de gallina (docena, por encargo)', 'Pedilos con un día de anticipación', 9.00, 'producto', null, 4, true),
    (c, 'Tamales pisques (docena, por encargo)', 'Pedilos con un día de anticipación', 6.00, 'producto', null, 5, true);

  -- 10. Tienda Mi Esquina 2ª Etapa (tienda + frutas y verduras)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo, acepta_fiado, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Tienda Mi Esquina 2ª Etapa', 'Abarrotes, frutas y verduras frescas. Libreta de fiado.', '7102-0010',
    'c10-2', 'Zona Redondel', '2', 'comida', 'tienda', 'activo', 'abierto', '6am-9pm', 5, true, true, true, true, true, false, 13.6569, -89.1840) returning id into c;
  insert into public.comercio_subcategorias (comercio_id, subcategoria_id) select c, id from public.subcategorias where slug = 'frutas-verduras';
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, stock, orden, es_demo) values
    (c, 'Tomate (libra)', 0.60, 'producto', 30, 1, true),
    (c, 'Cebolla (libra)', 0.55, 'producto', 30, 2, true),
    (c, 'Guineos (5)', 0.50, 'producto', 40, 3, true),
    (c, 'Leche Salud 1 L', 1.35, 'producto', 18, 4, true),
    (c, 'Huevos (unidad)', 0.17, 'producto', 90, 5, true),
    (c, 'Aceite Orisol 750 ml', 2.40, 'producto', 12, 6, true);

  -- 11. Uñas y Pestañas Glamour (turnos en el local y a domicilio)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo, agenda_activa, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Uñas y Pestañas Glamour', 'Acrílicas, gel, pedicure, pestañas y cejas. También voy a tu casa.', '7102-0011',
    'c10-2', 'Calle C', '33', 'servicios', 'unas', 'activo', 'abierto', '10am-7pm', 0, false, true, true, true, true, false, 13.6574, -89.1825) returning id into c;
  insert into public.comercio_subcategorias (comercio_id, subcategoria_id) select c, id from public.subcategorias where slug = 'pestanas-cejas';
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, duracion_min, orden, es_demo) values
    (c, 'Manicure', 5.00, 'servicio', 45, 1, true),
    (c, 'Uñas acrílicas', 15.00, 'servicio', 90, 2, true),
    (c, 'Pedicure', 8.00, 'servicio', 60, 3, true),
    (c, 'Pestañas pelo a pelo', 12.00, 'servicio', 75, 4, true),
    (c, 'Diseño de cejas', 4.00, 'servicio', 20, 5, true);
  insert into public.disponibilidad_servicios (comercio_id, dia_semana, hora_inicio, hora_fin, modalidades)
    select c, d, '10:00', '19:00', array['en_local','a_domicilio'] from generate_series(1, 6) d;

  -- 12. Pasteles Dulce Detalle (encargo 24-48 h)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo, acepta_transferencia, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Pasteles Dulce Detalle', 'Pasteles de cumpleaños, tres leches y cupcakes. Pedilos con 24 a 48 horas.', '7102-0012',
    'c10-2', 'Avenida Central', '8', 'comida', 'reposteria', 'activo', 'abierto', '8am-6pm', 0, true, true, true, true, true, false, 13.6576, -89.1832) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, descripcion, precio, tipo, orden, es_demo) values
    (c, 'Pastel tres leches (20 porciones)', 'Encargo con 24 h', 18.00, 'producto', 1, true),
    (c, 'Pastel de chocolate decorado (15 porciones)', 'Encargo con 48 h', 20.00, 'producto', 2, true),
    (c, 'Cupcakes (docena)', 'Encargo con 24 h', 9.00, 'producto', 3, true),
    (c, 'Porción de pastel', null, 1.50, 'producto', 4, true);

  -- 13. Fontanería y Electricidad Don Carlos (agenda; "A convenir")
  insert into public.comercios (owner_id, nombre, descripcion, telefono, telefono_contacto, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, acepta_domicilio, acepta_retiro, acepta_efectivo, dias_laborales, tarifa_referencia, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Fontanería y Electricidad Don Carlos', 'Fugas, instalación de lavamanos, tomas eléctricas, breakers y lámparas.', '7102-0013', '7102-0013',
    'c10-2', 'Avenida Central', '19', 'servicios', 'fontaneria', 'activo', 'abierto', '7am-5pm', false, true, true,
    '{1,2,3,4,5,6}', null, true, false, 13.6580, -89.1826) returning id into c;
  insert into public.comercio_subcategorias (comercio_id, subcategoria_id) select c, id from public.subcategorias where slug = 'electricidad';
  insert into public.agenda_oficios (comercio_id, fecha, estado, nota_privada, es_demo) values
    (c, hoy + 2, 'ocupado', 'Instalación eléctrica, Urb. 10 de Octubre', true),
    (c, hoy + 3, 'ocupado', null, true),
    (c, hoy + 7, 'ocupado', 'Cambio de tubería, El Cenizal', true);

  -- ===================== COLONIAS VECINAS (envío $0.75) =====================

  -- 14. Carwash Express El Cenizal (turnos)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo, agenda_activa, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Carwash Express El Cenizal', 'Lavado de carros y motos, aspirado y encerado.', '7103-0014',
    'cenizal', 'Avenida Cenizal', '40', 'servicios', 'carwash-local', 'activo', 'abierto', '7am-5pm', 0, false, true, true, true, true, false, 13.6620, -89.1850) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, duracion_min, orden, es_demo) values
    (c, 'Lavado sencillo de carro', 5.00, 'servicio', 30, 1, true),
    (c, 'Lavado completo con aspirado', 8.00, 'servicio', 60, 2, true),
    (c, 'Lavado de moto', 2.50, 'servicio', 20, 3, true);
  insert into public.disponibilidad_servicios (comercio_id, dia_semana, hora_inicio, hora_fin, modalidades)
    select c, d, '07:00', '17:00', array['en_local'] from generate_series(0, 6) d;

  -- 15. Alquiler de Sillas y Toldos San Marcos (agenda; ocupado el fin de semana)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, telefono_contacto, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, acepta_domicilio, acepta_retiro, acepta_efectivo, dias_laborales, tarifa_referencia, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Alquiler de Sillas y Toldos San Marcos', 'Sillas plásticas, mesas, manteles y toldos para fiestas. Llevamos y armamos.', '7103-0015', '7103-0015',
    'cenizal', 'Pasaje 2 (Av. Cenizal)', '6', 'servicios', 'alquiler-mobiliario', 'activo', 'abierto', '8am-6pm', false, true, true,
    '{0,1,2,3,4,5,6}', 'Silla $0.50 · Toldo desde $25', true, false, 13.6625, -89.1846) returning id into c;
  insert into public.agenda_oficios (comercio_id, fecha, estado, nota_privada, es_demo)
  select c, d::date, 'ocupado', 'Fiesta (50 sillas + toldo)', true
    from generate_series(hoy, hoy + 13, interval '1 day') d where extract(dow from d) in (0, 6);

  -- 16. Fletes en Pick-Up El Rápido (agenda)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, telefono_contacto, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, acepta_domicilio, acepta_retiro, acepta_efectivo, dias_laborales, tarifa_referencia, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Fletes en Pick-Up El Rápido', 'Mudanzas, acarreos de materiales y muebles dentro y fuera de San Marcos.', '7103-0016', '7103-0016',
    'cenizal', 'Avenida Cenizal', '55', 'servicios', 'fletes-mudanzas', 'activo', 'abierto', '6am-6pm', false, true, true,
    '{1,2,3,4,5,6}', 'Desde $5 local', true, false, 13.6618, -89.1855) returning id into c;
  insert into public.agenda_oficios (comercio_id, fecha, estado, nota_privada, es_demo) values
    (c, hoy, 'ocupado', 'Mudanza a Soyapango', true),
    (c, hoy + 3, 'ocupado', 'Acarreo de bloques', true),
    (c, hoy + 5, 'disponible_extra', 'Domingo extra', true);

  -- 17. Estética Canina Patitas (turnos)
  insert into public.comercios (owner_id, nombre, descripcion, telefono, colonia_id, pasaje, casa, categoria, subcategoria,
    estado_aprobacion, estado_tienda, horario, tiempo_base_min, acepta_domicilio, acepta_retiro, acepta_efectivo, agenda_activa, es_demo, requiere_verificacion, lat, lng)
  values (dueno, 'Estética Canina Patitas', 'Baño, corte y corte de uñas para perros y gatos.', '7104-0017',
    'urb10', 'Calle principal de la urbanización', '11', 'servicios', 'bano-corte', 'activo', 'abierto', '8am-5pm', 0, false, true, true, true, true, false, 13.6560, -89.1812) returning id into c;
  insert into public.productos_servicios (comercio_id, nombre, precio, tipo, duracion_min, orden, es_demo) values
    (c, 'Baño de perro pequeño', 6.00, 'servicio', 45, 1, true),
    (c, 'Baño y corte de perro mediano', 10.00, 'servicio', 75, 2, true),
    (c, 'Corte de uñas', 2.00, 'servicio', 15, 3, true);
  insert into public.disponibilidad_servicios (comercio_id, dia_semana, hora_inicio, hora_fin, modalidades)
    select c, d, '08:00', '17:00', array['en_local','a_domicilio'] from generate_series(1, 6) d;

  -- ===================== ACTIVIDAD ADICIONAL =====================

  -- Venta de garaje (Col. 10 de Octubre)
  insert into public.venta_garaje (vendedor_id, vendedor_alias, titulo, descripcion, categoria, estado_articulo, precio, acepta_cambio, colonia_id, es_demo) values
    (dueno, 'Vecina Marta', 'Ropero de madera de 2 puertas', 'Buen estado, lo tienen que llegar a traer.', 'muebles', 'Buen estado', 35, false, 'c10-1', true),
    (dueno, 'Don Beto', 'Licuadora Oster', 'Funciona perfecto, poco uso.', 'electronica', 'Como nuevo', 12, false, 'c10-2', true),
    (dueno, 'Doña Chayito', 'Bicicleta de niño aro 16', 'Le falta una llanta. Acepto cambio por ventilador.', 'otros', 'Usado', 15, true, 'c10-1', true);

  -- Vendedores ambulantes (pasan hoy y todos los días)
  insert into public.rutas_ambulantes (owner_id, nombre, oficio, descripcion, avalado_por, colonias, dias, hora_inicio, hora_fin,
    paradas, estado_aprobacion, en_ruta, parada_actual, es_demo) values
    (dueno, 'Don Chepe, el zapatero', 'Reparación de calzado', 'Pega suelas, cose y tiñe zapatos. Toca la campanita.',
     'Tienda y Variedades La Bendición', array['c10-1','c10-2'], '{0,1,2,3,4,5,6}', '08:00', '12:00',
     array['Calle Principal','Calle B Oriente','Calle C'], 'activo', true, 'Calle B Oriente', true),
    (dueno, 'Muebles y hamacas en pick-up', 'Muebles y hamacas', 'Hamacas de San Sebastián, sillas mecedoras y roperos.',
     'Pupusería El Túnel', array['c10-1','c10-2'], '{0,1,2,3,4,5,6}', '13:00', '17:00',
     array['Acceso Carretera a Zacatecoluca','Zona Redondel'], 'activo', false, null, true);

  -- Compras al por mayor consolidadas por colonia
  insert into public.compras_consolidadas (comercio_id, colonia_id, insumo, unidad, cantidad, es_demo)
  select co.id, co.colonia_id, v.insumo, v.unidad, v.cantidad, true
    from (values
      ('Tienda y Variedades La Bendición', 'Leche Salud 1 L', 'caja de 12', 3),
      ('Tienda y Variedades La Bendición', 'Gaseosa 2.5 L', 'fardo de 6', 4),
      ('Tienda y Variedades La Bendición', 'Agua embotellada 600 ml', 'fardo de 24', 2),
      ('Tienda Mi Esquina 2ª Etapa', 'Leche Salud 1 L', 'caja de 12', 2),
      ('Tienda Mi Esquina 2ª Etapa', 'Aceite 750 ml', 'caja de 12', 1),
      ('Tortillería y Molino Doña Rosita', 'Harina de maíz', 'fardo de 25 lb', 4),
      ('Pupusería El Túnel', 'Harina de maíz', 'fardo de 25 lb', 3),
      ('Pupusería El Túnel', 'Aceite 750 ml', 'caja de 12', 1),
      ('Librería e Impresiones El Estudiante', 'Resma de papel bond carta', 'resma', 5)
    ) as v(comercio, insumo, unidad, cantidad)
    join public.comercios co on co.nombre = v.comercio and co.es_demo;

  raise notice 'Datos demo cargados: % negocios', (select count(*) from public.comercios where es_demo);
end $$;
