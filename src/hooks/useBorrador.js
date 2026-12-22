/**
 * Borrador de un formulario guardado en el teléfono mientras la persona escribe.
 * Si se sale sin querer (cierra la hoja, toca "atrás", se abre WhatsApp o el teléfono
 * cierra la página), al volver encuentra lo que ya había llenado.
 *
 *   const [f, setF] = useBorrador('comercio', 'f', { nombre: '' })
 *   const borrador = useEstadoBorrador('comercio')  // { restaurado, descartar() }
 *   borrarBorrador('comercio')                      // al enviar con éxito
 *
 * Se guarda por cuenta (no se mezcla si otra persona usa el mismo teléfono) y vence a
 * los 30 días. No se guardan contraseñas ni fotos del DUI: solo lo que se le pase aquí.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '../context/AppContext.jsx'

const PREFIJO = 'rv:borrador:'
const VENCE_MS = 30 * 24 * 60 * 60 * 1000
const llave = (uid, form, campo) => `${PREFIJO}${uid ?? 'anon'}:${form}:${campo}`
const oyentes = new Map() // form → Set(fn) para avisar cuando se descarta
const useUid = () => useApp().sesion?.user?.id ?? 'anon'

function leer(uid, form, campo) {
  try {
    const crudo = localStorage.getItem(llave(uid, form, campo))
    if (!crudo) return undefined
    const { v, t } = JSON.parse(crudo)
    if (Date.now() - t > VENCE_MS) { localStorage.removeItem(llave(uid, form, campo)); return undefined }
    return v
  } catch { return undefined }
}

const vacio = (v) => v == null || v === '' || (Array.isArray(v) && v.length === 0)
const tieneAlgo = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.values(v).some((x) => !vacio(x) && x !== false) : !vacio(v))

/** Como useState, pero lo guarda en el teléfono y lo recupera al volver a abrir el formulario. */
export function useBorrador(form, campo, inicial, { activo = true } = {}) {
  const uid = useUid()
  const [valor, setValor] = useState(() => {
    if (!activo) return typeof inicial === 'function' ? inicial() : inicial
    const guardado = leer(uid, form, campo)
    const base = typeof inicial === 'function' ? inicial() : inicial
    if (guardado === undefined) return base
    return base && typeof base === 'object' && !Array.isArray(base) && guardado && typeof guardado === 'object' ? { ...base, ...guardado } : guardado
  })
  const inicialRef = useRef(JSON.stringify(typeof inicial === 'function' ? inicial() : inicial))

  // Guardar (con una pausa corta para no escribir en cada tecla)
  useEffect(() => {
    if (!activo) return undefined
    const id = setTimeout(() => {
      try {
        if (JSON.stringify(valor) === inicialRef.current || !tieneAlgo(valor)) localStorage.removeItem(llave(uid, form, campo))
        else localStorage.setItem(llave(uid, form, campo), JSON.stringify({ v: valor, t: Date.now() }))
      } catch { /* sin espacio o sin almacenamiento: se sigue sin borrador */ }
    }, 300)
    return () => clearTimeout(id)
  }, [uid, form, campo, valor, activo])

  // "Empezar de nuevo": vuelve al valor inicial
  useEffect(() => {
    if (!activo) return undefined
    const fn = () => setValor(JSON.parse(inicialRef.current))
    if (!oyentes.has(form)) oyentes.set(form, new Set())
    oyentes.get(form).add(fn)
    return () => oyentes.get(form)?.delete(fn)
  }, [form, activo])

  return [valor, setValor]
}

function borrarBorrador(uid, form) {
  try {
    const p = `${PREFIJO}${uid ?? 'anon'}:${form}:`
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i)
      if (k?.startsWith(p)) localStorage.removeItem(k)
    }
  } catch { /* nada que borrar */ }
}

/**
 * ¿Al abrir había un borrador? descartar() = "Empezar de nuevo"; borrar() = después de enviar.
 * Llamarlo ANTES de los useBorrador del mismo formulario.
 */
export function useEstadoBorrador(form, { activo = true } = {}) {
  const uid = useUid()
  const [restaurado, setRestaurado] = useState(() => {
    if (!activo) return false
    try {
      const p = `${PREFIJO}${uid}:${form}:`
      for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith(p)) return true
    } catch { /* sin almacenamiento */ }
    return false
  })
  const descartar = useCallback(() => {
    borrarBorrador(uid, form)
    oyentes.get(form)?.forEach((fn) => fn())
    setRestaurado(false)
  }, [uid, form])
  const borrar = useCallback(() => {
    // Con pausa: el último guardado pendiente no debe volver a escribirlo
    borrarBorrador(uid, form)
    setTimeout(() => borrarBorrador(uid, form), 400)
  }, [uid, form])
  return { restaurado, descartar, borrar }
}
