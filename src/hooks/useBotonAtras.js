/**
 * Botón "atrás" del teléfono (o del navegador) dentro de la app.
 *
 * Las hojas (tienda, carrito, formularios) y las secciones del inicio no son páginas
 * aparte: sin esto, "atrás" saltaba todo eso y sacaba a la persona de la app (por
 * ejemplo, de regreso a WhatsApp). Cada capa abierta deja un paso en el historial;
 * "atrás" cierra la capa de arriba y la persona sigue dentro de Red Vecinal.
 *
 * Uso: useBotonAtras(abierta, cerrar)
 *  - Al abrirse agrega un paso al historial (misma dirección, no cambia la URL).
 *  - "Atrás" llama a cerrar() de la capa de más arriba.
 *  - Si se cierra con su botón (X, Guardar…), se quita ese paso para no dejar pasos vacíos.
 *  - Sin cerrar() (pasos obligatorios), "atrás" no la cierra: se queda en la app.
 */
import { useEffect, useRef } from 'react'

const pila = [] // [{ id, cerrar: ref }]
let siguiente = 1
let ignorar = 0 // pasos que quitamos nosotros con history.back()
let escuchando = false

function escuchar() {
  if (escuchando || typeof window === 'undefined') return
  escuchando = true
  window.addEventListener('popstate', () => {
    if (ignorar > 0) { ignorar -= 1; return }
    const arriba = pila[pila.length - 1]
    if (!arriba) return
    const cerrar = arriba.cerrar.current
    if (!cerrar) {
      // No se puede cerrar con "atrás": se vuelve a poner su paso y la persona se queda aquí
      window.history.pushState({ ...(window.history.state ?? {}), rvCapa: arriba.id }, '')
      return
    }
    pila.pop()
    arriba.cerradaConAtras = true
    cerrar()
  })
}

export function useBotonAtras(abierta, cerrar) {
  const ref = useRef(cerrar)
  ref.current = cerrar

  useEffect(() => {
    if (!abierta) return undefined
    escuchar()
    const capa = { id: siguiente++, cerrar: ref, cerradaConAtras: false }
    pila.push(capa)
    window.history.pushState({ ...(window.history.state ?? {}), rvCapa: capa.id }, '')
    return () => {
      if (capa.cerradaConAtras) return
      const i = pila.indexOf(capa)
      if (i >= 0) pila.splice(i, 1)
      // Se cerró con su botón: quitar su paso, pero solo si sigue siendo el último
      // (si la persona se fue a otra página con un enlace, no se toca el historial).
      if (window.history.state?.rvCapa === capa.id) {
        ignorar += 1
        window.history.back()
      }
    }
  }, [abierta])
}
