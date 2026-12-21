/**
 * Avisos del vecindario (anunciantes aprobados): perifoneo, promociones, eventos.
 * Solo aparecen si el coordinador activó el módulo (lo filtra la base de datos).
 * Máximo 2 a la vez, se pueden cerrar y vencen solos.
 */
import { useState } from 'react'
import { X, Clock, MapPin } from 'lucide-react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, q } from '../lib/supabase.js'
import { useConsulta, useReloj } from '../hooks/useConsulta.js'
import { hora, fechaHora } from '../lib/formato.js'
import { TIPOS_AVISO } from '../lib/negocio.js'

const cerrados = new Set()   // por sesión de la app

export default function AvisosColonia() {
  const { zona: ubicacion, coloniaPorId, verVecinas } = useApp()
  const [, refrescar] = useState(0)
  const ahora = useReloj(60000)
  const avisos = useConsulta(() => q(supabase.from('avisos').select('id, marca, tipo, titulo, texto, lugar, colonias, inicia_at, termina_at, imagen_url')
    .gt('termina_at', new Date().toISOString()).order('inicia_at').limit(20)), [], { tablas: [{ tabla: 'avisos' }, { tabla: 'config_red' }] })
  if (!ubicacion || !avisos.data?.length) return null

  const mias = [ubicacion.colonia_id, ...(verVecinas ? coloniaPorId[ubicacion.colonia_id]?.vecinas ?? [] : [])]
  const lista = avisos.data
    .filter((a) => !cerrados.has(a.id) && a.colonias.some((c) => mias.includes(c)))
    .filter((a) => new Date(a.inicia_at).getTime() - ahora < 24 * 3600000 && new Date(a.termina_at).getTime() > ahora)
    .slice(0, 2)
  if (!lista.length) return null

  return (
    <div className="space-y-2">
      {lista.map((a) => {
        const enCurso = new Date(a.inicia_at).getTime() <= ahora
        return (
          <article key={a.id} className="relative flex gap-3 overflow-hidden rounded-2xl bg-gradient-to-r from-fuchsia-700 to-fuchsia-600 p-3 pr-9 text-white shadow-sm">
            {a.imagen_url ? <img src={a.imagen_url} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" /> : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 text-2xl">{TIPOS_AVISO[a.tipo]?.emoji}</span>}
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-fuchsia-200">Aviso · {a.marca}</p>
              <p className="font-bold leading-tight">{a.titulo}</p>
              {a.texto && <p className="mt-0.5 text-sm text-fuchsia-50">{a.texto}</p>}
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-fuchsia-100">
                <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{enCurso ? `Ahora · hasta ${hora(a.termina_at)}` : fechaHora(a.inicia_at)}</span>
                {a.lugar && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{a.lugar}</span>}
              </p>
            </div>
            <button type="button" onClick={() => { cerrados.add(a.id); refrescar((n) => n + 1) }} className="absolute right-1.5 top-1.5 rounded-full p-1.5 text-fuchsia-100 hover:bg-white/10" aria-label="Cerrar aviso"><X className="h-4 w-4" /></button>
          </article>
        )
      })}
    </div>
  )
}
