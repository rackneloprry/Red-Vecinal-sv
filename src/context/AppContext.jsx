/**
 * Contexto global: sesión (anónima o real), perfil con rol, colonias,
 * ubicación del vecino, carrito y avisos.
 */
import { useMisNegociosEstado } from '../hooks/useMisNegocios.js'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { todas, supabase, q } from '../lib/supabase.js'
import { leerPref, guardarPref } from '../lib/prefs.js'
import { anilloEntre } from '../lib/negocio.js'
import { completarPendiente, estaAutorizado } from '../lib/autorizacion.js'
import { registrarVisita } from '../lib/visita.js'
import { registrarError } from '../lib/diagnostico.js'
import { useConfigRed } from '../hooks/useConfigRed.js'

const SELECT_COLONIA = '*, distrito:distritos(nombre, municipio, departamento)'
const Ctx = createContext(null)
const CARRITO_VACIO = { comercio_id: null, items: [] }

export function AppProvider({ children }) {
  const [sesion, setSesion] = useState(null)
  const [perfil, setPerfil] = useState(null)
  const [listo, setListo] = useState(false)
  const [errorSesion, setErrorSesion] = useState(null)
  const [colonias, setColonias] = useState([])
  // Colonias de fuera de la Red que este vecino usa (su casa, su visita): se cargan al vuelo
  const [coloniasExtra, setColoniasExtra] = useState({})
  const cargarColonias = useCallback(async (ids) => {
    const faltan = [...new Set(ids.filter(Boolean))]
    if (!faltan.length) return []
    const filas = await q(supabase.from('colonias').select(SELECT_COLONIA).in('id', faltan))
    setColoniasExtra((x) => ({ ...x, ...Object.fromEntries(filas.map((c) => [c.id, c])) }))
    return filas
  }, [])
  const [taxo, setTaxo] = useState({ categorias: [], subcategorias: [] })
  const [ubicacion, setUbicacionState] = useState(() => leerPref('ubicacion', null))
  const [verVecinas, setVerVecinasState] = useState(() => leerPref('vecinas', false))
  // Perfil del negocio abierto (como en Google: foto, horario, reseñas, contacto)
  const [perfilNegocio, abrirPerfil] = useState(null)
  // "Usar mi ubicación" fuera de casa: zona temporal para mirar (no cambia la casa guardada)
  const [visita, setVisitaState] = useState(() => { try { return JSON.parse(sessionStorage.getItem('rv:visita') || 'null') } catch { return null } })
  const setVisita = useCallback((v) => {
    setVisitaState(v)
    try { if (v) sessionStorage.setItem('rv:visita', JSON.stringify(v)); else sessionStorage.removeItem('rv:visita') } catch { /* sin almacenamiento */ }
  }, [])
  const [carrito, setCarritoState] = useState(() => leerPref('carrito', CARRITO_VACIO))
  const [toast, setToast] = useState(null)

  const avisar = useCallback((mensaje, tipo = 'ok') => {
    if (tipo === 'error') registrarError('aviso', mensaje) // queda para "Reportar un problema"
    setToast({ mensaje, tipo, id: Date.now() })
  }, [])
  useEffect(() => {
    if (!toast) return undefined
    const t = setTimeout(() => setToast(null), toast.tipo === 'error' ? 4500 : 2800)
    return () => clearTimeout(t)
  }, [toast])

  const cargarPerfil = useCallback(async (uid) => {
    if (!uid) { setPerfil(null); return null }
    const p = await q(supabase.from('perfiles').select('*').eq('id', uid).maybeSingle())
    setPerfil(p)
    if (p) guardarPref('cache-inicio', { ...leerPref('cache-inicio', {}), perfil: p })
    return p
  }, [])

  // Arranque. Antes: esperar la sesión, luego vecindarios y categorías, luego el perfil,
  // uno tras otro (varios segundos con datos móviles). Ahora:
  //  · Quien ya usó la app en este teléfono ve el inicio al instante con lo guardado de su
  //    última visita, y todo se actualiza por detrás.
  //  · Quien entra por primera vez: todo se pide a la vez (no uno tras otro).
  // Si no hay sesión, se crea una anónima para que el vecino pida sin registrarse.
  useEffect(() => {
    let activo = true
    const guardarCache = (datos) => guardarPref('cache-inicio', { ...leerPref('cache-inicio', {}), ...datos, t: Date.now() })
    async function iniciar() {
      const { data: { session } } = await supabase.auth.getSession() // está en el teléfono: no espera la red
      if (!activo) return
      const cache = leerPref('cache-inicio', null)
      const conCache = Boolean(session && cache?.colonias?.length && cache?.taxo?.categorias?.length && cache?.perfil?.id === session.user.id)
      if (conCache) {
        setColonias(cache.colonias)
        setTaxo(cache.taxo)
        setSesion(session)
        setPerfil(cache.perfil)
        setListo(true)
      }
      try {
        const sesionLista = session
          ? Promise.resolve(session)
          : supabase.auth.signInAnonymously().then(({ data, error }) => {
            if (error) setErrorSesion('El acceso de invitados está desactivado en Supabase (Authentication → Sign In / Providers → Allow anonymous sign-ins).')
            return data?.session ?? null
          })
        const [cols, cats, subs, s] = await Promise.all([
          // Solo los vecindarios con negocios en la Red; las demás del país se buscan cuando hacen falta
          todas(() => supabase.from('colonias').select(SELECT_COLONIA).eq('servicio', true).order('orden').order('id')),
          q(supabase.from('categorias').select('*').eq('activa', true).order('orden')),
          q(supabase.from('subcategorias').select('*').eq('activa', true).order('orden')),
          sesionLista.then(async (ses) => { if (ses) await cargarPerfil(ses.user.id); return ses }),
        ])
        if (!activo) return
        setColonias(cols)
        setTaxo({ categorias: cats, subcategorias: subs })
        setSesion(s)
        guardarCache({ colonias: cols, taxo: { categorias: cats, subcategorias: subs } })
      } catch (e) {
        if (!conCache) setErrorSesion(e.message) // con lo guardado la app sigue funcionando
      } finally {
        if (activo) setListo(true)
      }
    }
    iniciar()
    const { data: sub } = supabase.auth.onAuthStateChange((_evento, s) => {
      setSesion(s)
      if (s) setTimeout(() => cargarPerfil(s.user.id), 0)
      else setPerfil(null)
    })
    return () => { activo = false; sub.subscription.unsubscribe() }
  }, [cargarPerfil])

  // Cambios de rol en vivo (ej. el admin aprueba al repartidor)
  const uid = sesion?.user?.id
  useEffect(() => {
    if (!uid) return undefined
    const canal = supabase.channel(`perfil-${uid}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'perfiles', filter: `id=eq.${uid}` }, (p) => setPerfil(p.new))
      .subscribe()
    return () => { supabase.removeChannel(canal) }
  }, [uid])

  // Después de pintar la app: suma la visita a los totales del día
  useEffect(() => {
    if (!uid) return undefined
    const t = setTimeout(registrarVisita, 3000)
    return () => clearTimeout(t)
  }, [uid])

  useEffect(() => { if (uid) completarPendiente(uid).catch(() => {}) }, [uid])

  const esAnonimo = Boolean(sesion?.user?.is_anonymous)
  const cuentaReal = Boolean(sesion && !esAnonimo)

  const cerrarSesion = useCallback(async () => {
    await supabase.auth.signOut({ scope: 'local' })
    // En un teléfono compartido, la dirección no pasa a la siguiente cuenta
    setUbicacionState(null); guardarPref('ubicacion', null)
    setPerfil(null)
    const { data } = await supabase.auth.signInAnonymously()
    setSesion(data?.session ?? null)
    if (data?.session) await cargarPerfil(data.session.user.id)
  }, [cargarPerfil])

  const setUbicacion = useCallback((u) => {
    setUbicacionState(u)
    guardarPref('ubicacion', u)
    // Con autorización, también queda en el perfil; sin ella, solo en este teléfono
    if (uid && u) estaAutorizado().then((si) => si && supabase.from('perfiles').update({ colonia_id: u.colonia_id, pasaje: u.pasaje, casa: u.casa || null, lat: u.lat ?? null, lng: u.lng ?? null, referencia: u.referencia || null, nombre: u.nombre || null, telefono: u.telefono || null }).eq('id', uid).then(() => {})).catch(() => {})
  }, [uid])

  // Si el vecino inició sesión en otro teléfono, recupera su dirección del perfil
  useEffect(() => {
    if (!ubicacion && perfil?.colonia_id) {
      const u = { colonia_id: perfil.colonia_id, pasaje: perfil.pasaje ?? '', casa: perfil.casa ?? '', lat: perfil.lat ?? null, lng: perfil.lng ?? null, referencia: perfil.referencia ?? '', nombre: perfil.nombre ?? '', telefono: perfil.telefono ?? '' }
      setUbicacionState(u)
      guardarPref('ubicacion', u)
    }
  }, [perfil, ubicacion])

  const setVerVecinas = useCallback((v) => { setVerVecinasState(v); guardarPref('vecinas', v) }, [])

  // ---------- carrito ----------
  const setCarrito = useCallback((c) => { setCarritoState(c); guardarPref('carrito', c) }, [])
  const vaciarCarrito = useCallback(() => setCarrito(CARRITO_VACIO), [setCarrito])

  /** Devuelve false si el carrito es de otro comercio (la UI pregunta antes de reemplazar). */
  const agregar = useCallback((comercio, producto, { reemplazar = false } = {}) => {
    if (carrito.comercio_id && carrito.comercio_id !== comercio.id && carrito.items.length && !reemplazar) return false
    const base = carrito.comercio_id === comercio.id ? carrito.items : []
    const existe = base.find((i) => i.producto_id === producto.id)
    if (producto.stock != null && (existe?.cantidad ?? 0) + 1 > producto.stock) {
      avisar(`Solo quedan ${producto.stock}`, 'error')
      return true
    }
    const items = existe
      ? base.map((i) => (i.producto_id === producto.id ? { ...i, cantidad: i.cantidad + 1 } : i))
      : [...base, { producto_id: producto.id, nombre: producto.nombre, precio: Number(producto.precio), cantidad: 1, incluye_envio_gratis: producto.incluye_envio_gratis, stock: producto.stock }]
    setCarrito({ comercio_id: comercio.id, items })
    return true
  }, [carrito, setCarrito, avisar])

  /** Agrega varios productos con su cantidad (respeta el stock). false si el carrito es de otro comercio. */
  const agregarVarios = useCallback((comercio, lineas, { reemplazar = false } = {}) => {
    if (carrito.comercio_id && carrito.comercio_id !== comercio.id && carrito.items.length && !reemplazar) return false
    let items = carrito.comercio_id === comercio.id ? [...carrito.items] : []
    for (const { producto, cantidad } of lineas) {
      const existe = items.find((i) => i.producto_id === producto.id)
      const tope = producto.stock ?? Infinity
      const nueva = Math.min((existe?.cantidad ?? 0) + Math.max(1, cantidad || 1), tope)
      if (nueva <= 0) continue
      items = existe
        ? items.map((i) => (i.producto_id === producto.id ? { ...i, cantidad: nueva } : i))
        : [...items, { producto_id: producto.id, nombre: producto.nombre, precio: Number(producto.precio), cantidad: nueva, incluye_envio_gratis: producto.incluye_envio_gratis, stock: producto.stock }]
    }
    if (items.length) setCarrito({ comercio_id: comercio.id, items })
    return true
  }, [carrito, setCarrito])

  const cambiarCantidad = useCallback((productoId, delta) => {
    const items = carrito.items
      .map((i) => {
        if (i.producto_id !== productoId) return i
        const nueva = i.cantidad + delta
        if (i.stock != null && nueva > i.stock) return i
        return { ...i, cantidad: nueva }
      })
      .filter((i) => i.cantidad > 0)
    setCarrito(items.length ? { ...carrito, items } : CARRITO_VACIO)
  }, [carrito, setCarrito])

  // zona = donde el vecino está mirando: su visita (si usó su ubicación fuera de casa) o su casa
  const zona = visita ?? ubicacion
  const coloniaPorId = useMemo(() => ({ ...coloniasExtra, ...Object.fromEntries(colonias.map((c) => [c.id, c])) }), [colonias, coloniasExtra])
  // La casa o la visita en una colonia que no está cargada: se trae
  useEffect(() => {
    const faltan = [ubicacion?.colonia_id, visita?.colonia_id].filter((id) => id && !coloniaPorId[id])
    if (faltan.length && colonias.length) cargarColonias(faltan).catch(() => {})
  }, [ubicacion?.colonia_id, visita?.colonia_id, coloniaPorId, colonias.length, cargarColonias])
  const anillo = useCallback((coloniaComercio) => anilloEntre(coloniaPorId, zona?.colonia_id, coloniaComercio), [coloniaPorId, zona?.colonia_id])
  /** Anillo desde una colonia dada (p. ej. la casa, para cobrar el envío aunque esté de visita). */
  const anilloDesde = useCallback((origen, coloniaComercio) => anilloEntre(coloniaPorId, origen, coloniaComercio), [coloniaPorId])
  // Taxonomía: subcategoría por slug y por id, con su categoría
  const taxonomia = useMemo(() => {
    const catPorId = Object.fromEntries(taxo.categorias.map((c) => [c.id, c]))
    const subs = taxo.subcategorias.map((s) => ({ ...s, categoria: catPorId[s.categoria_id] }))
    return {
      categorias: taxo.categorias,
      subcategorias: subs,
      subPorSlug: Object.fromEntries(subs.map((s) => [s.slug, s])),
      subPorId: Object.fromEntries(subs.map((s) => [s.id, s])),
    }
  }, [taxo])

  const misNegocios = useMisNegociosEstado({ uid, perfil, ubicacion: zona })
  // Interruptor general de reseñas (Admin → Reseñas): apagado = sin estrellas ni reseñas
  const { resenasActivas } = useConfigRed()

  const valor = {
    listo, errorSesion, sesion, perfil, recargarPerfil: () => cargarPerfil(uid), esAnonimo, cuentaReal, cerrarSesion,
    colonias, coloniaPorId, cargarColonias, taxonomia, ubicacion, setUbicacion, visita, setVisita, zona, verVecinas, setVerVecinas, anillo, anilloDesde,
    carrito, setCarrito, vaciarCarrito, agregar, agregarVarios, cambiarCantidad,
    toast, avisar, perfilNegocio, abrirPerfil, resenasActivas,
    ...misNegocios,
  }
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>
}

export function useApp() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useApp fuera de AppProvider')
  return c
}
