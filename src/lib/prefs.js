/** Preferencias del dispositivo: ubicación del vecino, carrito, ajustes del mostrador. */
export function leerPref(clave, porDefecto) {
  try {
    const raw = localStorage.getItem(`rv:${clave}`)
    return raw == null ? porDefecto : JSON.parse(raw)
  } catch {
    return porDefecto
  }
}

export function guardarPref(clave, valor) {
  try {
    if (valor == null) localStorage.removeItem(`rv:${clave}`)
    else localStorage.setItem(`rv:${clave}`, JSON.stringify(valor))
  } catch { /* sin almacenamiento: el valor vive en memoria */ }
}
