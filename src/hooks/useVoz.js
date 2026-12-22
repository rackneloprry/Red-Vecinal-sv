/**
 * Dictado por voz con el reconocimiento del propio navegador (Chrome en Android
 * lo tiene; Safari/iPhone en versiones recientes). Si no existe, el botón no se muestra.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

const Reconocimiento = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null

export function useVoz({ onTexto } = {}) {
  const [escuchando, setEscuchando] = useState(false)
  const [parcial, setParcial] = useState('')
  const [error, setError] = useState(null)
  const rec = useRef(null)
  const cancelado = useRef(false)
  const cb = useRef(onTexto)
  cb.current = onTexto

  useEffect(() => () => rec.current?.abort?.(), [])

  const empezar = useCallback(() => {
    if (!Reconocimiento) return
    setError(null)
    setParcial('')
    cancelado.current = false
    const r = new Reconocimiento()
    r.lang = 'es-SV'
    r.interimResults = true
    r.continuous = false
    r.maxAlternatives = 1
    let final = ''
    r.onresult = (e) => {
      let tmp = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) final += e.results[i][0].transcript
        else tmp += e.results[i][0].transcript
      }
      setParcial(final + tmp)
    }
    r.onerror = (e) => {
      setError(e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'Permití el micrófono para hablarle a la app.'
        : e.error === 'no-speech' ? 'No te escuché. Tocá el micrófono y hablá de nuevo.' : null)
    }
    r.onend = () => {
      setEscuchando(false)
      if (final.trim() && !cancelado.current) cb.current?.(final.trim())
      setParcial('')
    }
    rec.current = r
    try { r.start(); setEscuchando(true) } catch { setEscuchando(false) }
  }, [])

  const parar = useCallback(() => rec.current?.stop(), [])
  // Cancelar: deja de escuchar y no usa lo que se dijo
  const cancelar = useCallback(() => { cancelado.current = true; rec.current?.abort?.(); setEscuchando(false); setParcial('') }, [])

  return { disponible: Boolean(Reconocimiento), escuchando, parcial, error, empezar, parar, cancelar }
}
