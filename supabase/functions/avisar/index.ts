// Función "avisar": manda avisos al teléfono (aunque la app esté cerrada).
// La app la llama después de: mandar un mensaje en el chat, hacer un pedido o cambiarle el estado.
// Quien la llama tiene que ser parte del pedido; los avisos van a los demás participantes.
// Las llaves VAPID se crean solas la primera vez y se guardan en claves_push (solo el servidor las lee).
import { createClient } from 'npm:@supabase/supabase-js@2'
import * as webpush from 'jsr:@negrel/webpush@0.5.0'

const URL_SB = Deno.env.get('SUPABASE_URL')!
const SERVICIO = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!
const CONTACTO = 'mailto:avisos@red-vecinal.online'
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const db = createClient(URL_SB, SERVICIO, { auth: { persistSession: false } })

let servidor: webpush.ApplicationServer | null = null
async function llaves() {
  const { data } = await db.from('claves_push').select('publica, llaves_jwk').eq('id', 1).maybeSingle()
  if (data) return data
  const k = await webpush.generateVapidKeys({ extractable: true })
  const fila = { id: 1, publica: await webpush.exportApplicationServerKey(k), llaves_jwk: await webpush.exportVapidKeys(k) }
  await db.from('claves_push').upsert(fila, { onConflict: 'id', ignoreDuplicates: true })
  const { data: otra } = await db.from('claves_push').select('publica, llaves_jwk').eq('id', 1).single()
  return otra
}
async function appServer() {
  if (servidor) return servidor
  const l = await llaves()
  const vapidKeys = await webpush.importVapidKeys(l!.llaves_jwk, { extractable: false })
  servidor = await webpush.ApplicationServer.new({ contactInformation: CONTACTO, vapidKeys })
  return servidor
}

// detalle: lo que se lee en la bandeja; en el teléfono el aviso va corto
type Aviso = { titulo: string; cuerpo: string; url: string; etiqueta: string; detalle?: string; llamada?: boolean }
const CORTO = 'Tocá para verlo'
const VOZ = '🎤 Nota de voz'

// Con "negocio", el aviso es para quien atiende ese negocio: al tocarlo abre ese, no el último que usó.
async function mandar(perfiles: (string | null | undefined)[], original: Aviso, negocio?: { id: string; nombre: string }) {
  const ids = [...new Set(perfiles.filter(Boolean))] as string[]
  if (!ids.length) return 0
  const enlace = new URL(original.url, 'https://red')
  if (negocio) enlace.searchParams.set('negocio', negocio.id)
  enlace.searchParams.set('aviso', original.etiqueta)
  const url = enlace.pathname + enlace.search
  // Queda en la bandeja aunque no tenga avisos en el teléfono
  await db.rpc('guardar_notificacion', { p_perfiles: ids, p_aviso: { ...original, cuerpo: original.detalle ?? original.cuerpo, url, negocio_id: negocio?.id ?? '', negocio_nombre: negocio?.nombre ?? null } })
  const aviso = { titulo: original.titulo, cuerpo: original.cuerpo, etiqueta: original.etiqueta, url, ...(original.llamada ? { llamada: true } : {}) }
  const { data: subs } = await db.from('suscripciones_push').select('endpoint, p256dh, auth').in('perfil_id', ids)
  if (!subs?.length) return 0
  const as = await appServer()
  let ok = 0
  await Promise.all(subs.map(async (s) => {
    try {
      await as.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } })
        .pushTextMessage(JSON.stringify(aviso), { urgency: webpush.Urgency.High, ttl: original.llamada ? 45 : 3600 })
      ok++
      await db.from('suscripciones_push').update({ usada_at: new Date().toISOString() }).eq('endpoint', s.endpoint)
    } catch (e) {
      const st = (e as webpush.PushMessageError)?.response?.status
      if (st === 404 || st === 410) await db.from('suscripciones_push').delete().eq('endpoint', s.endpoint)
    }
  }))
  return ok
}

// Solo una vez por evento
async function primeraVez(clave: string) {
  const { error } = await db.from('push_enviados').insert({ clave })
  return !error
}

async function equipoDe(comercioId: string) {
  const { data: c } = await db.from('comercios').select('owner_id, nombre, subcategoria').eq('id', comercioId).single()
  const { data: emp } = await db.from('empleados_comercio').select('user_id').eq('comercio_id', comercioId).eq('estado', 'activo')
  const { data: sub } = await db.from('subcategorias').select('flujo').eq('slug', c?.subcategoria ?? '').maybeSingle()
  // Como le dice cada negocio a lo que le piden
  const [nuevo, cancelado] = sub?.flujo === 'encargo' ? ['Nuevo encargo', 'Encargo cancelado'] : sub?.flujo === 'cotizacion_servicio' ? ['Nueva solicitud', 'Solicitud cancelada'] : ['Nuevo pedido', 'Pedido cancelado']
  return { id: comercioId, nuevo, cancelado, nombre: c?.nombre ?? 'el negocio', ids: [c?.owner_id, ...(emp ?? []).map((e) => e.user_id)] }
}

