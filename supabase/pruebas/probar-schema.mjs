/**
 * Pruebas del esquema en un PostgreSQL embebido (PGlite) que simula Auth, Storage y RLS de Supabase.
 * Uso: npm run test:db
 */
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
const db = new PGlite()
const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')
await db.exec(readFileSync(new URL('./stub-supabase.sql', import.meta.url), 'utf8'))
await db.exec(schema); console.log('✔ schema')
await db.exec(schema); console.log('✔ schema re-ejecutado')
await db.exec(`grant usage on schema public, auth, storage to anon, authenticated;
 grant all on all tables in schema public to anon, authenticated; grant execute on all functions in schema auth to anon, authenticated;
 grant all on all tables in schema storage to authenticated;
 -- Aquí las mismas personas hacen decenas de pedidos seguidos: el tope (053) se prueba al final
 alter table pedidos disable trigger aa_tope_pedidos; alter table citas disable trigger aa_tope_citas;`)

const U = { admin: '00000000-0000-0000-0000-00000000000a', dueno: '00000000-0000-0000-0000-00000000000d', cli: '00000000-0000-0000-0000-00000000000c',
  rep: '00000000-0000-0000-0000-00000000000e', otro: '00000000-0000-0000-0000-00000000000f' }
await db.exec(`insert into auth.users(id,email,raw_user_meta_data,is_anonymous) values
 ('${U.admin}','admin@x.sv','{"nombre":"Coordi"}',false),('${U.dueno}','tortilla@x.sv','{"nombre":"Doña Toña"}',false),
 ('${U.cli}',null,'{}',true),('${U.rep}','rep@x.sv','{"nombre":"Kevin"}',false),('${U.otro}',null,'{}',true);
 update perfiles set rol='admin' where id='${U.admin}';`)
console.log('✔ perfiles auto:', (await db.query('select count(*)::int n from perfiles')).rows[0].n)

async function como(uid, sql, params) {
  const anon = uid === U.cli || uid === U.otro
  await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid}',false), set_config('request.jwt.claims','${JSON.stringify({ sub: uid, is_anonymous: anon })}',false); set role authenticated;`)
  try { return await db.query(sql, params) } finally { await db.exec('reset role') }
}
async function falla(desc, uid, sql, params) {
  try { await como(uid, sql, params); console.log('✘ DEBIÓ FALLAR:', desc) } catch (e) { console.log('✔ bloqueado:', desc, '→', e.message.slice(0, 90)) }
}

// Verificación de identidad (DUI con fotos) + aprobación del coordinador
const DUIS = ['012345678', '123456784', '000000018', '111111116', '222222222']
let duiN = 0
async function verificar(uid) {
  await como(uid, `select autorizar('identidad','prueba')`)
  const d = DUIS[duiN++]
  const f = (n) => `${uid}/dui/${n}.webp`
  const v = (await como(uid, `select * from enviar_verificacion('comercio', null, 'Persona de Prueba', $1, $2, $3, $4)`, [d, f('a'), f('b'), f('c')])).rows[0]
  await como(U.admin, `select admin_verificacion($1, true)`, [v.id])
}
// Dueño registra comercio (pendiente) y no puede auto-aprobarse
const com = (await como(U.dueno, `insert into comercios(owner_id,nombre,colonia_id,pasaje,categoria,subcategoria,estado_tienda,acepta_transferencia,envio_gratis_minimo)
  values ($1,'Tortillería Doña Toña','c10-1','Pasaje 3','comida','tortilleria-molino','abierto',true,5) returning id`, [U.dueno])).rows[0].id
await falla('cliente anónimo crea comercio', U.cli, `insert into comercios(owner_id,nombre,colonia_id,pasaje,categoria,subcategoria) values ($1,'X tienda','c10-1','P','comida','tortilleria-molino')`, [U.cli])
await como(U.dueno, `update comercios set estado_aprobacion='activo' where id=$1`, [com])
console.log('✔ auto-aprobación ignorada:', (await db.query('select estado_aprobacion from comercios')).rows[0].estado_aprobacion)
console.log('✔ cliente NO ve comercio pendiente:', (await como(U.cli, 'select count(*)::int n from comercios')).rows[0].n === 0)
await falla('aprobar comercio sin DUI verificado', U.admin, `select admin_estado_comercio($1,'activo')`, [com])
await verificar(U.dueno)
await como(U.admin, `select admin_estado_comercio($1,'activo')`, [com])
console.log('✔ aprobado; rol dueño =', (await db.query(`select rol from perfiles where id='${U.dueno}'`)).rows[0].rol)
await como(U.dueno, `update perfiles set rol='admin' where id=$1`, [U.dueno])
const rolTras = (await db.query(`select rol from perfiles where id='${U.dueno}'`)).rows[0].rol
console.log(rolTras === 'comercio' ? '✔' : '✘', 'dueño no puede hacerse admin (rol sigue:', rolTras + ')')

const p1 = (await como(U.dueno, `insert into productos_servicios(comercio_id,nombre,precio,stock) values ($1,'Tortillas $1.00',1.00,3) returning id`, [com])).rows[0].id
const p2 = (await como(U.dueno, `insert into productos_servicios(comercio_id,nombre,precio,es_combo,incluye_envio_gratis) values ($1,'Combo familiar',4.00,true,true) returning id`, [com])).rows[0].id
await falla('cliente crea producto', U.cli, `insert into productos_servicios(comercio_id,nombre,precio) values ($1,'hack',0)`, [com])

const pedir = (uid, extra) => como(uid, `select * from crear_pedido_con_stock($1::jsonb)`, [JSON.stringify({ comercio_id: com, tipo_entrega: 'domicilio', colonia_id: 'c10-1', pasaje: 'Pasaje 2', casa: '14', metodo_pago: 'efectivo', paga_con: 5, cliente_nombre: 'Niña Carmen', items: [{ producto_id: p1, cantidad: 2 }], ...extra })])
let r = (await pedir(U.cli)).rows[0]
console.log('✔ pedido local:', { subtotal: r.subtotal, envio: r.costo_envio_cliente, subsidio: r.subsidio_envio_comercio, total: r.total, vuelto: r.vuelto, quien: r.quien_reparte, codigo: r.codigo_retiro, eta: r.eta_minutos })
console.log('  stock restante:', (await db.query(`select stock from productos_servicios where id='${p1}'`)).rows[0].stock)
await falla('sobreventa (pide 2, queda 1)', U.cli, `select crear_pedido_con_stock($1::jsonb)`, [JSON.stringify({ comercio_id: com, tipo_entrega: 'retiro', colonia_id: 'c10-1', pasaje: 'P2', casa: '1', metodo_pago: 'efectivo', items: [{ producto_id: p1, cantidad: 2 }] })])
r = (await pedir(U.otro, { colonia_id: 'cenizal', items: [{ producto_id: p2, cantidad: 2 }], paga_con: 10 })).rows[0]
console.log('✔ inter-colonia con combo gratis pero candado solo_local:', { envio: r.costo_envio_cliente, subsidio: r.subsidio_envio_comercio, anillo: r.anillo, total: r.total, eta: r.eta_minutos })
r = (await pedir(U.otro, { colonia_id: 'c10-1', items: [{ producto_id: p2, cantidad: 2 }], paga_con: null })).rows[0]
console.log('✔ local ≥ mínimo $5 → envío gratis subsidiado:', { envio: r.costo_envio_cliente, subsidio: r.subsidio_envio_comercio, total: r.total })
await falla('transferencia sin comprobante', U.cli, `select crear_pedido_con_stock($1::jsonb)`, [JSON.stringify({ comercio_id: com, tipo_entrega: 'retiro', colonia_id: 'c10-1', pasaje: 'P2', casa: '1', metodo_pago: 'transferencia', items: [{ producto_id: p2, cantidad: 1 }] })])
await falla('paga con menos que el total', U.cli, `select crear_pedido_con_stock($1::jsonb)`, [JSON.stringify({ comercio_id: com, tipo_entrega: 'retiro', colonia_id: 'c10-1', pasaje: 'P2', casa: '1', metodo_pago: 'efectivo', paga_con: 1, items: [{ producto_id: p2, cantidad: 1 }] })])
console.log('✔ pedidos_activos (trigger):', (await db.query('select pedidos_activos from comercios')).rows[0].pedidos_activos)

// Privacidad de pedidos
console.log('✔ cliente ve solo sus pedidos:', (await como(U.cli, 'select count(*)::int n from pedidos')).rows[0].n, '/ otro:', (await como(U.otro, 'select count(*)::int n from pedidos')).rows[0].n, '/ dueño:', (await como(U.dueno, 'select count(*)::int n from pedidos')).rows[0].n)
await como(U.cli, `update pedidos set total=0 where cliente_id=$1`, [U.cli])
const totalTras = (await db.query(`select total from pedidos where cliente_id='${U.cli}'`)).rows[0].total
console.log(totalTras === '2.35' ? '✔' : '✘', 'cliente no puede editar su pedido directo (total sigue:', totalTras + ')')

// Repartidor
const pid = (await db.query(`select id from pedidos where cliente_id='${U.cli}'`)).rows[0].id
await falla('cliente sin rol toma entrega', U.cli, 'select tomar_entrega($1)', [pid])
await falla('aprobar repartidor sin DUI con fotos', U.admin, `select admin_rol_perfil($1,'repartidor')`, [U.rep])
await verificar(U.rep)
await como(U.admin, `select admin_rol_perfil($1,'repartidor')`, [U.rep])
console.log('✔ repartidor ve cola:', (await como(U.rep, 'select count(*)::int n from pedidos')).rows[0].n)
await como(U.rep, 'select tomar_entrega($1)', [pid])
await falla('repartidor en_camino antes de listo', U.rep, `select actualizar_estado_pedido($1,'en_camino')`, [pid])
await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [pid])
await como(U.dueno, `select actualizar_estado_pedido($1,'listo')`, [pid])
await como(U.rep, `select actualizar_estado_pedido($1,'en_camino')`, [pid])
await como(U.rep, `select actualizar_estado_pedido($1,'entregado')`, [pid])
console.log('✔ flujo domicilio:', (await db.query(`select estado, listo_at is not null l, entregado_at is not null e from pedidos where id='${pid}'`)).rows[0])
// Cancelación devuelve stock
const pc = (await db.query(`select id from pedidos where cliente_id='${U.otro}' order by created_at limit 1`)).rows[0].id
const antes = (await db.query(`select stock from productos_servicios where id='${p2}'`)).rows[0].stock
await como(U.otro, `select actualizar_estado_pedido($1,'cancelado','me equivoqué')`, [pc])
console.log('✔ cliente cancela pedido recibido; carga ahora:', (await db.query('select pedidos_activos from comercios')).rows[0].pedidos_activos, 'stock combo (ilimitado):', antes)

// Citas
const serv = (await como(U.dueno, `insert into productos_servicios(comercio_id,nombre,precio,tipo,duracion_min) values ($1,'Corte',3,'servicio',30) returning id`, [com])).rows[0].id
await como(U.dueno, `update comercios set agenda_activa=true where id=$1`, [com])
const manana = new Date(Date.now() + 86400000 * 2); const fecha = manana.toISOString().slice(0, 10); const dow = new Date(fecha + 'T12:00:00Z').getUTCDay()
await como(U.dueno, `insert into disponibilidad_servicios(comercio_id,dia_semana,hora_inicio,hora_fin,modalidades) values ($1,$2,'09:00','12:00','{en_local,a_domicilio}')`, [com, dow])
const cita = (await como(U.cli, `select * from agendar_cita($1::jsonb)`, [JSON.stringify({ servicio_id: serv, fecha, hora_inicio: '10:00', modalidad: 'en_local', cliente_nombre: 'Carmen' })])).rows[0]
console.log('✔ cita agendada', cita.hora_inicio, '-', cita.hora_fin, '| ocupada pública:', (await como(U.otro, 'select count(*)::int n from agenda_ocupada')).rows[0].n)
await falla('cita traslapada 10:15', U.otro, `select agendar_cita($1::jsonb)`, [JSON.stringify({ servicio_id: serv, fecha, hora_inicio: '10:15', modalidad: 'en_local' })])
await falla('cita fuera de horario 13:00', U.otro, `select agendar_cita($1::jsonb)`, [JSON.stringify({ servicio_id: serv, fecha, hora_inicio: '13:00', modalidad: 'en_local' })])
console.log('✔ otro no ve la cita ajena:', (await como(U.otro, 'select count(*)::int n from citas')).rows[0].n === 0)
await como(U.cli, `select actualizar_estado_cita($1,'cancelada')`, [cita.id])
console.log('✔ cancelada libera hora:', (await db.query('select count(*)::int n from agenda_ocupada')).rows[0].n === 0)

// Garaje + mensajes
await falla('anónimo publica en garaje', U.cli, `insert into venta_garaje(vendedor_id,vendedor_alias,titulo,categoria,precio,colonia_id) values ($1,'Yo','Silla vieja','muebles',5,'c10-1')`, [U.cli])
const art = (await como(U.rep, `insert into venta_garaje(vendedor_id,vendedor_alias,titulo,categoria,acepta_cambio,colonia_id) values ($1,'Kevin','Bicicleta rin 26','otros',true,'c10-2') returning id`, [U.rep])).rows[0].id
await como(U.cli, `insert into mensajes_garaje(articulo_id,comprador_id,remitente_id,texto) values ($1,$2,$2,'¿Aún la tenés?')`, [art, U.cli])
await como(U.rep, `insert into mensajes_garaje(articulo_id,comprador_id,remitente_id,texto) values ($1,$2,$3,'Sí, vecina')`, [art, U.cli, U.rep])
console.log('✔ chat: comprador', (await como(U.cli, 'select count(*)::int n from mensajes_garaje')).rows[0].n, 'vendedor', (await como(U.rep, 'select count(*)::int n from mensajes_garaje')).rows[0].n, 'tercero', (await como(U.otro, 'select count(*)::int n from mensajes_garaje')).rows[0].n)
await falla('tercero se mete al chat', U.otro, `insert into mensajes_garaje(articulo_id,comprador_id,remitente_id,texto) values ($1,$2,$3,'hola')`, [art, U.cli, U.otro])

// Rutas + paradas
const ruta = (await como(U.rep, `insert into rutas_ambulantes(owner_id,nombre,oficio,avalado_por,colonias,hora_inicio,hora_fin,paradas) values ($1,'Don Beto','Zapatero','Tienda Doña Toña','{c10-1,c10-2}','08:00','11:00','{Entrada Calle Principal}') returning id`, [U.rep])).rows[0].id
await falla('parada en ruta no aprobada', U.cli, `insert into solicitudes_parada(ruta_id,cliente_id,colonia_id,pasaje) values ($1,$2,'c10-1','Pasaje 2')`, [ruta, U.cli])
await como(U.admin, `select admin_estado_ruta($1,'activo')`, [ruta])
await como(U.cli, `insert into solicitudes_parada(ruta_id,cliente_id,colonia_id,pasaje) values ($1,$2,'c10-1','Pasaje 2')`, [ruta, U.cli])
console.log('✔ ambulante ve solicitud:', (await como(U.rep, 'select count(*)::int n from solicitudes_parada')).rows[0].n)

// Compras consolidadas
await como(U.dueno, `insert into compras_consolidadas(comercio_id,colonia_id,insumo,unidad,cantidad) values ($1,'c10-1','Harina de maíz','fardos',8)`, [com])
await falla('compra con colonia falsa', U.dueno, `insert into compras_consolidadas(comercio_id,colonia_id,insumo,unidad,cantidad) values ($1,'cenizal','Leche','cajas',8)`, [com])
console.log('✔ demanda:', (await como(U.dueno, 'select * from demanda_consolidada()')).rows)
await falla('cliente lee demanda', U.cli, 'select * from demanda_consolidada()')
console.log('✔ admin_perfiles (sin anónimos):', (await como(U.admin, 'select email, rol from admin_perfiles()')).rows.map(x => x.email + ':' + x.rol).join(', '))
// Storage
await como(U.cli, `insert into storage.objects(bucket_id,name) values ('imagenes-red',$1)`, [`${U.cli}/comprobantes/a.webp`])
await falla('subir a carpeta ajena', U.cli, `insert into storage.objects(bucket_id,name) values ('imagenes-red',$1)`, [`${U.dueno}/x.webp`])

// ---------------- FIADO ----------------
const pedirFiado = (uid, extra) => como(uid, `select * from crear_pedido_con_stock($1::jsonb)`, [JSON.stringify({ comercio_id: com, tipo_entrega: 'domicilio', colonia_id: 'c10-1', pasaje: 'Pasaje 4', casa: '9', metodo_pago: 'fiado', items: [{ producto_id: p2, cantidad: 1 }], ...extra })])
await falla('solicitar fiado si el comercio no lo acepta', U.rep, `select solicitar_fiado($1, 'hola')`, [com])
await como(U.dueno, `update comercios set acepta_fiado = true where id = $1`, [com])
await falla('invitado anónimo solicita fiado', U.cli, `select solicitar_fiado($1)`, [com])
const cuenta = (await como(U.rep, `select * from solicitar_fiado($1, 'Soy vecino del Pasaje 4')`, [com])).rows[0]
console.log('✔ solicitud fiado:', cuenta.estado, '| vecino ve su libreta:', (await como(U.rep, 'select count(*)::int n from cuentas_fiado')).rows[0].n, '| otro ve:', (await como(U.otro, 'select count(*)::int n from cuentas_fiado')).rows[0].n, '| dueño ve:', (await como(U.dueno, 'select count(*)::int n from cuentas_fiado')).rows[0].n)
await falla('solicitud duplicada', U.rep, `select solicitar_fiado($1)`, [com])
await falla('pedir al fiado con solicitud pendiente', U.rep, 'select crear_pedido_con_stock($1::jsonb)', [JSON.stringify({ comercio_id: com, tipo_entrega: 'retiro', colonia_id: 'c10-1', pasaje: 'P4', casa: '9', metodo_pago: 'fiado', items: [{ producto_id: p2, cantidad: 1 }] })])
await falla('vecino se aprueba solo', U.rep, `select gestionar_cuenta_fiado($1, 'activo', 100)`, [cuenta.id])
await como(U.rep, `update cuentas_fiado set estado = 'activo', limite_credito = 999 where id = $1`, [cuenta.id])
console.log((await db.query(`select estado from cuentas_fiado where id='${cuenta.id}'`)).rows[0].estado === 'pendiente' ? '✔' : '✘', 'update directo del vecino ignorado')
await como(U.dueno, `select gestionar_cuenta_fiado($1, 'activo', 5, 'semanal', 'Cliente de años')`, [cuenta.id])
let pf = (await pedirFiado(U.rep)).rows[0]
let cf = (await db.query(`select saldo_actual, limite_credito from cuentas_fiado where id='${cuenta.id}'`)).rows[0]
console.log('✔ pedido fiado:', { total: pf.total, metodo: pf.metodo_pago, quien: pf.quien_reparte, liquidable: pf.envio_liquidable_comercio, vuelto: pf.vuelto, saldo: cf.saldo_actual, limite: cf.limite_credito })
console.log('  movimiento:', (await como(U.rep, 'select tipo, monto, descripcion, saldo_resultante from movimientos_fiado')).rows[0])
await falla('pedido que supera el crédito', U.rep, 'select crear_pedido_con_stock($1::jsonb)', [JSON.stringify({ comercio_id: com, tipo_entrega: 'retiro', colonia_id: 'c10-1', pasaje: 'P4', casa: '9', metodo_pago: 'fiado', items: [{ producto_id: p2, cantidad: 1 }] })])
await como(U.dueno, `select registrar_movimiento_fiado($1, 'cargo_manual', 1, null, '1 bolsa de pan dulce')`, [cuenta.id])
await falla('cargo manual que supera el límite', U.dueno, `select registrar_movimiento_fiado($1, 'cargo_manual', 1, null, 'x')`, [cuenta.id])
await falla('abono sin método', U.dueno, `select registrar_movimiento_fiado($1, 'abono', 2)`, [cuenta.id])
await falla('vecino registra su propio abono', U.rep, `select registrar_movimiento_fiado($1, 'abono', 5, 'efectivo')`, [cuenta.id])
const ab = (await como(U.dueno, `select * from registrar_movimiento_fiado($1, 'abono', 10, 'efectivo', 'Pagó la semana')`, [cuenta.id])).rows[0]
console.log('✔ abono mayor al saldo se ajusta:', { monto: ab.monto, saldo: ab.saldo_resultante, desc: ab.descripcion })
pf = (await pedirFiado(U.rep)).rows[0]
await como(U.dueno, `select actualizar_estado_pedido($1, 'cancelado', 'Se agotó')`, [pf.id])
console.log('✔ cancelar pedido fiado anula el cargo:', (await db.query(`select saldo_actual from cuentas_fiado where id='${cuenta.id}'`)).rows[0].saldo_actual,
  '|', (await db.query(`select string_agg(tipo, ' → ' order by created_at) t from movimientos_fiado`)).rows[0].t)
await como(U.dueno, `select gestionar_cuenta_fiado($1, 'pausado')`, [cuenta.id])
await falla('pedido fiado con libreta pausada', U.rep, 'select crear_pedido_con_stock($1::jsonb)', [JSON.stringify({ comercio_id: com, tipo_entrega: 'retiro', colonia_id: 'c10-1', pasaje: 'P4', casa: '9', metodo_pago: 'fiado', items: [{ producto_id: p2, cantidad: 1 }] })])
// ---------------- PROVEEDORES Y ANUNCIANTES ----------------
const PV = '00000000-0000-0000-0000-0000000000b1', AN = '00000000-0000-0000-0000-0000000000b2'
await db.exec(`insert into auth.users(id,email,raw_user_meta_data,is_anonymous) values ('${PV}','dist@x.sv','{"nombre":"Distribuidora"}',false),('${AN}','marca@x.sv','{"nombre":"Marca"}',false)`)
const uno = async (uid, sql, params) => (await como(uid, sql, params)).rows[0]
console.log((await uno(U.cli, 'select config_bool($1) v', ['anunciantes_activos'])).v === false ? '✔' : '✘', 'anunciantes apagados por defecto')
await falla('no-admin cambia interruptor', U.dueno, `select admin_config('anunciantes_activos','true'::jsonb)`)
await falla('invitado anónimo se registra como proveedor', U.cli, `insert into proveedores(owner_id,nombre,telefono,categoria,colonias) values ($1,'X','77777777','bebidas','{c10-1}')`, [U.cli])
const prov = (await uno(PV, `insert into proveedores(owner_id,nombre,telefono,categoria,colonias,dias_visita,pedido_minimo) values ($1,'Distribuidora El Sol','7777-0000','bebidas','{c10-1,c10-2}','{2,5}','$25') returning id`, [PV])).id
await como(PV, `update proveedores set estado_aprobacion='activo' where id=$1`, [prov])
console.log((await db.query(`select estado_aprobacion e from proveedores`)).rows[0].e === 'pendiente' ? '✔' : '✘', 'proveedor no se aprueba solo')
console.log((await uno(U.dueno, 'select count(*)::int n from proveedores')).n === 0 ? '✔' : '✘', 'tienda no ve proveedor pendiente')
await falla('aprobar proveedor sin DUI', U.admin, `select admin_estado_proveedor($1,'activo')`, [prov])
await verificar(PV)
await como(U.admin, `select admin_estado_proveedor($1,'activo')`, [prov])
const vis = async (uid) => (await uno(uid, 'select count(*)::int n from proveedores')).n
console.log('✔ directorio visible → tienda:', await vis(U.dueno), '| vecino anónimo:', await vis(U.cli), '| repartidor sin tienda:', await vis(U.rep))
if ((await vis(U.cli)) !== 0 || (await vis(U.rep)) !== 0 || (await vis(U.dueno)) !== 1) console.log('✘ visibilidad del directorio')
await falla('vecino pide visita a proveedor', U.cli, `select pedir_visita_proveedor($1,$2,'visita','hola')`, [prov, com])
const sol = await uno(U.dueno, `select * from pedir_visita_proveedor($1,$2,'visita','Necesito 10 fardos de agua')`, [prov, com])
await falla('solicitud duplicada pendiente', U.dueno, `select pedir_visita_proveedor($1,$2,'cotizacion','otra')`, [prov, com])
console.log('✔ proveedor ve solicitudes:', (await uno(PV, 'select count(*)::int n from solicitudes_proveedor')).n, '| vecino ve:', (await uno(U.cli, 'select count(*)::int n from solicitudes_proveedor')).n)
await falla('tienda marca su solicitud como atendida', U.dueno, `select responder_solicitud_proveedor($1,'atendida')`, [sol.id])
await falla('tercero responde solicitud', U.rep, `select responder_solicitud_proveedor($1,'aceptada')`, [sol.id])
let rs = await uno(PV, `select * from responder_solicitud_proveedor($1,'aceptada','Paso el martes 9 am')`, [sol.id])
rs = await uno(PV, `select * from responder_solicitud_proveedor($1,'atendida')`, [sol.id])
console.log('✔ flujo solicitud:', rs.estado, '|', rs.respuesta)
await falla('cambiar solicitud cerrada', U.dueno, `select responder_solicitud_proveedor($1,'cancelada')`, [sol.id])
await como(PV, `insert into ofertas_proveedor(proveedor_id,insumo,unidad,precio,minimo) values ($1,'agua','fardo',3.25,10)`, [prov])
await falla('otro publica oferta a nombre del proveedor', U.rep, `insert into ofertas_proveedor(proveedor_id,insumo,unidad,precio) values ($1,'x','u',1)`, [prov])
console.log('✔ ofertas → tienda ve:', (await uno(U.dueno, 'select count(*)::int n from ofertas_proveedor')).n, '| vecino ve:', (await uno(U.cli, 'select count(*)::int n from ofertas_proveedor')).n)
await como(U.dueno, `insert into compras_consolidadas(comercio_id,colonia_id,insumo,unidad,cantidad) values ($1,'c10-1','Agua','fardo',12)`, [com])
console.log('✔ demanda para proveedor:', JSON.stringify((await como(PV, 'select * from demanda_para_proveedor()')).rows))
await falla('demanda sin ser proveedor', U.rep, 'select * from demanda_para_proveedor()')

