// Función "llamada-red": dice por dónde conectar una llamada dentro de la app (048).
// Con los secretos CLOUDFLARE_TURN_ID y CLOUDFLARE_TURN_TOKEN la voz pasa por un puente: conecta también con
// datos móviles y ninguno ve la dirección de internet del otro. Sin ellos se intenta la conexión directa.
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const DIRECTA = { iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }], puente: false }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const yo = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false } })
  const { data: u } = await yo.auth.getUser()
  if (!u?.user?.id) return json({ error: 'Sin sesión' }, 401)
  const id = Deno.env.get('CLOUDFLARE_TURN_ID'), clave = Deno.env.get('CLOUDFLARE_TURN_TOKEN')
  if (!id || !clave) return json(DIRECTA)
  // Solo se da un pase a quien tiene una llamada o puede hacerla: cuenta con autorización de datos
  const { data: aut } = await yo.from('autorizaciones').select('id').eq('perfil_id', u.user.id).is('retirada_at', null).limit(1)
  if (!aut?.length) return json(DIRECTA)
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate-ice-servers`, {
      method: 'POST', headers: { Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 7200 }), signal: AbortSignal.timeout(4000),
    })
    if (!r.ok) return json(DIRECTA)
    const lista = [(await r.json()).iceServers].flat()
    // El puerto 53 lo bloquean los navegadores y solo hace esperar
    const iceServers = lista.map((s: { urls: string | string[] }) => ({ ...s, urls: [s.urls].flat().filter((x) => !/:53(\?|$)/.test(x)) })).filter((s) => s.urls.length)
    return json({ iceServers, puente: true })
  } catch {
    return json(DIRECTA)
  }
})
