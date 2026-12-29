// Función "limpiar-identidad": aplica los plazos de conservación. La llama pg_cron cada día
// (supabase/cron_identidad.sql). No recibe datos y solo borra lo que ya venció.
import { createClient } from 'npm:@supabase/supabase-js@2'

Deno.serve(async () => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: fotos, error } = await db.rpc('identidad_por_borrar')
  if (error) return new Response('error', { status: 500 })
  for (let i = 0; i < (fotos ?? []).length; i += 100) {
    const r = await db.storage.from('identidad').remove(fotos.slice(i, i + 100))
    if (r.error) return new Response('error', { status: 500 }) // se reintenta mañana
  }
  // Fotos de los chats: 30 días después de terminado el trato (migración 055)
  const { data: deChat } = await db.rpc('fotos_chat_por_borrar')
  for (let i = 0; i < (deChat ?? []).length; i += 100) {
    const lote = deChat.slice(i, i + 100)
    const r = await db.storage.from('solicitudes').remove(lote)
    if (r.error) break // se reintenta mañana
    await db.rpc('fotos_chat_borradas', { p_rutas: lote })
  }
  // Notas de voz de mensajes borrados hace más de 7 días, y la copia de esos mensajes (057)
  const { data: voz } = await db.rpc('audios_borrados_por_vencer')
  const r2 = voz?.length ? await db.storage.from('audios').remove(voz) : null
  if (!r2?.error) await db.rpc('mensajes_borrados_vencer')
  const { error: e2 } = await db.rpc('identidad_vencer')
  return new Response(e2 ? 'error' : 'ok', { status: e2 ? 500 : 200 })
})
