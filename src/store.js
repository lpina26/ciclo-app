// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Guarda rides y un borrador del ride en curso en el navegador.
// Los rides van en IndexedDB (sin el límite de ~5 MB de localStorage); se leen a una caché en memoria
// al iniciar, así el resto de la app los consulta sin esperar. Sin IndexedDB (o en Node) se usa localStorage.

const KEY = 'ciclo:rides';
const DRAFT_KEY = 'ciclo:draft';
const UNSAVED_KEY = 'ciclo:unsaved'; // rides terminados que la base aún no confirma
const MIRROR = 'rodada-copia-rides';  // copia espejo de cada ride, en otro almacenamiento del teléfono

// ---------- Copia espejo ----------
// Cada ride guardado se copia también en la Cache Storage del navegador, que es un almacenamiento
// distinto de IndexedDB. Si la base de rides falla o se vacía, al abrir Rodada se restaura desde aquí.
const DRAFT_URL = './__copia/ride-en-curso.json';
const mirrorUrl = (id) => `./__copia/rides/${encodeURIComponent(id)}.json`;
const DELETED_KEY = 'ciclo:borrados'; // ids borrados: la copia espejo no debe revivirlos
const readDeleted = () => { try { const l = JSON.parse(localStorage.getItem(DELETED_KEY) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
const writeDeleted = (l) => { try { if (l.length) localStorage.setItem(DELETED_KEY, JSON.stringify(l.slice(-300))); else localStorage.removeItem(DELETED_KEY); } catch { /* sin espacio */ } };
const hasCaches = () => typeof globalThis.caches?.open === 'function';
let mirrorApi = null; // inyectable en pruebas

function mirror() {
  if (mirrorApi) return mirrorApi;
  if (!hasCaches()) return null;
  return {
    put: async (ride) => {
      const c = await caches.open(MIRROR);
      await c.delete(mirrorUrl(ride.id), { ignoreSearch: true });
      await c.put(`${mirrorUrl(ride.id)}?u=${ride.updatedAt || 0}`, new Response(JSON.stringify(ride), { headers: { 'content-type': 'application/json' } }));
    },
    remove: async (id) => (await caches.open(MIRROR)).delete(mirrorUrl(id), { ignoreSearch: true }),
    // [{ id, u }]: u = updatedAt de la copia
    list: async () => (await (await caches.open(MIRROR)).keys()).filter((q) => q.url.includes('/__copia/rides/')).map((q) => {
      const url = new URL(q.url);
      return { id: decodeURIComponent(url.pathname.split('/').pop().replace(/\.json$/, '')), u: Number(url.searchParams.get('u')) || 0 };
    }),
    get: async (id) => { const res = await (await caches.open(MIRROR)).match(mirrorUrl(id), { ignoreSearch: true }); return res ? res.json() : null; },
    putDraft: async (d) => (await caches.open(MIRROR)).put(DRAFT_URL, new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json' } })),
    getDraft: async () => { const res = await (await caches.open(MIRROR)).match(DRAFT_URL); return res ? res.json() : null; },
    removeDraft: async () => (await caches.open(MIRROR)).delete(DRAFT_URL),
  };
}

/** Pruebas: reemplaza la copia espejo. */
export function useMirror(api) {
  mirrorApi = api;
}

// las copias de un mismo ride se escriben una tras otra: así nunca quedan dos versiones
const mirrorQueue = new Map();
const mirrorPut = (ride) => {
  try {
    const m = mirror();
    if (!m) return;
    const prev = mirrorQueue.get(ride.id) || Promise.resolve();
    const next = prev.then(() => m.put(ride)).catch(() => {});
    mirrorQueue.set(ride.id, next);
    next.finally(() => { if (mirrorQueue.get(ride.id) === next) mirrorQueue.delete(ride.id); });
  } catch { /* sin copia */ }
};
const mirrorRemove = (id) => {
  writeDeleted([...readDeleted().filter((x) => x !== id), id]);
  try {
    const m = mirror();
    if (!m) return;
    const prev = mirrorQueue.get(id) || Promise.resolve();
    const next = prev.then(() => m.remove(id)).then(() => writeDeleted(readDeleted().filter((x) => x !== id))).catch(() => {});
    mirrorQueue.set(id, next);
    next.finally(() => { if (mirrorQueue.get(id) === next) mirrorQueue.delete(id); });
  } catch { /* sin copia */ }
};

/**
 * Compara la base con la copia espejo: restaura en la base los rides que solo están en la copia
 * y copia en el espejo los que aún no tienen copia. Devuelve cuántos rides se restauraron.
 */
export async function syncMirror() {
  const m = mirror();
  if (!m || !cache) return 0;
  let list;
  try {
    list = m.list ? await m.list() : (await m.ids()).map((id) => ({ id, u: 0 }));
  } catch {
    return 0;
  }
  const deleted = new Set(readDeleted());
  const inMirror = new Map(list.map((x) => [x.id, x.u]));
  const back = [];
  for (const { id, u } of list) {
    if (deleted.has(id)) { // se borró y la copia no alcanzó a quitarse: se quita ahora
      try { await m.remove(id); deleted.delete(id); } catch { /* otra vez será */ }
      continue;
    }
    const here = cache.get(id);
    if (here && (here.updatedAt || 0) >= u) continue;
    try {
      const r = await m.get(id);
      if (r && typeof r.id === 'string' && Array.isArray(r.points) && (!here || (r.updatedAt || 0) > (here.updatedAt || 0))) back.push(r);
    } catch { /* copia ilegible: se ignora */ }
  }
  writeDeleted([...deleted]);
  if (back.length) {
    for (const r of back) cache.set(r.id, r);
    try { await backend.putMany(back); } catch (err) { onError(err); }
  }
  for (const r of cache.values()) {
    if (!inMirror.has(r.id) || inMirror.get(r.id) < (r.updatedAt || 0)) mirrorPut(r);
  }
  return back.length;
}
const MAX_RIDES = 60;           // solo en el modo localStorage
const RIDES_DB = 'rodada-rides';

let cache = null;               // Map id → ride cuando IndexedDB está activo
let backend = null;
let onError = () => {};

/** Avisa a la app si una escritura en segundo plano falla (p. ej. disco lleno). */
export function onStoreError(fn) {
  onError = fn;
}

// Backend sobre IndexedDB: getAll, put, putMany, remove.
function idbBackend(idb) {
  const open = () => new Promise((resolve, reject) => {
    const req = idb.open(RIDES_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('rides', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  let dbp = null;
  const db = () => (dbp ||= open().then((d) => {
    d.onclose = () => { dbp = null; }; // el sistema cerró la base: la próxima vez se reabre
    return d;
  }, (err) => { dbp = null; throw err; }));
  const once = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction('rides', mode);
      const out = fn(t.objectStore('rides'));
      t.oncomplete = () => resolve(out?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  };
  // Safari en iPhone a veces pierde la conexión con la base ("Connection to Indexed Database
  // server lost") cuando la app pasó rato en segundo plano, típico en un ride largo. Los datos
  // siguen ahí: basta con reabrir la conexión y reintentar.
  const tx = async (mode, fn) => {
    let last;
    for (let i = 0; i < 3; i += 1) {
      try {
        return await once(mode, fn);
      } catch (err) {
        last = err;
        try { (await dbp)?.close(); } catch { /* ya cerrada */ }
        dbp = null;
        await new Promise((res) => setTimeout(res, 150 * (i + 1)));
      }
    }
    throw last;
  };
  return {
    getAll: () => tx('readonly', (st) => st.getAll()),
    put: (r) => tx('readwrite', (st) => { st.put(r); }),
    putMany: (list) => tx('readwrite', (st) => { for (const r of list) st.put(r); }),
    remove: (id) => tx('readwrite', (st) => { st.delete(id); }),
  };
}

/**
 * Abre el almacenamiento de rides. Migra los rides antiguos de localStorage la primera vez.
 * Devuelve 'idb' o 'local'. `using` permite inyectar un backend (pruebas).
 */
export async function initStore({ using, retries = 3 } = {}) {
  try {
    const b = using || (globalThis.indexedDB ? idbBackend(globalThis.indexedDB) : null);
    if (!b) return 'local';
    let all;
    for (let i = 0; ; i += 1) {
      try {
        all = await b.getAll();
        break;
      } catch (err) {
        if (i + 1 >= retries) throw err;
        await new Promise((res) => setTimeout(res, 300 * (i + 1)));
      }
    }
    const map = new Map(all.map((r) => [r.id, r]));
    // rides que quedaron sin confirmar (la app se cerró o la base falló al guardarlos)
    // Si la base no deja escribirlos (sin espacio, conexión perdida), igual se muestran y se
    // conservan en su copia aparte: se reintenta al volver a abrir. Nunca se descarta lo ya leído.
    const pend = readUnsaved().filter((r) => !map.has(r.id));
    for (const r of pend) map.set(r.id, r);
    let pendOk = true;
    if (pend.length) {
      try { await b.putMany(pend); } catch { pendOk = false; }
    }
    if (pendOk) { try { localStorage.removeItem(UNSAVED_KEY); } catch { /* nada */ } }
    const legacy = read();
    if (legacy.length) {
      const nuevos = legacy.filter((r) => !map.has(r.id));
      for (const r of nuevos) map.set(r.id, r);
      let legacyOk = true;
      if (nuevos.length) {
        try { await b.putMany(nuevos); } catch { legacyOk = false; }
      }
      if (legacyOk) { try { localStorage.removeItem(KEY); } catch { /* nada */ } }
    }
    cache = map;
    backend = b;
    storeFailed = false;
    return 'idb';
  } catch {
    cache = null;
    backend = null;
    storeFailed = true;
    return 'local';
  }
}

let storeFailed = false;
/** true si no se pudo abrir la base de rides (la lista que se ve puede estar incompleta). */
export function storeUnavailable() {
  return storeFailed;
}

function readUnsaved() {
  try {
    const list = JSON.parse(localStorage.getItem(UNSAVED_KEY) || '[]');
    return Array.isArray(list) ? list.filter((r) => r && typeof r.id === 'string' && Array.isArray(r.points)) : [];
  } catch {
    return [];
  }
}

function writeUnsaved(list) {
  try {
    if (list.length) localStorage.setItem(UNSAVED_KEY, JSON.stringify(list));
    else localStorage.removeItem(UNSAVED_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Copia de seguridad inmediata (síncrona) de un ride recién terminado. Devuelve true si quedó escrita. */
export function stashRide(ride) {
  return writeUnsaved([...readUnsaved().filter((r) => r.id !== ride.id), ride]);
}

function unstashRide(id) {
  const list = readUnsaved();
  if (list.some((r) => r.id === id)) writeUnsaved(list.filter((r) => r.id !== id));
}

const writes = new Map(); // id → promesa de la última escritura (true si la base la confirmó)

/** Promesa: true cuando el ride quedó confirmado en el teléfono, false si no se pudo. */
export function rideSaved(id) {
  return writes.get(id) || Promise.resolve(!!getRide(id));
}

/** Vuelve al modo localStorage (pruebas). */
export function resetStore() {
  cache = null;
  backend = null;
  storeFailed = false;
}

function persist(p) {
  p.catch((err) => onError(err));
}

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false; // cuota llena o almacenamiento bloqueado
  }
}

export function listRides() {
  const list = cache ? [...cache.values()] : read();
  return list.sort((a, b) => b.startedAt - a.startedAt);
}

export function getRide(id) {
  if (cache) return cache.get(id) ?? null;
  return read().find((r) => r.id === id) ?? null;
}

export function saveRide(ride) {
  ride.updatedAt = Math.max(Date.now(), (ride.updatedAt || 0) + 1);
  const del = readDeleted();
  if (del.includes(ride.id)) writeDeleted(del.filter((x) => x !== ride.id));
  mirrorPut(ride);
  if (cache) {
    cache.set(ride.id, ride);
    const p = backend.put(ride).then(() => { unstashRide(ride.id); return true; }, (err) => { onError(err); return false; });
    writes.set(ride.id, p);
    return true;
  }
  const list = read().filter((r) => r.id !== ride.id);
  list.unshift(ride);
  const ok = write(list.slice(0, MAX_RIDES));
  if (ok) unstashRide(ride.id);
  writes.set(ride.id, Promise.resolve(ok));
  return ok;
}

export function deleteRide(id) {
  mirrorRemove(id);
  if (cache) {
    cache.delete(id);
    persist(backend.remove(id));
    return true;
  }
  return write(read().filter((r) => r.id !== id));
}

// ---------- Respaldo ----------
const isRide = (r) => r && typeof r.id === 'string' && Number.isFinite(r.startedAt) && Array.isArray(r.points);

/** Archivo de respaldo con todos los rides y los ajustes. */
export function backupData(settings = {}) {
  return { app: 'rodada', version: 1, exportedAt: Date.now(), settings, rides: listRides() };
}

/** Restaura rides de un respaldo sin pisar los que ya existen. Devuelve {added, skipped, invalid}. */
export function restoreBackup(data) {
  if (!data || data.app !== 'rodada' || !Array.isArray(data.rides)) throw new Error('No es un respaldo de Rodada.');
  let added = 0;
  let skipped = 0;
  let invalid = 0;
  for (const r of data.rides) {
    if (!isRide(r)) invalid += 1;
    else if (getRide(r.id)) skipped += 1;
    else if (saveRide(r)) added += 1;
    else invalid += 1;
  }
  return { added, skipped, invalid };
}

export function newRideId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// Borrador: el ride en curso se guarda mientras se graba, para no perderlo si la página se cierra.
export function saveDraft(draft) {
  const d = { ...draft, savedAt: Date.now() };
  // copia del ride en curso también en el segundo almacenamiento (cada 20 s como máximo)
  if (d.savedAt - lastDraftMirror >= 20000) {
    lastDraftMirror = d.savedAt;
    try { mirror()?.putDraft?.(d).catch(() => {}); } catch { /* sin copia */ }
  }
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    return true;
  } catch {
    // sin espacio en localStorage: se quita el borrador viejo (si no, al abrir ganaría el viejo)
    // y el ride en curso sigue protegido en la copia espejo
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* nada */ }
    lastDraftMirror = d.savedAt;
    try { mirror()?.putDraft?.(d).catch(() => {}); return !!mirror(); } catch { return false; }
  }
}
let lastDraftMirror = 0;

/** Borrador desde la copia espejo (si el de localStorage no está). */
export async function loadDraftMirror() {
  try {
    const d = await mirror()?.getDraft?.();
    return d && Array.isArray(d.points) && d.points.length ? d : null;
  } catch {
    return null;
  }
}

export function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const d = raw ? JSON.parse(raw) : null;
    return d && Array.isArray(d.points) ? d : null;
  } catch {
    return null;
  }
}

export function clearDraft() {
  lastDraftMirror = 0;
  try { mirror()?.removeDraft?.().catch(() => {}); } catch { /* sin copia */ }
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // nada que limpiar
  }
}

// Peso del ciclista para estimar calorías. Null si no está guardado o no es válido.
const WEIGHT_KEY = 'ciclo:weight';

export function getWeight() {
  try {
    const v = Number(localStorage.getItem(WEIGHT_KEY));
    return v >= 30 && v <= 200 ? v : null;
  } catch {
    return null;
  }
}

export function setWeight(kg) {
  try {
    localStorage.setItem(WEIGHT_KEY, String(kg));
    return true;
  } catch {
    return false;
  }
}

// Objetivo del entrenamiento ({type, value, distanceKm}) y si se anuncian los tramos por voz.
const GOAL_KEY = 'ciclo:goal';
const VOICE_KEY = 'ciclo:voice';

export function getGoal() {
  try {
    const g = JSON.parse(localStorage.getItem(GOAL_KEY));
    return g && typeof g.type === 'string' ? g : { type: 'none' };
  } catch {
    return { type: 'none' };
  }
}

export function setGoal(goal) {
  try {
    localStorage.setItem(GOAL_KEY, JSON.stringify(goal));
  } catch { /* sin espacio: el objetivo vale solo para esta sesión */ }
}

export function getVoice() {
  try {
    return localStorage.getItem(VOICE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setVoice(on) {
  try {
    localStorage.setItem(VOICE_KEY, on ? 'on' : 'off');
  } catch { /* nada */ }
}

// Pausa automática: el cronómetro se detiene solo cuando el ciclista se detiene.
const AUTOPAUSE_KEY = 'ciclo:autopause';

export function getAutoPause() {
  try {
    return localStorage.getItem(AUTOPAUSE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setAutoPause(on) {
  try {
    localStorage.setItem(AUTOPAUSE_KEY, on ? 'on' : 'off');
  } catch { /* nada */ }
}

// Frecuencia cardíaca máxima del rider (para las zonas de esfuerzo). Null si no la indicó.
const HRMAX_KEY = 'ciclo:hrmax';

export function getHrMax() {
  try {
    const v = Number(localStorage.getItem(HRMAX_KEY));
    return v >= 120 && v <= 230 ? v : null;
  } catch {
    return null;
  }
}

export function setHrMax(v) {
  try {
    if (v) localStorage.setItem(HRMAX_KEY, String(v));
    else localStorage.removeItem(HRMAX_KEY);
  } catch { /* nada */ }
}