const usd = (n: unknown) => `$${Number(n ?? 0).toFixed(2)}`

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const cuerpo = await req.json().catch(() => ({}))
    // Llave pública (crea las llaves si todavía no existen)
    if (cuerpo.tipo === 'clave') return json({ publica: (await llaves())!.publica })

    const yo = createClient(URL_SB, ANON, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false } })
    const { data: u } = await yo.auth.getUser()
    const uid = u?.user?.id
    if (!uid) return json({ error: 'Sin sesión' }, 401)

    if (cuerpo.tipo === 'mensaje') {
      const { data: m } = await db.from('mensajes_pedido').select('*').eq('id', cuerpo.id).single()
      if (!m || m.autor_id !== uid || Date.now() - new Date(m.created_at).getTime() > 5 * 60e3) return json({ enviados: 0 })
      if (!(await primeraVez(`m:${m.id}`))) return json({ enviados: 0 })
      const { data: p } = await db.from('pedidos').select('id, cliente_id, repartidor_id, comercio_id').eq('id', m.pedido_id).single()
      const eq = await equipoDe(p!.comercio_id)
      const texto = m.texto ?? VOZ
      const base = { titulo: `💬 ${m.autor ?? 'Mensaje'}`, cuerpo: texto, etiqueta: `chat-${p!.id}` }
      let n = 0
      if (p!.cliente_id !== uid) n += await mandar([p!.cliente_id], { ...base, url: `/mis-pedidos?chat=${p!.id}` })
      if (p!.repartidor_id && p!.repartidor_id !== uid) n += await mandar([p!.repartidor_id], { ...base, url: `/repartidor?chat=${p!.id}` })
      n += await mandar(eq.ids.filter((x) => x !== uid && x !== p!.cliente_id && x !== p!.repartidor_id), { ...base, url: `/mostrador?chat=${p!.id}` }, eq)
      return json({ enviados: n })
    }

    if (cuerpo.tipo === 'pedido') {
      const { data: p } = await db.from('pedidos').select('*').eq('id', cuerpo.id).single()
      if (!p) return json({ enviados: 0 })
      const eq = await equipoDe(p.comercio_id)
      const participa = p.cliente_id === uid || p.repartidor_id === uid || eq.ids.includes(uid)
      if (!participa) return json({ error: 'Este pedido no es tuyo' }, 403)
      if (!(await primeraVez(`p:${p.id}:${p.estado}`))) return json({ enviados: 0 })
      const cliente = (url: string, titulo: string, txt: string) => mandar([p.cliente_id], { titulo, cuerpo: txt, url, etiqueta: `pedido-${p.id}` })
      const mio = `/mis-pedidos?nuevo=${p.id}`
      let n = 0
      switch (p.estado) {
        case 'recibido':
          n += await mandar(eq.ids.filter((x) => x !== uid), { titulo: `🛎️ ${eq.nuevo}`, cuerpo: CORTO, detalle: `${p.cliente_nombre || 'Un vecino'} · ${usd(p.total)} · ${p.tipo_entrega === 'domicilio' ? 'a domicilio' : 'pasa a traer'}`, url: '/mostrador', etiqueta: `pedido-${p.id}` }, eq)
          break
        case 'preparando': n += await cliente(mio, `👩‍🍳 ${eq.nombre}`, 'Ya están preparando tu pedido'); break
        case 'listo':
          n += await cliente(mio, `✅ ${eq.nombre}`, p.tipo_entrega === 'retiro' ? `Tu pedido está listo. Código para retirar: ${p.codigo_retiro}` : 'Tu pedido está listo y pronto sale')
          if (p.repartidor_id && p.repartidor_id !== uid) n += await mandar([p.repartidor_id], { titulo: '📦 Listo para recoger', cuerpo: `${eq.nombre}: el pedido de ${p.cliente_nombre || 'un vecino'} ya está listo`, url: '/repartidor', etiqueta: `rep-${p.id}` })
          break
        case 'en_camino': n += await cliente(mio, '🛵 Tu pedido va en camino', `${p.repartidor_nombre || eq.nombre} ya va para tu casa`); break
        case 'entregado': if (p.cliente_id !== uid) n += await cliente(mio, `🎉 ${eq.nombre}`, 'Pedido entregado. ¡Gracias por comprar en el vecindario!'); break
        case 'cancelado':
          if (p.cliente_id === uid) n += await mandar(eq.ids, { titulo: `❌ ${eq.cancelado}`, cuerpo: CORTO, detalle: `${p.cliente_nombre || 'Un vecino'} · ${usd(p.total)}`, url: '/mostrador', etiqueta: `pedido-${p.id}` }, eq)
          else n += await cliente(mio, `❌ ${eq.nombre}`, `Se canceló tu pedido${p.motivo_cancelacion ? `: ${p.motivo_cancelacion}` : ''}`)
          if (p.repartidor_id && p.repartidor_id !== uid) n += await mandar([p.repartidor_id], { titulo: '❌ Entrega cancelada', cuerpo: `${eq.nombre} canceló el pedido de ${p.cliente_nombre || 'un vecino'}`, url: '/repartidor', etiqueta: `rep-${p.id}` })
          break
      }
      return json({ enviados: n })
    }
    if (cuerpo.tipo === 'cambio') {
      const { data: p } = await db.from('pedidos').select('*').eq('id', cuerpo.id).single()
      if (!p) return json({ enviados: 0 })
      const eq = await equipoDe(p.comercio_id)
      const esCliente = p.cliente_id === uid
      if (!esCliente && !eq.ids.includes(uid)) return json({ error: 'Este pedido no es tuyo' }, 403)
      if (!(await primeraVez(`c:${p.id}:${p.modificado_at ?? ''}:${p.solicitud_at ?? ''}:${p.solicitud_respuesta ?? ''}:${esCliente}`))) return json({ enviados: 0 })
      const mio = `/mis-pedidos?nuevo=${p.id}`
      const vecino = p.cliente_nombre || 'Un vecino'
      let n = 0
      if (!esCliente && p.propuesta_comercio) {
        n = await mandar([p.cliente_id], { titulo: `✏️ ${eq.nombre} te propone un cambio`, cuerpo: `${p.propuesta_comercio.detalle}. Tocá para aceptarlo o no.`, url: mio, etiqueta: `pedido-${p.id}` })
      } else if (esCliente && p.solicitud_cliente) {
        n = await mandar(eq.ids.filter((x) => x !== uid), { titulo: p.solicitud_cliente === 'cancelar' ? '🙋 Piden cancelar un pedido' : '🙋 Piden cambiar un pedido', cuerpo: CORTO, detalle: `${vecino}${p.solicitud_motivo ? ` · ${p.solicitud_motivo}` : ''}`, url: '/mostrador', etiqueta: `pedido-${p.id}` }, eq)
      } else if (esCliente) {
        n = await mandar(eq.ids.filter((x) => x !== uid), { titulo: '✏️ Cambio en un pedido', cuerpo: CORTO, detalle: `${vecino} · ${p.ultimo_cambio || 'cambió su pedido'}`, url: '/mostrador', etiqueta: `pedido-${p.id}` }, eq)
      } else {
        n = await mandar([p.cliente_id], { titulo: `✏️ ${eq.nombre}`, cuerpo: p.solicitud_respuesta || p.ultimo_cambio || 'Respondió sobre tu pedido', url: mio, etiqueta: `pedido-${p.id}` })
      }
      return json({ enviados: n })
    }
    if (cuerpo.tipo === 'anticipo') {
      const { data: a } = await db.from('anticipos').select('*').eq('id', cuerpo.id).single()
      if (!a) return json({ enviados: 0 })
      const eq = await equipoDe(a.comercio_id)
      const { data: yoPerfil } = await db.from('perfiles').select('rol').eq('id', uid).single()
      const esAdmin = yoPerfil?.rol === 'admin'
      const esCliente = a.cliente_id === uid
      if (!esCliente && !eq.ids.includes(uid) && !esAdmin) return json({ error: 'No es tuyo' }, 403)
      if (!(await primeraVez(`a:${a.id}:${a.estado}:${a.actualizado_at}`))) return json({ enviados: 0 })
      const { data: p } = await db.from('pedidos').select('cliente_nombre').eq('id', a.pedido_id).single()
      const vecino = p?.cliente_nombre || 'El vecino'
      const mio = `/mis-pedidos?nuevo=${a.pedido_id}`
      const alVecino = (titulo: string, txt: string) => mandar([a.cliente_id], { titulo, cuerpo: txt, url: mio, etiqueta: `anticipo-${a.id}` })
      const alNegocio = (titulo: string, txt: string) => mandar(eq.ids.filter((x) => x !== uid), { titulo, cuerpo: txt, url: '/mostrador', etiqueta: `anticipo-${a.id}` }, eq)
      let n = 0
      switch (a.estado) {
        case 'solicitado': n = await alVecino(`💵 ${eq.nombre} te pide un anticipo`, `${usd(a.monto)}${a.nota ? ` · ${a.nota}` : ''}. Tocá para responder.`); break
        case 'pagado': n = await alNegocio(`💵 ${vecino} pagó el anticipo`, `${usd(a.monto)} por ${a.metodo}. Confirmá si te llegó.`); break
        case 'rechazado': n = await alNegocio(`💵 ${vecino} no quiere dar anticipo`, 'Podés hacer el pedido igual o cancelarlo.'); break
        case 'confirmado': n = await alVecino(`💵 ${eq.nombre} recibió tu anticipo`, `${usd(a.monto)} confirmados ✓`); break
        case 'devuelto': n = await alVecino(`💵 ${eq.nombre} dice que te devolvió el anticipo`, `Si no te llegó, reclamalo en la app.`); break
        case 'por_devolver': n = esAdmin
          ? (await alNegocio('⚖️ Red Vecinal resolvió un reclamo', `Tenés que devolver ${usd(a.monto_devolver)} en 48 h.`)) + (await alVecino('⚖️ Red Vecinal resolvió tu reclamo', a.resolucion || 'El negocio te tiene que devolver el anticipo.'))
          : 0; break
        case 'en_reclamo': n = esCliente ? await alNegocio(`⚠️ ${vecino} abrió un reclamo del anticipo`, a.reclamo || '') : await alVecino(`⚠️ ${eq.nombre} abrió un reclamo del anticipo`, a.reclamo || ''); break
        case 'resuelto': n = (await alVecino('⚖️ Red Vecinal resolvió el reclamo', a.resolucion || '')) + (await alNegocio('⚖️ Red Vecinal resolvió el reclamo', a.resolucion || '')); break
      }
      return json({ enviados: n })
    }
    // "Ya hay…" y "Voy pasando": a quien tocó Avisame. Máximo 2 por negocio al día, de 5 AM a 9 PM.
    // Al entrar el ambulante a una zona también avisa a quien apartó ahí.
    if (cuerpo.tipo === 'anuncio') {
      const { data: a } = await db.from('anuncios').select('*, comercios(nombre), rutas_ambulantes(nombre, owner_id)').eq('id', cuerpo.id).single()
      if (!a || a.estado !== 'activo') return json({ enviados: 0 })
      const mio = a.ruta_id ? a.rutas_ambulantes?.owner_id === uid : (await equipoDe(a.comercio_id)).ids.includes(uid)
      if (!mio) return json({ error: 'No es tuyo' }, 403)
      const negocio = a.ruta_id ?? a.comercio_id
      const nombre = a.comercios?.nombre ?? a.rutas_ambulantes?.nombre ?? 'Red Vecinal'
      let n = 0
      if (a.ruta_id) {
        const { data: aps } = await db.from('apartados').select('id, cliente_id, producto, cantidad').eq('ruta_id', a.ruta_id).eq('estado', 'apartado').eq('colonia_id', a.zona)
        for (const x of aps ?? []) if (await primeraVez(`ac:${x.id}`)) n += await mandar([x.cliente_id], { titulo: `📍 ${nombre} ya está en tu zona`, cuerpo: `Lleva lo que apartaste: ${x.cantidad} ${x.producto}`, url: '/', etiqueta: `apartado-${x.id}` })
      }
      const hora = Number(new Date().toLocaleTimeString('en-GB', { timeZone: 'America/El_Salvador', hour: '2-digit', hour12: false }).slice(0, 2)) % 24
      if (hora < 5 || hora >= 21) return json({ enviados: n })
      const { data: seg } = await db.from('seguidores').select('perfil_id').eq('negocio_id', negocio)
      let ids = (seg ?? []).map((x) => x.perfil_id).filter((x) => x !== uid)
      if (a.ruta_id && ids.length) {
        const { data: per } = await db.from('perfiles').select('id').in('id', ids).eq('colonia_id', a.zona)
        ids = (per ?? []).map((x) => x.id)
      }
      if (!ids.length) return json({ enviados: n })
      const dia = new Date().toLocaleDateString('en-CA', { timeZone: 'America/El_Salvador' })
      // Los negocios: 2 al día. El ambulante: 1 por zona al día
      const cupo = a.ruta_id ? await primeraVez(`an:${negocio}:${dia}:${a.zona}`) : (await primeraVez(`an:${negocio}:${dia}:1`)) || (await primeraVez(`an:${negocio}:${dia}:2`))
      if (!cupo) return json({ enviados: n })
      const texto: Record<string, string> = { recien_hecho: `Recién hecho: ${a.producto}`, ya_hay: `Ya hay ${a.producto}`, encargo: `${a.producto} por encargo`, espacio_libre: `Espacio libre: ${a.producto}`, voy_pasando: `${a.producto}, pasando ahora por tu zona` }
      n += await mandar(ids, { titulo: `📣 ${nombre}`, cuerpo: texto[a.tipo] ?? a.producto, url: '/', etiqueta: `anuncio-${negocio}` })
      return json({ enviados: n })
    }
    if (cuerpo.tipo === 'apartado') {
      const { data: x } = await db.from('apartados').select('*, rutas_ambulantes(nombre, owner_id)').eq('id', cuerpo.id).single()
      if (!x) return json({ enviados: 0 })
      const dueno = x.rutas_ambulantes?.owner_id
      if (uid !== dueno && uid !== x.cliente_id) return json({ error: 'No es tuyo' }, 403)
      if (!(await primeraVez(`ap:${x.id}:${x.estado}`))) return json({ enviados: 0 })
      if (x.estado === 'apartado' && uid === x.cliente_id) return json({ enviados: await mandar([dueno], { titulo: '🛎️ Nuevo pedido', cuerpo: CORTO, detalle: `${x.cantidad} ${x.producto} · ${x.cliente_nombre || 'Un vecino'}`, url: '/ambulante', etiqueta: `apartado-${x.id}` }) })
      if (x.estado === 'cancelado' && uid === x.cliente_id) return json({ enviados: await mandar([dueno], { titulo: '❌ Pedido cancelado', cuerpo: CORTO, detalle: `${x.cantidad} ${x.producto}`, url: '/ambulante', etiqueta: `apartado-${x.id}` }) })
      if (x.estado === 'no_llego' && uid === dueno) return json({ enviados: await mandar([x.cliente_id], { titulo: `${x.rutas_ambulantes?.nombre ?? 'El vendedor'} hoy no llega a tu zona`, cuerpo: `Ya no esperés tus ${x.cantidad} ${x.producto}.`, url: '/', etiqueta: `apartado-${x.id}` }) })
      return json({ enviados: 0 })
    }
    if (cuerpo.tipo === 'cita') {
      const { data: c } = await db.from('citas').select('*').eq('id', cuerpo.id).single()
      if (!c) return json({ enviados: 0 })
      const eq = await equipoDe(c.comercio_id)
      const esCliente = c.cliente_id === uid
      if (!esCliente && !eq.ids.includes(uid)) return json({ error: 'No es tuyo' }, 403)
      if (!(await primeraVez(`t:${c.id}:${c.estado}`))) return json({ enviados: 0 })
      const cuando = `${new Date(`${c.fecha}T${c.hora_inicio}-06:00`).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}`
      const etiqueta = `turno-${c.id}`
      const alNegocio = (titulo: string) => mandar(eq.ids.filter((x) => x !== uid), { titulo, cuerpo: CORTO, detalle: `${c.cliente_nombre || 'Un vecino'} · ${c.servicio_nombre} · ${cuando}`, url: '/mostrador?ver=agenda', etiqueta }, eq)
      const alVecino = (titulo: string) => mandar([c.cliente_id], { titulo, cuerpo: `${c.servicio_nombre} · ${cuando}`, url: '/mis-pedidos', etiqueta })
      if (esCliente && c.estado === 'pendiente') return json({ enviados: await alNegocio('📅 Nueva cita') })
      if (esCliente && c.estado === 'cancelada') return json({ enviados: await alNegocio('❌ Cita cancelada') })
      if (!esCliente && c.estado === 'confirmada') return json({ enviados: await alVecino(`📅 ${eq.nombre} confirmó tu cita`) })
      if (!esCliente && c.estado === 'cancelada') return json({ enviados: await alVecino(`❌ ${eq.nombre} canceló tu cita`) })
      return json({ enviados: 0 })
    }
    // Reagendar una cita (050)
    if (cuerpo.tipo === 'cambio_cita') {
      const { data: c } = await db.from('citas').select('*').eq('id', cuerpo.id).single()
      if (!c?.cambio_at) return json({ enviados: 0 })
      const eq = await equipoDe(c.comercio_id)
      const esCliente = c.cliente_id === uid
      if (!esCliente && !eq.ids.includes(uid)) return json({ error: 'No es tuyo' }, 403)
      if (!(await primeraVez(`cc:${c.id}:${c.cambio_at}`))) return json({ enviados: 0 })
      const cuando = (f: string, h: string) => new Date(`${f}T${h}-06:00`).toLocaleString('es-SV', { timeZone: 'America/El_Salvador', weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })
      const etiqueta = `turno-${c.id}`
      if (esCliente && (c.cambio_estado === 'pedido' || (!c.cambio_estado && c.estado === 'pendiente'))) {
        const pide = c.cambio_estado === 'pedido'
        return json({ enviados: await mandar(eq.ids.filter((x) => x !== uid), { titulo: pide ? '📅 Piden cambiar una cita' : '📅 Cambió la hora de una cita', cuerpo: CORTO, detalle: `${c.cliente_nombre || 'Un vecino'} · ${pide ? cuando(c.cambio_fecha, c.cambio_hora) : cuando(c.fecha, c.hora_inicio)}`, url: '/mostrador?ver=agenda', etiqueta }, eq) })
      }
      if (!esCliente && ['aceptado', 'rechazado'].includes(c.cambio_estado)) return json({ enviados: await mandar([c.cliente_id], { titulo: c.cambio_estado === 'aceptado' ? `✅ ${eq.nombre} aceptó el cambio` : `${eq.nombre} no puede a esa hora`, cuerpo: `${c.cambio_estado === 'aceptado' ? 'Tu cita es' : 'Tu cita sigue'} el ${cuando(c.fecha, c.hora_inicio)}`, url: '/mis-pedidos', etiqueta }) })
      return json({ enviados: 0 })
    }
    // Apelar una reseña (052). Nunca se le dice al negocio quién la escribió.
    if (cuerpo.tipo === 'apelacion') {
      const { data: a } = await db.from('apelaciones_resena').select('*, resenas(autor_id)').eq('id', cuerpo.id).single()
      if (!a || (a.estado === 'pendiente' ? a.creada_por : a.resuelta_por) !== uid || !(await primeraVez(`ap:${a.id}:${a.estado}:${a.updated_at}`))) return json({ enviados: 0 })
      const eq = await equipoDe(a.comercio_id)
      const etiqueta = `apelacion-${a.id}`
      if (a.estado === 'pendiente') {
        const { data: ad } = await db.from('perfiles').select('id').eq('rol', 'admin')
        return json({ enviados: await mandar((ad ?? []).map((x) => x.id), { titulo: '⚖️ Apelaron una reseña', cuerpo: CORTO, detalle: eq.nombre, url: '/admin?ver=apeladas', etiqueta }) })
      }
      const quitada = a.estado === 'se_quita'
      let n = await mandar([eq.ids[0]], { titulo: quitada ? '✅ Se quitó la reseña' : 'La reseña se queda', cuerpo: CORTO, detalle: quitada ? 'Ya no cuenta en tus estrellas' : 'La revisamos y cumple las reglas', url: '/mostrador?ver=numeros', etiqueta }, eq)
      if (quitada) n += await mandar([a.resenas.autor_id], { titulo: 'Quitamos tu reseña', cuerpo: CORTO, detalle: `${eq.nombre} · Podés corregirla`, url: `/negocio/${a.comercio_id}`, etiqueta: `resena-${a.resena_id}` })
      return json({ enviados: n })
    }
    // Reportes (055). A la persona reportada nunca se le dice quién reportó.
    if (cuerpo.tipo === 'reporte') {
      const { data: c } = await db.from('contenido_por_revisar').select('*').eq('id', cuerpo.id).maybeSingle()
      if (!c || c.estado !== 'pendiente') return json({ enviados: 0 })
      const { data: rs } = await db.from('reportes_contenido').select('motivo, reportado_por').eq('tabla', c.tabla).eq('ref', c.ref).eq('visto', false).order('created_at', { ascending: false })
      const mio = rs?.find((r) => r.reportado_por === uid)
      if (!mio || !(await primeraVez(`rep:${c.id}:${uid}:${c.foto ?? ''}`))) return json({ enviados: 0 })
      const DONDE: Record<string, string> = { productos_servicios: 'Producto', comercios: 'Negocio', venta_garaje: 'Venta de garaje', trabajos: 'Trabajo', rutas_ambulantes: 'Vendedor ambulante' }
      const MOTIVO: Record<string, string> = { ilegal: 'algo ilegal', sexual: 'contenido sexual', estafa: 'estafa', acoso: 'acoso', otro: 'otra cosa' }
      const { data: ad } = await db.from('perfiles').select('id').eq('rol', 'admin').eq('estado', 'activo')
      let n = await mandar((ad ?? []).map((x) => x.id), { titulo: '🚩 Nuevo reporte', cuerpo: CORTO, detalle: `${DONDE[c.tabla] ?? (c.foto ? 'Foto en un chat' : 'Chat')} · ${MOTIVO[mio.motivo]}`, url: '/admin?ver=contenido', etiqueta: `reporte-${c.id}` })
      if (c.oculto && (await primeraVez(`oculto:${c.id}`))) n += await mandar([c.autor_id], { titulo: 'Tu publicación está en revisión', cuerpo: CORTO, detalle: 'Varias personas la reportaron. No se ve hasta que la revisemos.', url: '/notificaciones', etiqueta: `revision-${c.id}` })
      return json({ enviados: n })
    }
    if (cuerpo.tipo === 'contenido') {
      const { data: yo } = await db.from('perfiles').select('rol, estado').eq('id', uid).maybeSingle()
      const { data: c } = await db.from('contenido_por_revisar').select('*').eq('id', cuerpo.id).maybeSingle()
      if (yo?.rol !== 'admin' || yo.estado !== 'activo' || c?.estado !== 'quitado' || !(await primeraVez(`quitado:${c.id}`))) return json({ enviados: 0 })
      return json({ enviados: await mandar([c.autor_id], { titulo: 'Quitamos tu publicación', cuerpo: CORTO, detalle: 'No cumple las Condiciones de Red Vecinal. Si es un error, escribinos desde “Reportar un problema”.', url: '/notificaciones', etiqueta: `revision-${c.id}` }) })
    }
    // Trabajos que publica un vecino (040)
    if (cuerpo.tipo === 'trabajo') {
      const { data: t } = await db.from('trabajos').select('*').eq('id', cuerpo.id).single()
      if (!t || t.cliente_id !== uid || t.estado !== 'abierto' || !(await primeraVez(`tr:${t.id}`))) return json({ enviados: 0 })
      const { data: coms } = await db.rpc('oficios_para_trabajo', { p_trabajo: t.id })
      let n = 0
      for (const id of coms ?? []) {
        const eq = await equipoDe(id)
        n += await mandar(eq.ids.filter((x) => x !== uid), { titulo: '🔨 Nueva solicitud', cuerpo: CORTO, detalle: t.descripcion.slice(0, 140), url: '/mostrador?ver=trabajos', etiqueta: `trabajo-${t.id}-${id}` }, eq)
      }
      return json({ enviados: n })
    }
    if (cuerpo.tipo === 'mensaje_trabajo') {
      const { data: m } = await db.from('mensajes_trabajo').select('*, trabajos(cliente_id)').eq('id', cuerpo.id).single()
      if (!m || m.autor_id !== uid || Date.now() - new Date(m.created_at).getTime() > 5 * 60e3 || !(await primeraVez(`mt:${m.id}`))) return json({ enviados: 0 })
      const eq = await equipoDe(m.comercio_id)
      const hablar = `hablar=${m.trabajo_id}_${m.comercio_id}`
      const etiqueta = `chat-trabajo-${m.trabajo_id}-${m.comercio_id}`
      if (m.rol === 'comercio') return json({ enviados: await mandar([m.trabajos.cliente_id], { titulo: `💬 ${eq.nombre ?? 'Mensaje'}`, cuerpo: m.texto ?? VOZ, url: `/?ver=servicios&${hablar}`, etiqueta }) })
      return json({ enviados: await mandar(eq.ids.filter((x) => x !== uid), { titulo: '💬 Mensaje del vecino', cuerpo: m.texto ?? VOZ, url: `/mostrador?ver=trabajos&${hablar}`, etiqueta }, eq) })
    }
    // Piden ver el teléfono del vecino, o él lo autorizó (045)
    if (cuerpo.tipo === 'telefono') {
      const { data: t } = await db.from('permisos_telefono').select('*').eq('id', cuerpo.id).single()
      if (!t) return json({ enviados: 0 })
      const eq = await equipoDe(t.comercio_id)
      const esCliente = t.cliente_id === uid
      if (!esCliente && !eq.ids.includes(uid)) return json({ error: 'No es tuyo' }, 403)
      if (!(await primeraVez(`tel:${t.id}:${t.estado}`))) return json({ enviados: 0 })
      const chat = t.tipo === 'dias' ? `hablardias=${t.ref_id}` : `hablar=${t.ref_id}_${t.comercio_id}`
      const etiqueta = `telefono-${t.id}`
      if (!esCliente && t.estado === 'pedido') return json({ enviados: await mandar([t.cliente_id], { titulo: '📞 Piden permiso para llamarte', cuerpo: CORTO, detalle: eq.nombre, url: `/?ver=servicios&${chat}`, etiqueta }) })
      if (esCliente && t.estado === 'autorizado' && t.pedido_por) return json({ enviados: await mandar(eq.ids.filter((x) => x !== uid), { titulo: '📞 Ya podés llamarle', cuerpo: CORTO, url: `/mostrador?ver=trabajos&${chat}`, etiqueta }, eq) })
      return json({ enviados: 0 })
    }
    // Pregunta a un oficio y su chat (048)
    if (cuerpo.tipo === 'mensaje_consulta') {
      const { data: m } = await db.from('mensajes_consulta').select('*, consultas(cliente_id, comercio_id, alias)').eq('id', cuerpo.id).single()
      if (!m || m.autor_id !== uid || Date.now() - new Date(m.created_at).getTime() > 5 * 60e3 || !(await primeraVez(`mc:${m.id}`))) return json({ enviados: 0 })
      const c = m.consultas
      const eq = await equipoDe(c.comercio_id)
      const hablar = `hablarpregunta=${m.consulta_id}`
      const etiqueta = `chat-consulta-${m.consulta_id}`
      if (m.rol === 'comercio') return json({ enviados: await mandar([c.cliente_id], { titulo: `💬 ${eq.nombre}`, cuerpo: m.texto ?? VOZ, url: `/?ver=servicios&${hablar}`, etiqueta }) })
      return json({ enviados: await mandar(eq.ids.filter((x) => x !== uid), { titulo: `💬 ${c.alias}`, cuerpo: m.texto ?? VOZ, url: `/mostrador?ver=trabajos&${hablar}`, etiqueta }, eq) })
    }
    // Llamada dentro de la app (048): suena, o quedó perdida. El segundo aviso reemplaza al primero.
    if (cuerpo.tipo === 'llamada') {
      const { data: l } = await db.from('llamadas').select('*').eq('id', cuerpo.id).single()
      if (!l || l.de_id !== uid || !['sonando', 'perdida'].includes(l.estado) || Date.now() - new Date(l.created_at).getTime() > 3 * 60e3 || !(await primeraVez(`ll:${l.id}:${l.estado}`))) return json({ enviados: 0 })
      const eq = await equipoDe(l.comercio_id)
      const chat = l.tipo === 'dias' ? `hablardias=${l.ref_id}` : l.tipo === 'consulta' ? `hablarpregunta=${l.ref_id}` : `hablar=${l.ref_id}_${l.comercio_id}`
      const suena = l.estado === 'sonando'
      const base = { titulo: suena ? `📞 Te llama ${l.de_nombre}` : `📞 Llamada perdida de ${l.de_nombre}`, cuerpo: suena ? 'Tocá para contestar' : CORTO, etiqueta: `llamada-${l.id}`, llamada: suena }
      if (l.de_rol === 'comercio') return json({ enviados: await mandar([l.cliente_id], { ...base, url: `/?ver=servicios&${chat}` }) })
      return json({ enviados: await mandar(eq.ids.filter((x) => x !== uid), { ...base, url: `/mostrador?ver=trabajos&${chat}` }, eq) })
    }
    if (cuerpo.tipo === 'mensaje_dias') {
      const { data: m } = await db.from('mensajes_dias').select('*, solicitudes_dias(cliente_id, comercio_id, alias)').eq('id', cuerpo.id).single()
      if (!m || m.autor_id !== uid || Date.now() - new Date(m.created_at).getTime() > 5 * 60e3 || !(await primeraVez(`md:${m.id}`))) return json({ enviados: 0 })
      const s = m.solicitudes_dias
      const eq = await equipoDe(s.comercio_id)
      const hablar = `hablardias=${m.solicitud_id}`
      const etiqueta = `chat-dias-${m.solicitud_id}`
      if (m.rol === 'comercio') return json({ enviados: await mandar([s.cliente_id], { titulo: `💬 ${eq.nombre}`, cuerpo: m.texto ?? VOZ, url: `/?ver=servicios&${hablar}`, etiqueta }) })
      return json({ enviados: await mandar(eq.ids.filter((x) => x !== uid), { titulo: `💬 ${s.alias}`, cuerpo: m.texto ?? VOZ, url: `/mostrador?ver=trabajos&${hablar}`, etiqueta }, eq) })
    }
    // Días pedidos a un oficio (041)
    if (cuerpo.tipo === 'dias') {
      const { data: s } = await db.from('solicitudes_dias').select('*').eq('id', cuerpo.id).single()
      if (!s) return json({ enviados: 0 })
      const eq = await equipoDe(s.comercio_id)
      const esCliente = s.cliente_id === uid
      if (!esCliente && !eq.ids.includes(uid)) return json({ error: 'No es tuyo' }, 403)
      const dia = (f: string) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-SV', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
      const cuales = (l: string[] | null) => (!l?.length ? 'Elegí otros días' : l.length === 1 ? dia(l[0]) : `${l.length} días, desde el ${dia(l[0])}`)
      const alVecino = (x: typeof s, titulo: string, detalle: string) => mandar([x.cliente_id], { titulo, cuerpo: CORTO, detalle: `${eq.nombre} · ${detalle}`, url: '/?ver=servicios', etiqueta: `dias-${x.id}` })
      let n = 0
      if (await primeraVez(`dias:${s.id}:${s.updated_at}`)) {
        if (esCliente) {
          const titulo = s.estado === 'pendiente' ? '📅 Nueva solicitud' : s.estado === 'aprobada' ? '✅ Aceptaron los días' : s.estado === 'cancelada' ? '❌ Solicitud cancelada' : null
          if (titulo) n += await mandar(eq.ids.filter((x) => x !== uid), { titulo, cuerpo: CORTO, detalle: `${s.alias} · ${cuales(s.dias)}`, url: '/mostrador?ver=trabajos', etiqueta: `dias-${s.id}` }, eq)
        } else if (s.estado === 'aprobada') n += await alVecino(s, '✅ Aprobaron tus días', cuales(s.dias))
        else if (s.estado === 'propuesta') n += await alVecino(s, '📅 Te proponen otros días', cuales(s.prop_dias))
        else if (s.estado === 'cancelada') n += await alVecino(s, '❌ No puede esos días', s.motivo || cuales(s.dias))
      }
      // A quienes se movió porque estos días se los llevó otro
      if (s.estado === 'aprobada') {
        const { data: mov } = await db.from('solicitudes_dias').select('*').eq('movida_por', s.id).eq('estado', 'propuesta')
        for (const x of mov ?? []) if (await primeraVez(`dias:${x.id}:${x.updated_at}`)) n += await alVecino(x, '📅 Te proponen otros días', cuales(x.prop_dias))
      }
      return json({ enviados: n })
    }
    if (cuerpo.tipo === 'propuesta') {
      const { data: p } = await db.from('propuestas').select('*, trabajos(cliente_id, descripcion)').eq('id', cuerpo.id).single()
      if (!p) return json({ enviados: 0 })
      const eq = await equipoDe(p.comercio_id)
      const esCliente = p.trabajos?.cliente_id === uid
      if (!esCliente && !eq.ids.includes(uid)) return json({ error: 'No es tuyo' }, 403)
      if (!(await primeraVez(`pr:${p.id}:${p.updated_at}`))) return json({ enviados: 0 })
      if (!esCliente && p.estado === 'enviada') return json({ enviados: await mandar([p.trabajos.cliente_id], { titulo: p.tipo === 'precio' ? '🔨 Te dieron precio' : '🔨 Quieren ir a ver tu trabajo', cuerpo: CORTO, detalle: eq.nombre, url: '/?ver=servicios', etiqueta: `propuesta-${p.id}` }) })
      const titulo = p.estado === 'aceptada' ? '✅ Aceptaron tu precio' : p.estado === 'enviada' && p.visita_ok ? '✅ Aceptaron tu visita' : null
      if (esCliente && titulo) return json({ enviados: await mandar(eq.ids.filter((x) => x !== uid), { titulo, cuerpo: CORTO, detalle: p.trabajos.descripcion.slice(0, 140), url: '/mostrador?ver=trabajos', etiqueta: `trabajo-${p.trabajo_id}-${p.comercio_id}` }, eq) })
      return json({ enviados: 0 })
    }
    return json({ error: 'Tipo no válido' }, 400)
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500)
  }
})
