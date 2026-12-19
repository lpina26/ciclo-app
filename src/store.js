// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Guarda rides y un borrador del ride en curso en el navegador.
// Los rides van en IndexedDB (sin el límite de ~5 MB de localStorage); se leen a una caché en memoria
// al iniciar, así el resto de la app los consulta sin esperar. Sin IndexedDB (o en Node) se usa localStorage.

const KEY = 'ciclo:rides';
const DRAFT_KEY = 'ciclo:draft';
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
  const db = () => (dbp ||= open());
  const tx = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction('rides', mode);
      const out = fn(t.objectStore('rides'));
      t.oncomplete = () => resolve(out?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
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
export async function initStore({ using } = {}) {
  try {
    const b = using || (globalThis.indexedDB ? idbBackend(globalThis.indexedDB) : null);
    if (!b) return 'local';
    const all = await b.getAll();
    const map = new Map(all.map((r) => [r.id, r]));
    const legacy = read();
    if (legacy.length) {
      const nuevos = legacy.filter((r) => !map.has(r.id));
      if (nuevos.length) await b.putMany(nuevos);
      for (const r of nuevos) map.set(r.id, r);
      try { localStorage.removeItem(KEY); } catch { /* nada */ }
    }
    cache = map;
    backend = b;
    return 'idb';
  } catch {
    cache = null;
    backend = null;
    return 'local';
  }
}

/** Vuelve al modo localStorage (pruebas). */
export function resetStore() {
  cache = null;
  backend = null;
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
  if (cache) {
    cache.set(ride.id, ride);
    persist(backend.put(ride));
    return true;
  }
  const list = read().filter((r) => r.id !== ride.id);
  list.unshift(ride);
  return write(list.slice(0, MAX_RIDES));
}

export function deleteRide(id) {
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
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
    return true;
  } catch {
    return false;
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