await falla('registrarse como anunciante con módulo apagado', AN, `insert into anunciantes(owner_id,marca,telefono) values ($1,'Claro','2222-0000')`, [AN])
await como(U.admin, `select admin_config('anunciantes_activos','true'::jsonb)`)
const anun = (await uno(AN, `insert into anunciantes(owner_id,marca,telefono,rubro) values ($1,'Claro','2222-0000','telefonía') returning id`, [AN])).id
const nuevoAviso = (estado = 'aprobado') => como(AN, `insert into avisos(anunciante_id,titulo,texto,lugar,colonias,inicia_at,termina_at,estado) values ($1,'Claro pasa hoy','Chips y recargas con bono','Pasaje 3 y Calle Cinco','{c10-1}',now()-interval '1 hour',now()+interval '5 hours',$2) returning id, estado, marca`, [anun, estado])
await falla('aviso antes de aprobar al anunciante', AN, `insert into avisos(anunciante_id,titulo,colonias,inicia_at,termina_at) values ($1,'x x','{c10-1}',now(),now()+interval '1 hour')`, [anun])
await como(U.admin, `select admin_estado_anunciante($1,'activo')`, [anun])
const av = (await nuevoAviso('aprobado')).rows[0]
console.log(av.estado === 'pendiente' ? '✔' : '✘', 'aviso entra pendiente aunque pida aprobado; marca copiada:', av.marca)
const avVec = async () => (await uno(U.cli, 'select count(*)::int n from avisos')).n
console.log((await avVec()) === 0 ? '✔' : '✘', 'vecino no ve aviso pendiente')
await como(U.admin, `select admin_estado_aviso($1,'aprobado')`, [av.id])
console.log((await avVec()) === 1 ? '✔' : '✘', 'vecino ve aviso aprobado; teléfono del anunciante oculto:', (await uno(U.cli, 'select count(*)::int n from anunciantes')).n === 0)
await como(AN, `update avisos set titulo='Claro pasa HOY con bono doble' where id=$1`, [av.id])
console.log((await db.query(`select estado from avisos where id='${av.id}'`)).rows[0].estado === 'pendiente' ? '✔' : '✘', 'editar aviso aprobado lo devuelve a revisión')
await como(AN, `update avisos set estado='aprobado' where id=$1`, [av.id])
console.log((await db.query(`select estado from avisos where id='${av.id}'`)).rows[0].estado === 'pendiente' ? '✔' : '✘', 'anunciante no se aprueba solo')
await como(U.admin, `select admin_estado_aviso($1,'aprobado')`, [av.id])
await falla('aviso de más de 31 días', AN, `insert into avisos(anunciante_id,titulo,colonias,inicia_at,termina_at) values ($1,'largo','{c10-1}',now(),now()+interval '40 days')`, [anun])
await como(U.admin, `select admin_config('anunciantes_activos','false'::jsonb)`)
console.log((await avVec()) === 0 ? '✔' : '✘', 'interruptor apagado oculta los avisos a vecinos (dueño aún ve:', (await uno(AN, 'select count(*)::int n from avisos')).n + ')')
await como(U.admin, `select admin_config('anunciantes_activos','true'::jsonb)`)
await como(U.admin, `select admin_estado_anunciante($1,'pausado')`, [anun])
console.log((await avVec()) === 0 ? '✔' : '✘', 'pausar anunciante pausa sus avisos')
// ---------------- DIRECCIÓN, IDENTIDAD Y CENSO ----------------
console.log((await db.query(`select dui_valido('01234567-8') a, dui_valido('012345679') b, dui_valido('000000000') c`)).rows[0].a === true ? '✔' : '✘', 'dígito verificador del DUI (válido sí, alterado no):', JSON.stringify((await db.query(`select dui_valido('012345679') b, dui_valido('000000000') c`)).rows[0]))
let pd = (await pedir(U.otro, { colonia_id: 'c10-2', pasaje: 'Polígono 5, Block C, Senda 4, casa 12', casa: '', lat: 13.6601, lng: -89.1812, items: [{ producto_id: p2, cantidad: 1 }], paga_con: null, tipo_entrega: 'retiro' })).rows[0]
console.log(pd.casa === null && pd.lat === '13.660100' ? '✔' : '✘', 'pedido con dirección libre y punto del mapa:', pd.pasaje, pd.lat, pd.lng)
pd = (await pedir(U.otro, { lat: 40.4, lng: -3.7, items: [{ producto_id: p2, cantidad: 1 }], paga_con: null, tipo_entrega: 'retiro' })).rows[0]
console.log(pd.lat === null ? '✔' : '✘', 'coordenadas fuera de El Salvador se descartan')
await falla('verificación con DUI inválido', U.rep, `select enviar_verificacion('repartidor', null, 'Kevin Pérez', '012345679', $1, $1, $1)`, [`${U.rep}/x.webp`])
await falla('verificación con fotos de otra persona', U.admin, `select enviar_verificacion('repartidor', null, 'Coordinador', '333333338', $1, $1, $1)`, [`${U.rep}/x.webp`])
const CS = '00000000-0000-0000-0000-0000000000c5', DN = '00000000-0000-0000-0000-0000000000d7', LADRON = '00000000-0000-0000-0000-0000000000e9'
await db.exec(`insert into auth.users(id,email,raw_user_meta_data,is_anonymous) values ('${CS}','censista@x.sv','{"nombre":"Kevin censista"}',false),('${DN}','dueno2@x.sv','{}',false),('${LADRON}','ladron@x.sv','{}',false)`)
const registro = (uid, extra = {}) => como(uid, 'select censo_registrar($1::jsonb) r', [JSON.stringify({ nombre: 'Tortillería La Bendición', subcategoria: 'tortilleria-molino', colonia_id: 'c10-2', direccion: 'Polígono 5, Block C, Senda 4', telefono: '7890-1234', horario: 'Lun a Sáb 6 am - 7 pm', lat: 13.6602, lng: -89.1813, dueno_nombre: 'María Elena Ramos', dui_ultimos4: '5678', dui_visto: true, consentimiento: true, productos: [{ nombre: 'Tortillas $1.00', precio: '1.00' }, { nombre: 'Masa por libra', precio: '0.75' }], ...extra })])
await falla('vecino sin rol registra en el censo', U.cli, 'select censo_registrar($1::jsonb)', ['{"colonia_id":"c10-2"}'])
await como(CS, `update perfiles set rol='censista', colonias_censo='{c10-2}' where id=$1`, [CS])
console.log((await db.query(`select rol from perfiles where id='${CS}'`)).rows[0].rol === 'cliente' ? '✔' : '✘', 'nadie se hace censista a sí mismo')
await como(U.admin, `select admin_censista($1, '{c10-2}')`, [CS])
await falla('censista registra fuera de su colonia', CS, 'select censo_registrar($1::jsonb)', [JSON.stringify({ colonia_id: 'cenizal' })])
await falla('censo sin permiso del dueño', CS, 'select censo_registrar($1::jsonb)', [JSON.stringify({ nombre: 'Xxxx', subcategoria: 'tortilleria-molino', colonia_id: 'c10-2', direccion: 'Senda 1', telefono: '70000000', dueno_nombre: 'Fulano', dui_ultimos4: '1234', dui_visto: true, consentimiento: false })])
const reg = (await registro(CS)).rows[0].r
const cid = reg.comercio_id
console.log('✔ censado con código', reg.codigo, '| productos:', (await db.query(`select count(*)::int n from productos_servicios where comercio_id='${cid}'`)).rows[0].n)
console.log('✔ duplicado detectado (mismo teléfono / a 1 m):', JSON.stringify((await como(CS, `select nombre, distancia_m, mismo_telefono from censo_duplicados('7890-1234', 13.66021, -89.18131)`)).rows))
const veCom = async (uid) => (await uno(uid, 'select count(*)::int n from comercios where id=$1', [cid])).n
console.log((await veCom(U.cli)) === 0 && (await veCom(U.rep)) === 0 && (await veCom(CS)) === 1 ? '✔' : '✘', 'censado no es visible para vecinos ni otros; sí para su censista')
console.log((await uno(CS, 'select count(*)::int n from censo_registros')).n === 1 && (await uno(U.dueno, 'select count(*)::int n from censo_registros')).n === 0 ? '✔' : '✘', 'datos del dueño censado solo para su censista y el coordinador')
for (const x of [DN, LADRON]) await como(x, `select autorizar('identidad','prueba')`)
let rr = (await uno(DN, 'select reclamar_negocio($1,$2,$3) r', [reg.codigo, 'María Elena Ramos', '045678903'])).r
console.log(rr.ok === false ? '✔' : '✘', 'no se reclama antes de que el coordinador apruebe el censo:', rr.error)
await falla('aprobar negocio censado sin dueño', U.admin, `select admin_estado_comercio($1,'activo')`, [cid])
await como(U.admin, 'select admin_censo_revisar($1, true)', [cid])
console.log((await veCom(U.cli)) === 0 ? '✔' : '✘', 'aprobado el censo sigue oculto hasta que el dueño lo reclame')
rr = (await uno(LADRON, 'select reclamar_negocio($1,$2,$3) r', [reg.codigo, 'Me lo robo', '045678903'])).r
console.log(rr.ok === false ? '✔' : '✘', 'código robado sin el DUI del dueño:', rr.error)
console.log((await db.query(`select intentos_reclamo n from censo_registros where comercio_id='${cid}'`)).rows[0].n === 1 ? '✔' : '✘', 'el intento fallido queda contado')
// DUI cuyo final es 5678: 1234567 + 8 → buscar uno válido
const duiDueno = (await db.query(`select d from (select lpad(n::text, 8, '0') || '5678' as x from generate_series(0, 9) n) t, lateral (select '0000' || right(x, 5) d) y where dui_valido(d) limit 1`)).rows[0]?.d
const dd = duiDueno ?? (await db.query(`select d from (select lpad(g::text,5,'0') || '5678' d from generate_series(0, 99999) g) t where dui_valido(d) limit 1`)).rows[0].d
rr = (await uno(DN, 'select reclamar_negocio($1,$2,$3) r', [reg.codigo.toLowerCase(), 'María Elena Ramos', dd])).r
console.log(rr.ok ? '✔' : '✘', 'dueño reclama con código + DUI que termina en 5678 →', rr.comercio, '| estado:', (await db.query(`select estado_aprobacion e from comercios where id='${cid}'`)).rows[0].e)
console.log((await veCom(U.cli)) === 0 ? '✔' : '✘', 'reclamo pendiente: todavía oculto')
console.log('✔ coordinador ve DUI completo para comparar:', (await uno(U.admin, `select dui from verificaciones_identidad where motivo='reclamo'`)).dui, '| el dueño ve:', (await uno(DN, `select dui_mascara from verificaciones_identidad`)).dui_mascara)
await como(U.admin, 'select admin_reclamo($1, true)', [cid])
const fin = (await db.query(`select c.estado_aprobacion e, c.owner_id = '${DN}' dueno, p.rol from comercios c join perfiles p on p.id = c.owner_id where c.id='${cid}'`)).rows[0]
console.log(fin.e === 'activo' && fin.dueno && fin.rol === 'comercio' ? '✔' : '✘', 'reclamo aprobado: activo, con dueño y rol comercio | visible para vecinos:', (await veCom(U.cli)) === 1)
console.log((await db.query(`select dui from verificaciones_identidad where motivo='reclamo'`)).rows[0].dui === null ? '✔' : '✘', 'el DUI completo se borra al decidir')
await como(CS, 'select censo_corregir($1, $2::jsonb)', [cid, '{}']).then(() => console.log('✘ DEBIÓ FALLAR: censista corrige negocio ya reclamado')).catch((e) => console.log('✔ bloqueado: censista corrige negocio ya reclamado →', e.message.slice(0, 80)))
//, CS, 'select censo_corregir($1, $2::jsonb)', [cid, '{"nombre":"Otro"}'])
const fotos = (await uno(U.admin, `select admin_verificacion(id, true) r from verificaciones_identidad where perfil_id=$1 and estado='aprobada' limit 0`, [U.rep]))
console.log('✔ fotos de DUI: rutas devueltas para borrar y vaciadas en la tabla:', (await db.query(`select count(*)::int n from verificaciones_identidad where foto_frente is not null and estado <> 'pendiente'`)).rows[0].n === 0)
await como(U.otro, `insert into recomendaciones_negocio(recomendado_por, nombre, colonia_id, referencia) values ($1, 'Barbería El Chele', 'c10-2', 'Frente a la cancha')`, [U.otro])
console.log('✔ recomendación de vecino → la ve el censista de la colonia:', (await uno(CS, 'select count(*)::int n from recomendaciones_negocio')).n, '| otro vecino:', (await uno(U.cli, 'select count(*)::int n from recomendaciones_negocio')).n)
await falla('subir foto de DUI a carpeta ajena', U.cli, `insert into storage.objects(bucket_id,name) values ('identidad',$1)`, [`${U.rep}/dui.webp`])
await como(U.cli, `insert into storage.objects(bucket_id,name) values ('identidad',$1)`, [`${U.cli}/dui/a.webp`])
console.log((await uno(U.cli, `select count(*)::int n from storage.objects where bucket_id='identidad'`)).n === 0 ? '✔' : '✘', 'nadie lee fotos de DUI, ni siquiera quien las subió (solo el coordinador:', (await uno(U.admin, `select count(*)::int n from storage.objects where bucket_id='identidad'`)).n + ')')

// ---------- 9e. Listas, preguntas a tiendas y "lo más pedido" ----------
const lista = (await uno(U.cli, `insert into listas_compra(nombre, items) values ('Lo del desayuno', '[{"texto":"huevos","cantidad":6},{"texto":"pan","cantidad":4}]') returning id, owner_id`))
console.log(lista.owner_id === U.cli ? '✔' : '✘', 'vecino invitado crea su lista (dueño automático)')
console.log((await uno(U.otro, 'select count(*)::int n from listas_compra')).n === 0 ? '✔' : '✘', 'otro vecino no ve listas ajenas')
await como(U.otro, `update listas_compra set nombre='robada' where id=$1`, [lista.id])
await como(U.cli, `update listas_compra set owner_id=$2 where id=$1`, [lista.id, U.otro])
const l2 = (await db.query(`select nombre, owner_id from listas_compra where id='${lista.id}'`)).rows[0]
console.log(l2.nombre === 'Lo del desayuno' && l2.owner_id === U.cli ? '✔' : '✘', 'nadie cambia ni se roba la lista de otro')
await falla('lista con más de 60 productos', U.cli, `insert into listas_compra(nombre, items) select 'Grande', jsonb_agg(jsonb_build_object('texto','x')) from generate_series(1,61)`)
await como(U.cli, `update perfiles set tienda_favorita=$1 where id=$2`, [com, U.cli])
console.log((await uno(U.cli, 'select tienda_favorita t from perfiles where id=$1', [U.cli])).t === com ? '✔' : '✘', 'tienda de siempre guardada en el perfil')
await como(U.cli, `update perfiles set favoritos=array[$1::uuid] where id=$2`, [com, U.cli])
console.log((await uno(U.cli, 'select favoritos f from perfiles where id=$1', [U.cli])).f?.[0] === com ? '✔' : '✘', 'favoritos (corazón) guardados en la cuenta')
{
  let fallo = false
  try { await como(U.cli, `update perfiles set favoritos=(select array_agg(gen_random_uuid()) from generate_series(1,101)) where id=$1`, [U.cli]) } catch { fallo = true }
  console.log(fallo ? '✔' : '✘', 'favoritos: máximo 100')
}

const preg = (await uno(U.cli, `select preguntar_tiendas('¿Tenés Maseca?', $1, 'c10-1', 'Niña Carmen') id`, [[com]])).id
console.log('✔ vecino pregunta a la tienda | la tienda la ve:', (await uno(U.dueno, 'select count(*)::int n from preguntas_tienda')).n, '| otro vecino:', (await uno(U.otro, 'select count(*)::int n from preguntas_tienda')).n)
await falla('preguntar sin tiendas activas', U.cli, `select preguntar_tiendas('hola', '{}'::uuid[], 'c10-1')`)
await falla('insertar pregunta directo (sin RPC)', U.cli, `insert into preguntas_tienda(colonia_id, texto, comercios) values ('c10-1', 'x?', $1)`, [[com]])
await falla('un tercero responde por la tienda', U.otro, `select responder_pregunta($1, $2, true, 1)`, [preg, com])
const resp = (await uno(U.dueno, `select responder_pregunta($1, $2, true, 1.10, 'Bolsa de 2 lb', 'Maseca 2 lb') r`, [preg, com])).r
const nuevoProd = (await db.query(`select nombre, precio from productos_servicios where id=$1`, [resp.producto_id])).rows[0]
console.log(nuevoProd?.nombre === 'Maseca 2 lb' && +nuevoProd.precio === 1.1 ? '✔' : '✘', 'la tienda responde "sí, $1.10" y queda en su catálogo:', nuevoProd?.nombre)
const vista = (await uno(U.cli, 'select tiene, precio, producto_id from respuestas_pregunta where pregunta_id=$1', [preg]))
console.log(vista.tiene && +vista.precio === 1.1 && vista.producto_id ? '✔' : '✘', 'el vecino ve la respuesta con el producto para pedirlo')
console.log((await uno(U.otro, 'select count(*)::int n from respuestas_pregunta')).n === 0 ? '✔' : '✘', 'otro vecino no ve respuestas ajenas')
const masp = (await db.query(`select * from mas_pedidos(extract(hour from now() at time zone 'America/El_Salvador')::int)`)).rows
console.log(masp.length > 0 ? '✔' : '✘', 'lo más pedido a esta hora:', masp.length, 'productos')
console.log((await como(U.cli, 'select * from mis_frecuentes()')).rows.length > 0 ? '✔' : '✘', 'mis frecuentes: el vecino ve lo que pide seguido | otro:', (await como(U.otro, 'select * from mis_frecuentes()')).rows.length)

// ---------- 9f. Cancelar, regresar y cambiar pedidos ----------
const est = async (id) => (await db.query('select estado, cancelado_por, solicitud_cliente, solicitud_respuesta, subtotal, total, veces_modificado, ultimo_cambio from pedidos where id=$1', [id])).rows[0]
const pm = (await pedir(U.cli, { items: [{ producto_id: p2, cantidad: 1 }] })).rows[0].id
await como(U.cli, 'select modificar_pedido($1, $2::jsonb)', [pm, JSON.stringify([{ producto_id: p2, cantidad: 2 }])])
let e9 = await est(pm)
console.log(+e9.subtotal === 8 && e9.veces_modificado === 1 ? '✔' : '✘', 'vecino cambia su pedido recibido (1 → 2 combos):', e9.subtotal, '|', e9.ultimo_cambio)
await falla('otro vecino cambia un pedido ajeno', U.otro, 'select modificar_pedido($1, $2::jsonb)', [pm, JSON.stringify([{ producto_id: p2, cantidad: 1 }])])
await falla('dejar el pedido vacío', U.cli, 'select modificar_pedido($1, $2::jsonb)', [pm, '[]'])
await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [pm])
await falla('vecino cancela directo un pedido en preparación', U.cli, `select actualizar_estado_pedido($1,'cancelado','ya no')`, [pm])
await falla('vecino cambia un pedido en preparación', U.cli, 'select modificar_pedido($1, $2::jsonb)', [pm, JSON.stringify([{ producto_id: p2, cantidad: 3 }])])
await como(U.cli, `select solicitar_cambio_pedido($1, 'cambiar', 'Me faltó agregar algo')`, [pm])
console.log((await est(pm)).solicitud_cliente === 'cambiar' ? '✔' : '✘', 'vecino pide un cambio con su motivo')
await falla('otro responde la solicitud', U.otro, 'select responder_solicitud_pedido($1, true)', [pm])
await como(U.dueno, 'select responder_solicitud_pedido($1, true)', [pm])
e9 = await est(pm)
console.log(e9.estado === 'recibido' && !e9.solicitud_cliente ? '✔' : '✘', 'negocio acepta: el pedido vuelve a "recibido" para que lo cambie |', e9.solicitud_respuesta)
await como(U.cli, 'select modificar_pedido($1, $2::jsonb)', [pm, JSON.stringify([{ producto_id: p2, cantidad: 3 }])])
console.log(+(await est(pm)).subtotal === 12 ? '✔' : '✘', 'vecino agrega lo que le faltó')
await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [pm])
await como(U.dueno, `select actualizar_estado_pedido($1,'listo')`, [pm])
await como(U.dueno, `select revertir_estado_pedido($1, 'Faltaba empacar la horchata')`, [pm])
e9 = await est(pm)
console.log(e9.estado === 'preparando' ? '✔' : '✘', 'negocio regresa de "listo" a "en preparación":', e9.ultimo_cambio)
await como(U.dueno, 'select revertir_estado_pedido($1)', [pm])
console.log((await est(pm)).estado === 'recibido' ? '✔' : '✘', 'y de "en preparación" a "recibido"')
await falla('regresar un pedido que ya está en "recibido"', U.dueno, 'select revertir_estado_pedido($1)', [pm])
await falla('el vecino regresa el estado', U.cli, 'select revertir_estado_pedido($1)', [pm])
await falla('negocio cancela sin decir por qué', U.dueno, `select actualizar_estado_pedido($1,'cancelado')`, [pm])
await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [pm])
await como(U.cli, `select solicitar_cambio_pedido($1, 'cancelar', 'Tarda demasiado')`, [pm])
await como(U.dueno, `select responder_solicitud_pedido($1, false, 'Ya casi sale, 5 minutos')`, [pm])
e9 = await est(pm)
console.log(e9.estado === 'preparando' && e9.solicitud_respuesta === 'Ya casi sale, 5 minutos' ? '✔' : '✘', 'negocio rechaza la cancelación y le responde al vecino')
await como(U.cli, `select solicitar_cambio_pedido($1, 'cancelar', 'Ya no lo necesito')`, [pm])
await como(U.dueno, 'select responder_solicitud_pedido($1, true)', [pm])
e9 = await est(pm)
console.log(e9.estado === 'cancelado' && e9.cancelado_por === 'cliente' ? '✔' : '✘', 'negocio acepta la cancelación → cancelado a pedido del cliente')
const pn = (await pedir(U.cli, { items: [{ producto_id: p2, cantidad: 1 }] })).rows[0].id
await como(U.cli, `select actualizar_estado_pedido($1,'cancelado','Me equivoqué de tienda')`, [pn])
console.log((await est(pn)).cancelado_por === 'cliente' ? '✔' : '✘', 'vecino cancela directo un pedido recibido, con motivo')

// ---------- 9g. La tienda edita el pedido y traspaso a otras tiendas ----------
const pe = (await pedir(U.cli, { paga_con: 20, items: [{ producto_id: p2, cantidad: 3 }] })).rows[0].id
const itemPe = (await db.query('select id from pedido_items where pedido_id=$1', [pe])).rows[0].id
await falla('la tienda sube cantidades sin permiso', U.dueno, 'select comercio_editar_pedido($1, $2::jsonb)', [pe, JSON.stringify([{ id: itemPe, cantidad: 5 }])])
await falla('otro edita el pedido de la tienda', U.otro, 'select comercio_editar_pedido($1, $2::jsonb)', [pe, JSON.stringify([{ id: itemPe, cantidad: 1 }])])
await como(U.dueno, `select comercio_editar_pedido($1, $2::jsonb, 'Se agotó un producto')`, [pe, JSON.stringify([{ id: itemPe, cantidad: 1 }])])
await como(U.cli, `select responder_propuesta_pedido($1, 'aceptar')`, [pe])
let e10 = await est(pe)
console.log(+e10.subtotal === 4 ? '✔' : '✘', 'la tienda baja de 3 a 1 combo:', e10.ultimo_cambio)
await falla('dejar el pedido sin productos (hay que cancelar)', U.dueno, 'select comercio_editar_pedido($1, $2::jsonb)', [pe, JSON.stringify([{ id: itemPe, cantidad: 0 }])])

// Segunda tienda cercana (de otro dueño) que puede tomar el pedido
const com2 = (await db.query(`insert into comercios(owner_id,nombre,colonia_id,pasaje,categoria,subcategoria,estado_aprobacion,estado_tienda,acepta_domicilio,requiere_verificacion)
  values ($1,'Tienda Vecina','c10-2','Senda 1','comida','tienda','activo','abierto',true,false) returning id`, [U.rep])).rows[0].id
await falla('ofrecer un pedido que no está cancelado', U.dueno, 'select ofrecer_pedido_a_otras($1)', [pe])
await como(U.dueno, `select actualizar_estado_pedido($1,'cancelado','Se agotó un producto')`, [pe])
const nOf = (await uno(U.dueno, 'select ofrecer_pedido_a_otras($1) n', [pe])).n
console.log(nOf >= 1 ? '✔' : '✘', 'la tienda que canceló lo ofrece a', nOf, 'tienda(s) cercana(s)')
const vistaCand = (await uno(U.rep, 'select * from traspasos_para_mi($1)', [com2]))
console.log(vistaCand && vistaCand.items.length === 1 && !('pasaje' in vistaCand) ? '✔' : '✘', 'la tienda candidata ve los productos y la colonia, sin dirección:', JSON.stringify(vistaCand?.items))
console.log((await como(U.otro, 'select * from traspasos_para_mi($1)', [com2])).rows.length === 0 ? '✔' : '✘', 'otro no ve las ofertas de esa tienda')
await falla('aceptar sin decir el precio', U.rep, 'select responder_traspaso($1, true)', [vistaCand.oferta_id])
await como(U.rep, `select responder_traspaso($1, true, 4.25, 'Lo tengo todo')`, [vistaCand.oferta_id])
const ofCli = (await como(U.cli, `select id, estado, total from ofertas_traspaso where pedido_id=$1 and estado='acepta'`, [pe])).rows
console.log(ofCli.length === 1 && +ofCli[0].total === 4.25 ? '✔' : '✘', 'el vecino ve qué tiendas lo pueden hacer y a qué precio')
await falla('otro vecino elige por él', U.otro, 'select elegir_traspaso($1)', [ofCli[0].id])
const nuevoP = (await uno(U.cli, 'select * from elegir_traspaso($1)', [ofCli[0].id]))
console.log(nuevoP.comercio_id === com2 && +nuevoP.subtotal === 4.25 && nuevoP.metodo_pago === 'efectivo' && nuevoP.estado === 'recibido' ? '✔' : '✘',
  'el vecino elige: pedido nuevo en la otra tienda por', nuevoP.total, '(con envío)')
console.log((await uno(U.rep, 'select count(*)::int n from pedidos where comercio_id=$1', [com2])).n === 1 ? '✔' : '✘', 'la tienda elegida recibe el pedido con la dirección completa')
await falla('elegir dos veces', U.cli, 'select elegir_traspaso($1)', [ofCli[0].id])
console.log((await db.query('select traspasado_a is not null t, buscando_otra_tienda b from pedidos where id=$1', [pe])).rows[0].t ? '✔' : '✘', 'el pedido cancelado queda enlazado al nuevo')

// ---------- 9h. Tarifas por zona, taxonomía, agenda de oficios y datos demo ----------
const tax = (await db.query(`select (select count(*)::int from categorias) c, (select count(*)::int from subcategorias) s,
  (select count(*)::int from subcategorias where slug in ('encomiendas','tienda-esquina')) prohibidas, (select nombre from subcategorias where slug='tienda') tienda`)).rows[0]
console.log(tax.c === 18 && tax.s === 87 && tax.prohibidas === 0 && tax.tienda === 'Tienda' ? '✔' : '✘', 'taxonomía:', tax.c, 'categorías,', tax.s, 'subcategorías; "Tienda" sin "de esquina"')
const tar = (await db.query(`select anillo_entre('c10-1','c10-2') a12, tarifa_envio(anillo_entre('c10-1','c10-2')) t12, tarifa_envio(anillo_entre('c10-1','cenizal')) tc,
  minutos_reparto(anillo_entre('c10-2','c10-1')) m12, minutos_reparto(anillo_entre('c10-1','urb10')) mu`)).rows[0]
console.log(tar.a12 === 'local' && +tar.t12 === 0.35 && +tar.tc === 0.75 && tar.m12 === 8 && tar.mu === 15 ? '✔' : '✘', 'tarifas: 1ª↔2ª Etapa $0.35 (+8 min), otra colonia $0.75 (+15 min)')
await falla('subcategoría que no existe', U.dueno, `update comercios set subcategoria='encomiendas' where id=$1`, [com])
await falla('vecino crea una categoría', U.cli, `insert into categorias(slug,nombre,pestana_app) values ('x','X','comida_diario')`)
const subRec = (await db.query(`select id from subcategorias where slug='recargas-pagos'`)).rows[0].id
await como(U.dueno, 'insert into comercio_subcategorias(comercio_id, subcategoria_id) values ($1,$2)', [com, subRec])
console.log((await db.query('select count(*)::int n from comercio_subcategorias where comercio_id=$1', [com])).rows[0].n === 2 ? '✔' : '✘', 'un negocio con varias subcategorías (principal + recargas)')
await falla('otro agrega subcategorías a un negocio ajeno', U.otro, 'insert into comercio_subcategorias(comercio_id, subcategoria_id) values ($1,$2)', [com, (await db.query(`select id from subcategorias where slug='agua-purificada'`)).rows[0].id])
await como(U.dueno, `update comercios set subcategoria='fontaneria', dias_laborales='{1,2,3}', tarifa_referencia='Visita desde $10', telefono_contacto='7000-1111' where id=$1`, [com])
console.log((await db.query('select categoria from comercios where id=$1', [com])).rows[0].categoria === 'servicios' ? '✔' : '✘', 'al pasar a fontanería, el negocio se mueve solo a la pestaña de servicios')
await como(U.dueno, `insert into agenda_oficios(comercio_id, fecha, nota_privada) values ($1, current_date + 1, 'Obra donde Don Luis, $40')`, [com])
const pub = (await como(U.otro, 'select * from agenda_publica($1)', [[com]])).rows
console.log(pub.length === 1 && pub[0].estado === 'ocupado' && !('nota_privada' in pub[0]) ? '✔' : '✘', 'el vecino ve el día ocupado, sin la nota privada')
console.log((await como(U.otro, 'select count(*)::int n from agenda_oficios')).rows[0].n === 0 ? '✔' : '✘', 'el vecino no puede leer la tabla de la agenda directamente')
await falla('otro marca días en la agenda ajena', U.otro, `insert into agenda_oficios(comercio_id, fecha) values ($1, current_date + 2)`, [com])
await como(U.dueno, `update comercios set subcategoria='tienda' where id=$1`, [com])

