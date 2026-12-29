import { useMemo, useRef } from 'react'
import { useApp } from '../context/AppContext.jsx'
import { supabase, todas } from '../lib/supabase.js'
import { conFotosDemo } from '../lib/fotosDemo.js'
import { estaCerca } from '../lib/negocio.js'
import { useConsulta } from './useConsulta.js'

// Solo lo que ve el vecino. Los datos bancarios se piden aparte, al pagar (lib/transferencia.js).
const COLUMNAS = `id, owner_id, nombre, descripcion, logo_url, colonia_id, pasaje, casa, lat, lng, categoria, subcategoria, rubro_texto,
  estado_aprobacion, estado_tienda, preventa_horario, horario, horario_semana, tiempo_base_min, min_por_pedido, nivel_fila, pedidos_activos,
  acepta_domicilio, acepta_retiro, tiene_reparto_propio, envio_gratis_siempre, envio_gratis_minimo, envio_gratis_solo_local,
  acepta_efectivo, acepta_transferencia, acepta_fiado, agenda_activa, dias_laborales, tarifa_referencia, telefono_contacto,
  telefono_mayoreo, nota_mayoreo, es_demo, lo_especial, valoracion, num_resenas, resenas_visibles, politica_cancelacion,
  recibe_llamadas, recibe_preguntas, fotos_trabajos, created_at, updated_at, comercio_subcategorias(subcategoria_id)`.replace(/\s+/g, ' ')

const VACIO = []
try { localStorage.removeItem('rv:cache-catalogo') } catch { /* sin espacio propio */ } // formato anterior

/** Productos activos de estos negocios, en vivo. Devuelve { ids, porComercio }: ids dice de cuáles ya se cargó. */
function useProductosDe(ids, guardarComo = null) {
  const lista = useMemo(() => (ids ? ids.split(',') : VACIO), [ids])
  return useConsulta(async () => {
    const porComercio = {}
    // En tandas: la dirección de la consulta no puede ser demasiado larga
    const tandas = []
    for (let i = 0; i < lista.length; i += 60) tandas.push(lista.slice(i, i + 60))
    const filas = await Promise.all(tandas.map((t) => todas(() => supabase.from('productos_servicios').select('*').in('comercio_id', t).eq('activo', true).order('orden').order('nombre').order('id'))))
    for (const p of filas.flat()) (porComercio[p.comercio_id] ??= []).push(p)
    return { ids: lista, porComercio }
  }, [ids], {
    activo: lista.length > 0, guardarComo, tablas: [{ tabla: 'productos_servicios' }],
    // Un cambio en una tienda que no está a la vista no vuelve a descargar nada (al borrar no viene la tienda)
    importa: ({ new: n }) => !n?.comercio_id || lista.includes(n.comercio_id),
  })
}

/**
 * Catálogo del vecino, en vivo: los negocios activos y los productos de los que tiene cerca.
 * extras: negocios de otra zona que está viendo (perfil abierto, carrito); sus productos se piden aparte.
 * La base entrega 1,000 filas por consulta: todo va por páginas para que nada falte sin aviso.
 */
export function useCatalogo(extras = VACIO) {
  const { zona, coloniaPorId, carrito } = useApp()
  const cercaRef = useRef(new Set())
  const comercios = useConsulta(() => todas(() => supabase.from('comercios').select(COLUMNAS).eq('estado_aprobacion', 'activo').order('nombre').order('id')), [], {
    tablas: [{ tabla: 'comercios' }], guardarComo: 'negocios',
    importa: ({ eventType, new: n }, actuales) => eventType !== 'UPDATE' || cercaRef.current.has(n.id) || !(actuales ?? []).some((c) => c.id === n.id),
  })
  const cerca = useMemo(() => (comercios.data ?? []).filter((c) => estaCerca(coloniaPorId, zona?.colonia_id, c.colonia_id)).map((c) => c.id).sort().join(), [comercios.data, coloniaPorId, zona?.colonia_id])
  const deCerca = useMemo(() => new Set(cerca ? cerca.split(',') : VACIO), [cerca])
  const aparte = [...new Set([carrito.comercio_id, ...extras])].filter((id) => id && !deCerca.has(id)).sort().join()
  cercaRef.current = useMemo(() => new Set([...deCerca, ...(aparte ? aparte.split(',') : VACIO)]), [deCerca, aparte])
  const a = useProductosDe(cerca, 'productos')
  const b = useProductosDe(aparte)

  const data = useMemo(() => comercios.data && conFotosDemo({
    comercios: comercios.data, porComercio: { ...a.data?.porComercio, ...b.data?.porComercio, ...soloDe(a.data?.porComercio, deCerca) },
  }), [comercios.data, a.data, b.data, deCerca])
  const cargados = useMemo(() => new Set([...(a.data?.ids ?? VACIO), ...(b.data?.ids ?? VACIO)]), [a.data, b.data])
  const error = comercios.error || (cerca && a.error) || (aparte && b.error) || null
  return {
    data, error,
    // Falta lo de esta zona: recién abre o acaba de cambiar de lugar
    cargando: comercios.cargando || (!error && Boolean(cerca) && ![...deCerca].some((id) => cargados.has(id))),
    /** ¿Ya llegaron los productos de este negocio? */
    listo: (id) => cargados.has(id),
    recargar: () => { comercios.recargar(); if (cerca) a.recargar(); if (aparte) b.recargar() },
  }
}

const soloDe = (porComercio, ids) => Object.fromEntries(Object.entries(porComercio ?? {}).filter(([id]) => ids.has(id)))
