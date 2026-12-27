// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Service worker: la app abre sin conexión y el mapa muestra las teselas que ya viste.
// Los rides viven en IndexedDB (store.js); aquí sólo se guardan archivos.

const SHELL_CACHE = 'ciclo-shell-v51';
const TILE_CACHE = 'ciclo-tiles-v1';
const RADIO_CACHE = 'ciclo-radio-v1'; // sigue entre versiones; si cambian los audios, subir este número
const TILE_LIMIT = 600;               // teselas guardadas; se borran las más antiguas primero
const TILE_HOST = 'tile.openstreetmap.org';
const CDN_HOSTS = ['unpkg.com'];

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './src/app.js',
  './src/metrics.js',
  './src/analysis.js',
  './src/share.js',
  './src/flyover.js',
  './src/photos.js',
  './src/workshop.js',
  './vendor/exifr.mjs',
  './vendor/mp4-muxer.mjs',
  './src/cinema.js',
  './src/studio.js',
  './src/fit.js',
  './src/tcx.js',
  './src/training.js',
  './src/complete.js',
  './src/progress.js',
  './src/effort.js',
  './src/hrm.js',
  './src/awards.js',
  './src/challenges.js',
  './src/bike.js',
  './src/segments.js',
  './src/plan.js',
  './src/safety.js',
  './src/weather.js',
  './src/voice.js',
  './src/cheer.js',
  './src/radio.js',
  './src/radioplayer.js',
  './src/idb.js',
  './src/merge.js',
  './src/videos.js',
  './src/backup.js',
  './src/motion.js',
  './src/trash.js',
  './src/routeline.js',
  './src/report.js',
  './src/snap.js',
  './fonts/barlow-condensed-latin-500-normal.woff2',
  './fonts/barlow-condensed-latin-600-normal.woff2',
  './fonts/barlow-condensed-latin-700-normal.woff2',
  './fonts/barlow-condensed-latin-800-normal.woff2',
  './fonts/inter-latin-400-normal.woff2',
  './fonts/inter-latin-500-normal.woff2',
  './fonts/inter-latin-600-normal.woff2',
  './fonts/inter-latin-700-normal.woff2',
  './src/profile.js',
  './src/gpx.js',
  './src/recorder.js',
  './src/store.js',
  './src/map.js',
  './vendor/maplibre-gl.css',
  './vendor/maplibre-gl.js',
];

// Frases de la radio de equipo (radio.js). Van aparte de SHELL: si falta una, la app se instala igual.
const RADIO_CLIPS = [
  './audio/radio/salida-0.wav',
  './audio/radio/subida-0.wav',
  './audio/radio/subida-1.wav',
  './audio/radio/subida-2.wav',
  './audio/radio/subida-3.wav',
  './audio/radio/cima-0.wav',
  './audio/radio/cima-1.wav',
  './audio/radio/ritmo-0.wav',
  './audio/radio/ritmo-1.wav',
  './audio/radio/mitad-0.wav',
  './audio/radio/faltan-0.wav',
  './audio/radio/faltan-1.wav',
  './audio/radio/faltan-2.wav',
  './audio/radio/meta-0.wav',
];
const RADIO_WAIT_MS = 20000; // con mala señal la instalación no las espera más: se guardan al usarlas

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
  e.waitUntil(Promise.race([saveClips(), new Promise((ok) => { setTimeout(ok, RADIO_WAIT_MS); })]).catch(() => {}));
});

async function saveClips() {
  for (const url of RADIO_CLIPS) {
    try { await clip(new Request(url)); } catch { /* esa frase no sonará sin red */ }
  }
}

// Una frase: primero la copia. Un audio que falta o llega roto no se guarda ni se reemplaza por index.html.
async function clip(req) {
  const cache = await caches.open(RADIO_CACHE).catch(() => null);
  const hit = await cache?.match(req.url).catch(() => null);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.status === 200 && !isEmpty(res) && !/html/.test(res.headers.get('content-type') || '')) {
      await cache?.put(req.url, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    return new Response('', { status: 504, statusText: 'sin conexión' });
  }
}

// Las cachés "rodada-copia-…" son la copia espejo de los rides: nunca se borran al actualizar.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      // solo las versiones viejas de Rodada: nunca la copia de los rides ni datos de otras apps
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ciclo-') && k !== SHELL_CACHE && k !== TILE_CACHE && k !== RADIO_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - TILE_LIMIT; i++) await cache.delete(keys[i]);
}

// Teselas: primero la copia guardada; si no existe, se pide a la red y se guarda.
async function tileFirst(req) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok) {
      cache.put(req, res.clone());
      trim(cache);
    }
    return res;
  } catch {
    return new Response('', { status: 504, statusText: 'sin conexión' });
  }
}

// Un archivo de la app que llega vacío está roto (pasó con un despliegue trabado de GitHub Pages):
// no se guarda ni se usa si hay una copia buena.
const isEmpty = (res) => res.headers.get('content-length') === '0';

// Con señal mala la red acepta el pedido y no contesta: la app quedaba en blanco aunque estuviera guardada
// entera en el teléfono. Pasado este tiempo se abre la copia, y por un minuto todo sale de ella (así no se
// mezclan archivos de dos versiones).
const SLOW_MS = 2500;
let slowUntil = 0;
async function shell(req) {
  const hit = await caches.match(req) || (req.mode === 'navigate' ? await caches.match('./index.html') : undefined);
  if (!hit || isEmpty(hit)) return networkFirst(req);
  if (Date.now() < slowUntil) return hit;
  // se espera el archivo completo: también puede cortarse a la mitad
  const net = networkFirst(req).then(async (res) => { await res.clone().arrayBuffer(); return res; }).catch(() => hit.clone());
  const slow = new Promise((ok) => { setTimeout(ok, SLOW_MS); }).then(() => null);
  const res = await Promise.race([net, slow]);
  if (res) return res;
  slowUntil = Date.now() + 60000;
  return hit;
}

// App y CDN: red primero; si no hay conexión o llega vacío, la copia guardada.
function networkFirst(req) {
  // no-cache: siempre pregunta al servidor si hay versión nueva (respuesta corta si no cambió).
  // Sin esto, el teléfono podía seguir 10 minutos con la versión anterior tras publicar.
  // una navegación no se puede copiar con opciones: se pide por su URL
  const fresh = req.mode === 'navigate' ? fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(req, { cache: 'no-cache' });
  return fresh
    .then((res) => {
      if (res.ok && isEmpty(res)) return caches.match(req).then((hit) => hit || res);
      if (res.ok && Date.now() >= slowUntil) {
        const copy = res.clone();
        caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    })
    .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')));
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === TILE_HOST) {
    e.respondWith(tileFirst(req));
    return;
  }
  if (url.origin === self.location.origin && url.pathname.includes('/audio/radio/')) {
    // un pedido por partes (206) no se puede guardar: va directo a la red
    if (!req.headers.has('range')) e.respondWith(clip(req));
    return;
  }
  if (url.origin === self.location.origin || CDN_HOSTS.includes(url.hostname)) {
    e.respondWith(shell(req));
  }
});