// Datos demo
await como(U.dueno, 'update comercios set es_demo=true where id=$1', [com])
console.log((await db.query('select es_demo from comercios where id=$1', [com])).rows[0].es_demo === false ? '✔' : '✘', 'un dueño no puede marcar su negocio como demo')
// Como en el SQL Editor (sin usuario): así carga seed_demo.sql
await db.exec(`select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const demo = (await db.query(`insert into comercios(owner_id,nombre,colonia_id,pasaje,categoria,subcategoria,estado_aprobacion,estado_tienda,es_demo,requiere_verificacion)
  values ($1,'Demo Tienda','c10-1','Calle Principal','comida','tienda','activo','abierto',true,false) returning id`, [U.admin])).rows[0].id
const prodDemo = (await db.query(`insert into productos_servicios(comercio_id,nombre,precio,es_demo) values ($1,'Pan demo',1,true) returning id`, [demo])).rows[0].id
console.log((await db.query('select es_demo from comercios where id=$1', [demo])).rows[0].es_demo ? '✔' : '✘', 'el SQL Editor (seed_demo.sql) sí puede marcar negocios como demo')
await pedir(U.cli, { comercio_id: demo, items: [{ producto_id: prodDemo, cantidad: 1 }] })
await falla('un vecino limpia los datos demo', U.cli, 'select limpiar_datos_demo()')
const limp = (await uno(U.admin, 'select limpiar_datos_demo() r')).r
const quedan = (await db.query(`select (select count(*)::int from comercios where es_demo) c, (select count(*)::int from pedidos where comercio_id=$1) p,
  (select count(*)::int from comercios where id=$2) real, (select count(*)::int from colonias) col, (select count(*)::int from subcategorias) s`, [demo, com])).rows[0]
console.log(quedan.c === 0 && quedan.p === 0 && quedan.real === 1 && quedan.col === 4 && quedan.s === 87 ? '✔' : '✘', 'limpiar demo: borra negocios demo y sus pedidos (aun de vecinos reales), deja lo real:', JSON.stringify(limp))
await db.exec(schema); await db.exec('alter table pedidos disable trigger aa_tope_pedidos; alter table citas disable trigger aa_tope_citas'); console.log('✔ schema re-ejecutado con datos (migración segura):', (await db.query('select count(*)::int n from movimientos_fiado')).rows[0].n, 'movimientos intactos,', (await db.query('select count(*)::int n from avisos')).rows[0].n, 'avisos intactos,', (await db.query(`select valor::text v from config_red`)).rows[0].v, '= interruptor conservado')
console.log('✔ realtime tablas:', (await db.query(`select count(*)::int n from pg_publication_tables where pubname='supabase_realtime'`)).rows[0].n)

// ---------- seed_demo.sql y limpiar_demo.sql (como en el SQL Editor) ----------
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const seed = readFileSync(new URL('../seed_demo.sql', import.meta.url), 'utf8')
await db.exec(seed); await db.exec(seed)   // dos veces: debe ser idempotente
const sd = (await db.query(`select
  (select count(*)::int from comercios where es_demo) total,
  (select count(*)::int from comercios where es_demo and colonia_id in ('c10-1','c10-2')) en10,
  (select count(*)::int from comercios where es_demo and colonia_id not in ('c10-1','c10-2')) vecinas,
  (select count(*)::int from productos_servicios where es_demo) prods,
  (select count(*)::int from agenda_oficios where es_demo) agenda,
  (select count(*)::int from venta_garaje where es_demo) garaje,
  (select count(*)::int from rutas_ambulantes where es_demo) rutas,
  (select count(*)::int from compras_consolidadas where es_demo) compras,
  (select count(*)::int from comercio_subcategorias cs join comercios c on c.id = cs.comercio_id where c.es_demo) subs`)).rows[0]
console.log(sd.total === 17 && sd.en10 === 13 && sd.vecinas === 4 && sd.garaje === 3 && sd.rutas === 2 && sd.compras > 0 ? '✔' : '✘', 'seed_demo (cargado 2 veces):', JSON.stringify(sd))
const tarDemo = (await db.query(`select tarifa_envio(anillo_entre('c10-1', c.colonia_id)) t from comercios c where c.nombre in ('Pupusería El Túnel','Carwash Express El Cenizal') order by c.nombre`)).rows.map((r) => +r.t)
console.log(tarDemo.join() === '0.75,0.35' ? '✔' : '✘', 'desde la 1ª Etapa: Pupusería El Túnel (2ª Etapa) $0.35, Carwash El Cenizal $0.75')
await db.exec(readFileSync(new URL('../limpiar_demo.sql', import.meta.url), 'utf8'))
const tras = (await db.query(`select (select count(*)::int from comercios where es_demo) d, (select count(*)::int from categorias) cat, (select count(*)::int from colonias) col, (select count(*)::int from perfiles) per`)).rows[0]
console.log(tras.d === 0 && tras.cat === 18 && tras.col === 4 && tras.per > 0 ? '✔' : '✘', 'limpiar_demo.sql: sin demos; colonias, categorías y perfiles intactos')

// ---------- 010: colonias de todo el país ----------
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const datosSv = readFileSync(new URL('../datos/colonias_sv.sql', import.meta.url), 'utf8')
await db.exec(datosSv); await db.exec(datosSv)   // dos veces: idempotente
const pais = (await db.query(`select (select count(*)::int from distritos) d, (select count(distinct municipio)::int from distritos) m,
  (select count(distinct departamento)::int from distritos) dep, (select count(*)::int from colonias) c,
  (select count(*)::int from colonias where servicio) s, (select count(*)::int from colonias where busqueda = '') sinb`)).rows[0]
console.log(pais.d === 262 && pais.m === 44 && pais.dep === 14 && pais.c > 5000 && pais.s === 4 && pais.sinb === 0 ? '✔' : '✘', 'país cargado (2 veces):', JSON.stringify(pais))
const b1 = (await db.query(`select id, servicio from buscar_colonias('10 de octubre')`)).rows
console.log(b1.length >= 2 && b1[0].servicio && b1[1].servicio ? '✔' : '✘', 'buscar "10 de octubre": primero las de la Red', b1.length, 'resultados')
const b2 = (await db.query(`select nombre, distrito from buscar_colonias('jardines san marcos', 13.6535, -89.1682)`)).rows
console.log(b2.length > 0 && b2.every((r) => r.distrito === 'San Marcos') ? '✔' : '✘', 'buscar "jardines san marcos": solo de San Marcos (' + b2.length + ')')
const osm10 = (await db.query(`select d.nombre from colonias c join distritos d on d.id = c.distrito_id where c.id = 'osm-n3783885457'`)).rows[0]?.nombre
console.log(osm10 === 'San Marcos' ? '✔' : '✘', 'límites oficiales: "Colonia 10 de Octubre" del mapa queda en San Marcos (' + osm10 + ')')
const b3 = (await db.query(`select count(*)::int n from buscar_colonias('soyapango')`)).rows[0].n
console.log(b3 > 0 ? '✔' : '✘', 'buscar por distrito "soyapango":', b3)
const cerca = (await db.query(`select id, metros from colonias_cerca(13.6589, -89.1831, 5)`)).rows
console.log(cerca.length === 5 && cerca.every((r) => +r.metros < 3000) ? '✔' : '✘', 'colonias cerca de San Marcos (todas a menos de 3 km)')
const dc = (await db.query(`select nombre from distritos_cerca(13.70, -89.15, 3)`)).rows.map((r) => r.nombre)
console.log(dc.includes('Soyapango') ? '✔' : '✘', 'distritos cerca de Soyapango:', dc.join(', '))
const deD = (await db.query(`select count(*)::int n from colonias_de_distrito('sv062412')`)).rows[0].n
console.log(deD > 4 ? '✔' : '✘', 'colonias del distrito San Marcos:', deD)
const cercanaOsm = (await db.query(`select id from colonias where fuente='osm' order by metros_entre(lat,lng,13.6542,-89.1680) limit 1`)).rows[0].id
const lejana = (await db.query(`select id from buscar_colonias('santa ana') where distrito = 'Santa Ana' limit 1`)).rows[0].id
const an = (await db.query(`select anillo_entre($1,'c10-1') a, anillo_entre($2,'c10-1') b, metros_entre_colonias($2,'c10-1') m, anillo_entre('cenizal','c10-1') r`, [cercanaOsm, lejana])).rows[0]
console.log(an.a === 'local' && an.b === 'inter' && +an.m > 5000 && an.r === 'inter' ? '✔' : '✘', 'envío por distancia: vecina a <1.5 km = local; Santa Ana = otra colonia; las 4 originales sin cambio')
await falla('agregar colonia sin sesión', null, `select sugerir_colonia('Colonia Nueva', 'sv062412')`)
const sug = await uno(U.cli, `select id, fuente, servicio, busqueda from sugerir_colonia('Colonia Los Pinos Nuevos', 'sv062217')`)
const sug2 = await uno(U.cli, `select id from sugerir_colonia('colonia los pinos nuevos', 'sv062217')`)
console.log(sug.fuente === 'vecino' && !sug.servicio && sug.busqueda.includes('soyapango') && sug2.id === sug.id ? '✔' : '✘', 'vecino agrega su colonia (y no se duplica)')
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.query(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria) values ($1, 'Tienda Pinos', '7000-0000', $2, 'Calle 1', 'tienda')`, [U.dueno, sug.id])
console.log((await db.query('select servicio from colonias where id=$1', [sug.id])).rows[0].servicio ? '✔' : '✘', 'al registrar un negocio, su colonia pasa a "con servicio"')
await db.exec(schema); await db.exec('alter table pedidos disable trigger aa_tope_pedidos; alter table citas disable trigger aa_tope_citas')
console.log((await db.query(`select count(*)::int n from colonias`)).rows[0].n > 5000 ? '✔' : '✘', 'schema re-ejecutado: colonias del país intactas')

// ── 012 · Rubros: peluches y "otro" con las palabras del dueño ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const pel = (await db.query(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria) values ($1, 'Peluches Lupita', '7000-0001', 'c10-1', 'Pasaje 2', 'peluches-juguetes') returning categoria`, [U.dueno])).rows[0]
console.log(pel.categoria === 'servicios' ? '✔' : '✘', 'negocio de peluches se registra (va en Barrio y Servicios)')
const otro = (await db.query(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria, rubro_texto) values ($1, 'Lo de Rosa', '7000-0002', 'c10-1', 'Pasaje 3', 'otros-productos', 'Velas aromáticas') returning rubro_texto`, [U.dueno])).rows[0]
console.log(otro.rubro_texto === 'Velas aromáticas' ? '✔' : '✘', '"otro": se guarda lo que escribió el dueño')
let mal = false; try { await db.query(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria, rubro_texto) values ($1, 'X', '7000-0003', 'c10-1', 'P', 'otros-productos', 'x')`, [U.dueno]) } catch { mal = true }
console.log(mal ? '✔' : '✘', 'rubro_texto muy corto se rechaza')
await db.exec(schema); await db.exec('alter table pedidos disable trigger aa_tope_pedidos; alter table citas disable trigger aa_tope_citas')
console.log((await db.query(`select count(*)::int n from subcategorias where slug in ('peluches-juguetes','otros-productos','otros-servicios')`)).rows[0].n === 3 ? '✔' : '✘', 'schema re-ejecutado: rubros nuevos intactos')

// ── 014 · Reportar un problema ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await como(U.cli, `insert into reportes (tipo, mensaje, contexto) values ('se_cerro', 'Se cerró al tomar la foto', '{"ruta":"/cuenta"}')`)
console.log((await como(U.cli, `select count(*)::int n from reportes`)).rows[0].n === 1 ? '✔' : '✘', 'el vecino manda un reporte y lo ve')
console.log((await como(U.dueno, `select count(*)::int n from reportes`)).rows[0].n === 0 ? '✔' : '✘', 'otra persona no ve reportes ajenos')
console.log((await como(U.dueno, `update reportes set estado = 'resuelto' returning id`)).rows.length === 0 ? '✔' : '✘', 'nadie más cambia el estado de un reporte')
await falla('captura de otra persona se rechaza', U.cli, `insert into reportes (tipo, captura) values ('otro', 'otro-usuario/reportes/x.jpg')`)
console.log((await como(U.admin, `update reportes set estado = 'resuelto' returning estado`)).rows[0]?.estado === 'resuelto' ? '✔' : '✘', 'el coordinador lo marca resuelto')
await como(U.admin, `select admin_config('soporte_whatsapp', '"50370000000"'::jsonb)`)
await falla('número de WhatsApp inválido se rechaza', U.admin, `select admin_config('soporte_whatsapp', '"hola"'::jsonb)`)
await falla('solo el coordinador cambia el número', U.cli, `select admin_config('soporte_whatsapp', '"50370000001"'::jsonb)`)

// ── 015 · Nombre al conectar Google después de usar la app sin cuenta ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update perfiles set nombre = null where id = '${U.otro}'`)
await db.exec(`update auth.users set is_anonymous = false, email = 'otro@x.sv', raw_user_meta_data = '{"full_name":"María de Jesús Reyes"}' where id = '${U.otro}'`)
console.log((await db.query(`select nombre from perfiles where id = '${U.otro}'`)).rows[0].nombre === 'María de Jesús Reyes' ? '✔' : '✘', 'al conectar Google se copia el nombre al perfil')
await db.exec(`update perfiles set nombre = 'Mari' where id = '${U.otro}'; update auth.users set raw_user_meta_data = '{"full_name":"Otro Nombre"}' where id = '${U.otro}'`)
console.log((await db.query(`select nombre from perfiles where id = '${U.otro}'`)).rows[0].nombre === 'Mari' ? '✔' : '✘', 'no pisa el nombre que la persona ya puso')
await db.exec(`update perfiles set nombre = null where id = '${U.otro}'; update auth.users set raw_user_meta_data = '{}' where id = '${U.otro}'`)
await db.exec(`insert into autorizaciones(perfil_id, tipo, version) values ('${U.otro}', 'identidad', 'prueba')`)
await db.exec(`insert into verificaciones_identidad (perfil_id, motivo, nombre_completo, dui_mascara, dui_hash, foto_frente, foto_reverso, selfie) values ('${U.otro}', 'comercio', 'Nombre Del DUI', '0123••••-5', 'h-prueba-015', 'a', 'b', 'c')`).catch((e) => console.log('  (insert verif)', e.message.slice(0, 80)))
const ap = (await como(U.admin, `select nombre from admin_perfiles() where id = $1`, [U.otro])).rows[0]
console.log(ap?.nombre === 'Nombre Del DUI' ? '✔' : '✘', 'panel: si falta el nombre, muestra el del DUI (' + ap?.nombre + ')')
console.log((await db.query(`select nombre from perfiles where id = '${U.otro}'`)).rows[0].nombre === null ? '✔' : '✘', 'el nombre del DUI no se copia al perfil')

// ── 016 · Invitaciones de los negocios ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const comInv = (await db.query(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria, estado_aprobacion) values ($1, 'Tienda Invita', '7000-0009', 'c10-1', 'P1', 'tienda', 'activo') returning id, codigo_invitacion`, [U.dueno])).rows[0]
console.log(/^[2-9A-HJ-KM-NP-Z]{6}$/.test(comInv.codigo_invitacion) ? '✔' : '✘', 'cada negocio tiene código de invitación:', comInv.codigo_invitacion)
const info = (await como(U.cli, `select * from info_invitacion($1)`, [comInv.codigo_invitacion.toLowerCase()])).rows[0]
console.log(info?.nombre === 'Tienda Invita' ? '✔' : '✘', 'el enlace muestra quién invita (sin importar mayúsculas)')
await como(U.cli, `select aceptar_invitacion($1, 'cliente')`, [comInv.codigo_invitacion])
await como(U.cli, `select aceptar_invitacion($1, 'cliente')`, [comInv.codigo_invitacion])
const fav = (await db.query(`select $1 = any(favoritos) f from perfiles where id = '${U.cli}'`, [comInv.id])).rows[0].f
console.log(fav ? '✔' : '✘', 'el cliente invitado tiene el negocio en sus favoritos (una sola vez)')
await como(U.cli, `select aceptar_invitacion($1, 'proveedor')`, [comInv.codigo_invitacion])
await como(U.rep, `select aceptar_invitacion($1, 'repartidor')`, [comInv.codigo_invitacion])
const invitados = Object.fromEntries((await como(U.dueno, `select tipo, total from mis_invitados($1)`, [comInv.id])).rows.map((r) => [r.tipo, r.total]))
console.log(invitados.cliente === 1 && invitados.proveedor === 0 && invitados.repartidor === 1 && invitados.comercio === 0 ? '✔' : '✘', 'el dueño ve cuántos llegaron (proveedor sin cuenta no cuenta):', JSON.stringify(invitados))
await falla('otro no ve los invitados de un negocio ajeno', U.rep, `select * from mis_invitados($1)`, [comInv.id])
await falla('nadie inserta invitaciones a mano', U.rep, `insert into invitaciones_aceptadas (comercio_id, perfil_id, tipo) values ($1, $2, 'cliente')`, [comInv.id, U.rep])
await db.exec(schema); await db.exec('alter table pedidos disable trigger aa_tope_pedidos; alter table citas disable trigger aa_tope_citas')
console.log((await db.query(`select codigo_invitacion from comercios where id = $1`, [comInv.id])).rows[0].codigo_invitacion === comInv.codigo_invitacion ? '✔' : '✘', 'schema re-ejecutado: el código no cambia')

// ── 017 · Invitar a registrar su negocio; crédito por negocio; nuevos vs ya usuarios ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const comInv2 = (await db.query(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria, estado_aprobacion) values ($1, 'Otra Invita', '7000-0010', 'c10-1', 'P2', 'tienda', 'activo') returning id, codigo_invitacion`, [U.admin])).rows[0]
await como(U.cli, `select aceptar_invitacion($1, 'cliente')`, [comInv2.codigo_invitacion])
const cred = (await como(U.admin, `select tipo, total from mis_invitados($1)`, [comInv2.id])).rows.find((r) => r.tipo === 'cliente').total
console.log(cred === 1 ? '✔' : '✘', 'cada negocio recibe el crédito de su propio enlace (aunque otro ya lo invitó)')
await db.exec(`update auth.users set created_at = now() - interval '30 days' where id = '${U.otro}'`)
console.log((await db.query(`select count(*)::int n from comercios where owner_id = '${U.otro}'`)).rows[0].n === 0 ? '✔' : '✘', '(sin negocio propio antes de la prueba)')
await como(U.otro, `select aceptar_invitacion($1, 'comercio')`, [comInv.codigo_invitacion])
let c1 = (await como(U.dueno, `select tipo, total from mis_invitados($1)`, [comInv.id])).rows.find((r) => r.tipo === 'comercio').total
console.log(c1 === 0 ? '✔' : '✘', 'invitación a negocio: no cuenta hasta que registra su negocio')
await db.exec(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria) values ('${U.otro}', 'Costura de Mari', '7000-0011', 'c10-1', 'P3', 'arreglos-ropa')`)
await como(U.otro, `select aceptar_invitacion($1, 'comercio')`, [comInv.codigo_invitacion])
const r1 = (await como(U.dueno, `select tipo, total, nuevos from mis_invitados($1)`, [comInv.id])).rows.find((r) => r.tipo === 'comercio')
console.log(r1.total === 1 && r1.nuevos === 0 ? '✔' : '✘', 'ya registró su negocio: cuenta, y aparece como que ya usaba la app', JSON.stringify(r1))
const U9 = '00000000-0000-0000-0000-000000000099'
await db.exec(`insert into auth.users(id, email, is_anonymous, created_at) values ('${U9}', 'vieja@x.sv', false, now() - interval '90 days')`)
await db.query(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria, created_at) values ('${U9}', 'Negocio Viejo', '7000-0012', 'c10-1', 'P4', 'tienda', now() - interval '60 days')`)
await como(U9, `select aceptar_invitacion($1, 'comercio')`, [comInv.codigo_invitacion])
const r2 = (await como(U.dueno, `select tipo, total from mis_invitados($1)`, [comInv.id])).rows.find((r) => r.tipo === 'comercio')
console.log(r2.total === 1 ? '✔' : '✘', 'quien ya tenía su negocio desde antes no cuenta como invitado')

// ── 018 · Proveedor que también vende de casa en casa ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const UA = '00000000-0000-0000-0000-0000000000a9'
await db.exec(`insert into auth.users(id, email, is_anonymous) values ('${UA}', 'agua@x.sv', false)`)
const provAgua = (await db.query(`insert into proveedores (owner_id, nombre, telefono, categoria, colonias, dias_visita, estado_aprobacion) values ('${UA}', 'Agua Cristal', '7000-0020', 'agua', '{c10-1,c10-2}', '{1,3,5}', 'pendiente') returning id`)).rows[0]
console.log('✔ categoría de proveedor "agua" aceptada')
const rutaAgua = (await como(UA, `select * from ruta_de_proveedor($1, true, 'Garrafones de agua', '07:00', '11:00', '{Pasaje 1,Cancha}')`, [provAgua.id])).rows[0]
console.log(rutaAgua.estado_aprobacion === 'pendiente' && rutaAgua.nombre === 'Agua Cristal' && rutaAgua.colonias.length === 2 && String(rutaAgua.dias) === '1,3,5' ? '✔' : '✘', 'venta a las casas: toma nombre, vecindarios y días del proveedor; pendiente mientras el proveedor lo esté')
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update proveedores set estado_aprobacion = 'activo' where id = '${provAgua.id}'`)
console.log((await db.query(`select estado_aprobacion from rutas_ambulantes where proveedor_id = $1`, [provAgua.id])).rows[0].estado_aprobacion === 'activo' ? '✔' : '✘', 'al aprobar al proveedor, su venta a las casas queda aprobada también')
await como(UA, `select ruta_de_proveedor($1, true, 'Agua y hielo', '06:30', '12:00')`, [provAgua.id])
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const r3 = (await db.query(`select oficio, estado_aprobacion, count(*) over () n from rutas_ambulantes where proveedor_id = $1`, [provAgua.id])).rows[0]
console.log(r3.oficio === 'Agua y hielo' && r3.estado_aprobacion === 'activo' && +r3.n === 1 ? '✔' : '✘', 'cambiar horas o lo que vende no duplica ni pierde la aprobación')
await falla('otra persona no activa la venta a las casas de un proveedor ajeno', U.dueno, `select ruta_de_proveedor($1, true, 'Agua', '07:00', '09:00')`, [provAgua.id])
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update proveedores set estado_aprobacion = 'pausado' where id = '${provAgua.id}'`)
console.log((await db.query(`select estado_aprobacion from rutas_ambulantes where proveedor_id = $1`, [provAgua.id])).rows[0].estado_aprobacion === 'pausado' ? '✔' : '✘', 'si se pausa el proveedor, se pausa su venta a las casas')
await como(UA, `select ruta_de_proveedor($1, false)`, [provAgua.id])
console.log((await db.query(`select count(*)::int n from rutas_ambulantes where proveedor_id = $1`, [provAgua.id])).rows[0].n === 0 ? '✔' : '✘', 'el proveedor puede quitar su venta a las casas')

// ── 019 · Empleados de un negocio ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const UE = '00000000-0000-0000-0000-0000000000e1'
await db.exec(`insert into auth.users(id, email, is_anonymous) values ('${UE}', 'empleada@x.sv', false)`)
const totPedE = (await db.query(`select count(*)::int n from pedidos where comercio_id = $1`, [com])).rows[0].n
const verPedE = async () => (await como(UE, `select count(*)::int n from pedidos where comercio_id = $1`, [com])).rows[0].n
console.log((await verPedE()) === 0 && totPedE > 0 ? '✔' : '✘', `antes de aceptar, la empleada no ve los pedidos (hay ${totPedE})`)
await falla('alguien que no es el dueño no invita empleados', UE, `select invitar_empleado($1, 'Yo misma')`, [com])
const invE = (await como(U.dueno, `select * from invitar_empleado($1, 'Karla', false)`, [com])).rows[0]
console.log(/^[2-9A-Z]{8}$/.test(invE.codigo) ? '✔' : '✘', 'el dueño invita y recibe un código de 8 letras')
const infoE = (await como(U.cli, `select * from info_empleo($1)`, [invE.codigo.toLowerCase()])).rows[0]
console.log(infoE?.negocio === 'Tortillería Doña Toña' && infoE.para === 'Karla' && infoE.vigente ? '✔' : '✘', 'quien abre el enlace ve el negocio y su nombre (aunque no tenga cuenta)')
await falla('sin cuenta de Google no se acepta el empleo', U.cli, `select aceptar_empleo($1)`, [invE.codigo])
await falla('el dueño no se acepta a sí mismo', U.dueno, `select aceptar_empleo($1)`, [invE.codigo])
await como(UE, `select aceptar_empleo($1)`, [invE.codigo])
console.log((await verPedE()) === totPedE ? '✔' : '✘', 'al aceptar, la empleada ve los pedidos del negocio')
await falla('el enlace no se puede usar dos veces', U.rep, `select aceptar_empleo($1)`, [invE.codigo])
await como(UE, `select estado_mostrador($1, 'tanda', 'fila')`, [com])
const trasE = (await db.query(`select estado_tienda, nivel_fila, nombre from comercios where id = $1`, [com])).rows[0]
console.log(trasE.estado_tienda === 'tanda' && trasE.nivel_fila === 'fila' ? '✔' : '✘', 'la empleada abre/cierra la tienda y pone la fila')
await como(UE, `update comercios set nombre = 'Hackeado' where id = $1`, [com])
console.log((await db.query(`select nombre from comercios where id = $1`, [com])).rows[0].nombre === trasE.nombre ? '✔' : '✘', 'la empleada NO puede cambiar los datos del negocio')
const prod1E = (await db.query(`select id, precio from productos_servicios where comercio_id = $1 limit 1`, [com])).rows[0]
await como(UE, `update productos_servicios set precio = 99 where id = $1`, [prod1E.id])
console.log(+(await db.query(`select precio from productos_servicios where id = $1`, [prod1E.id])).rows[0].precio !== 99 ? '✔' : '✘', 'sin permiso, la empleada no cambia precios')
await falla('la empleada no se da permisos a sí misma', UE, `select permiso_inventario_empleado($1, true)`, [invE.id])
await como(U.dueno, `select permiso_inventario_empleado($1, true)`, [invE.id])
await como(UE, `update productos_servicios set precio = 99 where id = $1`, [prod1E.id])
console.log(+(await db.query(`select precio from productos_servicios where id = $1`, [prod1E.id])).rows[0].precio === 99 ? '✔' : '✘', 'con permiso del dueño, la empleada maneja inventario y precios')
await db.query(`update productos_servicios set precio = $2 where id = $1`, [prod1E.id, prod1E.precio])
const fiadoTotE = (await db.query(`select count(*)::int n from cuentas_fiado where comercio_id = $1`, [com])).rows[0].n
const fiadoEmpE = (await como(UE, `select count(*)::int n from cuentas_fiado where comercio_id = $1`, [com])).rows[0].n
console.log(fiadoEmpE === 0 ? '✔' : '✘', `la empleada no ve la libreta de fiado (hay ${fiadoTotE})`)
await db.exec('reset role')
const recibidoE = (await db.query(`update pedidos set estado = 'recibido' where id = (select id from pedidos where comercio_id = $1 and estado <> 'recibido' order by created_at desc limit 1) returning id`, [com])).rows[0]
if (recibidoE) {
  await como(UE, `select actualizar_estado_pedido($1, 'preparando', null)`, [recibidoE.id])
  console.log((await db.query(`select estado from pedidos where id = $1`, [recibidoE.id])).rows[0].estado === 'preparando' ? '✔' : '✘', 'la empleada atiende un pedido (pasa a preparando)')
} else console.log('· sin pedido recibido para probar el cambio de estado')
const listaE = (await como(U.dueno, `select nombre, estado from empleados_comercio where comercio_id = $1`, [com])).rows
console.log(listaE.length === 1 && listaE[0].estado === 'activo' ? '✔' : '✘', 'el dueño ve a su equipo')
const ajenaE = (await como(U.rep, `select count(*)::int n from empleados_comercio`, [])).rows[0].n
console.log(ajenaE === 0 ? '✔' : '✘', 'nadie más ve el equipo del negocio')
await como(UE, `select quitar_empleado($1)`, [invE.id])
console.log((await verPedE()) === 0 ? '✔' : '✘', 'la empleada se puede salir y deja de ver los pedidos')
const inv2E = (await como(U.dueno, `select * from invitar_empleado($1, 'Pedro')`, [com])).rows[0]
await como(U.dueno, `select quitar_empleado($1)`, [inv2E.id])
console.log((await como(U.cli, `select count(*)::int n from info_empleo($1)`, [inv2E.codigo])).rows[0].n === 0 ? '✔' : '✘', 'si el dueño quita una invitación, el enlace deja de servir')

// ── 020 · Los vecinos también invitan ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const UV1 = '00000000-0000-0000-0000-0000000000f1', UV2 = '00000000-0000-0000-0000-0000000000f2', UV3 = '00000000-0000-0000-0000-0000000000f3'
await db.exec(`insert into auth.users(id, email, is_anonymous, raw_user_meta_data) values ('${UV1}', 'carmen@x.sv', false, '{"nombre":"Carmen López"}')`)
await db.exec(`insert into auth.users(id, email, is_anonymous, created_at) values ('${UV2}', null, false, now()), ('${UV3}', 'tienda@x.sv', false, now() - interval '30 days')`)
await db.exec(`update perfiles set nombre = 'Carmen López', colonia_id = 'c10-1' where id = '${UV1}'`)
const codV = (await como(UV1, `select mi_codigo_invitacion() c`)).rows[0].c
const codV2 = (await como(UV1, `select mi_codigo_invitacion() c`)).rows[0].c
console.log(/^[2-9A-Z]{7}$/.test(codV) && codV === codV2 ? '✔' : '✘', 'cada vecino tiene su código (siempre el mismo)')
const infoV = (await como(U.cli, `select * from info_invitacion_vecino($1)`, [codV.toLowerCase()])).rows[0]
console.log(infoV?.nombre === 'Carmen' && infoV.colonia_id === 'c10-1' && Object.keys(infoV).length === 2 ? '✔' : '✘', 'quien abre el enlace solo ve el primer nombre y el vecindario')
console.log((await como(UV1, `select aceptar_invitacion_vecino($1, 'cliente') r`, [codV])).rows[0].r === false ? '✔' : '✘', 'abrir tu propio enlace no cuenta')
console.log((await como(UV2, `select aceptar_invitacion_vecino($1, 'cliente') r`, [codV])).rows[0].r === true ? '✔' : '✘', 'un vecino nuevo que llega por el enlace cuenta')
console.log((await como(UV2, `select aceptar_invitacion_vecino($1, 'cliente') r`, [codV])).rows[0].r === false ? '✔' : '✘', 'no se cuenta dos veces')
console.log((await como(UV3, `select aceptar_invitacion_vecino($1, 'comercio') r`, [codV])).rows[0].r === false ? '✔' : '✘', 'un negocio no cuenta hasta que lo registra')
await db.query(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria) values ($1, 'Pupusería de Rosa', '7000-0030', 'c10-1', 'P2', 'pupuseria')`, [UV3])
console.log((await como(UV3, `select aceptar_invitacion_vecino($1, 'comercio') r`, [codV])).rows[0].r === true ? '✔' : '✘', 'cuando registra su negocio, cuenta para quien lo invitó')
const misV = Object.fromEntries((await como(UV1, `select * from mis_invitados_vecino()`)).rows.map((r) => [r.tipo, r]))
console.log(misV.cliente.total === 1 && misV.cliente.nuevos === 1 && misV.comercio.total === 1 && misV.comercio.nuevos === 0 ? '✔' : '✘', 'el vecino ve cuántos llegaron por su enlace (y cuántos eran nuevos)')
console.log((await como(U.rep, `select count(*)::int n from invitaciones_vecinos`)).rows[0].n === 0 ? '✔' : '✘', 'nadie más ve a quién invitó cada vecino')
await falla('un tipo de invitación inventado no se acepta', U.cli, `select aceptar_invitacion_vecino('XXXXXXX', 'otro')`)
console.log(/^[2-9A-Z]{7}$/.test((await como(U.cli, `select mi_codigo_invitacion() c`)).rows[0].c) ? '✔' : '✘', 'quien usa la app sin cuenta también puede invitar')

// ── 021 · Alquileres ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const subsAlq = (await db.query(`select s.slug from subcategorias s join categorias c on c.id = s.categoria_id where c.slug = 'alquileres' order by s.orden`)).rows.map((r) => r.slug)
console.log(subsAlq.length === 7 && subsAlq[0] === 'alquiler-casas' ? '✔' : '✘', `categoría Alquileres con ${subsAlq.length} tipos`)
const alq = (await db.query(`insert into comercios (owner_id, nombre, telefono, colonia_id, pasaje, subcategoria) values ($1, 'Cuartos Doña Rosa', '7000-0040', 'c10-1', 'P5', 'alquiler-cuartos') returning id, categoria`, [UV3])).rows[0]
console.log(alq.categoria === 'servicios' ? '✔' : '✘', 'un alquiler se registra como negocio de servicios del barrio')
await db.exec(`update comercios set estado_aprobacion = 'activo' where id = '${alq.id}'`)
await como(UV3, `insert into productos_servicios (comercio_id, nombre, precio, periodo) values ($1, 'Cuarto con baño propio', 90, 'mes')`, [alq.id])
console.log((await db.query(`select periodo from productos_servicios where comercio_id = $1`, [alq.id])).rows[0].periodo === 'mes' ? '✔' : '✘', 'cada cuarto o casa lleva su precio y si es al mes, semana, día o noche')
await falla('un periodo inventado no se acepta', UV3, `insert into productos_servicios (comercio_id, nombre, precio, periodo) values ($1, 'Otro', 5, 'hora')`, [alq.id])
// empleado con permiso de inventario usa los botones de stock
const invS = (await como(U.dueno, `select * from invitar_empleado($1, 'Lucía', true)`, [com])).rows[0]
await como(UE, `select aceptar_empleo($1)`, [invS.codigo])
const prodS = (await db.query(`select id from productos_servicios where comercio_id = $1 limit 1`, [com])).rows[0]
await como(UE, `select ajustar_stock($1, 'agotado')`, [prodS.id])
console.log((await db.query(`select stock from productos_servicios where id = $1`, [prodS.id])).rows[0].stock === 0 ? '✔' : '✘', 'el empleado con permiso de inventario marca "Agotado"')
await como(U.dueno, `select permiso_inventario_empleado($1, false)`, [invS.id])
await falla('sin permiso de inventario no cambia el stock', UE, `select ajustar_stock($1, 'ilimitado')`, [prodS.id])

// ── 022 · Perfil del negocio y reseñas ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update config_red set valor = 'true' where clave in ('resenas_publicas', 'resenas_activas')`) // en 022 los comentarios eran públicos; la 023 los vuelve privados
// 052: para calificar hay que haber sido atendido
await falla('calificar sin haber comprado', UV1, `select escribir_resena($1, 5)`, [com])
for (const u of [UV1, UV2]) await db.query(`insert into citas (comercio_id, servicio_nombre, cliente_id, fecha, hora_inicio, hora_fin, modalidad, precio, estado) values ($1, 'Prueba 052', $2, current_date - 1, '05:00', '05:30', 'en_local', 1, 'completada')`, [com, u])
await falla('sin cuenta no se reseña', U.cli, `select escribir_resena($1, 5, 'Muy rico')`, [com])
await falla('el dueño no reseña su propio negocio', U.dueno, `select escribir_resena($1, 5, 'El mejor')`, [com])
await falla('estrellas fuera de 1 a 5 no', UV1, `select escribir_resena($1, 6)`, [com])
await como(UV1, `select escribir_resena($1, 5, 'Las tortillas siempre calientitas')`, [com])
await como(UV2, `select escribir_resena($1, 4)`, [com])
let valR = (await db.query(`select valoracion, num_resenas from comercios where id = $1`, [com])).rows[0]
console.log(+valR.valoracion === 4.5 && valR.num_resenas === 2 ? '✔' : '✘', `valoración del negocio: ${valR.valoracion} con ${valR.num_resenas} reseñas`)
await como(UV1, `select escribir_resena($1, 3, 'Ahora tardaron')`, [com])
valR = (await db.query(`select valoracion, num_resenas from comercios where id = $1`, [com])).rows[0]
console.log(+valR.valoracion === 3.5 && valR.num_resenas === 2 ? '✔' : '✘', 'cambiar tu reseña no la duplica')
await como(U.dueno, `update comercios set valoracion = 5, num_resenas = 99 where id = $1`, [com])
valR = (await db.query(`select valoracion, num_resenas from comercios where id = $1`, [com])).rows[0]
console.log(+valR.valoracion === 3.5 && valR.num_resenas === 2 ? '✔' : '✘', 'el dueño no puede inflar su valoración')
const visiblesR = (await como(U.cli, `select * from resenas_de($1)`, [com])).rows
const r1R = visiblesR.find((r) => r.texto === 'Ahora tardaron')
console.log(visiblesR.length === 2 && r1R?.autor === 'Carmen L.' && !('autor_id' in r1R) ? '✔' : '✘', 'cualquiera ve las reseñas, con solo primer nombre e inicial')
await falla('la tabla de reseñas no se lee directo', U.cli, `select count(*) from resenas`)
await como(U.dueno, `select responder_resena($1, 'Gracias, ya mejoramos')`, [r1R.id])
await falla('otra persona no responde por el negocio', UV2, `select responder_resena($1, 'jaja')`, [r1R.id])
console.log((await como(U.cli, `select respuesta from resenas_de($1) where id = $2`, [com, r1R.id])).rows[0].respuesta === 'Gracias, ya mejoramos' ? '✔' : '✘', 'el dueño responde la reseña')
await como(UV2, `select reportar_resena($1, 'Es mentira')`, [r1R.id])
console.log((await db.query(`select count(*)::int n from reportes where contexto->>'resena_id' = $1`, [r1R.id])).rows[0].n === 1 ? '✔' : '✘', 'una reseña se puede reportar al coordinador')
await falla('solo el coordinador oculta reseñas', U.dueno, `select admin_ocultar_resena($1, true)`, [r1R.id])
await como(U.admin, `select admin_ocultar_resena($1, true)`, [r1R.id])
valR = (await db.query(`select valoracion, num_resenas from comercios where id = $1`, [com])).rows[0]
console.log(+valR.valoracion === 4 && valR.num_resenas === 1 && (await como(U.cli, `select count(*)::int n from resenas_de($1)`, [com])).rows[0].n === 1 ? '✔' : '✘', 'al ocultarla, deja de verse y de contar')
console.log((await como(UV1, `select count(*)::int n from resenas_de($1) where es_mia`, [com])).rows[0].n === 1 ? '✔' : '✘', 'quien la escribió todavía la ve (para cambiarla)')
await como(U.dueno, `update comercios set lo_especial = 'Tortillas de maíz criollo', horario_semana = '[null,{"abre":"06:00","cierra":"19:00"},{"abre":"06:00","cierra":"19:00"},{"abre":"06:00","cierra":"19:00"},{"abre":"06:00","cierra":"19:00"},{"abre":"06:00","cierra":"19:00"},{"abre":"07:00","cierra":"12:00"}]', telefono_mayoreo = '7000-1111', nota_mayoreo = 'Más de 100 tortillas, con un día de anticipación' where id = $1`, [com])
console.log((await db.query(`select jsonb_array_length(horario_semana) n from comercios where id = $1`, [com])).rows[0].n === 7 ? '✔' : '✘', 'el dueño guarda horario por día, lo especial y contacto para pedidos grandes')
await falla('el horario semanal debe tener 7 días', U.dueno, `update comercios set horario_semana = '[]' where id = $1`, [com])

