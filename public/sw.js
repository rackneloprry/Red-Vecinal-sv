/* Service Worker básico de Red Vecinal.
 * Estrategia: network-first para navegación (siempre datos frescos si hay señal),
 * cache-first para assets estáticos (JS/CSS/íconos) para que la app abra rápido
 * aunque la señal del barrio esté débil. */
const CACHE = 'red-vecinal-sv-v4' // v4: las llamadas suenan siempre
const SHELL = ['./', './index.html', './manifest.webmanifest', './favicon-48.png', './icon-192.png', './icon-512.png', './icon-maskable-192.png', './icon-maskable-512.png', './apple-touch-icon.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => { caches.open(CACHE).then((c) => c.put('./index.html', res.clone())); return res })
        .catch(() => caches.match('./index.html')),
    )
    return
  }

  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(request, copy)) }
      return res
    })),
  )
})

// ---------- Avisos con la app cerrada (Web Push) ----------
self.addEventListener('push', (event) => {
  let d = {}
  try { d = event.data ? event.data.json() : {} } catch { d = { cuerpo: event.data?.text() } }
  const titulo = d.titulo || 'Red Vecinal'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ventanas) => {
      // Si la app está abierta y a la vista, ella misma suena: no se repite el aviso
      // (una llamada avisa siempre: la app a veces no puede sonar hasta que la persona la toca)
      if (!d.llamada && ventanas.some((v) => v.visibilityState === 'visible' && v.focused)) return undefined
      const opciones = {
        body: d.cuerpo || '',
        icon: './icon-192.png',
        badge: './favicon-48.png',
        tag: d.etiqueta || undefined,
        renotify: Boolean(d.etiqueta),
        vibrate: d.llamada ? [600, 300, 600, 300, 600, 300, 600, 300, 600] : [200, 100, 200],
        requireInteraction: Boolean(d.llamada),
        data: { url: d.url || './', llamada: Boolean(d.llamada) },
      }
      return self.registration.showNotification(titulo, opciones).then(() => (d.llamada && d.etiqueta ? repetirLlamada(titulo, opciones) : undefined))
    }),
  )
})

// Una llamada vuelve a sonar cada 6 segundos mientras su aviso siga ahí: se quita al contestar,
// al rechazar o al deslizarlo, y si cuelgan lo reemplaza "Llamada perdida"
async function repetirLlamada(titulo, opciones) {
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => { setTimeout(r, 6000) })
    const siguen = await self.registration.getNotifications({ tag: opciones.tag })
    if (!siguen.some((n) => n.data?.llamada)) return
    await self.registration.showNotification(titulo, opciones)
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const destino = new URL(event.notification.data?.url || './', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ventanas) => {
      const v = ventanas.find((x) => x.url.startsWith(self.location.origin))
      if (v) return v.navigate(destino).then((w) => (w || v).focus()).catch(() => v.focus())
      return self.clients.openWindow(destino)
    }),
  )
})
