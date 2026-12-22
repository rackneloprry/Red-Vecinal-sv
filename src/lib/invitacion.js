/**
 * Invitaciones de los negocios: red-vecinal.online/?inv=CODIGO&para=cliente|proveedor|repartidor
 * Al entrar por un enlace así se guarda la invitación (en esta pestaña) y se quita de la
 * dirección; la app la usa para decir "Te invitó …" y registrarla cuando corresponde.
 */
const CLAVE = 'rv:invitacion'
const TIPOS = ['cliente', 'proveedor', 'repartidor', 'comercio']

export function capturarInvitacion() {
  try {
    const u = new URL(window.location.href)
    const codigo = u.searchParams.get('inv')
    if (!codigo) return
    const para = TIPOS.includes(u.searchParams.get('para')) ? u.searchParams.get('para') : 'cliente'
    sessionStorage.setItem(CLAVE, JSON.stringify({ codigo: codigo.toUpperCase().slice(0, 12), para }))
    u.searchParams.delete('inv'); u.searchParams.delete('para')
    window.history.replaceState(window.history.state, '', u.pathname + (u.search ? u.search : '') + u.hash)
  } catch { /* enlace raro: se ignora */ }
}

export const leerInvitacion = () => { try { return JSON.parse(sessionStorage.getItem(CLAVE) ?? 'null') } catch { return null } }
export const olvidarInvitacion = () => { try { sessionStorage.removeItem(CLAVE) } catch { /* nada */ } }

/** Enlaces y mensajes para compartir, según a quién se invita. */
export function enlaceInvitacion(codigo, para) {
  const base = window.location.origin
  if (para === 'proveedor') return `${base}/cuenta?registrar=proveedor&inv=${codigo}&para=proveedor`
  if (para === 'repartidor') return `${base}/cuenta?registrar=repartidor&inv=${codigo}&para=repartidor`
  if (para === 'comercio') return `${base}/cuenta?registrar=comercio&inv=${codigo}&para=comercio`
  return `${base}/?inv=${codigo}&para=cliente`
}

export function mensajeInvitacion(nombre, para, enlace) {
  if (para === 'proveedor') return `Hola, le escribo de ${nombre}. Estamos en Red Vecinal: ahí las tiendas del barrio le compran a proveedores. Regístrese para que lo encontremos y le pidamos: ${enlace}`
  if (para === 'comercio') return `Hola, le escribo de ${nombre}. ¿Sabía que puede ofrecer lo que vende o el trabajo que hace en Red Vecinal? Los vecinos lo encuentran y le piden desde el teléfono, y es gratis. Regístrelo aquí: ${enlace}`
  if (para === 'repartidor') return `Hola, en ${nombre} buscamos quien nos ayude a repartir pedidos en el barrio con Red Vecinal. Si te interesa, registrate aquí: ${enlace}`
  return `¡Hola! Ya puede pedirle a ${nombre} por Red Vecinal: mire lo que hay, pida desde el teléfono y se lo llevan o pasa a traerlo. Entre aquí: ${enlace}`
}