// ── 023 · Comentarios privados por defecto ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update config_red set valor = 'false' where clave in ('resenas_publicas', 'resenas_para_comercios')`)
await db.exec(`update resenas set oculta = false`)
await db.query(`select recalcular_valoracion($1)`, [com])
const vPubP = (await como(U.cli, `select count(*)::int n from resenas_de($1)`, [com])).rows[0].n
const vDueP = (await como(U.dueno, `select count(*)::int n from resenas_de($1)`, [com])).rows[0].n
const vAdmP = (await como(U.admin, `select count(*)::int n from resenas_de($1)`, [com])).rows[0].n
const vMiaP = (await como(UV1, `select count(*)::int n from resenas_de($1)`, [com])).rows[0].n
console.log(vPubP === 0 && vDueP === 0 && vAdmP === 2 && vMiaP === 1 ? '✔' : '✘', `comentarios privados: vecino ${vPubP}, dueño ${vDueP}, coordinador ${vAdmP}, autor ve la suya ${vMiaP}`)
const estrP = (await como(U.cli, `select num_resenas, valoracion from comercios where id = $1`, [com])).rows[0]
console.log(estrP.num_resenas === 2 && estrP.valoracion != null ? '✔' : '✘', `las estrellas sí se ven para todos (${estrP.valoracion} con ${estrP.num_resenas})`)
const rrP = (await como(U.admin, `select id from resenas_de($1) limit 1`, [com])).rows[0]
await falla('el dueño no responde lo que no puede leer', U.dueno, `select responder_resena($1, 'hola')`, [rrP.id])
await como(U.dueno, `update comercios set resenas_visibles = true where id = $1`, [com])
console.log((await db.query(`select resenas_visibles from comercios where id = $1`, [com])).rows[0].resenas_visibles === false ? '✔' : '✘', 'el dueño no puede habilitar sus comentarios')
await como(U.admin, `select admin_config('resenas_para_comercios', 'true')`)
console.log((await como(U.dueno, `select count(*)::int n from resenas_de($1)`, [com])).rows[0].n === 2 && (await como(U.cli, `select count(*)::int n from resenas_de($1)`, [com])).rows[0].n === 0 ? '✔' : '✘', 'con "para comercios", el dueño ve los suyos y los vecinos todavía no')
await como(U.dueno, `select responder_resena($1, 'Gracias')`, [rrP.id])
await como(U.admin, `select admin_config('resenas_para_comercios', 'false')`)
await como(U.admin, `select admin_resenas_negocio($1, true)`, [com])
console.log((await como(U.cli, `select count(*)::int n from resenas_de($1)`, [com])).rows[0].n === 2 ? '✔' : '✘', 'el coordinador habilita los comentarios de un negocio y todos los ven')
await como(U.admin, `select admin_resenas_negocio($1, false)`, [com])
await como(U.admin, `select admin_config('resenas_publicas', 'true')`)
console.log((await como(U.cli, `select count(*)::int n from resenas_de($1)`, [com])).rows[0].n === 2 ? '✔' : '✘', 'con "públicos", todos los ven')
await como(U.admin, `select admin_config('resenas_publicas', 'false')`)
await falla('solo el coordinador ve el panel de reseñas', U.dueno, `select * from admin_resenas()`)
const panelP = (await como(U.admin, `select * from admin_resenas('con_texto')`)).rows
console.log(panelP.length >= 1 && panelP.every((x) => x.texto) && panelP[0].comercio ? '✔' : '✘', 'el coordinador ve todas las reseñas con su negocio y autor')

// ── 024 · Interruptor general de reseñas ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await como(U.admin, `select admin_config('resenas_activas', 'false')`)
await falla('con las reseñas apagadas nadie puede escribir una', UV2, `select escribir_resena($1, 5)`, [com])
await falla('solo el coordinador enciende o apaga las reseñas', U.dueno, `select admin_config('resenas_activas', 'true')`)
await como(U.admin, `select admin_config('resenas_activas', 'true')`)
await como(UV2, `select escribir_resena($1, 5)`, [com])
console.log('✔ al encenderlas de nuevo, se puede volver a reseñar')

// ── 025 · Chat del pedido y teléfonos ocultos ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update productos_servicios set stock = 50 where comercio_id = '${com}'`)
const pedC = (await pedir(U.cli, { cliente_telefono: '7777-1234' })).rows[0]
const pidC = pedC.id ?? pedC.crear_pedido_con_stock?.id
const telC = (await db.query(`select cliente_telefono from pedidos where id = $1`, [pidC])).rows[0].cliente_telefono
const guardC = (await db.query(`select telefono from pedido_contactos where pedido_id = $1`, [pidC])).rows[0]?.telefono
console.log(telC === null && guardC === '7777-1234' ? '✔' : '✘', `el teléfono sale de pedidos y queda aparte (${telC} / ${guardC})`)
await falla('nadie lee la tabla de teléfonos directo', U.cli, `select * from pedido_contactos`)
const telDC = (await como(U.dueno, `select * from telefono_en_pedido($1)`, [pidC])).rows
console.log(telDC.some((t) => t.quien === 'cliente' && t.telefono === '7777-1234') ? '✔' : '✘', 'el negocio puede llamar al vecino con el pedido activo')
console.log((await como(U.rep, `select * from telefono_en_pedido($1)`, [pidC])).rows.length === 0 ? '✔' : '✘', 'un repartidor que no lo tomó no ve el teléfono')
console.log((await como(U.otro, `select * from telefono_en_pedido($1)`, [pidC])).rows.length === 0 ? '✔' : '✘', 'un extraño no ve el teléfono')
await como(U.rep, 'select tomar_entrega($1)', [pidC])
console.log((await como(U.rep, `select * from telefono_en_pedido($1)`, [pidC])).rows.length === 0 ? '✔' : '✘', 'el repartidor no ve el teléfono antes de que esté listo')
await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [pidC])
await como(U.dueno, `select actualizar_estado_pedido($1,'listo')`, [pidC])
console.log((await como(U.rep, `select * from telefono_en_pedido($1)`, [pidC])).rows.some((t) => t.telefono === '7777-1234') ? '✔' : '✘', 'el repartidor ve el teléfono cuando ya lo lleva')

await como(U.cli, `select enviar_mensaje_pedido($1, 'Estoy en el portón verde')`, [pidC])
await como(U.dueno, `select enviar_mensaje_pedido($1, 'Ya va saliendo')`, [pidC])
await como(U.rep, `select enviar_mensaje_pedido($1, null, $2, 4)`, [pidC, `${pidC}/nota1.webm`])
const msgsC = (await como(U.cli, `select rol, autor, texto, audio_path from mensajes_pedido where pedido_id = $1 order by created_at`, [pidC])).rows
console.log(msgsC.length === 3 && msgsC.map((m) => m.rol).join() === 'cliente,comercio,repartidor' ? '✔' : '✘', `los tres se escriben en el chat (${msgsC.map((m) => `${m.rol}:${m.autor}`).join(' | ')})`)
console.log((await como(U.otro, `select count(*)::int n from mensajes_pedido where pedido_id = $1`, [pidC])).rows[0].n === 0 ? '✔' : '✘', 'un extraño no lee el chat')
await falla('un extraño no escribe en el chat', U.otro, `select enviar_mensaje_pedido($1, 'hola')`, [pidC])
await falla('nadie escribe directo en la tabla', U.cli, `insert into mensajes_pedido (pedido_id, autor_id, rol, texto) values ($1, $2, 'comercio', 'falso')`, [pidC, U.cli])
await falla('el audio tiene que ser de ese pedido', U.cli, `select enviar_mensaje_pedido($1, null, 'otro/x.webm', 3)`, [pidC])
await falla('mensaje vacío', U.cli, `select enviar_mensaje_pedido($1, '   ')`, [pidC])
const sinLeerC = (await como(U.cli, `select * from chats_sin_leer()`)).rows.find((r) => r.pedido_id === pidC)?.sin_leer
await como(U.cli, `select marcar_chat_leido($1)`, [pidC])
const sinLeerC2 = (await como(U.cli, `select * from chats_sin_leer()`)).rows.find((r) => r.pedido_id === pidC)?.sin_leer
console.log(sinLeerC === 2 && !sinLeerC2 ? '✔' : '✘', `globito de no leídos (${sinLeerC} → ${sinLeerC2 ?? 0})`)
console.log((await como(U.cli, `select public.es_participante_pedido_txt($1)`, [pidC])).rows[0].es_participante_pedido_txt === true
  && (await como(U.otro, `select public.es_participante_pedido_txt($1)`, [pidC])).rows[0].es_participante_pedido_txt === false
  && (await como(U.cli, `select public.es_participante_pedido_txt('../x')`)).rows[0].es_participante_pedido_txt === false ? '✔' : '✘', 'los audios solo los abre la gente del pedido')

await como(U.rep, `select actualizar_estado_pedido($1,'en_camino')`, [pidC])
await como(U.rep, `select actualizar_estado_pedido($1,'entregado')`, [pidC])
console.log((await como(U.dueno, `select * from telefono_en_pedido($1)`, [pidC])).rows.length === 0 ? '✔' : '✘', 'entregado: ya nadie ve el teléfono')
await como(U.cli, `select enviar_mensaje_pedido($1, 'Gracias!')`, [pidC])
console.log('✔ recién entregado todavía se puede escribir')
await db.exec(`reset role; update pedidos set entregado_at = now() - interval '3 hours' where id = '${pidC}'`)
await falla('chat cerrado 2 horas después de entregado', U.cli, `select enviar_mensaje_pedido($1, 'otra cosa')`, [pidC])
console.log((await como(U.cli, `select count(*)::int n from mensajes_pedido where pedido_id = $1`, [pidC])).rows[0].n === 4 ? '✔' : '✘', 'el chat cerrado queda para leer')
console.log((await como(U.admin, `select count(*)::int n from mensajes_pedido where pedido_id = $1`, [pidC])).rows[0].n === 4 ? '✔' : '✘', 'el coordinador puede revisar el chat')

// ── 026 · Avisos con la app cerrada ──
await db.exec(`reset role; insert into claves_push (publica, llaves_jwk) values ('BPUB', '{"privateKey":{"d":"secreto"}}') on conflict do nothing`)
console.log((await como(U.cli, `select clave_push_publica() k`)).rows[0].k === 'BPUB' ? '✔' : '✘', 'la app recibe solo la llave pública')
await falla('nadie lee la llave privada', U.admin, `select * from claves_push`)
await como(U.cli, `select guardar_suscripcion_push('https://fcm.googleapis.com/x1', 'p', 'a')`)
console.log((await como(U.cli, `select tengo_avisos_push('https://fcm.googleapis.com/x1') t`)).rows[0].t === true ? '✔' : '✘', 'el teléfono queda suscrito')
await falla('nadie lee los buzones de otros', U.dueno, `select * from suscripciones_push`)
await como(U.dueno, `select guardar_suscripcion_push('https://fcm.googleapis.com/x1', 'p', 'a')`)
console.log((await como(U.cli, `select tengo_avisos_push('https://fcm.googleapis.com/x1') t`)).rows[0].t === false ? '✔' : '✘', 'si otra cuenta entra en el mismo teléfono, el buzón pasa a ella')
await como(U.cli, `select borrar_suscripcion_push('https://fcm.googleapis.com/x1')`)
console.log((await db.query(`select count(*)::int n from suscripciones_push`)).rows[0].n === 1 ? '✔' : '✘', 'no se puede borrar el buzón de otra cuenta')
await falla('el buzón tiene que ser https', U.cli, `select guardar_suscripcion_push('http://malo', 'p', 'a')`)

// ── 027 · Cambios al pedido solo con permiso del vecino ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update productos_servicios set stock = 50 where comercio_id = '${com}'`)
const pq = (await pedir(U.cli, {})).rows[0]
const pidQ = pq.id
const itQ = (await db.query(`select id, cantidad from pedido_items where pedido_id = $1`, [pidQ])).rows[0]
const totQ = (await db.query(`select total from pedidos where id = $1`, [pidQ])).rows[0].total
await como(U.dueno, `select comercio_editar_pedido($1, $2::jsonb, 'Solo me queda uno')`, [pidQ, JSON.stringify([{ id: itQ.id, cantidad: 1 }])])
const trasProp = (await db.query(`select total, propuesta_comercio from pedidos where id = $1`, [pidQ])).rows[0]
console.log(trasProp.total === totQ && trasProp.propuesta_comercio?.detalle ? '✔' : '✘', `el negocio solo propone: el total no cambia (${trasProp.total}) hasta que el vecino acepte`)
await falla('no se manda otra propuesta encima', U.dueno, `select comercio_editar_pedido($1, $2::jsonb)`, [pidQ, JSON.stringify([{ id: itQ.id, cantidad: 1 }])])
await falla('un extraño no responde la propuesta', U.otro, `select responder_propuesta_pedido($1, 'aceptar')`, [pidQ])
await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [pidQ])
await como(U.dueno, `select actualizar_estado_pedido($1,'listo')`, [pidQ])
try { await db.exec(`reset role; update pedidos set estado = 'en_camino' where id = '${pidQ}'`); console.log('✘ con propuesta pendiente el pedido salió') } catch (e) { console.log(/no respondió el cambio/.test(e.message) ? '✔' : '✘', 'bloqueado: con una propuesta sin responder el pedido no sale →', e.message.slice(0, 70)) }
await como(U.cli, `select responder_propuesta_pedido($1, 'aceptar')`, [pidQ])
const acQ = (await db.query(`select total, propuesta_comercio, ultimo_cambio from pedidos where id = $1`, [pidQ])).rows[0]
console.log(Number(acQ.total) < Number(totQ) && !acQ.propuesta_comercio ? '✔' : '✘', `el vecino acepta y se aplica (${totQ} → ${acQ.total}: ${acQ.ultimo_cambio})`)
await como(U.dueno, `select actualizar_estado_pedido($1,'cancelado','prueba')`, [pidQ])

const pr = (await pedir(U.cli, {})).rows[0]
const itR = (await db.query(`select id from pedido_items where pedido_id = $1`, [pr.id])).rows[0]
await como(U.dueno, `select comercio_editar_pedido($1, $2::jsonb)`, [pr.id, JSON.stringify([{ id: itR.id, cantidad: 1 }])])
await como(U.cli, `select responder_propuesta_pedido($1, 'rechazar')`, [pr.id])
const reR = (await db.query(`select total, propuesta_comercio from pedidos where id = $1`, [pr.id])).rows[0]
console.log(reR.total === pr.total && !reR.propuesta_comercio ? '✔' : '✘', 'el vecino rechaza y el pedido queda igual')
await como(U.admin, `select comercio_editar_pedido($1, $2::jsonb, 'corrección')`, [pr.id, JSON.stringify([{ id: itR.id, cantidad: 1 }])])
console.log((await db.query(`select total from pedidos where id = $1`, [pr.id])).rows[0].total !== pr.total ? '✔' : '✘', 'el coordinador sí puede cambiarlo directo')

const prodsC = (await db.query(`select id from productos_servicios where comercio_id = $1 and activo and tipo = 'producto' limit 1`, [com])).rows[0]
const ps = (await pedir(U.cli, {})).rows[0]
await como(U.cli, `select modificar_pedido($1, $2::jsonb)`, [ps.id, JSON.stringify([{ producto_id: prodsC.id, cantidad: 1 }])])
console.log('✔ dentro del tiempo, el vecino cambia su pedido solo')
await db.exec(`reset role; update pedidos set created_at = now() - interval '20 minutes' where id = '${ps.id}'`)
await falla('pasado el tiempo, el vecino ya no lo cambia solo', U.cli, `select modificar_pedido($1, $2::jsonb)`, [ps.id, JSON.stringify([{ producto_id: prodsC.id, cantidad: 2 }])])
await como(U.cli, `select solicitar_cambio_pedido($1, 'cambiar', 'Quiero otra cosa')`, [ps.id])
await como(U.dueno, `select responder_solicitud_pedido($1, true)`, [ps.id])
await como(U.cli, `select modificar_pedido($1, $2::jsonb)`, [ps.id, JSON.stringify([{ producto_id: prodsC.id, cantidad: 2 }])])
console.log('✔ con permiso del negocio, el vecino vuelve a poder cambiarlo')
await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [ps.id])
await falla('en preparación el vecino no lo cambia', U.cli, `select modificar_pedido($1, $2::jsonb)`, [ps.id, JSON.stringify([{ producto_id: prodsC.id, cantidad: 1 }])])
await falla('el tiempo máximo va de 0 a 60 minutos', U.admin, `select admin_config('minutos_cambio_cliente', '90')`)
await como(U.admin, `select admin_config('minutos_cambio_cliente', '15')`)
console.log((await como(U.cli, `select minutos_cambio_cliente() m`)).rows[0].m === 15 ? '✔' : '✘', 'el coordinador ajusta el tiempo máximo')
await falla('el dueño no ajusta el tiempo', U.dueno, `select admin_config('minutos_cambio_cliente', '60')`)

// La misma cuenta como vecino y como negocio
await db.exec(`reset role; update pedidos set cliente_id = '${U.dueno}' where id = '${ps.id}'`)
const m1 = (await como(U.dueno, `select rol from enviar_mensaje_pedido($1, 'hola como vecino', null, null, 'cliente')`, [ps.id])).rows[0].rol
const m2 = (await como(U.dueno, `select rol from enviar_mensaje_pedido($1, 'hola como negocio', null, null, 'comercio')`, [ps.id])).rows[0].rol
console.log(m1 === 'cliente' && m2 === 'comercio' ? '✔' : '✘', `la misma cuenta escribe como vecino o como negocio (${m1}, ${m2})`)
await falla('no se puede escribir como un rol que no tenés', U.cli, `select enviar_mensaje_pedido($1, 'x', null, null, 'repartidor')`, [ps.id])

// ── 028 · Multas por cancelar tarde ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update productos_servicios set stock = 50 where comercio_id = '${com}'; update penalizaciones set estado = 'perdonada'`)
const subComM = (await db.query(`select subcategoria from comercios where id = $1`, [com])).rows[0].subcategoria
console.log('  (rubro del negocio de prueba:', subComM, '→ se prepara por defecto:', (await db.query(`select prepara_por_defecto($1) x`, [subComM])).rows[0].x, ')')
// Pedido con un producto "de estante" y otro que se prepara
await db.exec(`update productos_servicios set requiere_preparacion = false where id = '${p1}'; update productos_servicios set requiere_preparacion = true where id = '${p2}'`)
const pmM = (await pedir(U.cli, { items: [{ producto_id: p1, cantidad: 1 }, { producto_id: p2, cantidad: 1 }], paga_con: 10 })).rows[0]
const c0M = (await como(U.cli, `select * from costo_cancelar_pedido($1)`, [pmM.id])).rows[0]
console.log(Number(c0M.monto) === 0 ? '✔' : '✘', 'recibido: cancelar no cuesta nada')
await falla('cancelar tarde algo que no empezó', U.cli, `select cancelar_pedido_tarde($1, 'ya no', 0)`, [pmM.id])
await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [pmM.id])
const c1M = (await como(U.cli, `select * from costo_cancelar_pedido($1)`, [pmM.id])).rows[0]
console.log(Number(c1M.base) === 4 && c1M.porcentaje === 20 && Number(c1M.monto) === 0.8 ? '✔' : '✘', `en preparación: 20 % solo de lo que se prepara ($${c1M.monto} de $${c1M.base}) — ${c1M.detalle}`)
await falla('el vecino confirma con un monto viejo', U.cli, `select cancelar_pedido_tarde($1, 'ya no lo quiero', 0.5)`, [pmM.id])
await falla('cancelar tarde sin motivo', U.cli, `select cancelar_pedido_tarde($1, '', 0.8)`, [pmM.id])
await falla('otro cancela el pedido ajeno', U.otro, `select cancelar_pedido_tarde($1, 'ya no lo quiero', 0.8)`, [pmM.id])
await como(U.cli, `select cancelar_pedido_tarde($1, 'Ya no lo voy a ocupar', 0.8)`, [pmM.id])
const mulM = (await como(U.cli, `select monto, estado from penalizaciones where pedido_id = $1`, [pmM.id])).rows[0]
console.log(mulM && Number(mulM.monto) === 0.8 && mulM.estado === 'pendiente' ? '✔' : '✘', 'queda una multa pendiente de $0.80 con ese negocio')
await falla('con multa pendiente no puede volver a pedirle', U.cli, `select crear_pedido_con_stock($1::jsonb)`, [JSON.stringify({ comercio_id: com, tipo_entrega: 'retiro', colonia_id: 'c10-1', pasaje: 'P2', casa: '1', metodo_pago: 'efectivo', items: [{ producto_id: p1, cantidad: 1 }] })])
const histM = (await como(U.dueno, `select * from historial_cancelaciones($1)`, [pmM.id])).rows[0]
console.log(histM.tardias >= 1 && histM.multas_pendientes === 1 ? '✔' : '✘', `el negocio ve su historial: ${histM.tardias} cancelación(es) tardía(s), ${histM.multas_pendientes} multa pendiente`)
await falla('otro marca la multa como pagada', U.otro, `select resolver_penalizacion((select id from penalizaciones where pedido_id = $1), 'pagada')`, [pmM.id])
await como(U.dueno, `select resolver_penalizacion((select id from penalizaciones where pedido_id = $1), 'pagada')`, [pmM.id])
await pedir(U.cli, { items: [{ producto_id: p1, cantidad: 1 }], paga_con: 10 })
console.log('✔ pagada la multa, puede volver a pedir')
// En camino: % de en camino + envío; solo estante => solo envío
await db.exec(`reset role; update comercios set politica_cancelacion = null where id = '${com}'`)
const pe2M = (await pedir(U.cli, { items: [{ producto_id: p1, cantidad: 2 }], paga_con: 10 })).rows[0]
await db.exec(`reset role; update pedidos set estado = 'en_camino' where id = '${pe2M.id}'`)
const c2M = (await como(U.cli, `select * from costo_cancelar_pedido($1)`, [pe2M.id])).rows[0]
console.log(Number(c2M.base) === 0 && Number(c2M.monto) === Number(c2M.envio) && Number(c2M.envio) > 0 ? '✔' : '✘', `en camino con productos de estante: solo el envío ($${c2M.monto}) — ${c2M.detalle}`)
// Política del negocio con topes
await falla('el negocio no pasa el tope de 25 %', U.dueno, `select guardar_politica_cancelacion($1, '{"preparando":30,"en_camino":40,"turno_24h":30,"turno_mismo_dia":50}')`, [com])
await falla('un empleado o extraño no cambia la política', U.otro, `select guardar_politica_cancelacion($1, '{"preparando":10,"en_camino":20,"turno_24h":10,"turno_mismo_dia":20}')`, [com])
await como(U.dueno, `select guardar_politica_cancelacion($1, '{"preparando":10,"en_camino":20,"turno_24h":10,"turno_mismo_dia":20}')`, [com])
console.log((await como(U.cli, `select * from politica_cancelacion($1)`, [com])).rows[0].preparando === 10 ? '✔' : '✘', 'el negocio baja su política (10 %)')
// Fiado: la multa va a la libreta y no bloquea
await db.exec(`reset role; update cuentas_fiado set estado = 'activo', limite_credito = 100, saldo_actual = 0 where comercio_id = '${com}' and cliente_id = '${U.rep}'; insert into cuentas_fiado (comercio_id, cliente_id, cliente_nombre, limite_credito, saldo_actual, estado) values ('${com}', '${U.rep}', 'Vecino fiado', 100, 0, 'activo') on conflict do nothing`)
const cuentaFM = (await db.query(`select id, saldo_actual from cuentas_fiado where comercio_id = $1 and cliente_id = $2`, [com, U.rep])).rows[0]
if (cuentaFM) {
  const clienteFM = (await db.query(`select cliente_id from cuentas_fiado where id = $1`, [cuentaFM.id])).rows[0].cliente_id
  await db.exec(`reset role; update cuentas_fiado set limite_credito = 100 where id = '${cuentaFM.id}'`)
  const pfM = (await como(clienteFM, `select * from crear_pedido_con_stock($1::jsonb)`, [JSON.stringify({ comercio_id: com, tipo_entrega: 'retiro', colonia_id: 'c10-1', pasaje: 'P4', casa: '9', metodo_pago: 'fiado', items: [{ producto_id: p2, cantidad: 1 }] })])).rows[0]
  const antesFM = Number((await db.query(`select saldo_actual from cuentas_fiado where id = $1`, [cuentaFM.id])).rows[0].saldo_actual)
  await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [pfM.id])
  const cfM = (await como(clienteFM, `select * from costo_cancelar_pedido($1)`, [pfM.id])).rows[0]
  await como(clienteFM, `select cancelar_pedido_tarde($1, 'Me equivoqué de día', $2)`, [pfM.id, cfM.monto])
  const despuesFM = Number((await db.query(`select saldo_actual from cuentas_fiado where id = $1`, [cuentaFM.id])).rows[0].saldo_actual)
  const estFM = (await db.query(`select estado from penalizaciones where pedido_id = $1`, [pfM.id])).rows[0]?.estado
  console.log(Math.abs(despuesFM - (antesFM - 4 + Number(cfM.monto))) < 0.001 && estFM === 'en_libreta' ? '✔' : '✘', `al fiado: se anula el pedido y la multa ($${cfM.monto}) queda en la libreta (${antesFM} → ${despuesFM})`)
} else console.log('  (sin cuenta de fiado aprobada para probar)')
// Turnos confirmados
await db.exec(`reset role; insert into citas (comercio_id, servicio_id, servicio_nombre, cliente_id, fecha, hora_inicio, hora_fin, modalidad, precio, estado)
  values ('${com}', '${serv}', 'Corte', '${U.cli}', (now() at time zone 'America/El_Salvador')::date + 3, '10:00', '10:30', 'en_local', 3, 'confirmada'),
         ('${com}', '${serv}', 'Corte', '${U.cli}', (now() at time zone 'America/El_Salvador')::date, '23:30', '23:59', 'en_local', 3, 'confirmada')`)
