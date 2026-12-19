// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Videos creados del ride: se guardan en el teléfono (IndexedDB) para no volver a renderizarlos.
// Una base propia, para no tocar la de las fotos.

const DB_NAME = 'rodada-videos';
const STORE = 'videos';

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('rideId', 'rideId');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const result = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(result?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Guarda un video del ride. Devuelve el registro con su id. */
export async function saveVideo(rideId, { blob, fileName, format, durationS }) {
  const rec = {
    id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    rideId,
    blob,
    fileName,
    format,
    durationS,
    createdAt: Date.now(),
  };
  await run('readwrite', (s) => s.put(rec));
  return rec;
}

/** Videos guardados de un ride, del más reciente al más antiguo. */
export async function listVideos(rideId) {
  const rows = await run('readonly', (s) => s.index('rideId').getAll(rideId));
  return (rows || []).sort((a, b) => b.createdAt - a.createdAt);
}

export async function getVideo(id) {
  return run('readonly', (s) => s.get(id));
}

export async function deleteVideo(id) {
  return run('readwrite', (s) => s.delete(id));
}

/** Al borrar un ride, borra también sus videos. */
export async function deleteRideVideos(rideId) {
  const rows = await listVideos(rideId);
  for (const r of rows) await deleteVideo(r.id);
}
