import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'

/** "Necesito que me hagan algo": textos compartidos por el vecino y el oficio (migración 040). */
export const PARA_CUANDO = { urgente: 'Urgente', semana: 'Esta semana', sin_prisa: 'Sin prisa' }
export const nombreOficio = (taxonomia, slug) => taxonomia?.subPorSlug?.[slug]?.nombre ?? 'Varios o no sé'
export const oficiosDe = (taxonomia) => Object.values(taxonomia?.subPorSlug ?? {}).filter((s) => s.categoria?.slug === 'oficios' && s.flujo === 'cotizacion_servicio')
export const cuandoVisita = (iso) => new Date(iso).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })
/** Desde un aviso de mensaje (?hablar=trabajo_negocio o ?hablardias=solicitud): abre ese chat cuando ya cargó la lista. */
export function useAbrirChat(listo, abrir, nombre = 'hablar') {
  const [params, setParams] = useSearchParams()
  const pide = params.get(nombre)
  useEffect(() => {
    if (!pide || !listo) return
    abrir(...pide.split('_'))
    setParams((p) => { p.delete(nombre); p.delete('ver'); return p }, { replace: true })
  }, [pide, listo]) // eslint-disable-line react-hooks/exhaustive-deps
}
export const soloTel = (t) => String(t ?? '').replace(/\D/g, '')