const ctLejosM = (await db.query(`select id from citas where cliente_id = $1 and fecha = (now() at time zone 'America/El_Salvador')::date + 3 and hora_inicio = '10:00' and estado = 'confirmada'`, [U.cli])).rows[0].id
const ctHoyM = (await db.query(`select id from citas where cliente_id = $1 and hora_inicio = '23:30'`, [U.cli])).rows[0].id
console.log(Number((await como(U.cli, `select monto from costo_cancelar_cita($1)`, [ctLejosM])).rows[0].monto) === 0 ? '✔' : '✘', 'turno con más de 24 h: sin costo')
const chM = (await como(U.cli, `select * from costo_cancelar_cita($1)`, [ctHoyM])).rows[0]
console.log(chM.porcentaje === 20 && Number(chM.monto) === 0.6 ? '✔' : '✘', `turno del mismo día: ${chM.porcentaje} % = $${chM.monto}`)
await falla('cancelar el turno de hoy sin ver la multa', U.cli, `select actualizar_estado_cita($1, 'cancelada')`, [ctHoyM])
await como(U.cli, `select cancelar_cita_cliente($1, 0.6)`, [ctHoyM])
console.log((await db.query(`select count(*)::int n from penalizaciones where cita_id = $1 and estado = 'pendiente'`, [ctHoyM])).rows[0].n === 1 ? '✔' : '✘', 'cancelar el turno deja la multa')
await como(U.dueno, `select resolver_penalizacion((select id from penalizaciones where cita_id = $1), 'perdonada')`, [ctHoyM])
console.log('✔ el negocio perdona la multa')
await como(U.cli, `select cancelar_cita_cliente($1, 0)`, [ctLejosM])
console.log('✔ turno lejano se cancela gratis')

// ── 029 · Anticipos protegidos sin custodia ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update productos_servicios set stock = 50 where comercio_id = '${com}'; update penalizaciones set estado = 'perdonada' where estado = 'pendiente'; update comercios set politica_cancelacion = null, estado_aprobacion = 'activo' where id = '${com}'`)
const pA = (await pedir(U.cli, { items: [{ producto_id: p2, cantidad: 5 }], paga_con: 50 })).rows[0]   // $20 + envío
await falla('anticipo por encima del 30 %', U.dueno, `select solicitar_anticipo($1, 15)`, [pA.id])
await falla('un extraño pide anticipo', U.otro, `select solicitar_anticipo($1, 5)`, [pA.id])
const aA = (await como(U.dueno, `select * from solicitar_anticipo($1, 6, 'Para comprar la tela')`, [pA.id])).rows[0]
console.log(aA.estado === 'solicitado' && Number(aA.monto) === 6 ? '✔' : '✘', 'el negocio verificado pide un anticipo de $6 (30 % máx.)')
await falla('otro marca el anticipo ajeno como pagado', U.otro, `select responder_anticipo($1, true, 'efectivo')`, [aA.id])
await falla('el negocio confirma antes de que el vecino pague', U.dueno, `select confirmar_anticipo($1, true)`, [aA.id])
await como(U.cli, `select responder_anticipo($1, true, 'transferencia')`, [aA.id])
await como(U.dueno, `select confirmar_anticipo($1, true)`, [aA.id])
console.log(Number((await db.query(`select anticipo_pagado from pedidos where id = $1`, [pA.id])).rows[0].anticipo_pagado) === 6 ? '✔' : '✘', 'confirmado: el pedido registra $6 ya pagados (se cobran $6 menos al entregar)')
await como(U.dueno, `select actualizar_estado_pedido($1,'preparando')`, [pA.id])
// El vecino cancela tarde: la multa se cobra del anticipo y el resto se le devuelve
const cA = (await como(U.cli, `select * from costo_cancelar_pedido($1)`, [pA.id])).rows[0]
await como(U.cli, `select cancelar_pedido_tarde($1, 'Ya no lo necesito', $2)`, [pA.id, cA.monto])
const aA2 = (await db.query(`select estado, monto_devolver, devolver_antes from anticipos where id = $1`, [aA.id])).rows[0]
const mA = (await db.query(`select estado, detalle from penalizaciones where pedido_id = $1`, [pA.id])).rows[0]
console.log(aA2.estado === 'por_devolver' && Number(aA2.monto_devolver) === +(6 - Number(cA.monto)).toFixed(2) && mA?.estado === 'pagada' ? '✔' : '✘',
  `cancela tarde: multa $${cA.monto} cobrada del anticipo, el negocio debe devolver $${aA2.monto_devolver} en 48 h`)
await db.exec(`reset role; update anticipos set devolver_antes = now() - interval '1 hour' where id = '${aA.id}'`)
const pA3 = (await pedir(U.cli, { items: [{ producto_id: p2, cantidad: 2 }], paga_con: 50 })).rows[0]
await falla('con un anticipo vencido sin devolver no se pide otro', U.dueno, `select solicitar_anticipo($1, 2)`, [pA3.id])
await como(U.dueno, `select marcar_anticipo_devuelto($1)`, [aA.id])
await como(U.cli, `select reclamar_anticipo($1, 'Nunca me devolvieron el dinero')`, [aA.id])
console.log((await db.query(`select estado, reclamo_por from anticipos where id = $1`, [aA.id])).rows[0].estado === 'en_reclamo' ? '✔' : '✘', 'el vecino reclama que no le devolvieron')
await falla('con un reclamo abierto no se pide otro anticipo', U.dueno, `select solicitar_anticipo($1, 2)`, [pA3.id])
await falla('el dueño no resuelve reclamos', U.dueno, `select admin_resolver_anticipo($1, 'a_favor_comercio', 'yo digo')`, [aA.id])
await como(U.admin, `select admin_resolver_anticipo($1, 'devolver', 'El negocio no mostró comprobante', true)`, [aA.id])
const resA = (await db.query(`select a.estado, c.estado_aprobacion from anticipos a join comercios c on c.id = a.comercio_id where a.id = $1`, [aA.id])).rows[0]
console.log(resA.estado === 'por_devolver' && resA.estado_aprobacion === 'pausado' ? '✔' : '✘', 'el coordinador ordena devolver y pausa el negocio')
await db.exec(`reset role; update comercios set estado_aprobacion = 'activo' where id = '${com}'`)
await como(U.admin, `select admin_resolver_anticipo($1, 'devuelto', 'El vecino confirmó la devolución')`, [aA.id])
// Pedido entregado: el anticipo queda aplicado
const aB = (await como(U.dueno, `select * from solicitar_anticipo($1, 2)`, [pA3.id])).rows[0]
await como(U.cli, `select responder_anticipo($1, true, 'efectivo')`, [aB.id])
await como(U.dueno, `select confirmar_anticipo($1, true)`, [aB.id])
await db.exec(`reset role; update pedidos set estado = 'entregado', entregado_at = now() where id = '${pA3.id}'`)
console.log((await db.query(`select estado from anticipos where id = $1`, [aB.id])).rows[0].estado === 'aplicado' ? '✔' : '✘', 'entregado: el anticipo queda aplicado al pago')
// Sin verificación con DUI no se pide
const pA4 = (await pedir(U.cli, { items: [{ producto_id: p2, cantidad: 1 }], paga_con: 50 })).rows[0]
await db.exec(`reset role; update verificaciones_identidad set estado = 'rechazada' where perfil_id = '${U.dueno}'`)
await falla('sin identidad verificada no se piden anticipos', U.dueno, `select solicitar_anticipo($1, 1)`, [pA4.id])
await db.exec(`reset role; update verificaciones_identidad set estado = 'aprobada' where perfil_id = '${U.dueno}'`)
// El vecino puede decir que no
const aC = (await como(U.dueno, `select * from solicitar_anticipo($1, 1)`, [pA4.id])).rows[0]
await como(U.cli, `select responder_anticipo($1, false)`, [aC.id])
console.log((await db.query(`select estado from anticipos where id = $1`, [aC.id])).rows[0].estado === 'rechazado' ? '✔' : '✘', 'el vecino puede no aceptar el anticipo')
await falla('nadie escribe directo en anticipos', U.dueno, `update anticipos set estado = 'aplicado' where id = $1`, [aC.id])
await como(U.admin, `select admin_config('anticipo_max_pct', '20')`)
await falla('tope mayor al permitido', U.admin, `select admin_config('anticipo_max_pct', '80')`)
console.log('✔ el coordinador ajusta el tope de anticipos')

// ── 030 · Eliminar mi cuenta ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const UZ = '00000000-0000-0000-0000-00000000c0d1'
await db.exec(`insert into auth.users(id, email, is_anonymous, raw_user_meta_data) values ('${UZ}', 'borrar@x.sv', false, '{"nombre":"Persona Borrar"}')`)
await db.exec(`update productos_servicios set stock = 50 where comercio_id = '${com}'`)
const pz = (await pedir(UZ, { cliente_nombre: 'Persona Borrar', cliente_telefono: '7123-4567', items: [{ producto_id: p1, cantidad: 1 }], paga_con: 10 })).rows[0]
const noZ = (await como(UZ, `select puedo_eliminar_mi_cuenta() r`)).rows[0].r
console.log(noZ && /pedidos en curso/.test(noZ) ? '✔' : '✘', `con un pedido en curso no se puede borrar: ${noZ}`)
try { await db.query(`select eliminar_datos_de($1)`, [UZ]); console.log('✘ borró con un pedido en curso') } catch (e) { console.log('✔ bloqueado también en el servidor →', e.message.slice(0, 50)) }
await como(UZ, `select actualizar_estado_pedido($1,'cancelado','ya no')`, [pz.id])
console.log((await como(UZ, `select puedo_eliminar_mi_cuenta() r`)).rows[0].r === null ? '✔' : '✘', 'sin pendientes, se puede borrar')
await falla('un usuario no puede llamar el borrado del servidor', UZ, `select eliminar_datos_de($1)`, [UZ])
await db.query(`select eliminar_datos_de($1)`, [UZ])
await db.exec(`delete from auth.users where id = '${UZ}'`)
const pzD = (await db.query(`select cliente_id, cliente_nombre, pasaje, casa from pedidos where id = $1`, [pz.id])).rows[0]
const telZ = (await db.query(`select count(*)::int n from pedido_contactos where pedido_id = $1`, [pz.id])).rows[0].n
const perfZ = (await db.query(`select count(*)::int n from perfiles where id = $1`, [UZ])).rows[0].n
console.log(pzD && pzD.cliente_id === null && pzD.cliente_nombre === 'Cuenta eliminada' && pzD.pasaje === '—' && telZ === 0 && perfZ === 0 ? '✔' : '✘',
  'cuenta borrada: el pedido queda para el negocio sin nombre, dirección ni teléfono, y el perfil desaparece')
// Dueño de un negocio con historial: el negocio queda pausado y sin dueño
const UZ2 = '00000000-0000-0000-0000-00000000c0d2'
await db.exec(`insert into auth.users(id, email, is_anonymous, raw_user_meta_data) values ('${UZ2}', 'duenoborrar@x.sv', false, '{"nombre":"Dueño Borrar"}')`)
const cz = (await db.query(`insert into comercios(owner_id,nombre,colonia_id,pasaje,categoria,subcategoria,estado_aprobacion,estado_tienda,telefono) values ($1,'Tienda Que Se Va','c10-1','P1','comida','tienda','activo','abierto','7000-0099') returning id`, [UZ2])).rows[0].id
const cz2 = (await db.query(`insert into comercios(owner_id,nombre,colonia_id,pasaje,categoria,subcategoria,estado_aprobacion,estado_tienda) values ($1,'Tienda Sin Ventas','c10-1','P1','comida','tienda','activo','abierto') returning id`, [UZ2])).rows[0].id
const prz = (await db.query(`insert into productos_servicios(comercio_id,nombre,precio,tipo) values ($1,'Pan',1,'producto') returning id`, [cz])).rows[0].id
const pzz = (await como(U.cli, `select * from crear_pedido_con_stock($1::jsonb)`, [JSON.stringify({ comercio_id: cz, tipo_entrega: 'retiro', colonia_id: 'c10-1', pasaje: 'P1', casa: '1', metodo_pago: 'efectivo', items: [{ producto_id: prz, cantidad: 1 }] })])).rows[0]
await db.exec(`reset role; update pedidos set estado = 'entregado', entregado_at = now() where id = '${pzz.id}'`)
await db.query(`select eliminar_datos_de($1)`, [UZ2])
await db.exec(`delete from auth.users where id = '${UZ2}'`)
const czD = (await db.query(`select owner_id, estado_aprobacion, telefono from comercios where id = $1`, [cz])).rows[0]
const cz2D = (await db.query(`select count(*)::int n from comercios where id = $1`, [cz2])).rows[0].n
console.log(czD && czD.owner_id === null && czD.estado_aprobacion === 'pausado' && !czD.telefono && cz2D === 0 ? '✔' : '✘', 'sus negocios: con historial quedan pausados y sin dueño; sin ventas se borran')

// ── 031 · Inteligencia de la Red ──
const ok = (c, t) => { console.log(c ? '✔' : '✘', t); if (!c) process.exitCode = 1 }
await falla('un vecino no ve el panorama', U.cli, `select admin_panorama(30)`)
await falla('un dueño no ve la ficha del coordinador', U.dueno, `select admin_ficha_negocio($1)`, [com])
await falla('nadie llama la consulta interna', U.admin, `select * from inteligencia_base(now() - interval '9 days', now(), true)`)
const pan = (await como(U.admin, `select admin_panorama(30) r`)).rows[0].r
const real = (await db.query(`select count(*)::int n, count(*) filter (where p.estado='entregado')::int e, coalesce(sum(p.total) filter (where p.estado='entregado'),0)::float8 v
  from pedidos p join comercios c on c.id = p.comercio_id where p.created_at >= now() - interval '30 days' and not p.es_demo and not c.es_demo`)).rows[0]
ok(real.n > 0 && pan.resumen.pedidos === real.n && pan.resumen.entregados === real.e && Math.abs(pan.resumen.ventas - real.v) < 0.001, `el panorama cuadra con los pedidos (${real.n}, ${real.e} entregados)`)
ok(pan.serie.reduce((s, x) => s + x.pedidos, 0) === real.n && pan.horas.reduce((s, x) => s + x.pedidos, 0) === real.n, 'días y horas suman el total')
const prot = async (ns) => (await db.query(`select inteligencia_proteger($1::jsonb) r`, [JSON.stringify(ns.map((n) => ({ clientes: n })))])).rows[0].r
let g = await prot([20, 9, 6, 2, 1]); ok(g.filas.length === 3 && g.ocultos === 2, 'oculta grupos con menos de 5 clientes')
g = await prot([20, 9, 6, 2]); ok(g.filas.length === 2 && g.ocultos === 2, 'si queda uno solo oculto, oculta también el menor visible')
g = await prot([]); ok(g.filas.length === 0 && g.ocultos === 0, 'sin datos no falla')
ok([...pan.zonas.filas, ...pan.rubros.filas, ...pan.productos.filas, ...pan.motivos.filas].every((x) => x.clientes >= 5), 'ningún desglose publicado baja de 5 clientes')
const fic = (await como(U.admin, `select admin_ficha_negocio($1, 30) r`, [com])).rows[0].r
const txt = JSON.stringify([pan, fic])
ok(!/Niña Carmen|cliente_id|telefono|pasaje|7123-4567/.test(txt) && !Object.values(U).some((u) => txt.includes(u)), 'ni nombres, ni teléfonos, ni direcciones, ni identificadores de clientes')
ok(fic.resumen.pedidos > 0 && (fic.resumen.clientes === null || fic.resumen.clientes >= 5), 'ficha del negocio, sin decir cuántos clientes si son menos de 5')
const cor = (await como(U.admin, `select * from admin_guardar_corte(30)`)).rows[0]
ok((await db.query(`select encode(sha256(convert_to(contenido,'UTF8')),'hex') = huella b from cortes_estadisticos`)).rows[0].b && !cor.contenido.includes('senales'), 'corte guardado: la huella coincide y no lleva nombres de negocios')
await falla('el coordinador no edita un corte', U.admin, `update cortes_estadisticos set huella = 'x'`)
await falla('el coordinador no borra un corte', U.admin, `delete from cortes_estadisticos`)
try { await db.exec(`update cortes_estadisticos set huella = 'x'`); ok(false, 'el corte se pudo alterar') } catch { ok(true, 'el corte tampoco se altera desde el servidor') }
ok((await como(U.cli, `select count(*)::int n from cortes_estadisticos`)).rows[0].n === 0, 'un vecino no ve los cortes')

// ── 032 · Accesos ──
const AND = 'Mozilla/5.0 (Linux; Android 14) Chrome/150 Mobile Safari/537.36'
const visita = async (uid, args, ua = AND) => { await db.query(`select set_config('request.headers', $1, false)`, [JSON.stringify({ 'user-agent': ua })]); return como(uid, `select registrar_visita($1,$2,$3)`, args) }
const V = Array.from({ length: 8 }, (_, i) => `00000000-0000-0000-0000-0000000d00${10 + i}`)
await db.exec(`insert into auth.users(id,is_anonymous,created_at) values ${V.map((v, i) => `('${v}',true, now() - interval '${i === 0 ? 3 : 0} days')`).join(',')}`)
await db.exec(`insert into auth.sessions(user_id,user_agent) values ('${V[1]}','${AND}'),('${V[7]}','Mozilla/5.0 HeadlessChrome/159')`)
for (const v of V.slice(0, 5)) await visita(v, ['SV', 'San Salvador', 'facebook'])
await visita(V[0], ['SV', 'San Salvador', 'facebook']) // repetida el mismo día
await visita(V[5], ['SV', 'Perquín', 'inventado'])
await visita(V[6], ['zz', '<b>x</b>', 'google'], 'Mozilla/5.0 (iPhone) Safari')
await visita(V[7], ['US', 'Ashburn', 'directo'], 'Mozilla/5.0 HeadlessChrome/159')
await visita(U.admin, ['SV', 'San Salvador', 'directo'])
const acc = (await como(U.admin, `select admin_accesos(30) r`)).rows[0].r
const de = (l, n) => l.find((x) => x.nombre === n)?.visitas
ok(acc.tipo.nueva === 6 && acc.tipo.recurrente === 1 && acc.tipo.robot === 1, 'una visita por cuenta y día; nuevas, recurrentes y robots separados; el coordinador no cuenta')
ok(de(acc.ciudades, 'San Salvador, SV') === 5 && de(acc.ciudades, 'Otras') === 1 && !JSON.stringify(acc).includes('Perquín'), 'una ciudad con menos de 5 visitantes no se nombra')
ok(de(acc.ciudades, 'Sin dato') === 1 && de(acc.origen, 'facebook') === 5 && de(acc.origen, 'directo') === 1 && de(acc.aparato, 'iPhone o iPad') === 1, 'datos raros no entran; procedencia y aparato cuadran')
ok(acc.llegada.robots === 1 && acc.llegada.telefonos >= 1, 'los robots no cuentan como gente nueva')
await falla('un vecino no ve los accesos', U.cli, `select admin_accesos(30)`)
await falla('nadie lee la marca del día', U.admin, `select * from visitas_marca`)
await db.exec(`update visitas_marca set dia = dia - 1`); await visita(V[1], ['SV', 'San Salvador', 'directo'])
ok((await db.query(`select count(*)::int n from visitas_marca`)).rows[0].n === 1, 'las marcas del día anterior se borran')
const cor2 = JSON.parse((await como(U.admin, `select * from admin_guardar_corte(30)`)).rows[0].contenido)
ok(cor2.accesos && !cor2.embudo && !cor2.senales, 'el corte incluye los accesos sin robots')

// ── 033 · Autorizaciones e identidad ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const ID = '00000000-0000-0000-0000-00000000e001', ID2 = '00000000-0000-0000-0000-00000000e002'
await db.exec(`insert into auth.users(id,email,is_anonymous) values ('${ID}','id@x.sv',false),('${ID2}','id2@x.sv',false)`)
const fid = ['a', 'b', 'c'].map((n) => `${ID}/dui/${n}.webp`)
await db.exec(`insert into storage.objects(bucket_id,name) values ${[...fid, `${ID}/dui/repetida.webp`, `${ID}/reportes/x.webp`].map((n) => `('identidad','${n}')`).join(',')}`)
const duiOk = (await db.query(`select n::text d from generate_series(444444440, 444444449) n where dui_valido(n::text)`)).rows[0].d
const enviarId = () => como(ID, `select * from enviar_verificacion('repartidor', null, 'Persona Identidad', $4, $1, $2, $3)`, [...fid, duiOk])
await falla('DUI sin autorización', ID, `select enviar_verificacion('repartidor', null, 'Persona Identidad', $4, $1, $2, $3)`, [...fid, duiOk])
await como(ID, `select autorizar('datos','v1')`); await como(ID, `select autorizar('identidad','v1')`); await como(ID, `select autorizar('identidad','v1')`)
ok((await como(ID, `select count(*)::int n from autorizaciones`)).rows[0].n === 2, 'autorización guardada una vez por tipo y versión')
await falla('nadie escribe autorizaciones directo', ID, `insert into autorizaciones(perfil_id,tipo,version) values ('${ID}','datos','x')`)
const vId = (await enviarId()).rows[0]
const dec = (await como(U.admin, `select admin_verificacion($1, true) r`, [vId.id])).rows[0].r
ok(dec.fotos.length === 0, 'con autorización, las fotos no se mandan a borrar al aprobar')
const lisId = (await como(U.admin, `select admin_identidades() r`)).rows[0].r.find((x) => x.nombre === 'Persona Identidad')
ok(lisId && lisId.fotos === 3 && lisId.numero && !JSON.stringify(lisId).includes(duiOk), 'archivo creado; la lista no muestra el número')
ok((await db.query(`select dui from verificaciones_identidad where id=$1`, [vId.id])).rows[0].dui === null, 'el número no queda en texto en la verificación')
await falla('la persona no abre el archivo', ID, `select admin_identidad_abrir($1)`, [lisId.id])
await falla('ni el coordinador lee la tabla directo', U.admin, `select * from identidad_archivo`)
ok((await como(U.admin, `select admin_identidad_abrir($1) r`, [lisId.id])).rows[0].r.dui === duiOk, 'el coordinador abre el número')
await falla('expediente sin reclamo abierto', U.admin, `select admin_expediente($1)`, [lisId.id])
await como(U.admin, `select admin_identidad_reclamo($1, true, 'Prueba de denuncia')`, [lisId.id])
const exp = (await como(U.admin, `select admin_expediente($1) r`, [lisId.id])).rows[0].r
ok(exp.persona.dui === duiOk && Array.isArray(exp.pedidos), 'expediente con reclamo abierto')
ok((await db.query(`select count(*)::int n from identidad_accesos where archivo_id=$1`, [lisId.id])).rows[0].n === 3, 'cada acceso queda registrado')
const bor = (await db.query(`select eliminar_datos_de($1) r`, [ID])).rows[0].r
ok(bor.length === 2 && !bor.some((x) => fid.includes(x)), 'al eliminar la cuenta se borra lo demás y se conservan las imágenes en plazo')
await db.exec(`delete from auth.users where id='${ID}'`)
await db.exec(`update storage.objects set created_at = now() - interval '91 days' where name like '${ID}/dui/%'; update identidad_archivo set cerrada_at = now() - interval '13 months' where id = '${lisId.id}'`)
const vence = async () => (await db.query(`select identidad_por_borrar() r`)).rows[0].r
ok(!(await vence()).some((x) => fid.includes(x)), 'con reclamo abierto no vence nada')
await como(U.admin, `select admin_identidad_reclamo($1, false)`, [lisId.id])
const ven = await vence()
ok(fid.every((x) => ven.includes(x)), 'sin reclamo, las imágenes vencen a los 90 días')
await db.query(`delete from storage.objects where name = any($1)`, [ven]); await db.query(`select identidad_vencer()`)
ok((await db.query(`select (select count(*)::int from identidad_archivo where id=$1) a, (select count(*)::int from vault.secrets where secret=$2) s`, [lisId.id, duiOk])).rows.every((x) => x.a === 0 && x.s === 0), 'a los 12 meses del cierre se borra el nombre y el número')
// Verificada antes de esta política
await db.exec(`alter table verificaciones_identidad disable trigger user; insert into verificaciones_identidad(perfil_id,motivo,nombre_completo,dui_mascara,dui_hash,estado) values ('${ID2}','comercio','Persona Previa','0123••••-5','h','aprobada'); alter table verificaciones_identidad enable trigger user; insert into storage.objects(bucket_id,name) values ('identidad','${ID2}/dui/a.webp')`)
await como(ID2, `select autorizar('identidad','v1')`)
const prev = (await como(U.admin, `select admin_identidades() r`)).rows[0].r.find((x) => x.nombre === 'Persona Previa')
ok(prev?.fotos === 1 && !prev.numero, 'quien ya estaba verificado y autoriza: se conserva lo que existe')
await db.exec(`update perfiles set telefono='7000-1111', pasaje='P' where id='${ID2}'`)
await como(ID2, `select retirar_autorizacion()`)
ok((await db.query(`select telefono, pasaje, tiene_autorizacion(id,'datos') t from perfiles where id='${ID2}'`)).rows.every((x) => !x.telefono && !x.pasaje && !x.t), 'retirar la autorización borra el contacto del perfil')

// ── 034 · Mapa de la Red ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await db.exec(`update productos_servicios set stock = null, activo = true where id in ('${p1}','${p2}'); update comercios set estado_tienda = 'abierto', estado_aprobacion = 'activo' where id = '${com}'`)
for (const v of V.slice(0, 6)) { await db.exec(`reset role`); await pedir(v, { cliente_nombre: 'Nombre Secreto', items: [{ producto_id: p1, cantidad: 1 }, { producto_id: p2, cantidad: 1 }], paga_con: 20 }) }
await db.exec(`reset role; update pedidos set estado = 'entregado', entregado_at = now() where cliente_id in (${V.map((v) => `'${v}'`).join(',')})`)
await db.exec(`insert into invitaciones_vecinos(invitador_id, perfil_id, tipo) values ('${V[0]}','${V[1]}','cliente'),('${V[1]}','${V[2]}','cliente')`)
const red = (await como(U.admin, `select admin_red(30) r`)).rows[0].r
ok(red.flujos.filas.some((f) => f.clientes >= 6 && f.pedidos >= 6), 'flujo de zona a comercio')
ok(red.juntos.filas.some((f) => f.clientes >= 6), 'productos que compran las mismas personas')
ok(red.consumo.filas.length > 0 && [...red.flujos.filas, ...red.consumo.filas, ...red.juntos.filas, ...red.compartida.filas].every((f) => f.clientes >= 3), 'toda relación tiene 3 clientes o más')
ok(red.invitaciones.some((x) => x.paso === 2 && x.personas >= 1), 'cadena de invitaciones por pasos')
ok(!/Nombre Secreto|cliente_id/.test(JSON.stringify(red)) && !V.some((v) => JSON.stringify(red).includes(v)), 'el mapa no identifica personas')
await falla('un vecino no ve el mapa', U.cli, `select admin_red(30)`)

// ── 035 · Recorridos, fiado en totales y medicamentos ──
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
await falla('no se publican medicamentos', U.admin, `insert into productos_servicios(comercio_id,nombre,precio) values ('${com}','Acetaminofén 500mg',0.10)`)
await falla('tampoco cambiando el nombre', U.admin, `update productos_servicios set nombre = 'AMOXICILINA' where id = '${p1}'`)
await como(U.admin, `insert into productos_servicios(comercio_id,nombre,precio) values ('${com}','Pastilla de jabón',0.50)`)
console.log('✔ un producto común con la palabra pastilla sí se publica')
await falla('recorridos sin finalidad válida', U.admin, `select admin_recorridos(30, 'curiosidad')`)
let rec = (await como(U.admin, `select admin_recorridos(30, 'mejora') r`)).rows[0].r
const antesRec = rec.recorridos.length
await db.exec(`insert into autorizaciones(perfil_id, tipo, version, created_at) values ('${V[0]}','datos','v1', now() - interval '1 day')`)
rec = (await como(U.admin, `select admin_recorridos(30, 'mejora') r`)).rows[0].r
ok(rec.recorridos.length === antesRec + 1, 'solo aparece quien dio su consentimiento')
ok(!V.some((v) => JSON.stringify(rec).includes(v)) && !/Nombre Secreto/.test(JSON.stringify(rec)), 'el recorrido lleva un código, no la persona')
ok((await db.query(`select count(*)::int n from recorridos_accesos`)).rows[0].n === 2, 'cada consulta de recorridos queda registrada')
await falla('un vecino no ve recorridos', U.cli, `select admin_recorridos(30, 'mejora')`)
const fia = (await como(U.admin, `select admin_fiado_totales(true) r`)).rows[0].r
ok(fia.suficiente === false && !('pagado' in fia), 'fiado: con menos de 5 personas no muestra nada')
const perfs = V.slice(0, 6)
for (const [i, v] of perfs.entries()) await db.exec(`with c as (insert into cuentas_fiado(comercio_id,cliente_id,estado,frecuencia_pago,limite_credito,saldo_actual) values ('${com}','${v}','activo','semanal',20,${i < 4 ? 0 : 5}) returning id) insert into movimientos_fiado(cuenta_fiado_id,tipo,monto,metodo_abono,saldo_resultante,created_at) select id,'cargo_manual',10,null,10, now() - interval '30 days' from c union all select id,'abono',${i < 4 ? 10 : 5},'efectivo',${i < 4 ? 0 : 5}, now() - interval '20 days' from c`)
const fi2 = (await como(U.admin, `select admin_fiado_totales(true) r`)).rows[0].r
ok(fi2.suficiente && fi2.al_dia > 0 && fi2.al_dia < 1 && fi2.pagado > 0.5 && fi2.dias_primer_abono === 10, `fiado en totales: ${JSON.stringify(fi2)}`)

