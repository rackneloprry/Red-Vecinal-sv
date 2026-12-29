/**
 * Reglas de negocio que el cliente usa para MOSTRAR estimaciones.
 * La verdad final siempre la calcula el servidor (RPC crear_pedido_con_stock),
 * con exactamente las mismas fórmulas.
 */

// Solo dos tarifas: misma zona $0.35 (la 1ª y 2ª Etapa de la 10 de Octubre son una
// sola zona, unidas por el túnel) y otro vecindario $0.75.
export const TARIFAS = { local: 0.35, inter: 0.75 }
export const MIN_REPARTO = { local: 8, inter: 15 }
export const AJUSTE_FILA = { normal: 0, fila: 10, lleno: 20 }

/** Subcategoría principal de un negocio (de la taxonomía en Supabase). */
export const subDe = (taxonomia, comercio) => taxonomia?.subPorSlug?.[comercio?.subcategoria] ?? null
/** Lo que se muestra como rubro: lo que escribió el dueño (si eligió "otro") o la subcategoría. */
export const nombreRubro = (taxonomia, comercio) => comercio?.rubro_texto || subDe(taxonomia, comercio)?.nombre || ''
/** Flujo del negocio: carrito_productos | agenda_citas | cotizacion_servicio | encargo */
export const flujoDe = (taxonomia, comercio) => subDe(taxonomia, comercio)?.flujo ?? (comercio?.categoria === 'servicios' ? 'agenda_citas' : 'carrito_productos')
/** Slugs de todas las subcategorías de un negocio (principal + extras). */
export function subsDe(taxonomia, comercio) {
  const extras = (comercio?.comercio_subcategorias ?? []).map((x) => taxonomia?.subPorId?.[x.subcategoria_id]?.slug).filter(Boolean)
  return [...new Set([comercio?.subcategoria, ...extras].filter(Boolean))]
}

/** Metros entre los puntos de dos colonias (null si alguna no tiene punto). */
export function metrosColonias(a, b) {
  if (a?.lat == null || b?.lat == null) return null
  const dLat = Number(b.lat) - Number(a.lat)
  const dLng = (Number(b.lng) - Number(a.lng)) * Math.cos(((Number(a.lat) + Number(b.lat)) / 2) * Math.PI / 180)
  return Math.round(111320 * Math.sqrt(dLat * dLat + dLng * dLng))
}

/**
 * Igual que anillo_entre() en Supabase: local = misma colonia, misma zona de tarifa o
 * (fuera de las 4 colonias originales de la Red) a menos de 1.5 km; inter = más lejos.
 */
export function anilloEntre(colonias, coloniaCliente, coloniaComercio) {
  if (!coloniaCliente || !coloniaComercio) return null
  if (coloniaCliente === coloniaComercio) return 'local'
  const buscar = (id) => (Array.isArray(colonias) ? colonias.find((c) => c.id === id) : colonias?.[id])
  const a = buscar(coloniaCliente)
  const b = buscar(coloniaComercio)
  if (a && b && (a.zona_tarifa ?? a.id) === (b.zona_tarifa ?? b.id)) return 'local'
  if (a?.fuente === 'red' && b?.fuente === 'red') return 'inter'
  const m = metrosColonias(a, b)
  return m != null && m <= 1500 ? 'local' : 'inter'
}

/** Más allá de esto el negocio no hace envíos (se puede pasar a traer). Igual que en Supabase. */
export const MAX_METROS_ENVIO = 5000
/** Hasta dónde se muestran negocios de otras colonias como "cercanos". */
export const MAX_METROS_CERCA = 4000

/** ¿Ese negocio se muestra a quien está en `mia`? Su zona, los vecindarios de al lado y los que quedan a menos de 4 km. */
export function estaCerca(colonias, mia, delNegocio) {
  const a = anilloEntre(colonias, mia, delNegocio)
  if (a !== 'inter') return a === 'local'
  const m = colonias?.[mia]
  return (m?.vecinas ?? []).includes(delNegocio) || (metrosColonias(m, colonias?.[delNegocio]) ?? Infinity) <= MAX_METROS_CERCA
}

/** Minutos para tener el pedido listo en el local. */
export function etaRecoger(comercio) {
  return (
    Number(comercio.tiempo_base_min ?? 10) +
    Math.ceil(Number(comercio.pedidos_activos ?? 0) * Number(comercio.min_por_pedido ?? 2)) +
    (AJUSTE_FILA[comercio.nivel_fila] ?? 0)
  )
}

export function etaDomicilio(comercio, anillo) {
  return etaRecoger(comercio) + (MIN_REPARTO[anillo] ?? MIN_REPARTO.inter)
}

