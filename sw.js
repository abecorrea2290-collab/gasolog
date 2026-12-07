// Estrategia de caché
// ────────────────────
// Antes todo se servía "cache primero", incluido el HTML: tras cada despliegue la app
// seguía mostrando la versión vieja hasta borrar los datos del sitio a mano. Además
// cache.addAll() usa la caché HTTP del navegador, así que al reinstalarse el worker
// podía volver a guardar un index.html ya rancio y el problema se perpetuaba.
//
// Ahora:
//   · El documento (navegación) va por RED PRIMERO, con la caché solo como respaldo
//     sin conexión. Un despliegue nuevo se ve en la siguiente carga, sin borrar nada.
//   · El resto de archivos propios usan "servir de caché y revalidar en segundo plano":
//     cargan instantáneo y quedan actualizados para la próxima vez.
const CACHE = 'gasolog-v33';
const ASSETS = ['/', '/index.html', '/manifest.json', '/firebase-config.js',
                '/gasolog-icon.png', '/gasolog-icon-192.png', '/gasolog-icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // {cache:'reload'} evita volver a guardar una copia vieja de la caché HTTP
    await Promise.all(ASSETS.map(url =>
      fetch(new Request(url, { cache: 'reload' }))
        .then(res => res.ok && c.put(url, res))
        .catch(() => {})            // que un asset falle no debe abortar la instalación
    ));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    // navigationPreload adelanta la petición de red mientras arranca el worker
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.enable(); } catch (_) {}
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (!req.url.startsWith(self.location.origin)) return;   // Firebase y CDNs van directo

  // El documento: red primero, caché solo si no hay conexión
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const preload = await e.preloadResponse;
        const res = preload || await fetch(req);
        const c = await caches.open(CACHE);
        c.put('/index.html', res.clone());
        return res;
      } catch (_) {
        return (await caches.match('/index.html')) || (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }

  // Lo demás: responde de caché al instante y la refresca por detrás
  e.respondWith((async () => {
    const cached = await caches.match(req);
    const red = fetch(req).then(res => {
      if (res && res.ok) caches.open(CACHE).then(c => c.put(req, res.clone()));
      return res;
    }).catch(() => null);
    return cached || (await red) || Response.error();
  })());
});

// Permite que la página fuerce la activación de un worker nuevo
self.addEventListener('message', e => { if (e.data === 'skip-waiting') self.skipWaiting(); });