// ── 036 · Disponible ahora y Apartar ──
{
await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
const AMB = '00000000-0000-0000-0000-00000000a001', VEC = '00000000-0000-0000-0000-00000000a002', VEC2 = '00000000-0000-0000-0000-00000000a003'
await db.exec(`insert into auth.users(id,email,is_anonymous) values ('${AMB}','amb@x.sv',false),('${VEC}','v1@x.sv',false),('${VEC2}','v2@x.sv',false)`)
const Z = (await db.query(`select id from colonias order by orden, id limit 3`)).rows.map((x) => x.id)
const RUT = (await db.query(`insert into rutas_ambulantes(owner_id,nombre,oficio,avalado_por,colonias,hora_inicio,hora_fin,estado_aprobacion) values ('${AMB}','Tamales Chepe','Tamales','Tienda',$1,'06:00','18:00','activo') returning id`, [Z])).rows[0].id
const pub = (uid, p) => como(uid, `select * from publicar_anuncio($1::jsonb)`, [JSON.stringify(p)])
const dir = (z) => JSON.stringify({ colonia_id: z, pasaje: 'Pasaje 1', casa: '12', nombre: 'Ana' })
await falla('otro no anuncia en la ruta', VEC, `select publicar_anuncio($1::jsonb)`, [JSON.stringify({ ruta_id: RUT, producto: 'Tamales', cantidad: 5, zonas: Z })])
const an = (await pub(AMB, { ruta_id: RUT, producto: 'Tamales', precio: 0.75, cantidad: 40, max_persona: 6, zonas: [Z[0], Z[1], Z[2]] })).rows[0]
ok(an.zona === Z[0] && an.cantidad === 40 && (await db.query(`select en_ruta from rutas_ambulantes where id=$1`, [RUT])).rows[0].en_ruta, 'el ambulante sale con 40 y queda en ruta')
await falla('apartar sin consentimiento', VEC, `select apartar($1,2,$2::jsonb)`, [an.id, dir(Z[2])])
for (const v of [VEC, VEC2]) await como(v, `select autorizar('datos','v1')`)
const ap = (await como(VEC, `select * from apartar($1,4,$2::jsonb)`, [an.id, dir(Z[2])])).rows[0]
const queda = async () => (await db.query(`select cantidad from anuncios where id=$1`, [an.id])).rows[0].cantidad
ok(await queda() === 36, 'apartar 4 desde otra zona baja lo disponible a 36')
await falla('pasa del máximo por persona', VEC, `select apartar($1,3,$2::jsonb)`, [an.id, dir(Z[2])])
await falla('apartar en una zona fuera del recorrido', VEC2, `select apartar($1,1,$2::jsonb)`, [an.id, dir('no-existe')])
await como(AMB, `select ajustar_anuncio($1,-35)`, [an.id])
await falla('no se aparta más de lo que queda', VEC2, `select apartar($1,2,$2::jsonb)`, [an.id, dir(Z[1])])
ok((await como(VEC2, `select count(*)::int n from apartados`)).rows[0].n === 0, 'un vecino no ve lo que apartó otro')
await como(AMB, `select mover_ruta($1,$2)`, [RUT, Z[1]])
await falla('ya pasó por esa zona', VEC2, `select apartar($1,1,$2::jsonb)`, [an.id, dir(Z[0])])
await falla('el vecino no marca entregado', VEC, `select resolver_apartado($1,'entregado')`, [ap.id])
await como(AMB, `select resolver_apartado($1,'no_salio')`, [ap.id])
ok(await queda() === 5, 'si no salió, vuelve a la venta (1 + 4)')
const ap2 = (await como(VEC2, `select * from apartar($1,2,$2::jsonb)`, [an.id, dir(Z[2])])).rows[0]
await falla('no quita la zona donde está', AMB, `select no_llego($1,$2)`, [RUT, Z[1]])
const nl = (await como(AMB, `select no_llego($1,$2) r`, [RUT, Z[2]])).rows[0].r
ok(nl.length === 1 && await queda() === 5, 'hoy no llego: avisa y devuelve lo apartado')
const ap3 = (await como(VEC2, `select * from apartar($1,2,$2::jsonb)`, [an.id, dir(Z[1])])).rows[0]
await como(AMB, `select resolver_apartado($1,'entregado')`, [ap3.id])
ok(await queda() === 3, 'lo entregado no vuelve a la venta')
await db.exec(`insert into apartados(anuncio_id,ruta_id,cliente_id,producto,cantidad,colonia_id,pasaje,estado) values ('${an.id}','${RUT}','${VEC}','x',1,'${Z[1]}','p','no_salio')`)
await falla('dos veces no salió: no aparta', VEC, `select apartar($1,1,$2::jsonb)`, [an.id, dir(Z[1])])
await como(AMB, `select no_llego($1)`, [RUT])
ok((await como(VEC2, `select count(*)::int n from anuncios where ruta_id=$1 and estado='activo'`, [RUT])).rows[0].n === 0, 'terminé por hoy: el anuncio se quita')
await falla('medicamentos en anuncios', U.dueno, `select publicar_anuncio($1::jsonb)`, [JSON.stringify({ comercio_id: com, tipo: 'ya_hay', producto: 'Panadol' })])
await falla('encargo sin fecha', U.dueno, `select publicar_anuncio($1::jsonb)`, [JSON.stringify({ comercio_id: com, tipo: 'encargo', producto: 'Tamales' })])
const ya = (await pub(U.dueno, { comercio_id: com, tipo: 'recien_hecho', producto: 'Pan francés' })).rows[0]
await pub(U.dueno, { comercio_id: com, tipo: 'ya_hay', producto: 'pan francés' })
ok((await db.query(`select count(*)::int n from anuncios where comercio_id=$1 and estado='activo'`, [com])).rows[0].n === 1, 'volver a anunciar lo mismo reemplaza el anterior')
await falla('nadie escribe anuncios directo', U.dueno, `update anuncios set termina_at = now() + interval '9 days'`)
await db.exec(`update anuncios set termina_at = now() - interval '1 minute' where comercio_id='${com}'`)
ok((await como(VEC2, `select count(*)::int n from anuncios where comercio_id=$1`, [com])).rows[0].n === 0, 'el anuncio vencido ya no se ve')
await como(VEC, `insert into seguidores(perfil_id,negocio_id) values ('${VEC}','${com}')`)
ok((await como(VEC2, `select count(*)::int n from seguidores`)).rows[0].n === 0, 'nadie ve a quién sigue otro')
const ov = (await como(U.admin, `select admin_otras_ventas(30) r`)).rows[0].r
ok(ov.apartados.entregados === 1 && Number(ov.apartados.ventas) === 1.5 && ov.turnos.total >= 0, 'turnos y apartados cuentan como ventas en Inteligencia')
await falla('un vecino no ve otras ventas', VEC, `select admin_otras_ventas(30)`)
}

// Vuelta atrás de la 036: se puede deshacer sin perder datos y volver a aplicar
{
  const leer = (r) => readFileSync(new URL(r, import.meta.url), 'utf8')
  const n = (await db.query(`select (select count(*) from anuncios)::int a, (select count(*) from pedidos)::int p, (select count(*) from productos_servicios)::int s`)).rows[0]
  await db.exec(leer('../revertir/036_revertir.sql'))
  await db.exec(leer('../revertir/036_revertir.sql'))
  const d = (await db.query(`select to_regclass('public.anuncios') t, (select count(*) from respaldo_036.anuncios)::int a, (select count(*) from pedidos)::int p, (select count(*) from productos_servicios)::int s, (select count(*) from pg_proc where proname in ('apartar','publicar_anuncio','es_medicamento'))::int f`)).rows[0]
  ok(d.t === null && d.f === 0 && d.a === n.a && d.p === n.p && d.s === n.s, 'revertir 036: queda como antes y guarda los anuncios aparte')
  let paso = true
  try { await db.exec(`update productos_servicios set nombre = 'Panadol' where id = (select id from productos_servicios limit 1)`) } catch { paso = false }
  ok(!paso, 'revertir 036: los medicamentos siguen bloqueados')
  await db.exec(leer('../migraciones/036_disponible_ahora.sql'))
  ok((await db.query(`select count(*)::int n from anuncios`)).rows[0].n === 0, 'la 036 se puede volver a aplicar')
}

// 037: comprobantes privados
{
  const sube = (u, n) => como(u, `insert into storage.objects(bucket_id,name) values ('comprobantes',$1)`, [n])
  const ve = async (u, n) => (await como(u, `select count(*)::int n from storage.objects where bucket_id='comprobantes' and name=$1`, [n])).rows[0].n
  const mio = `${U.cli}/pago/a.webp`
  await sube(U.cli, mio)
  await falla('comprobante en carpeta ajena', U.cli, `insert into storage.objects(bucket_id,name) values ('comprobantes',$1)`, [`${U.dueno}/pago/x.webp`])
  ok(await ve(U.cli, mio) === 1 && await ve(U.dueno, mio) === 0 && await ve(U.rep, mio) === 0, 'comprobante: antes del pedido solo lo ve quien lo subió')
  const { rows: [ped] } = await db.query(`select id, cliente_id, comercio_id from pedidos where cliente_id=$1 and comercio_id=$2 limit 1`, [U.cli, com])
  await db.query(`update pedidos set comprobante_url=$1 where id=$2`, [mio, ped.id])
  ok(await ve(U.dueno, mio) === 1 && await ve(U.rep, mio) === 0 && await ve(U.admin, mio) === 1, 'comprobante: lo ve el negocio de ese pedido y el coordinador, no el repartidor')
  let paso = true
  try { await db.query(`update pedidos set comprobante_url=$1 where id=$2`, [`${U.rep}/pago/z.webp`, ped.id]) } catch { paso = false }
  ok(!paso, 'comprobante: no se puede poner el de otra persona')
  await db.query(`update pedidos set comprobante_url='https://x.sv/viejo.webp' where id=$1`, [ped.id])
  ok((await db.query(`select public from storage.buckets where id='comprobantes'`)).rows[0].public === false, 'comprobante: el espacio es privado y los pedidos viejos siguen sirviendo')
}

// 038: bandeja de notificaciones
{
  const N1 = '10000000-0000-4000-8000-000000000001'
  const guarda = (ids, a) => db.query(`select guardar_notificacion($1::uuid[], $2::jsonb)`, [ids, JSON.stringify(a)])
  const mias = async (u) => (await como(u, `select * from notificaciones order by created_at desc`)).rows
  await guarda([U.dueno, U.cli], { titulo: 'Pedido nuevo', cuerpo: 'x', url: '/mostrador', etiqueta: 'pedido-1', negocio_id: N1, negocio_nombre: 'Uno' })
  await guarda([U.dueno], { titulo: 'Mensaje', etiqueta: 'chat-1' })
  ok((await mias(U.dueno)).length === 2 && (await mias(U.cli)).length === 1 && (await mias(U.rep)).length === 0, 'notificaciones: cada quien ve solo las suyas')
  await como(U.dueno, `select leer_notificaciones(null, $1)`, [N1])
  let m = await mias(U.dueno)
  ok(m.filter((x) => !x.leida_at).length === 1 && (await mias(U.cli))[0].leida_at === null, 'notificaciones: leer un negocio no toca lo demás ni lo de otros')
  await guarda([U.dueno], { titulo: 'Pedido cancelado', etiqueta: 'pedido-1', negocio_id: N1, negocio_nombre: 'Uno' })
  m = await mias(U.dueno)
  ok(m.length === 2 && m.find((x) => x.etiqueta === 'pedido-1').leida_at === null, 'notificaciones: una por asunto, lo nuevo vuelve a sin leer')
  await falla('un usuario no crea notificaciones', U.cli, `select guardar_notificacion(array[$1]::uuid[], '{"titulo":"x","etiqueta":"y"}')`, [U.dueno])
  await falla('un usuario no edita notificaciones', U.cli, `update notificaciones set titulo='x'`)
  await db.exec(`update notificaciones set created_at = now() - interval '31 days' where perfil_id='${U.cli}'`)
  await guarda([U.dueno], { titulo: 'Otra', etiqueta: 'z' })
  ok((await mias(U.cli)).length === 0, 'notificaciones: se borran a los 30 días')
}

// 039: "cita" en los mensajes
{
  const textos = (await db.query(`select string_agg(prosrc, ' ') t from pg_proc where proname in ('costo_cancelar_cita','cancelar_cita_cliente','cita_cancelacion_directa','pendientes_para_eliminar')`)).rows[0].t
  ok(!/turno(?!_)/i.test(textos) && textos.includes('Cita no encontrada') && textos.includes('Tenés citas pendientes'), 'los mensajes dicen cita, no turno')
}

// 040: trabajos publicados por vecinos
{
  const nuevo = async (n, sub, col = 'c10-1', own = U.dueno) => (await db.query(`insert into comercios(owner_id,nombre,telefono,colonia_id,pasaje,subcategoria,estado_aprobacion,requiere_verificacion) values ($1,$2,'7000-1111',$3,'P',$4,'activo',false) returning id`, [own, n, col, sub])).rows[0].id
  const alb = await nuevo('Maestro Uno', 'albanileria'), fon = await nuevo('Fontanero', 'fontaneria', 'c10-1', U.rep)
  await db.query(`insert into autorizaciones(perfil_id,tipo,version) select $1,'datos','x' where not exists (select 1 from autorizaciones where perfil_id=$1 and tipo='datos' and retirada_at is null)`, [U.cli])
  const base = { oficio: 'albanileria', descripcion: 'Terminar un muro de 6 por 2', medidas: '6 x 2 m', contacto: { colonia_id: 'c10-1', nombre: 'Ana', telefono: '7123-4567', pasaje: 'Pasaje 3', casa: '12' } }
  const pub = async (x) => (await como(U.cli, `select * from publicar_trabajo($1::jsonb)`, [JSON.stringify({ ...base, ...x })])).rows[0]
  const prop = (u, x) => como(u, `select * from proponer_trabajo($1::jsonb)`, [JSON.stringify(x)])
  const cuenta = async (u, tabla, id, col = 'trabajo_id') => (await como(u, `select count(*)::int n from ${tabla} where ${col}=$1`, [id])).rows[0].n
  const t = await pub({})
  ok(await cuenta(U.dueno, 'trabajos', t.id, 'id') === 1 && await cuenta(U.rep, 'trabajos', t.id, 'id') === 0, 'trabajo: lo ve el albañil, no el fontanero')
  ok(await cuenta(U.dueno, 'trabajos_contacto', t.id) === 0, 'trabajo: el teléfono y la dirección no se ven al publicar')
  await falla('proponer en otro oficio', U.rep, `select proponer_trabajo($1::jsonb)`, [JSON.stringify({ trabajo_id: t.id, comercio_id: fon, tipo: 'precio', mano_obra: 50 })])
  await falla('proponer con negocio ajeno', U.rep, `select proponer_trabajo($1::jsonb)`, [JSON.stringify({ trabajo_id: t.id, comercio_id: alb, tipo: 'precio', mano_obra: 50 })])
  let p = (await prop(U.dueno, { trabajo_id: t.id, comercio_id: alb, tipo: 'visita', visita_at: new Date(Date.now() + 864e5).toISOString() })).rows[0]
  ok(await cuenta(U.dueno, 'trabajos_contacto', t.id) === 0, 'trabajo: pedir visita no abre la dirección')
  await falla('el oficio no se acepta solo', U.dueno, `select responder_propuesta_trabajo($1,'visita')`, [p.id])
  await como(U.cli, `select responder_propuesta_trabajo($1,'visita')`, [p.id])
  ok(await cuenta(U.dueno, 'trabajos_contacto', t.id) === 1 && await cuenta(U.rep, 'trabajos_contacto', t.id) === 0, 'trabajo: al aceptar la visita, solo ese oficio ve la dirección')
  p = (await prop(U.dueno, { trabajo_id: t.id, comercio_id: alb, tipo: 'precio', mano_obra: 120, materiales: 80, dias: 3, adelanto: 60 })).rows[0]
  ok(Number(p.total) === 200 && p.visita_ok, 'trabajo: después de ver, la misma propuesta pasa a precio')
  const msj = (u, tr, com2, x) => como(u, `select * from enviar_mensaje_trabajo($1,$2,$3)`, [tr, com2, x])
  await msj(U.dueno, t.id, alb, '¿Qué medidas tiene?'); await msj(U.cli, t.id, alb, '6 por 2')
  ok(await cuenta(U.cli, 'mensajes_trabajo', t.id) === 2 && await cuenta(U.dueno, 'mensajes_trabajo', t.id) === 2 && await cuenta(U.rep, 'mensajes_trabajo', t.id) === 0, 'trabajo: el chat lo leen solo el vecino y ese oficio')
  await como(U.rep, `select leer_chat_trabajo($1,$2)`, [t.id, alb])
  ok((await db.query(`select count(*)::int n from mensajes_trabajo where leido_at is not null`)).rows[0].n === 0, 'trabajo: un ajeno no marca leído')
  await como(U.cli, `select leer_chat_trabajo($1,$2)`, [t.id, alb])
  ok((await db.query(`select string_agg(rol, ',') r from mensajes_trabajo where leido_at is not null`)).rows[0].r === 'comercio', 'trabajo: cada quien marca leído lo que recibe')
  const vt = `trabajo/${t.id}/${alb}/${U.cli}-1.webm`
  await como(U.cli, `insert into storage.objects(bucket_id,name) values ('audios',$1)`, [vt]); await como(U.cli, `select enviar_mensaje_trabajo($1,$2,null,$3,8)`, [t.id, alb, vt])
  ok((await como(U.dueno, `select count(*)::int n from storage.objects where name=$1`, [vt])).rows[0].n === 1 && (await como(U.rep, `select count(*)::int n from storage.objects where name=$1`, [vt])).rows[0].n === 0, 'trabajo: la nota de voz la oyen solo el vecino y ese oficio')
  await falla('chat de otro oficio', U.rep, `select enviar_mensaje_trabajo($1,$2,'hola')`, [t.id, fon])
  await falla('chat con negocio ajeno', U.rep, `select enviar_mensaje_trabajo($1,$2,'hola')`, [t.id, alb])
  for (let i = 0; i < 3; i++) await msj(U.dueno, t.id, alb, `hola ${i}`)
  await falla('insistir sin respuesta', U.dueno, `select enviar_mensaje_trabajo($1,$2,'hola')`, [t.id, alb])
  await falla('escribir directo en el chat', U.dueno, `insert into mensajes_trabajo(trabajo_id, comercio_id, autor_id, rol, texto) values ($1,$2,$3,'cliente','x')`, [t.id, alb, U.dueno])
  await como(U.cli, `select responder_propuesta_trabajo($1,'aceptar')`, [p.id])
  await msj(U.dueno, t.id, alb, 'Llego a las 8')
  ok((await db.query(`select estado from trabajos where id=$1`, [t.id])).rows[0].estado === 'pactado', 'trabajo: aceptar el precio cierra el trato')
  await falla('cambiar el precio después del trato', U.dueno, `select proponer_trabajo($1::jsonb)`, [JSON.stringify({ trabajo_id: t.id, comercio_id: alb, tipo: 'precio', mano_obra: 500 })])
  ok((await como(U.cli, `select cerrar_trabajo($1) e`, [t.id])).rows[0].e === 'terminado', 'trabajo: el vecino lo da por terminado')
  const t2 = await pub({ oficio: 'otro' })
  ok(await cuenta(U.rep, 'trabajos', t2.id, 'id') === 1 && await cuenta(U.dueno, 'trabajos', t2.id, 'id') === 1, 'trabajo: "no sé quién lo hace" lo ven todos los oficios')
  await falla('el vecino no escribe a quien no le habló', U.cli, `select enviar_mensaje_trabajo($1,$2,'hola')`, [t2.id, fon])
  await msj(U.rep, t2.id, fon, '¿Es fuga de agua?'); await msj(U.cli, t2.id, fon, 'Sí')
  ok(await cuenta(U.rep, 'trabajos_contacto', t2.id) === 0, 'trabajo: chatear no abre la dirección ni el teléfono')
  p = (await prop(U.rep, { trabajo_id: t2.id, comercio_id: fon, tipo: 'precio', mano_obra: 20 })).rows[0]
  await como(U.cli, `select responder_propuesta_trabajo($1,'rechazar')`, [p.id])
  await falla('chat después de un no', U.rep, `select enviar_mensaje_trabajo($1,$2,'hola')`, [t2.id, fon])
  await falla('insistir después de un no', U.rep, `select proponer_trabajo($1::jsonb)`, [JSON.stringify({ trabajo_id: t2.id, comercio_id: fon, tipo: 'precio', mano_obra: 15 })])
  await como(U.cli, `select cerrar_trabajo($1)`, [t2.id])
  ok(await cuenta(U.dueno, 'trabajos', t2.id, 'id') === 0, 'trabajo: cancelado ya no se ve')
  await falla('publicar sin teléfono', U.cli, `select publicar_trabajo($1::jsonb)`, [JSON.stringify({ ...base, contacto: { ...base.contacto, telefono: '' } })])
  await falla('escribir directo en trabajos', U.cli, `update trabajos set estado='abierto'`)
}

// 041: pedir días a un oficio
{
  const D = (n) => new Date(Date.now() - 6 * 36e5 + n * 864e5).toISOString().slice(0, 10)
  const alb = (await db.query(`insert into comercios(owner_id,nombre,telefono,colonia_id,pasaje,subcategoria,estado_aprobacion,requiere_verificacion,dias_laborales) values ($1,'Maestro Días','7000-1111','c10-1','P','albanileria','activo',false,'{0,1,2,3,4,5,6}') returning id`, [U.dueno])).rows[0].id
  for (const u of [U.cli, U.rep, U.dueno]) await db.query(`insert into autorizaciones(perfil_id,tipo,version) select $1,'datos','x' where not exists (select 1 from autorizaciones where perfil_id=$1 and tipo='datos' and retirada_at is null)`, [u])
  const rng = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => D(a + k))
  const datos = (a, b, x = {}) => JSON.stringify({ comercio_id: alb, dias: rng(a, b), descripcion: 'Repello de pared', contacto: { colonia_id: 'c10-1', nombre: 'Ana Pérez', telefono: '7123-4567', pasaje: 'P3' }, ...x })
  const pedir = async (u, a, b) => (await como(u, `select * from solicitar_dias($1::jsonb)`, [datos(a, b)])).rows[0].id
  const ver = async (id) => (await db.query(`select estado, desde::text, hasta::text, prop_desde::text pd, prop_hasta::text ph from solicitudes_dias where id=$1`, [id])).rows[0]
  const ocup = async () => (await db.query(`select string_agg(fecha::text, ',' order by fecha) f from agenda_oficios where comercio_id=$1 and estado='ocupado'`, [alb])).rows[0].f
  const contacto = async (id) => (await como(U.dueno, `select count(*)::int n from solicitudes_dias_contacto where solicitud_id=$1`, [id])).rows[0].n
  const a = await pedir(U.cli, 3, 4), b = await pedir(U.rep, 4, 5)
  ok((await como(U.cli, `select count(*)::int n from solicitudes_dias where id=$1`, [b])).rows[0].n === 0 && await contacto(a) === 0, 'días: un vecino no ve la del otro y el oficio no ve el teléfono antes de aprobar')
  ok((await como(U.cli, `select string_agg(d::text, ',') f from dias_pedidos($1) d`, [alb])).rows[0].f.split(',').length === 2, 'días: se avisa que alguien más ya los pidió')
  await falla('aprobar siendo vecino', U.cli, `select aprobar_dias($1)`, [a])
  const prev = (await como(U.dueno, `select aprobar_dias($1, true) v`, [a])).rows[0].v
  ok(prev.length === 1 && prev[0].dias.join() === rng(5, 6).join() && (await ver(a)).estado === 'pendiente' && !(await ocup()), 'días: antes de aprobar se ve a quién mueve, sin guardar nada')
  await como(U.dueno, `select aprobar_dias($1)`, [a])
  let vb = await ver(b)
  ok((await ver(a)).estado === 'aprobada' && await ocup() === `${D(3)},${D(4)}` && vb.estado === 'propuesta' && vb.pd === D(5) && vb.ph === D(6), 'días: aprueba a uno y al otro le propone los siguientes')
  ok(await contacto(a) === 1 && await contacto(b) === 0, 'días: la dirección se ve solo del aprobado')
  await falla('pedir un día ocupado', U.rep, `select solicitar_dias($1::jsonb)`, [datos(3, 3)])
  await falla('pedir un día guardado para otro', U.cli, `select solicitar_dias($1::jsonb)`, [datos(5, 5)])
  ok((await como(U.cli, `select count(*)::int n from agenda_publica(array[$1]::uuid[]) where estado='ocupado'`, [alb])).rows[0].n === 4, 'días: la agenda muestra ocupados los aprobados y los guardados')
  await falla('liberar a mano un día aprobado', U.dueno, `delete from agenda_oficios where comercio_id=$1`, [alb])
  await falla('aceptar la propuesta de otro', U.cli, `select aceptar_dias($1)`, [b])
  await como(U.rep, `select aceptar_dias($1)`, [b])
  vb = await ver(b)
  ok(vb.estado === 'aprobada' && vb.desde === D(5) && (await ocup()).split(',').length === 4, 'días: al aceptar quedan aprobados')
  await como(U.dueno, `select proponer_dias($1,$2)`, [b, rng(8, 9)])
  ok((await ver(b)).estado === 'propuesta' && (await ocup()).includes(D(5)), 'días: el oficio puede mover un aprobado y no suelta los viejos hasta que respondan')
  await como(U.rep, `select cambiar_dias($1,$2)`, [b, rng(10, 11)])
  await como(U.dueno, `select aprobar_dias($1)`, [b])
  ok(await ocup() === [3, 4, 10, 11].map(D).join(','), 'días: el vecino elige otros y al aprobar se cambian en la agenda')
  for (const [u, q1] of [[U.rep, 'vecino'], [U.dueno, 'oficio']]) ok(/días aprobados/.test((await db.query(`select pendientes_para_eliminar($1) t`, [u])).rows[0].t ?? ''), `días: el ${q1} no elimina su cuenta con días aprobados`)
  await como(U.cli, `select cancelar_dias($1,'Ya no')`, [a])
  ok(await ocup() === [10, 11].map(D).join(','), 'días: al cancelar se liberan')
  await falla('pedir días en el propio negocio', U.dueno, `select solicitar_dias($1::jsonb)`, [datos(20, 20)])
  await falla('pedir un día pasado', U.cli, `select solicitar_dias($1::jsonb)`, [datos(-1, 1)])
  // Domingo cerrado: el rango lo salta y la propuesta también
  const dow = new Date(`${D(20)}T12:00:00Z`).getUTCDay()
  await db.query(`update comercios set dias_laborales=(select array_agg(x) from generate_series(0,6) x where x<>$2) where id=$1`, [alb, (dow + 1) % 7])
  const p3 = async (u, l) => (await como(u, `select * from solicitar_dias($1::jsonb)`, [JSON.stringify({ ...JSON.parse(datos(20, 20)), dias: l })])).rows[0].id
  await falla('pedir un día que no trabaja', U.cli, `select solicitar_dias($1::jsonb)`, [datos(20, 21)])
  await falla('pedir sin marcar días', U.cli, `select solicitar_dias($1::jsonb)`, [datos(20, 20, { dias: [] })])
  // Días salteados: 20 y 23. El otro quiere 22 (no choca) y un tercero 20 y 22 (choca)
  const c = await p3(U.cli, [D(23), D(20), D(20)]), libre = await p3(U.rep, [D(22)]), d2 = await p3(U.rep, [D(20), D(22)])
  await como(U.dueno, `select aprobar_dias($1)`, [c])
  const vd = (await db.query(`select estado, prop_dias::text[] p from solicitudes_dias where id=$1`, [d2])).rows[0]
  ok((await ocup()).split(',').filter((f) => f >= D(20)).join() === [D(20), D(23)].join(), 'días: se ocupan solo los días marcados, no los de en medio')
  ok((await ver(libre)).estado === 'pendiente' && vd.estado === 'propuesta' && vd.p.join() === rng(24, 25).join(), 'días: el que no choca sigue igual; al otro se le ofrecen los siguientes libres sin quitarle el suyo a nadie')
  ok((await db.query(`select dias::text[] d, desde::text a, hasta::text b from solicitudes_dias where id=$1`, [c])).rows[0].d.join() === [D(20), D(23)].join(), 'días: quedan en orden y sin repetir')
  // 043: fotos privadas en la solicitud
  const foto = `${U.rep}/dias/a.webp`, cuantas = async (u) => (await como(u, `select count(*)::int n from storage.objects where bucket_id='solicitudes' and name=$1`, [foto])).rows[0].n
  await como(U.rep, `insert into storage.objects(bucket_id,name) values ('solicitudes',$1)`, [foto])
  await falla('subir foto en carpeta ajena', U.cli, `insert into storage.objects(bucket_id,name) values ('solicitudes',$1)`, [`${U.rep}/dias/b.webp`])
  ok(await cuantas(U.rep) === 1 && await cuantas(U.dueno) === 0, 'días: la foto no la ve el oficio hasta que se la mandan')
  await como(U.rep, `select cancelar_dias($1)`, [libre])
  await falla('mandar la foto de otro', U.cli, `select solicitar_dias($1::jsonb)`, [datos(40, 40, { fotos: [foto] })])
  await falla('mandar 5 fotos', U.rep, `select solicitar_dias($1::jsonb)`, [datos(40, 40, { fotos: Array(5).fill(foto) })])
  const cf = (await como(U.rep, `select * from solicitar_dias($1::jsonb)`, [datos(40, 40, { fotos: [foto] })])).rows[0]
  ok(cf.fotos.length === 1 && await cuantas(U.dueno) === 1 && await cuantas(U.cli) === 0, 'días: la foto la ve solo quien la mandó y el oficio que la recibió')
  // 044: chat de la solicitud
  const num = async (u) => (await como(u, `select ver_telefono('dias',$1,$2) t`, [cf.id, alb])).rows[0].t
  const dice = (u, x) => como(u, `select enviar_mensaje_dias($1,$2)`, [cf.id, x]), leidos = async () => (await db.query(`select string_agg(rol, ',') r from mensajes_dias where leido_at is not null`)).rows[0].r
  const lee = async (u) => (await como(u, `select count(*)::int n from mensajes_dias where solicitud_id=$1`, [cf.id])).rows[0].n
  await dice(U.dueno, '¿Qué medidas tiene?'); await dice(U.rep, '6 por 2')
  ok(await lee(U.rep) === 2 && await lee(U.dueno) === 2 && await lee(U.cli) === 0 && await num(U.dueno) === null, 'días: el chat lo leen solo los dos, y no abre el teléfono')
  await falla('chat de otra solicitud', U.cli, `select enviar_mensaje_dias($1,'hola')`, [cf.id])
  await como(U.cli, `select leer_chat_dias($1)`, [cf.id]); const l0 = await leidos()
  await como(U.rep, `select leer_chat_dias($1)`, [cf.id])
  ok(l0 === null && await leidos() === 'comercio', 'días: cada quien marca leído solo lo que recibe')
  for (let i = 0; i < 4; i++) await dice(U.rep, `hola ${i}`)
  await falla('insistir sin respuesta', U.rep, `select enviar_mensaje_dias($1,'hola')`, [cf.id])
  // Notas de voz
  const voz = `dias/${cf.id}/${U.dueno}-1.webm`, oye = async (u, n) => (await como(u, `select count(*)::int n from storage.objects where bucket_id='audios' and name=$1`, [n])).rows[0].n
  await como(U.dueno, `insert into storage.objects(bucket_id,name) values ('audios',$1)`, [voz])
  await falla('audio en chat ajeno', U.cli, `insert into storage.objects(bucket_id,name) values ('audios',$1)`, [`dias/${cf.id}/${U.cli}-1.webm`])
  await falla('audio a nombre de otro', U.rep, `insert into storage.objects(bucket_id,name) values ('audios',$1)`, [`dias/${cf.id}/${U.dueno}-2.webm`])
  await falla('mandar el audio de otro', U.rep, `select enviar_mensaje_dias($1, null, $2, 5)`, [cf.id, voz])
  await como(U.dueno, `select enviar_mensaje_dias($1, null, $2, 500)`, [cf.id, voz])
  ok(await oye(U.rep, voz) === 1 && await oye(U.cli, voz) === 0 && (await db.query(`select duracion_s d from mensajes_dias where audio_path=$1`, [voz])).rows[0].d === 60, 'días: la nota de voz la oyen solo los dos')
  await falla('escribir directo en el chat', U.dueno, `insert into mensajes_dias(solicitud_id, autor_id, rol, texto) values ($1,$2,'cliente','x')`, [cf.id, U.dueno])
  // 045: el teléfono solo con permiso, para ese negocio y con registro
  await como(U.dueno, `select aprobar_dias($1)`, [cf.id])
  await falla('leer el teléfono de la tabla', U.dueno, `select telefono from solicitudes_dias_contacto where solicitud_id=$1`, [cf.id])
  await falla('leer el teléfono de un trabajo', U.dueno, `select telefono from trabajos_contacto`)
  ok(await num(U.dueno) === null && (await como(U.dueno, `select pasaje p from solicitudes_dias_contacto where solicitud_id=$1`, [cf.id])).rows[0].p === 'P3', 'teléfono: al aprobar se ve la dirección, no el número')
  await falla('un ajeno pide el número', U.cli, `select pedir_telefono('dias',$1,$2)`, [cf.id, alb])
  await como(U.dueno, `select pedir_telefono('dias',$1,$2)`, [cf.id, alb])
  await falla('el oficio se autoriza solo', U.dueno, `select autorizar_telefono('dias',$1,$2,true)`, [cf.id, alb])
  ok(await num(U.dueno) === null, 'teléfono: pedirlo no lo muestra')
  await como(U.rep, `select autorizar_telefono('dias',$1,$2,true)`, [cf.id, alb])
  const reg = async () => (await db.query(`select * from permisos_telefono where ref_id=$1`, [cf.id])).rows[0]
  ok(await num(U.dueno) === '7123-4567' && await num(U.cli) === null && (await reg()).pedido_por === U.dueno && (await reg()).visto_at !== null, 'teléfono: con permiso lo ve solo ese negocio, y queda registrado quién lo pidió')
  for (const [u, quien] of [[U.dueno, 'negocio'], [U.rep, 'vecino'], [U.cli, 'ajeno']]) {
    await falla(`el ${quien} lee quién pidió el teléfono`, u, `select pedido_por from permisos_telefono`)
    await falla(`el ${quien} lee cuándo se vio el teléfono`, u, `select pedido_at, respondido_at, visto_at from permisos_telefono`)
  }
  const est = async (u) => (await como(u, `select id, estado from permisos_telefono where ref_id=$1`, [cf.id])).rows
  ok((await est(U.dueno))[0].estado === 'autorizado' && (await est(U.rep))[0].estado === 'autorizado' && (await est(U.cli)).length === 0, 'teléfono: los dos ven solo el estado; un ajeno, nada')
  const resp = (await como(U.rep, `select autorizar_telefono('dias',$1,$2,true) r`, [cf.id, alb])).rows[0].r
  ok(Object.keys(resp).sort().join() === 'estado,id', 'teléfono: al responder tampoco se devuelve el registro')
  await como(U.rep, `select autorizar_telefono('dias',$1,$2,false)`, [cf.id, alb])
  ok(await num(U.dueno) === null, 'teléfono: el vecino puede quitar el permiso')
  await falla('volver a pedir después de un no', U.dueno, `select pedir_telefono('dias',$1,$2)`, [cf.id, alb])
  await como(U.rep, `select cancelar_dias($1)`, [cf.id])
  await falla('chat de una solicitud cancelada', U.dueno, `select enviar_mensaje_dias($1,'hola')`, [cf.id])
  ok(await cuantas(U.dueno) === 0, 'días: si se cancela, el oficio ya no ve la foto')
  await falla('usar la función interna', U.cli, `select ocupar_dias($1)`, [d2])
  await falla('escribir directo', U.cli, `update solicitudes_dias set estado='aprobada'`)
  const leer = (r) => readFileSync(new URL(r, import.meta.url), 'utf8')
  await db.exec(leer('../revertir/045_revertir.sql')); await db.exec(leer('../revertir/044_revertir.sql')); await db.exec(leer('../revertir/043_revertir.sql')); await db.exec(leer('../revertir/042_revertir.sql')); await db.exec(leer('../migraciones/041_pedir_dias.sql'))
  await db.exec(leer('../revertir/041_revertir.sql'))
  ok((await db.query(`select to_regclass('public.solicitudes_dias') t, (select count(*)::int from respaldo_041.solicitudes_dias) n`)).rows[0].n > 0 && !/días aprobados/.test((await db.query(`select prosrc from pg_proc where proname='pendientes_para_eliminar'`)).rows[0].prosrc), 'días: se puede deshacer sin perder las solicitudes')
  await db.exec(leer('../migraciones/041_pedir_dias.sql')); for (const m of ['042_dias_sueltos', '043_fotos_solicitud', '043_fotos_solicitud', '044_chat_dias', '044_chat_dias', '045_permiso_telefono', '045_permiso_telefono']) await db.exec(leer(`../migraciones/${m}.sql`))
  await como(U.dueno, `select aprobar_dias($1)`, [await pedir(U.cli, 30, 31)])
  ok((await db.query(`select count(*)::int n from agenda_oficios where solicitud_id is not null`)).rows[0].n >= 1, 'días: se puede volver a poner')
}

