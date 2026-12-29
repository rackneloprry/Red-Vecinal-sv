// Función "eliminar-cuenta": borra la cuenta de quien la llama (requisito de Google Play y App Store).
// 1) eliminar_datos_de(uid) revisa pendientes, anonimiza pedidos y turnos y desvincula sus negocios.
// 2) Borra las fotos privadas del DUI. 3) Borra el usuario: el resto se borra en cascada.
import { createClient } from 'npm:@supabase/supabase-js@2'

const URL_SB = Deno.env.get('SUPABASE_URL')!
const SERVICIO = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405)
  try {
    const cuerpo = await req.json().catch(() => ({}))
    if (cuerpo.confirmo !== 'ELIMINAR') return json({ error: 'Falta confirmar' }, 400)
    const yo = createClient(URL_SB, ANON, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false } })
    const { data: u } = await yo.auth.getUser()
    const uid = u?.user?.id
    if (!uid) return json({ error: 'Iniciá sesión para eliminar tu cuenta' }, 401)

    const db = createClient(URL_SB, SERVICIO, { auth: { persistSession: false } })
    const { data: fotos, error } = await db.rpc('eliminar_datos_de', { p_uid: uid })
    if (error) return json({ error: error.message }, 409)
    if (Array.isArray(fotos) && fotos.length) await db.storage.from('identidad').remove(fotos)
    // Comprobantes de pago: carpeta privada de esta persona
    for (let i = 0; i < 20; i++) {
      const { data: comp } = await db.storage.from('comprobantes').list(`${uid}/pago`, { limit: 100 })
      if (!comp?.length) break
      await db.storage.from('comprobantes').remove(comp.map((x) => `${uid}/pago/${x.name}`))
    }
    // Fotos de los trabajos que publicó
    for (let i = 0; i < 20; i++) {
      const { data: fot } = await db.storage.from('imagenes-red').list(`${uid}/trabajos`, { limit: 100 })
      if (!fot?.length) break
      await db.storage.from('imagenes-red').remove(fot.map((x) => `${uid}/trabajos/${x.name}`))
    }
    // Fotos que mandó al pedir días a un oficio y en los chats
    for (const carpeta of ['dias', 'chat']) for (let i = 0; i < 20; i++) {
      const { data: fot } = await db.storage.from('solicitudes').list(`${uid}/${carpeta}`, { limit: 100 })
      if (!fot?.length) break
      await db.storage.from('solicitudes').remove(fot.map((x) => `${uid}/${carpeta}/${x.name}`))
    }
    // Notas de voz que mandó en los chats
    for (const tabla of ['mensajes_pedido', 'mensajes_trabajo', 'mensajes_dias', 'mensajes_consulta']) {
      const { data: voz } = await db.from(tabla).select('audio_path').eq('autor_id', uid).not('audio_path', 'is', null).limit(1000)
      if (voz?.length) await db.storage.from('audios').remove(voz.map((x) => x.audio_path))
    }
    const { error: e2 } = await db.auth.admin.deleteUser(uid)
    if (e2) return json({ error: 'No se pudo terminar de borrar la cuenta. Escribinos y lo hacemos.' }, 500)
    return json({ ok: true })
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500)
  }
})
