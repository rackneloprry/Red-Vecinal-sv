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
const porQuitar = new Set() // capas cerradas con su botón en este mismo momento
let estadoAlCerrar = null
let escuchando = false

// Pantalla principal: "atrás" dos veces para salir (como Facebook o TikTok)
const guardia = { activa: false, puesta: false, alPrimerAtras: null }
function ponerGuardia() {
  if (!guardia.activa || guardia.puesta || pila.length) return
  if (window.history.state?.rvGuardia) { guardia.puesta = true; return }
  window.history.pushState({ ...(window.history.state ?? {}), rvGuardia: true }, '')
  guardia.puesta = true
}

function escuchar() {
  if (escuchando || typeof window === 'undefined') return
  escuchando = true
  window.addEventListener('popstate', () => {
    if (ignorar > 0) { ignorar -= 1; return }
    const arriba = pila[pila.length - 1]
    if (!arriba) {
      // Primer "atrás" en la pantalla principal: no se sale; se avisa y se actualiza.
      // El siguiente "atrás" ya sale. Si la persona vuelve a tocar la pantalla, se rearma.
      if (guardia.activa && guardia.puesta) {
        guardia.puesta = false
        guardia.alPrimerAtras?.()
      }
      return
    }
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

/**
 * En la pantalla principal: el primer "atrás" llama a alPrimerAtras() (subir, actualizar y
 * avisar "Tocá atrás otra vez para salir"); el segundo sale de la app.
 * El paso extra se pone después de que la persona toca algo, porque los teléfonos ignoran
 * pasos agregados sin que la persona haya tocado la página.
 */
export function useDobleAtrasParaSalir(activo, alPrimerAtras) {
  const ref = useRef(alPrimerAtras)
  ref.current = alPrimerAtras
  useEffect(() => {
    if (!activo) return undefined
    escuchar()
    guardia.activa = true
    guardia.alPrimerAtras = () => ref.current?.()
    const alTocar = () => ponerGuardia()
    window.addEventListener('pointerup', alTocar, true)
    window.addEventListener('keydown', alTocar, true)
    return () => {
      guardia.activa = false
      guardia.alPrimerAtras = null
      window.removeEventListener('pointerup', alTocar, true)
      window.removeEventListener('keydown', alTocar, true)
    }
  }, [activo])
}

/** clave: si cambia (ej. el paso de un formulario), cuenta como una capa nueva: "atrás" regresa un paso a la vez. */
export function useBotonAtras(abierta, cerrar, clave = null) {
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
      // Se cerró con su botón: quitar su paso. Si se cierran varias capas juntas (ej. una hoja
      // con pasos), se juntan y se quitan todos sus pasos de una vez. Si la persona se fue a
      // otra página con un enlace, su paso ya no es el último y no se toca el historial.
      if (porQuitar.size === 0) estadoAlCerrar = window.history.state?.rvCapa
      porQuitar.add(capa.id)
      if (porQuitar.size === 1) {
        queueMicrotask(() => {
          const actual = estadoAlCerrar
          const n = porQuitar.size
          const tocaQuitar = actual != null && porQuitar.has(actual)
          porQuitar.clear()
          if (tocaQuitar) {
            ignorar += 1
            window.history.go(-n)
          }
        })
      }
    }
  }, [abierta, clave])
}