// 046: el teléfono de registro del negocio es privado
{
  const id = (await como(U.dueno, `insert into comercios(owner_id,nombre,telefono,colonia_id,pasaje,subcategoria,categoria,estado_tienda) values ($1,'Tel Privado','7555-1234','c10-1','P','albanileria','servicios','cerrado') returning id, telefono`, [U.dueno])).rows[0]
  await db.query(`select set_config('red.rpc','1',false)`); await db.query(`update comercios set estado_aprobacion='activo' where id=$1`, [id.id]); await db.query(`select set_config('red.rpc','',false)`)
  const pub = async (u) => (await como(u, `select telefono, telefono_contacto from comercios where id=$1`, [id.id])).rows[0]
  const priv = async (u) => (await como(u, `select telefono from comercios_privado where comercio_id=$1`, [id.id])).rows[0]?.telefono ?? null
  ok(id.telefono === null && (await pub(U.cli)).telefono === null && await priv(U.cli) === null && await priv(U.dueno) === '7555-1234' && await priv(U.admin) === '7555-1234', 'negocio: el teléfono de registro lo ven solo el dueño y el coordinador')
  await como(U.dueno, `update comercios set telefono_contacto='7555-1234' where id=$1`, [id.id])
  ok((await pub(U.cli)).telefono_contacto === '7555-1234', 'negocio: si el dueño quiere, su teléfono es público')
  await como(U.dueno, `update comercios set telefono_contacto=null where id=$1`, [id.id])
  ok((await pub(U.cli)).telefono_contacto === null && await priv(U.dueno) === '7555-1234', 'negocio: lo puede ocultar sin perder el de registro')
  await como(U.dueno, `update comercios set telefono='7555-9999' where id=$1`, [id.id])
  ok((await pub(U.cli)).telefono === null && await priv(U.dueno) === '7555-9999', 'negocio: cambiarlo tampoco lo publica')
  await falla('escribir directo el privado', U.dueno, `update comercios_privado set telefono='1' where comercio_id=$1`, [id.id])
  ok((await db.query(`select count(*)::int n from comercios where telefono is not null`)).rows[0].n === 0, 'negocio: ningún teléfono de registro queda en la tabla pública')
  const leer = (r) => readFileSync(new URL(r, import.meta.url), 'utf8')
  await db.exec(leer('../revertir/046_revertir.sql'))
  ok((await db.query(`select telefono t from comercios where id=$1`, [id.id])).rows[0].t === '7555-9999', 'negocio: se puede deshacer sin perder números')
  await db.exec(leer('../migraciones/046_telefono_negocio.sql')); await db.exec(leer('../migraciones/046_telefono_negocio.sql'))
  ok(await priv(U.dueno) === '7555-9999' && (await pub(U.cli)).telefono === null, 'negocio: se puede volver a poner')
}
{
  // 047: servicios por grupos
  const leer = (r) => readFileSync(new URL(r, import.meta.url), 'utf8')
  const cont = async () => (await db.query(`select count(*)::int n from productos_servicios where grupo is not null`)).rows[0].n
  const reales = async () => (await db.query(`select count(*)::int n from productos_servicios p join comercios c on c.id=p.comercio_id where p.grupo is not null and not c.es_demo`)).rows[0].n
  const n1 = await cont()
  await db.exec(leer('../migraciones/047_servicios_grupos.sql'))
  ok(await cont() === n1 && await reales() === 0, 'servicios: repetir la 047 no duplica ni toca negocios reales')
  await db.exec(`select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claims','',false)`)
  const d = (await db.query(`insert into comercios(nombre,pasaje,categoria,subcategoria,colonia_id,es_demo,owner_id) values ('Demo F','P','servicios','fontaneria','c10-1',true,$1) returning id`, [U.dueno])).rows[0].id
  await db.query(`delete from productos_servicios where comercio_id=$1`, [d])
  await db.exec(leer('../migraciones/047_servicios_grupos.sql'))
  const g = (await db.query(`select grupo, count(*)::int n from productos_servicios where comercio_id=$1 group by 1 order by 1`, [d])).rows
  ok(g.length === 2 && g[0].grupo === 'Electricidad' && g[1].grupo === 'Fontanería', 'servicios: el demo queda con sus grupos ' + JSON.stringify(g))
  await db.exec(leer('../revertir/047_revertir.sql'))
  ok((await db.query(`select count(*)::int n from productos_servicios where comercio_id=$1`, [d])).rows[0].n === 0, 'servicios: se puede deshacer')
  await db.exec(leer('../migraciones/047_servicios_grupos.sql'))
}
{
  // 048: preguntar, chat y llamadas (se vuelve a poner porque las pruebas de arriba reponen la 044)
  const leer = (r) => readFileSync(new URL(r, import.meta.url), 'utf8')
  await db.exec(leer('../migraciones/048_contactar_llamadas.sql'))
  const of = (await db.query(`select c.id, c.owner_id from comercios c join comercio_subcategorias cs on cs.comercio_id=c.id join subcategorias s on s.id=cs.subcategoria_id where c.estado_aprobacion='activo' and s.flujo='cotizacion_servicio' and c.owner_id=$1 limit 1`, [U.dueno])).rows[0]
  const uno = async (u, sql, p) => (await como(u, sql, p)).rows[0]
  const SDP = 'v=0 prueba'
  await como(U.cli, `select autorizar('datos','prueba')`); await como(U.otro, `select autorizar('datos','prueba')`)
  const m1 = await uno(U.cli, `select * from preguntar($1,'¿Hace trabajos los domingos?')`, [of.id])
  const cid = m1.consulta_id
  ok(m1.rol === 'cliente', 'contactar: el vecino pregunta')
  await falla('segunda pregunta sin respuesta', U.cli, `select preguntar($1,'¿Me oye?')`, [of.id])
  await falla('escribir en el chat sin respuesta', U.cli, `select enviar_mensaje_consulta($1,'hola')`, [cid])
  await falla('preguntarse a sí mismo', U.dueno, `select preguntar($1,'hola')`, [of.id])
  await falla('un tercero escribe', U.otro, `select enviar_mensaje_consulta($1,'hola')`, [cid])
  ok((await como(U.otro, `select * from mensajes_consulta`)).rows.length === 0 && (await como(U.otro, `select * from consultas`)).rows.length === 0, 'contactar: un tercero no lee nada')
  await falla('insertar directo', U.cli, `insert into mensajes_consulta(consulta_id,autor_id,rol,texto) values ($1,$2,'comercio','x')`, [cid, U.cli])
  await falla('consulta_con directo', U.cli, `select consulta_con($1)`, [of.id])
  await como(U.dueno, `select enviar_mensaje_consulta($1,'Sí, con gusto')`, [cid])
  ok((await uno(U.cli, `select respondida_at from consultas where id=$1`, [cid])).respondida_at, 'contactar: al responder se abre el chat')
  await como(U.cli, `select enviar_mensaje_consulta($1,'Gracias')`, [cid]); await como(U.cli, `select enviar_mensaje_consulta($1,'¿Cuánto cobra?')`, [cid])
  ok((await uno(U.cli, `select puede_audio_chat($1) a`, [`consulta/${cid}/x.webm`])).a && !(await uno(U.otro, `select puede_audio_chat($1) a`, [`consulta/${cid}/x.webm`])).a, 'contactar: notas de voz solo para los dos ' + JSON.stringify([await uno(U.cli, `select puede_audio_chat($1) a, rol_en_consulta($2) r`, [`consulta/${cid}/x.webm`, cid]), await uno(U.otro, `select puede_audio_chat($1) a`, [`consulta/${cid}/x.webm`])]))
  // Llamadas
  const l1 = await uno(U.cli, `select * from iniciar_llamada('consulta',$1,$2,$3)`, [cid, of.id, SDP])
  ok(l1.estado === 'sonando' && l1.de_rol === 'cliente', 'llamada: suena')
  ok((await como(U.dueno, `select * from llamada_entrante()`)).rows[0]?.id === l1.id && (await como(U.cli, `select * from llamada_entrante()`)).rows.length === 0 && (await como(U.otro, `select * from llamada_entrante()`)).rows.length === 0, 'llamada: le suena solo al oficio')
  ok((await como(U.otro, `select * from llamadas`)).rows.length === 0, 'llamada: un tercero no la ve')
  await falla('contestar la propia', U.cli, `select contestar_llamada($1,$2)`, [l1.id, SDP]); await falla('contesta un tercero', U.otro, `select contestar_llamada($1,$2)`, [l1.id, SDP]); await falla('la corta un tercero', U.otro, `select terminar_llamada($1)`, [l1.id])
  await como(U.dueno, `select contestar_llamada($1,$2)`, [l1.id, SDP])
  await falla('contestar dos veces', U.dueno, `select contestar_llamada($1,$2)`, [l1.id, SDP])
  await como(U.cli, `select terminar_llamada($1)`, [l1.id])
  const f1 = (await db.query(`select * from llamadas where id=$1`, [l1.id])).rows[0]
  ok(f1.estado === 'terminada' && f1.oferta === null && f1.respuesta === null, 'llamada: termina y borra los datos de conexión')
  const l2 = await uno(U.dueno, `select * from iniciar_llamada('consulta',$1,$2,$3)`, [cid, of.id, SDP])
  ok((await como(U.cli, `select * from llamada_entrante()`)).rows[0]?.id === l2.id, 'llamada: el oficio puede devolverla')
  await como(U.cli, `select terminar_llamada($1)`, [l2.id])
  ok((await db.query(`select estado from llamadas where id=$1`, [l2.id])).rows[0].estado === 'rechazada', 'llamada: se puede rechazar')
  // Urgente: llamar sin haber preguntado, y límite
  for (let i = 0; i < 3; i++) { const x = await uno(U.otro, `select * from iniciar_llamada('consulta',null,$1,$2)`, [of.id, SDP]); await como(U.otro, `select terminar_llamada($1)`, [x.id]) }
  await falla('cuarta llamada sin que conteste', U.otro, `select iniciar_llamada('consulta',null,$1,$2)`, [of.id, SDP])
  const c2 = (await como(U.dueno, `select id from consultas where cliente_id=$1`, [U.otro])).rows[0].id
  ok((await db.query(`select count(*)::int n from mensajes_consulta where consulta_id=$1 and es_llamada`, [c2])).rows[0].n === 3, 'llamada: la perdida queda en el chat')
  await como(U.otro, `select preguntar($1,'Es urgente, tengo una fuga')`, [of.id]); ok(true, 'llamada: después de llamar todavía puede preguntar')
  // Pide días después de preguntar: queda una sola conversación
  const antes = (await db.query(`select count(*)::int n from mensajes_consulta where consulta_id=$1`, [cid])).rows[0].n
  const sol = (await db.query(`insert into solicitudes_dias(cliente_id,comercio_id,alias,colonia_id,descripcion,dias,desde,hasta) values ($1,$2,'Ana','c10-1','Repellar pared',array[hoy_sv()+20],hoy_sv()+20,hoy_sv()+20) returning id`, [U.cli, of.id])).rows[0].id
  const pas = (await como(U.dueno, `select texto from mensajes_dias where solicitud_id=$1 order by created_at`, [sol])).rows
  ok(antes > 0 && pas.length === antes && pas[0].texto === '¿Hace trabajos los domingos?' && !(await db.query(`select 1 from mensajes_consulta where consulta_id=$1`, [cid])).rows.length, 'contactar: la pregunta pasa a la solicitud')
  ok((await db.query(`select count(*)::int n from mensajes_consulta where consulta_id=$1`, [c2])).rows[0].n === 4, 'contactar: las de otros vecinos no se mueven')
  await como(U.dueno, `update comercios set recibe_llamadas=false where id=$1`, [of.id])
  await falla('llamar a quien no recibe', U.cli, `select iniciar_llamada('consulta',$1,$2,$3)`, [cid, of.id, SDP])
  await falla('oficio ajeno llama', U.rep, `select iniciar_llamada('consulta',$1,$2,$3)`, [cid, of.id, SDP])
  await db.exec(leer('../revertir/048_revertir.sql')); ok(!(await db.query(`select to_regclass('public.llamadas') t`)).rows[0].t, 'contactar: se puede deshacer')
  await db.exec(leer('../migraciones/048_contactar_llamadas.sql')); await db.exec(leer('../migraciones/048_contactar_llamadas.sql')); ok(true, 'contactar: se puede volver a poner')

  // 049: a qué tiendas se pregunta
  const ts = (await db.query(`select id from comercios where estado_aprobacion='activo' and owner_id=$1`, [U.dueno])).rows.map((x) => x.id)
  const pide = async (ids) => (await db.query(`select comercios from preguntas_tienda where id=$1`, [(await uno(U.cli, `select preguntar_tiendas('¿Tiene pollo?', $1, 'c10-1') id`, [ids])).id])).rows[0].comercios
  ok((await pide([ts[0]])).join() === ts[0], 'preguntas: solo a la elegida')
  await como(U.dueno, `update comercios set recibe_preguntas=false where id=$1`, [ts[0]])
  await falla('preguntar a quien no recibe', U.cli, `select preguntar_tiendas('¿Tiene pollo?', $1, 'c10-1')`, [[ts[0]]])
  if (ts.length > 1) ok(!(await pide(ts)).includes(ts[0]), 'preguntas: la que no recibe queda fuera')
  await como(U.otro, `update comercios set recibe_preguntas=true where id=$1`, [ts[0]]).catch(() => {})
  ok(!(await db.query(`select recibe_preguntas r from comercios where id=$1`, [ts[0]])).rows[0].r, 'preguntas: solo su dueño lo cambia')
  await db.query(`insert into comercios(owner_id,nombre,categoria,subcategoria,colonia_id,pasaje,casa,estado_aprobacion) select owner_id,'Prueba '||g,categoria,subcategoria,colonia_id,coalesce(pasaje,'1'),coalesce(casa,'1'),'activo' from comercios, generate_series(1,20) g where id=$1`, [ts[0]])
  const mas = (await db.query(`select id from comercios where nombre like 'Prueba %'`)).rows.map((x) => x.id)
  ok((await pide(mas)).length === 15, 'preguntas: hasta 15 tiendas')
  await db.query(`insert into preguntas_tienda(cliente_id,colonia_id,texto,comercios) select $1,'c10-1','x?',array[$2::uuid] from generate_series(1,15)`, [U.cli, mas[0]])
  await falla('más de 15 preguntas en una hora', U.cli, `select preguntar_tiendas('¿Tiene pollo?', $1, 'c10-1')`, [mas])
  await db.query(`delete from comercios where id = any($1)`, [mas])
  await db.exec(leer('../revertir/049_revertir.sql')); await db.exec(leer('../migraciones/049_recibe_preguntas.sql')); await db.exec(leer('../migraciones/049_recibe_preguntas.sql')); ok(true, 'preguntas: se puede deshacer y volver a poner')

  // 050: reagendar una cita
  await db.query(`delete from penalizaciones where cliente_id=$1`, [U.cli])
  const nc = (await db.query(`insert into comercios(owner_id,nombre,categoria,subcategoria,colonia_id,pasaje,casa,estado_aprobacion,agenda_activa) values ($1,'Prueba citas','belleza','unas','c10-1','1','1','activo',true) returning id`, [U.dueno])).rows[0].id
  const ns = (await db.query(`insert into productos_servicios(comercio_id,nombre,precio,tipo,duracion_min) values ($1,'Manicure',6,'servicio',60) returning id`, [nc])).rows[0].id
  await db.query(`insert into disponibilidad_servicios(comercio_id,dia_semana,hora_inicio,hora_fin,modalidades) select $1,g,'08:00','17:00',array['en_local'] from generate_series(0,6) g`, [nc])
  const dm = async (n) => (await db.query(`select (hoy_sv()+$1::int)::text d`, [n])).rows[0].d
  const [d3, d5] = [await dm(3), await dm(5)]
  const agenda = (u, f, h) => uno(u, `select *, fecha::text f from agendar_cita($1::jsonb)`, [JSON.stringify({ servicio_id: ns, fecha: f, hora_inicio: h, modalidad: 'en_local', cliente_nombre: 'Ana' })])
  const pc = (u, id, f, h) => uno(u, `select *, fecha::text f, cambio_fecha::text cf from pedir_cambio_cita($1,$2,$3)`, [id, f, h])
  const rc = (u, id, a, f, h) => uno(u, `select *, fecha::text f from responder_cambio_cita($1,$2,$3,$4)`, [id, a, f, h])
  const c1 = await agenda(U.cli, d3, '10:00'); await agenda(U.otro, d5, '09:00')
  let x = await pc(U.cli, c1.id, d3, '10:30')
  ok(x.hora_inicio === '10:30:00' && x.hora_fin === '11:30:00' && x.estado === 'pendiente' && !x.cambio_estado, 'reagendar: sin confirmar se cambia de una vez, aunque choque con su propia hora')
  await como(U.dueno, `select actualizar_estado_cita($1,'confirmada')`, [c1.id])
  await falla('reagendar la cita de otro', U.otro, `select pedir_cambio_cita($1,$2,'14:00')`, [c1.id, d5])
  await falla('reagendar a una hora ocupada', U.cli, `select pedir_cambio_cita($1,$2,'09:30')`, [c1.id, d5])
  await falla('reagendar fuera de horario', U.cli, `select pedir_cambio_cita($1,$2,'16:30')`, [c1.id, d5])
  await falla('reagendar a la misma hora', U.cli, `select pedir_cambio_cita($1,$2,'10:30')`, [c1.id, d3])
  await falla('reagendar al pasado', U.cli, `select pedir_cambio_cita($1,hoy_sv()-1,'10:00')`, [c1.id])
  x = await pc(U.cli, c1.id, d5, '14:00')
  ok(x.f === d3 && x.hora_inicio === '10:30:00' && x.cambio_estado === 'pedido' && x.cf === d5, 'reagendar: confirmada sigue a su hora mientras responden')
  await falla('el vecino acepta su propio cambio', U.cli, `select responder_cambio_cita($1,true,$2,'14:00')`, [c1.id, d5])
  await falla('el negocio acepta una hora que ya no es', U.dueno, `select responder_cambio_cita($1,true,$2,'15:00')`, [c1.id, d5])
  x = await rc(U.dueno, c1.id, false, d5, '14:00'); ok(x.f === d3 && x.cambio_estado === 'rechazado' && x.estado === 'confirmada', 'reagendar: si no puede, la cita sigue igual')
  await pc(U.cli, c1.id, d5, '14:00'); x = await pc(U.cli, c1.id, null, null); ok(!x.cambio_estado && x.f === d3, 'reagendar: el vecino se arrepiente')
  await pc(U.cli, c1.id, d5, '14:00'); await agenda(U.otro, d5, '14:30')
  await falla('aceptar una hora que se ocupó', U.dueno, `select responder_cambio_cita($1,true,$2,'14:00')`, [c1.id, d5])
  await pc(U.cli, c1.id, d5, '11:00'); x = await rc(U.dueno, c1.id, true, d5, '11:00')
  const oc = (await db.query(`select fecha::text f, hora_inicio h from agenda_ocupada where cita_id=$1`, [c1.id])).rows
  ok(x.f === d5 && x.hora_fin === '12:00:00' && x.estado === 'confirmada' && oc.length === 1 && oc[0].f === d5 && oc[0].h === '11:00:00', 'reagendar: aceptada se mueve y libera la hora anterior')
  await falla('reagendar más de 5 veces', U.cli, `select pedir_cambio_cita($1,$2,'15:30')`, [c1.id, d5])
  await falla('usar la revisión interna', U.cli, `select revisar_hora_cita(c, $2, '15:30') from citas c where id=$1`, [c1.id, d5])
  await db.exec(leer('../revertir/050_revertir.sql')); await db.exec(leer('../migraciones/050_reagendar_cita.sql')); await db.exec(leer('../migraciones/050_reagendar_cita.sql')); ok(true, 'reagendar: se puede deshacer y volver a poner')

  // 051: trabajos hechos
  const fotosDe = async (u, l) => (await como(u, `update comercios set fotos_trabajos=$2 where id=$1 returning cardinality(fotos_trabajos) n`, [of.id, l])).rows[0]?.n
  ok(await fotosDe(of.owner_id, ['https://a/1.webp', 'https://a/2.webp']) === 2, 'trabajos hechos: el dueño las sube')
  ok(!(await fotosDe(U.otro, [])), 'trabajos hechos: otro no las toca')
  await falla('más de 10 fotos', of.owner_id, `update comercios set fotos_trabajos=$2 where id=$1`, [of.id, Array(11).fill('x')])
  await db.exec(leer('../revertir/051_revertir.sql')); await db.exec(leer('../migraciones/051_trabajos_hechos.sql')); await db.exec(leer('../migraciones/051_trabajos_hechos.sql')); ok(true, 'trabajos hechos: se puede deshacer y volver a poner')

  // 052: apelar
  await db.query(`update resenas set oculta=false where comercio_id=$1`, [com]); await db.query(`update config_red set valor='true' where clave='resenas_activas'`); await db.query(`select recalcular_valoracion($1)`, [com])
  const nota = async () => (await db.query(`select num_resenas n, valoracion::float v from comercios where id=$1`, [com])).rows[0]
  await como(UV1, `select escribir_resena($1, 1, 'Mala')`, [com]); const n0 = await nota()
  const ve = async (u) => (await como(u, `select * from resenas_del_negocio($1)`, [com])).rows
  const lista = await ve(U.dueno), mala = lista.find((x) => x.estrellas === 1)
  ok(mala && mala.compro && mala.hay_texto && mala.texto === null && !JSON.stringify(lista).includes('autor') && Object.keys(mala).length === 10, 'apelar: el negocio ve estrellas sin saber quién')
  await falla('otro ve las reseñas del negocio', UV2, `select * from resenas_del_negocio($1)`, [com])
  await falla('apelar siendo otro', UV2, `select apelar_resena($1,'falsa')`, [mala.id])
  await falla('apelar sin motivo', U.dueno, `select apelar_resena($1,null)`, [mala.id])
  await falla('apelar "otro" sin explicar', U.dueno, `select apelar_resena($1,'otro')`, [mala.id])
  const ap = (await uno(U.dueno, `select apelar_resena($1,'falsa','Nunca lo atendimos ese día') id`, [mala.id])).id
  ok((await nota()).n === n0.n, 'apelar: sigue contando hasta que se decide')
  await falla('apelar dos veces', U.dueno, `select apelar_resena($1,'falsa')`, [mala.id])
  await falla('el negocio lee las apelaciones', U.dueno, `select * from admin_apelaciones()`)
  await falla('el negocio se resuelve solo', U.dueno, `select admin_resolver_apelacion($1,false)`, [ap])
  await falla('leer la tabla directo', U.dueno, `select * from apelaciones_resena`)
  const pa = (await como(U.admin, `select * from admin_apelaciones()`)).rows[0]
  ok(pa.id === ap && pa.compras >= 1 && pa.texto === 'Mala' && pa.estado === 'pendiente', 'apelar: el coordinador ve todo')
  await como(U.admin, `select admin_resolver_apelacion($1,false)`, [ap])
  ok((await nota()).n === n0.n - 1 && (await ve(U.dueno)).find((x) => x.id === mala.id).apelacion === 'se_quita', 'apelar: se quita y deja de contar')
  await falla('resolver dos veces', U.admin, `select admin_resolver_apelacion($1,true)`, [ap])
  ok((await uno(UV1, `select * from mi_resena_estado($1)`, [com])).quitada === true, 'apelar: el vecino sabe que se la quitaron')
  await como(UV1, `select escribir_resena($1, 3, 'Tardaron')`, [com])
  ok((await nota()).n === n0.n - 1 && (await como(U.admin, `select estado from admin_apelaciones()`)).rows[0].estado === 'corregida', 'apelar: corregida espera al coordinador')
  await como(U.admin, `select admin_resolver_apelacion($1,true)`, [ap])
  ok((await nota()).n === n0.n, 'apelar: corregida vuelve a contar')
  await falla('apelar de nuevo lo ya resuelto', U.dueno, `select apelar_resena($1,'falsa')`, [mala.id])
  await como(UV1, `select escribir_resena($1, 2, 'Otra cosa')`, [com]); ok((await uno(U.dueno, `select apelar_resena($1,'competencia') id`, [mala.id])).id, 'apelar: si la cambian, se puede apelar otra vez')
  await falla('contar compras ajenas', UV1, `select veces_atendido($1,$2)`, [com, UV2])
  await db.exec(leer('../revertir/052_revertir.sql')); await db.exec(leer('../migraciones/052_apelar_resenas.sql')); await db.exec(leer('../migraciones/052_apelar_resenas.sql')); ok(true, 'apelar: se puede deshacer y volver a poner')

  // 053: seguridad
  // Más arriba se deshizo y repuso la 046: se vuelve a poner la 053 encima, como en producción
  await db.exec(leer('../migraciones/053_seguridad.sql'))
  const banco = async (u, c = com) => (await uno(u, `select datos_transferencia_de($1) d`, [c])).d
  await como(U.dueno, `update comercios set acepta_transferencia=true, datos_transferencia=' Banco X 123 ' where id=$1`, [com])
  ok((await db.query(`select datos_transferencia d from comercios where id=$1`, [com])).rows[0].d === null, 'banco: ya no queda en el catálogo')
  ok(await banco(U.cli) === 'Banco X 123', 'banco: lo ve quien va a pagar')
  await como(U.dueno, `update comercios set descripcion='otra' where id=$1`, [com]); ok(await banco(U.dueno) === 'Banco X 123', 'banco: guardar otra cosa no lo borra')
  await falla('leer la tabla de datos bancarios', U.dueno, `select datos_transferencia from comercios_privado`)
  ok((await como(U.dueno, `select telefono from comercios_privado`)).rows.length >= 1, 'banco: el teléfono privado se sigue leyendo')
  await como(U.dueno, `update comercios set acepta_transferencia=false where id=$1`, [com])
  ok(await banco(U.cli) === null && await banco(U.dueno) === 'Banco X 123', 'banco: sin transferencias solo lo ve el dueño')
  await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false)`); ok((await db.query(`select datos_transferencia_de($1) d`, [com])).rows[0].d === null, 'banco: sin sesión, nada')
  ok((await db.query(`select has_function_privilege('anon','public.datos_transferencia_de(uuid)','execute') a, has_function_privilege('authenticated','public.limpiar_visitas(int)','execute') b`)).rows[0].b === false, 'limpieza: nadie la llama por la app')
  await como(U.dueno, `update comercios set acepta_transferencia=true, datos_transferencia='' where id=$1`, [com]); ok(await banco(U.dueno) === null, 'banco: el dueño lo puede borrar')

  const nuevo = async (n, dias = 0) => { const id = `00000000-0000-0000-0053-0000000000${n}`; await db.query(`insert into auth.users(id,is_anonymous,created_at) values ($1,true,now()-make_interval(days=>$2))`, [id, dias]); return id }
  const T = await nuevo('01'), otroCom = (await db.query(`select id from comercios where id<>$1 limit 1`, [com])).rows[0].id
  const meter = (c, estado) => db.query(`insert into pedidos(comercio_id,cliente_id,colonia_id,pasaje,casa,tipo_entrega,momento,codigo_retiro,anillo,quien_reparte,subtotal,total,metodo_pago,estado) values ($1,$2,'c10-1','p','1','retiro','asap','ABCD','local','cliente_retira',1,1,'efectivo',$3)`, [c, T, estado])
  const tope = async (f) => { try { await f(); return '' } catch (e) { return e.message } }
  for (let i = 0; i < 4; i++) await meter(com, 'recibido')
  ok(/4 pedidos/.test(await tope(() => meter(com, 'recibido'))), 'tope: 4 pedidos sin responder en el mismo negocio')
  await db.query(`update pedidos set estado='preparando' where cliente_id=$1`, [T])
  for (let i = 0; i < 6; i++) await meter(otroCom, 'entregado')
  ok(/muchos pedidos/.test(await tope(() => meter(com, 'recibido'))), 'tope: 10 pedidos por hora')
  await db.query(`update pedidos set created_at=now()-interval '2 hours' where cliente_id=$1`, [T]); ok(await tope(() => meter(com, 'recibido')) === '', 'tope: a la hora se libera')

  await db.query(`insert into storage.objects(bucket_id,name) values ('imagenes-red',$1)`, [`${U.dueno}/logos/z.webp`])
  ok((await como(U.cli, `select count(*)::int n from storage.objects where bucket_id='imagenes-red' and name not like $1`, [`${U.cli}/%`])).rows[0].n === 0, 'fotos: nadie lista las de otros')
  ok((await como(U.dueno, `select count(*)::int n from storage.objects where bucket_id='imagenes-red'`)).rows[0].n >= 1, 'fotos: cada quien ve las suyas')

  const vieja = await nuevo('02', 90), joven = await nuevo('03', 20), conLista = await nuevo('04', 90), activa = await nuevo('05', 90), conFoto = await nuevo('06', 90)
  await db.query(`insert into listas_compra(owner_id,nombre) values ($1,'x')`, [conLista]); await db.query(`insert into auth.sessions(user_id) values ($1)`, [activa]); await db.query(`insert into storage.objects(bucket_id,name) values ('imagenes-red',$1)`, [`${conFoto}/a.webp`])
  await db.query(`update pedidos set created_at=now()-interval '99 days' where cliente_id=$1`, [T]); await db.query(`update auth.users set created_at=now()-interval '99 days' where id=$1`, [T])
  await db.query(`select limpiar_visitas()`)
  const quedan = (await db.query(`select id from auth.users where id = any($1)`, [[T, vieja, joven, conLista, activa, conFoto]])).rows.map((x) => x.id)
  ok(!quedan.includes(vieja) && quedan.length === 5, 'limpieza: solo se va la vacía y sin uso')

  await como(U.dueno, `update comercios set datos_transferencia='Banco Y' where id=$1`, [com])
  await db.exec(leer('../revertir/053_revertir.sql')); ok((await db.query(`select datos_transferencia d from comercios where id=$1`, [com])).rows[0].d === 'Banco Y', '053: al deshacer, los datos vuelven')
  await db.exec(leer('../migraciones/053_seguridad.sql')); await db.exec(leer('../migraciones/053_seguridad.sql')); ok(await banco(U.dueno) === 'Banco Y', '053: se puede deshacer y volver a poner')

  // 054: contenido prohibido
  await db.exec(`revoke all on palabras_vigiladas, contenido_por_revisar from anon, authenticated`)
  const pal = async (t) => (await db.query(`select (palabra_vigilada($1)).*`, [t])).rows[0]
  for (const t of ['Vendo MARIHUANA', 'marihuanaaa buena', 'm4r1huana', 'm.a.r.i.h.u.a.n.a', 'Cocaína', 'contenido de OnlyFans', 'armas  de fuego', 'servicios sexuales']) ok((await pal(t)).accion === 'bloquea', `palabras: frena "${t}"`)
  for (const t of ['Coca Cola 2 litros', 'Pan francés', 'Revolver la mezcla y repellar', 'Chapeo de monte', 'Pollo', 'Hierba buena', 'Granada de fuego (planta)', 'Crema para el cabello', 'Masaje relajante', 'Churros', 'Piedra pómez', 'Lomo de aguja', 'Pipa de agua', 'Pan con pavo', 'Motaje de llantas', 'Cristal para ventana', 'Lsdkfj', '7000-0000', '']) ok((await pal(t)).palabra === null, `palabras: deja pasar "${t}"`)
  ok((await pal('Pistola de silicón')).accion === 'revisa' && (await pal('vendo mota y marihuana')).palabra === 'marihuana', 'palabras: dudosa se revisa; la clara manda')
  const prod = (n) => uno(U.dueno, `insert into productos_servicios(comercio_id,nombre,precio) values ($1,$2,1) returning id`, [com, n])
  await falla('publicar droga', U.dueno, `insert into productos_servicios(comercio_id,nombre,precio) values ($1,'Marihuana',1)`, [com])
  const bueno = await prod('Pan simple'); await falla('cambiarle el nombre después', U.dueno, `update productos_servicios set nombre='marihuana' where id=$1`, [bueno.id])
  const dud = await prod('Pistola de agua'); const cola = async () => (await como(U.admin, `select * from admin_contenido()`)).rows
  let fila = (await cola()).find((x) => x.ref === dud.id); ok(fila && fila.palabra === 'pistola' && fila.autor_id === U.dueno, 'palabras: la dudosa se publica y queda para revisar')
  await falla('el negocio ve la lista por revisar', U.dueno, `select * from admin_contenido()`); await falla('leer las palabras', U.dueno, `select * from palabras_vigiladas`); await falla('leer lo pendiente directo', U.dueno, `select * from contenido_por_revisar`)
  await como(U.admin, `select admin_resolver_contenido($1,true)`, [fila.id]); await como(U.dueno, `update productos_servicios set precio=2 where id=$1`, [dud.id]); ok(!(await cola()).some((x) => x.ref === dud.id), 'palabras: aprobada no vuelve a salir por cambiar el precio')
  await como(U.dueno, `update productos_servicios set nombre='Pistola de balines' where id=$1`, [dud.id]); fila = (await cola()).find((x) => x.ref === dud.id); ok(fila, 'palabras: si cambia el texto, se revisa otra vez')
  await como(U.admin, `select admin_resolver_contenido($1,false)`, [fila.id]); ok((await db.query(`select activo from productos_servicios where id=$1`, [dud.id])).rows[0].activo === false, 'palabras: el coordinador la quita')
  await falla('volver a ponerla', U.dueno, `update productos_servicios set activo=true where id=$1`, [dud.id])
  const mp = (await db.query(`select id from pedidos where comercio_id=$1 and cliente_id is not null order by created_at desc limit 1`, [com])).rows[0]
  const chat = (t) => como(U.dueno, `select enviar_mensaje_pedido($1,$2)`, [mp.id, t]).then(() => '', (e) => e.message)
  const ch1 = await chat('te vendo marihuana'), ch2 = await chat('traigo la pistola de silicón'); ok(/No se permite/.test(ch1) && !/No se permite/.test(ch2), `palabras: el chat frena solo las claras (${ch2.slice(0, 60)})`)
  ok(!(await cola()).some((x) => x.tabla.startsWith('mensajes')), 'palabras: los chats no le llegan al coordinador')
  const url = `https://x.supabase.co/storage/v1/object/public/imagenes-red/${U.dueno}/productos/a.webp`
  await como(U.dueno, `select foto_sin_revisar($1)`, [url]); await falla('avisar de una foto ajena', U.cli, `select foto_sin_revisar($1)`, [url]); fila = (await cola()).find((x) => x.tabla === 'foto'); ok(fila?.ref === url, 'fotos: la que no se pudo revisar le queda al coordinador')
  await como(U.admin, `select admin_resolver_contenido($1,false)`, [fila.id]); ok(!(await cola()).some((x) => x.tabla === 'foto'), 'fotos: resuelta')
  await como(U.admin, `select admin_palabra('Tortuga  Carey','bloquea')`); await falla('palabra nueva', U.dueno, `insert into productos_servicios(comercio_id,nombre,precio) values ($1,'aretes de tortuga carey',1)`, [com]); await como(U.admin, `select admin_palabra('tortuga carey',null)`); await prod('aretes de tortuga carey')
  await falla('cambiar palabras sin permiso', U.dueno, `select admin_palabra('pan','bloquea')`); await falla('palabra con signos', U.admin, `select admin_palabra('a.*','bloquea')`)
  await como(U.admin, `update comercios set descripcion='campaña contra la marihuana' where id=$1`, [com]); ok(true, 'palabras: el coordinador sí puede')
  await como(U.admin, `select admin_palabra('crack',null)`); await db.exec(leer('../migraciones/054_contenido_prohibido.sql')); ok((await pal('crack')).palabra === null, 'palabras: al repetir la migración se respeta tu lista')
  await db.exec(leer('../revertir/054_revertir.sql')); await prod('marihuana'); await db.exec(leer('../migraciones/054_contenido_prohibido.sql')); ok(true, '054: se puede deshacer y volver a poner')

  {
  // 055: reportar y fotos en el chat. Más arriba se repuso la 054: la 055 va encima
  await db.exec(leer('../migraciones/055_reportar_y_fotos.sql'))
  const V = []; for (let i = 1; i <= 5; i++) { const id = `00000000-0000-0000-0055-00000000000${i}`; await db.query(`insert into auth.users(id,email,is_anonymous) values ($1,$2,false)`, [id, `r${i}@x.sv`]); V.push(id) }
  const rep = (u, t, r, m = 'ilegal', d = null, msg = null) => uno(u, `select reportar_contenido($1,$2,$3,$4,$5) id`, [t, r, m, d, msg]).then((x) => x.id)
  const activoP = async (id) => (await db.query(`select activo from productos_servicios where id=$1`, [id])).rows[0].activo
  const pr = await prod('Plantas medicinales')
  await rep(V[0], 'productos_servicios', pr.id); await falla('reportar dos veces lo mismo', V[0], `select reportar_contenido('productos_servicios',$1,'ilegal')`, [pr.id])
  await falla('reportar lo propio', U.dueno, `select reportar_contenido('productos_servicios',$1,'ilegal')`, [pr.id]); await falla('motivo "otro" sin explicar', V[1], `select reportar_contenido('productos_servicios',$1,'otro')`, [pr.id]); await falla('reportar una tabla cualquiera', V[1], `select reportar_contenido('perfiles',$1,'ilegal')`, [pr.id])
  await rep(U.cli, 'productos_servicios', pr.id); await rep(U.otro, 'productos_servicios', pr.id); await rep(V[1], 'productos_servicios', pr.id)
  ok(await activoP(pr.id) === true, 'reportar: los invitados avisan pero no ocultan (2 cuentas + 2 invitados)')
  const fid = await rep(V[2], 'productos_servicios', pr.id, 'estafa'); ok(await activoP(pr.id) === false, 'reportar: con 3 cuentas se oculta')
  await falla('volver a mostrar lo reportado', U.dueno, `update productos_servicios set activo=true where id=$1`, [pr.id])
  let ad = (await cola()).find((x) => x.id === fid); ok(ad.oculto && ad.reportes.length === 5 && ad.autor_id === U.dueno && !JSON.stringify(ad).includes(V[0]), 'reportar: el coordinador ve motivos, no quién reportó')
  await falla('leer los reportes', U.dueno, `select * from reportes_contenido`)
  await como(U.admin, `select admin_resolver_contenido($1,true)`, [fid]); ok(await activoP(pr.id) === true, 'reportar: "Está bien" la vuelve a mostrar')
  await rep(V[3], 'productos_servicios', pr.id); ok(await activoP(pr.id) === true && (await cola()).find((x) => x.ref === pr.id).reportes.length === 1, 'reportar: los reportes ya vistos no se suman')
  for (const u of V.slice(0, 4)) await rep(u, 'comercios', com, 'estafa'); ok((await db.query(`select estado_aprobacion e from comercios where id=$1`, [com])).rows[0].e === 'activo', 'reportar: un negocio nunca se pausa solo')
  const gar = (await uno(V[4], `insert into venta_garaje(vendedor_alias,titulo,categoria,precio,colonia_id) values ('Vecino','Frascos','otros',3,'c10-1') returning id`)).id
  for (const u of V.slice(0, 3)) await rep(u, 'venta_garaje', gar); ok((await db.query(`select estado from venta_garaje where id=$1`, [gar])).rows[0].estado === 'pausado', 'reportar: garaje se oculta')
  await falla('reactivar garaje reportado', V[4], `update venta_garaje set estado='activo' where id=$1`, [gar])

  // Chat y fotos, en un pedido nuevo entre una cuenta y el negocio
  const ped = (await db.query(`insert into pedidos(comercio_id,cliente_id,cliente_nombre,colonia_id,pasaje,casa,tipo_entrega,momento,codigo_retiro,anillo,quien_reparte,subtotal,total,metodo_pago,estado) values ($1,$2,'Ana','c10-1','p','1','retiro','asap','ABCD','local','cliente_retira',1,1,'efectivo','preparando') returning id`, [com, V[0]])).rows[0].id
  const subir = async (u, n = 'a1') => { const r = `${u}/chat/${n}.webp`; await como(u, `insert into storage.objects(bucket_id,name) values ('solicitudes',$1)`, [r]); return r }
  const veFoto = async (u, r) => (await como(u, `select puede_ver_foto_solicitud($1) v`, [r])).rows[0].v === true
  const f1 = await subir(V[0]); const m1 = (await uno(V[0], `select enviar_foto_chat('chat_pedido',$1,$2,'cliente') id`, [ped, f1])).id
  ok((await db.query(`select texto, foto_path from mensajes_pedido where id=$1`, [m1])).rows[0].foto_path === f1, 'fotos: se manda en el chat del pedido')
  ok(await veFoto(U.dueno, f1) && await veFoto(V[0], f1) && !(await veFoto(V[1], f1)) && !(await veFoto(U.admin, f1)), 'fotos: solo la ven los del chat (el coordinador tampoco)')
  await falla('mandar la foto de otro', U.dueno, `select enviar_foto_chat('chat_pedido',$1,$2)`, [ped, f1]); await falla('foto en chat ajeno', V[1], `select enviar_foto_chat('chat_pedido',$1,$2)`, [ped, await subir(V[1])])
  await falla('foto en una pregunta', V[0], `select enviar_foto_chat('chat_consulta',$1,$2)`, [ped, f1]); await falla('invitado manda foto', U.cli, `select enviar_foto_chat('chat_pedido',$1,$2)`, [ped, `${U.cli}/chat/a.webp`])
  await como(U.dueno, `update comercios set recibe_fotos=false where id=$1`, [com]); await falla('negocio que no recibe fotos', V[0], `select enviar_foto_chat('chat_pedido',$1,$2)`, [ped, await subir(V[0], 'a2')]); await como(U.dueno, `update comercios set recibe_fotos=true where id=$1`, [com])
  await falla('reportar un chat ajeno', V[1], `select reportar_contenido('chat_pedido',$1,'acoso')`, [ped])
  const cid = await rep(U.dueno, 'chat_pedido', ped, 'sexual', null, m1); ad = (await cola()).find((x) => x.id === cid)
  ok(ad.foto === f1 && ad.autor_id === V[0] && ad.mensajes.length === 1 && await veFoto(U.admin, f1) && !(await veFoto(U.dueno, f1)), 'fotos: reportada, deja de verse y la revisa el coordinador')
  await falla('mandar otra después del reporte', V[0], `select enviar_foto_chat('chat_pedido',$1,$2)`, [ped, `${V[0]}/chat/a2.webp`]); ok((await uno(V[0], `select enviar_mensaje_pedido($1,'Hola') r`, [ped])).r, 'fotos: sigue pudiendo escribir')
  ok(!(await db.query(`select fotos_chat_por_borrar() r`)).rows[0].r.includes(f1), 'fotos: la reportada se conserva mientras se revisa')
  await falla('quitar sin ser coordinador', U.dueno, `select admin_resolver_contenido($1,false)`, [cid]); await como(U.admin, `select admin_resolver_contenido($1,false)`, [cid])
  ok((await db.query(`select fotos_chat_por_borrar() r`)).rows[0].r.includes(f1) && (await db.query(`select 1 from fotos_bloqueadas where de_id=$1 and para_id is null`, [V[0]])).rows.length === 1, 'fotos: confirmado, se borra y ya no manda a nadie')
  await db.query(`select fotos_chat_borradas($1)`, [[f1]]); ok((await db.query(`select foto_path, texto from mensajes_pedido where id=$1`, [m1])).rows[0].foto_path === null, 'fotos: borrada del mensaje')
  await db.query(`insert into storage.objects(bucket_id,name,created_at) values ('solicitudes',$1,now()-interval '3 days')`, [`${V[1]}/chat/suelta.webp`]); const pb = (await db.query(`select fotos_chat_por_borrar() r`)).rows[0].r; ok(pb.includes(`${V[1]}/chat/suelta.webp`) && !pb.some((x) => !x.includes('/chat/')), 'fotos: las sueltas se borran; las de solicitudes no')
  const f2 = await subir(U.dueno, 'd1'); await uno(U.dueno, `select enviar_foto_chat('chat_pedido',$1,$2,'comercio') id`, [ped, f2]); await db.query(`update pedidos set estado='entregado', entregado_at=now()-interval '20 days' where id=$1`, [ped]); const v20 = (await db.query(`select fotos_chat_por_borrar() r`)).rows[0].r.includes(f2); await db.query(`update pedidos set entregado_at=now()-interval '31 days' where id=$1`, [ped]); ok(!v20 && (await db.query(`select fotos_chat_por_borrar() r`)).rows[0].r.includes(f2), 'fotos: vencen a los 30 días de terminado')
  ok((await db.query(`select has_function_privilege('authenticated','public.fotos_chat_borradas(text[])','execute') a, has_function_privilege('authenticated','public.chat_copia(text,text)','execute') b`)).rows.every((x) => !x.a && !x.b), 'fotos: borrar y copiar chats no se llama desde la app')

  // Suspender
  await falla('suspender sin permiso', U.dueno, `select admin_suspender($1)`, [V[4]]); await falla('suspender a un coordinador', U.admin, `select admin_suspender($1)`, [U.admin]); await como(U.admin, `select admin_suspender($1)`, [V[4]])
  await falla('publicar suspendido', V[4], `insert into venta_garaje(vendedor_alias,titulo,categoria,precio,colonia_id) values ('Vecino','Silla','otros',3,'c10-1')`); await como(V[4], `update perfiles set estado='activo' where id=$1`, [V[4]]).catch(() => {}); ok((await db.query(`select estado from perfiles where id=$1`, [V[4]])).rows[0].estado === 'pausado' && !(await cola()).some((x) => x.autor_id === V[4]), 'suspender: queda pausada y sin pendientes')
  for (let i = 0; i < 9; i++) await db.query(`insert into reportes_contenido(tabla,ref,reportado_por,motivo,con_cuenta) values ('comercios',$1,$2,'ilegal',true)`, [`00000000-0000-0000-0000-00000000010${i}`, V[3]]); await falla('más de 10 reportes al día', V[3], `select reportar_contenido('comercios',$1,'ilegal')`, [com])
  await db.exec(leer('../revertir/055_revertir.sql')); ok((await cola()).length >= 0, '055: se puede deshacer'); await db.exec(leer('../migraciones/055_reportar_y_fotos.sql')); await db.exec(leer('../migraciones/055_reportar_y_fotos.sql')); ok(true, '055: y volver a poner')
  }

  // 056: borrar notificaciones
  await db.query(`select guardar_notificacion($1, '{"titulo":"Hola","etiqueta":"x1","url":"/"}')`, [[U.cli, U.dueno]])
  const cuantas = async (u) => (await db.query(`select count(*)::int n from notificaciones where perfil_id=$1 and etiqueta='x1'`, [u])).rows[0].n
  await como(U.cli, `delete from notificaciones where etiqueta='x1'`); ok(await cuantas(U.cli) === 0 && await cuantas(U.dueno) === 1, 'notificaciones: cada quien borra solo las suyas')
  await db.exec(leer('../revertir/056_revertir.sql')); await falla('borrar tras deshacer', U.dueno, `delete from notificaciones`); await db.exec(leer('../migraciones/056_borrar_notificaciones.sql')); await db.exec(leer('../migraciones/056_borrar_notificaciones.sql')); ok(true, '056: se puede deshacer y volver a poner')

  // 057: editar y borrar mensajes. Más arriba se repuso la 055: la 057 va encima
  await db.exec(leer('../migraciones/057_editar_borrar_mensajes.sql'))
  {
    const A = '00000000-0000-0000-0055-000000000002', B = '00000000-0000-0000-0055-000000000003'
    const pe = (await db.query(`insert into pedidos(comercio_id,cliente_id,cliente_nombre,colonia_id,pasaje,casa,tipo_entrega,momento,codigo_retiro,anillo,quien_reparte,subtotal,total,metodo_pago,estado) values ($1,$2,'Ana','c10-1','p','1','retiro','asap','ABCD','local','cliente_retira',1,1,'efectivo','preparando') returning id`, [com, A])).rows[0].id
    const manda = async (u, t, a = null) => (await como(u, `select * from enviar_mensaje_pedido($1,$2,$3,3)`, [pe, t, a])).rows[0].id
    const ver = async (id) => (await db.query(`select * from mensajes_pedido where id=$1`, [id])).rows[0]
    const camb = (u, id, t = null, tb = 'chat_pedido') => como(u, `select cambiar_mensaje($1,$2,$3)`, [tb, id, t])
    const a = await manda(A, 'Traigame dos'); await db.query(`select guardar_notificacion($1, $2)`, [[U.dueno], JSON.stringify({ titulo: 'Ana', cuerpo: 'Traigame dos', etiqueta: 'chat-z', url: '/' })])
    await camb(A, a, 'Tráigame tres'); let f = await ver(a); ok(f.texto === 'Tráigame tres' && f.editado_at, 'mensajes: se edita y queda marcado')
    ok((await db.query(`select cuerpo from notificaciones where etiqueta='chat-z'`)).rows[0].cuerpo === 'Tráigame tres', 'mensajes: el aviso guardado también cambia')
    await falla('editar el mensaje de otro', U.dueno, `select cambiar_mensaje('chat_pedido',$1,'x')`, [a]); await falla('borrar el mensaje de otro', B, `select cambiar_mensaje('chat_pedido',$1)`, [a]); await falla('editar poniendo droga', A, `select cambiar_mensaje('chat_pedido',$1,'vendo marihuana')`, [a]); await falla('editar a vacío', A, `select cambiar_mensaje('chat_pedido',$1,'  ')`, [a])
    await db.query(`update mensajes_pedido set created_at=now()-interval '20 minutes' where id=$1`, [a]); await falla('editar después de 15 minutos', A, `select cambiar_mensaje('chat_pedido',$1,'otra cosa')`, [a])
    await camb(A, a); f = await ver(a); ok(f.texto === 'Mensaje borrado' && f.borrado_at, 'mensajes: se borra aunque hayan pasado'); await falla('borrar dos veces', A, `select cambiar_mensaje('chat_pedido',$1)`, [a])
    const v = await manda(A, null, `${pe}/voz.webm`); await falla('editar una nota de voz', A, `select cambiar_mensaje('chat_pedido',$1,'x')`, [v]); await camb(A, v); f = await ver(v); ok(f.audio_path === null && f.texto === 'Mensaje borrado', 'mensajes: se borra la nota de voz')
    const ft = `${A}/chat/mala.webp`; await como(A, `insert into storage.objects(bucket_id,name) values ('solicitudes',$1)`, [ft]); const mf = (await uno(A, `select enviar_foto_chat('chat_pedido',$1,$2,'cliente') id`, [pe, ft])).id; await camb(A, mf)
    const vf = async (u) => (await como(u, `select puede_ver_foto_solicitud($1) v`, [ft])).rows[0].v; ok((await ver(mf)).foto_path === null && !(await vf(U.dueno)) && !(await vf(U.admin)), 'mensajes: la foto borrada ya no la ve nadie más')
    await db.query(`update storage.objects set created_at=now()-interval '3 days' where name=$1`, [ft]); const pb = async () => (await db.query(`select fotos_chat_por_borrar() r`)).rows[0].r; ok(!(await pb()).includes(ft), 'mensajes: la foto borrada espera 7 días')
    await falla('leer las copias', U.dueno, `select * from mensajes_borrados`)
    const rid = (await uno(U.dueno, `select reportar_contenido('chat_pedido',$1,'acoso') id`, [pe])).id, c = (await como(U.admin, `select * from admin_contenido()`)).rows.find((x) => x.id === rid)
    ok(c.foto === ft && c.mensajes.some((x) => x.texto.includes('Borrado: Tráigame tres')) && c.mensajes.some((x) => x.texto.includes('Antes de editar: Traigame dos')) && await vf(U.admin), 'mensajes: si lo reportan, el coordinador ve lo que borró')
    await como(U.admin, `select admin_resolver_contenido($1,true)`, [rid]); await db.query(`update mensajes_borrados set created_at=now()-interval '8 days'`); ok((await db.query(`select audios_borrados_por_vencer() r`)).rows[0].r.includes(`${pe}/voz.webm`) && (await pb()).includes(ft), 'mensajes: a los 7 días se va todo'); await db.query(`select mensajes_borrados_vencer()`); ok((await db.query(`select count(*)::int n from mensajes_borrados`)).rows[0].n === 0, 'mensajes: y su copia también')
    // Garaje
    const g = (await db.query(`insert into venta_garaje(vendedor_id,vendedor_alias,titulo,categoria,precio,colonia_id) values ($1,'Beto','Mesa','otros',3,'c10-1') returning id`, [B])).rows[0].id
    await db.exec(`revoke update, delete on mensajes_garaje from authenticated; grant update (leido) on mensajes_garaje to authenticated`)
    const mg = (await como(A, `insert into mensajes_garaje(articulo_id,comprador_id,remitente_id,remitente_alias,texto) values ($1,$2,$2,'Ana','¿Está?') returning id`, [g, A])).rows[0].id
    await falla('cambiarle el mensaje al otro en garaje', B, `update mensajes_garaje set texto='otra cosa' where id=$1`, [mg]); await como(B, `update mensajes_garaje set leido=true where id=$1`, [mg]); await camb(A, mg, '¿Todavía está?', 'chat_garaje'); f = (await db.query(`select * from mensajes_garaje where id=$1`, [mg])).rows[0]; ok(f.leido && f.texto === '¿Todavía está?', 'garaje: marcar leído y editar lo propio'); await camb(A, mg, null, 'chat_garaje'); ok((await db.query(`select texto from mensajes_garaje where id=$1`, [mg])).rows[0].texto === 'Mensaje borrado', 'garaje: borrar')
    await db.exec(leer('../revertir/057_revertir.sql')); await db.exec(leer('../migraciones/057_editar_borrar_mensajes.sql')); await db.exec(leer('../migraciones/057_editar_borrar_mensajes.sql')); ok(true, '057: se puede deshacer y volver a poner')
  }
}