/** ¿Aplica envío gratis? Mismo criterio que el servidor. */
export function aplicaEnvioGratis(comercio, anillo, subtotal, hayComboGratis) {
  const califica =
    comercio.envio_gratis_siempre ||
    (comercio.envio_gratis_minimo != null && subtotal >= Number(comercio.envio_gratis_minimo)) ||
    hayComboGratis
  return Boolean(califica && (!comercio.envio_gratis_solo_local || anillo === 'local'))
}

/** Insignia de envío gratis para mostrar en tarjetas. */
export function insigniaEnvioGratis(comercio, productos = []) {
  if (comercio.envio_gratis_siempre) return 'Envío gratis'
  if (comercio.envio_gratis_minimo != null) return `Envío gratis desde $${Number(comercio.envio_gratis_minimo).toFixed(2)}`
  if (productos.some((p) => p.activo && p.incluye_envio_gratis)) return 'Combo con envío gratis'
  return null
}

export function calcularEnvio({ comercio, anillo, subtotal, hayComboGratis, tipoEntrega }) {
  if (tipoEntrega !== 'domicilio') return { tarifa: 0, costoCliente: 0, subsidio: 0, gratis: false }
  const tarifa = TARIFAS[anillo] ?? TARIFAS.inter
  const gratis = aplicaEnvioGratis(comercio, anillo, subtotal, hayComboGratis)
  return { tarifa, costoCliente: gratis ? 0 : tarifa, subsidio: gratis ? tarifa : 0, gratis }
}

/** Billetes típicos para "¿Con cuánto pagás?" */
export function opcionesPagaCon(total) {
  const billetes = [1, 5, 10, 20]
  const opciones = new Set([Math.ceil(total * 4) / 4])
  for (const b of billetes) if (b >= total) opciones.add(b)
  opciones.add(Math.ceil(total / 5) * 5)
  return [...opciones].filter((x) => x >= total).sort((a, b) => a - b).slice(0, 4)
}

export const ESTADO_TIENDA = {
  tanda: { texto: 'Abierto', clase: 'bg-vecinal-100 text-vecinal-800' }, // estado viejo: se muestra como abierto
  preventa: { texto: 'Preventa mediodía', clase: 'bg-maiz-100 text-maiz-700 ring-1 ring-inset ring-maiz-300' },
  abierto: { texto: 'Abierto', clase: 'bg-vecinal-100 text-vecinal-800' },
  agotado: { texto: 'Agotado', clase: 'bg-stone-200 text-stone-600' },
  cerrado: { texto: 'Cerrado', clase: 'bg-stone-800 text-stone-100' },
}

export const NIVEL_FILA = {
  normal: { texto: 'Ritmo normal', aviso: null },
  fila: { texto: 'Con fila (+10 min)', aviso: 'Hay fila en el local ahorita.' },
  lleno: { texto: 'Muy lleno (+20 min)', aviso: 'El local está muy lleno.' },
}

export const ESTADO_PEDIDO = {
  recibido: 'Recibido',
  preparando: 'Preparando',
  listo: 'Listo',
  en_camino: 'En camino',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
}

export const ESTADO_CITA = {
  pendiente: 'Pendiente',
  confirmada: 'Confirmada',
  en_atencion: 'En atención',
  completada: 'Completada',
  cancelada: 'Cancelada',
}

export const CATEGORIAS_GARAJE = [
  { id: 'muebles', nombre: 'Muebles', emoji: '🛋️' },
  { id: 'hogar', nombre: 'Hogar', emoji: '🏠' },
  { id: 'electronica', nombre: 'Electrónica', emoji: '📺' },
  { id: 'herramientas', nombre: 'Herramientas', emoji: '🔧' },
  { id: 'ropa', nombre: 'Ropa', emoji: '👕' },
  { id: 'otros', nombre: 'Otros', emoji: '📦' },
]

/** Insumos frecuentes para la Central de Compras (el comercio puede escribir otros). */
export const INSUMOS_FRECUENTES = [
  { insumo: 'Leche (caja 12 L)', unidad: 'cajas' },
  { insumo: 'Fardo de agua en bolsa', unidad: 'fardos' },
  { insumo: 'Gaseosas 2.5 L (fardo)', unidad: 'fardos' },
  { insumo: 'Harina de maíz (fardo 20 lb)', unidad: 'fardos' },
  { insumo: 'Maíz blanco', unidad: 'quintales' },
  { insumo: 'Aceite vegetal (caja)', unidad: 'cajas' },
  { insumo: 'Frijol rojo', unidad: 'quintales' },
  { insumo: 'Azúcar (fardo 20 lb)', unidad: 'fardos' },
  { insumo: 'Empaques / bolsas para llevar', unidad: 'paquetes' },
  { insumo: 'Platos y vasos desechables', unidad: 'paquetes' },
  { insumo: 'Insumos de uñas (gel, acetona)', unidad: 'kits' },
  { insumo: 'Insumos de barbería (navajas, talco)', unidad: 'kits' },
]

// ---------------------------------------------------------------------------
// Fiado (libreta de crédito)
// ---------------------------------------------------------------------------
export const FRECUENCIAS_PAGO = {
  semanal: 'Semanal',
  quincenal: 'Quincenal',
  mensual: 'Mensual',
  libre: 'Libre',
}

export const TIPO_MOVIMIENTO = {
  cargo_pedido: { texto: 'Compra en la app', signo: '+' },
  cargo_manual: { texto: 'Compra en tienda', signo: '+' },
  abono: { texto: 'Abono', signo: '−' },
  anulacion: { texto: 'Pedido cancelado', signo: '−' },
}

/** Crédito disponible de una libreta (nunca negativo). */
export const disponibleFiado = (c) => Math.max(0, Number(c?.limite_credito ?? 0) - Number(c?.saldo_actual ?? 0))

/** Porcentaje usado del límite (0-100). */
export const usoFiado = (c) => (Number(c?.limite_credito) > 0 ? Math.min(100, (Number(c.saldo_actual) / Number(c.limite_credito)) * 100) : 0)

/** Lo que el comercio le debe al repartidor de la Red por un pedido (transferencia o fiado). */
export const envioLiquidable = (p) =>
  Number(p.envio_liquidable_comercio) || (p.quien_reparte === 'repartidor_red' && p.metodo_pago !== 'efectivo' ? Number(p.tarifa_envio_base) : 0)

// ---------------------------------------------------------------------------
// Proveedores y anunciantes
// ---------------------------------------------------------------------------
export const CATEGORIAS_PROVEEDOR = {
  bebidas: { nombre: 'Bebidas', emoji: '🥤' },
  agua: { nombre: 'Agua purificada', emoji: '💧' },
  abarrotes: { nombre: 'Abarrotes', emoji: '🛒' },
  boquitas: { nombre: 'Boquitas y dulces', emoji: '🍬' },
  lacteos: { nombre: 'Lácteos', emoji: '🥛' },
  panaderia: { nombre: 'Panadería', emoji: '🥖' },
  carnes: { nombre: 'Carnes y pollo', emoji: '🍗' },
  verduras: { nombre: 'Frutas y verduras', emoji: '🥬' },
  limpieza: { nombre: 'Limpieza', emoji: '🧴' },
  gas: { nombre: 'Gas', emoji: '🔥' },
  desechables: { nombre: 'Desechables', emoji: '🥡' },
  otros: { nombre: 'Otros', emoji: '📦' },
}

export const ESTADO_SOLICITUD_PROVEEDOR = {
  pendiente: { texto: 'Esperando respuesta', clase: 'bg-amber-100 text-amber-900' },
  aceptada: { texto: 'Aceptada', clase: 'bg-vecinal-100 text-vecinal-800' },
  atendida: { texto: 'Atendida', clase: 'bg-stone-200 text-stone-700' },
  rechazada: { texto: 'No puede', clase: 'bg-red-100 text-red-800' },
  cancelada: { texto: 'Cancelada', clase: 'bg-stone-100 text-stone-500' },
}

export const TIPOS_AVISO = {
  perifoneo: { nombre: 'Perifoneo / visita', emoji: '📣' },
  promocion: { nombre: 'Promoción', emoji: '🏷️' },
  evento: { nombre: 'Evento', emoji: '🎉' },
  servicio: { nombre: 'Servicio público', emoji: '🏥' },
}

export const ESTADO_AVISO = {
  pendiente: { texto: 'En revisión', clase: 'bg-amber-100 text-amber-900' },
  aprobado: { texto: 'Publicado', clase: 'bg-vecinal-100 text-vecinal-800' },
  rechazado: { texto: 'Rechazado', clase: 'bg-red-100 text-red-800' },
  pausado: { texto: 'Pausado', clase: 'bg-stone-200 text-stone-600' },
}

/** "Lun, Jue" a partir de [1,4] */
export const diasTexto = (dias, cortos) => (dias?.length ? [...dias].sort().map((d) => cortos[d]).join(', ') : 'A convenir')

// ---------------------------------------------------------------------------
// Identidad (DUI) y censo
// ---------------------------------------------------------------------------
/** Dígito verificador del DUI (9 dígitos, pesos 9..2, módulo 10). Igual que dui_valido() en la base. */
export function duiValido(texto) {
  const d = String(texto ?? '').replace(/\D/g, '')
  if (d.length !== 9 || d === '000000000') return false
  let s = 0
  for (let i = 0; i < 8; i++) s += Number(d[i]) * (9 - i)
  return (10 - (s % 10)) % 10 === Number(d[8])
}
/** "012345678" → "01234567-8" mientras se escribe */
export const formatoDui = (texto) => { const d = String(texto ?? '').replace(/\D/g, '').slice(0, 9); return d.length > 8 ? `${d.slice(0, 8)}-${d.slice(8)}` : d }

export const ESTADO_VERIFICACION = {
  pendiente: { texto: 'Identidad en revisión', clase: 'bg-amber-100 text-amber-900' },
  aprobada: { texto: 'Identidad verificada', clase: 'bg-vecinal-100 text-vecinal-800' },
  rechazada: { texto: 'Verificación rechazada', clase: 'bg-red-100 text-red-800' },
}

export const ESTADO_CENSO = {
  censo_revision: { texto: 'En revisión del coordinador', clase: 'bg-amber-100 text-amber-900' },
  esperando_dueno: { texto: 'Aprobado: esperando que el dueño lo reclame', clase: 'bg-sky-100 text-sky-800' },
  reclamo_revision: { texto: 'El dueño lo reclamó: en verificación', clase: 'bg-violet-100 text-violet-800' },
  activo: { texto: 'Activo en la app', clase: 'bg-vecinal-100 text-vecinal-800' },
  pausado: { texto: 'Pausado', clase: 'bg-stone-200 text-stone-600' },
  rechazado: { texto: 'Rechazado', clase: 'bg-red-100 text-red-800' },
}

/** Productos sugeridos por tipo de negocio para el censo (el censista ajusta los precios). */
export const PRODUCTOS_SUGERIDOS = {
  'tortilleria-molino': [['Tortillas $1.00', '1.00'], ['Tortillas $0.50', '0.50'], ['Masa por libra', '0.75'], ['Tortillas de harina', '1.00']],
  'pan-de-la-tarde': [['Pan dulce (bolsa)', '1.00'], ['Pan francés (bolsa)', '1.00'], ['Semita', '0.50'], ['Quesadilla', '1.00']],
  tienda: [['Fardo de agua en bolsa', '3.50'], ['Gaseosa 2.5 L', '2.00'], ['Huevos (cartón)', '4.50'], ['Frijoles (libra)', '1.25'], ['Arroz (libra)', '0.75']],
  pupuseria: [['Pupusa revuelta', '0.75'], ['Pupusa de queso', '0.75'], ['Pupusa de frijol con queso', '0.75'], ['Pupusa de loroco', '0.85']],
  'comida-casera': [['Almuerzo del día', '3.00'], ['Desayuno típico', '2.50'], ['Refresco natural', '0.75']],
  barberia: [['Corte de cabello', '3.00'], ['Corte y barba', '4.00'], ['Corte de niño', '2.50']],
  unas: [['Manicure', '5.00'], ['Uñas acrílicas', '15.00'], ['Pedicure', '8.00']],
  'arreglos-ropa': [['Ruedo de pantalón', '2.00'], ['Arreglo de zíper', '2.50'], ['Ajuste de prenda', '3.00']],
  'ropa-americana': [['Camisa', '8.00'], ['Pantalón', '12.00']],
  reposteria: [['Pastel pequeño', '12.00'], ['Porción de pastel', '1.50'], ['Cupcake', '1.00']],
}

export const HORARIOS_RAPIDOS = ['Lun a Sáb 6 am – 7 pm', 'Todos los días 6 am – 8 pm', 'Lun a Vie 7 am – 5 pm', 'Solo por la tarde 2 – 8 pm']

/** Alquileres de lugares (casas, cuartos, locales, cocheras): se muestran como unidades con
 *  foto y precio, y el vecino contacta directo. No llevan carrito ni turnos. */
export const SUBS_INMUEBLE = ['alquiler-casas', 'alquiler-cuartos', 'alquiler-locales', 'alquiler-cocheras']
export const esInmueble = (comercio) => SUBS_INMUEBLE.includes(comercio?.subcategoria)
export const esAlquiler = (taxonomia, comercio) => subDe(taxonomia, comercio)?.categoria?.slug === 'alquileres'
export const PERIODOS = { mes: 'al mes', semana: 'a la semana', dia: 'al día', noche: 'la noche' }

// Rubros donde, por defecto, lo que se vende se prepara para cada pedido (igual que prepara_por_defecto en la base)
export const SUBS_PREPARA = ['tortilleria-molino', 'pupuseria', 'comida-casera', 'antojitos', 'tamales', 'reposteria', 'tortas-licuados',
  'confeccion', 'bordado-sublimado', 'arreglos-ropa', 'pinatas', 'decoracion', 'regalos-detalles', 'manualidades-artesanias', 'impresiones', 'diseno-eventos']
export const TOPES_CANCELACION = { preparando: 25, en_camino: 50, turno_24h: 30, turno_mismo_dia: 50 }
export const POLITICA_INICIAL = { preparando: 20, en_camino: 40, turno_24h: 30, turno_mismo_dia: 50 }
