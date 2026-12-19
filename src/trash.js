// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Descartados: un ride descartado o eliminado no se borra de verdad. Queda aquí 30 días por si fue un error.
// Una base propia (IndexedDB), separada de los rides y de las fotos.

const DB_NAME = 'rodada-trash';
const STORE = 'rides';
export const TRASH_DAYS = 30;

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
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

/** Guarda el ride en Descartados. Falla (rechaza) si no se pudo: quien llama no debe borrar nada entonces. */
export async function trashRide(ride) {
  await run('readwrite', (s) => s.put({ ...ride, trashedAt: Date.now() }));
}

/** Rides descartados, del más reciente al más antiguo. */
export async function listTrash() {
  const rows = await run('readonly', (s) => s.getAll());
  return (rows || []).sort((a, b) => b.trashedAt - a.trashedAt);
}

export async function getTrashed(id) {
  const r = await run('readonly', (s) => s.get(id));
  if (!r) return null;
  const { trashedAt, ...ride } = r;
  return ride;
}

export async function removeTrashed(id) {
  await run('readwrite', (s) => s.delete(id));
}

/** Ids que ya cumplieron el plazo y se pueden borrar. */
export function expiredIds(list, now = Date.now(), days = TRASH_DAYS) {
  return list.filter((r) => now - (r.trashedAt || 0) > days * 86400000).map((r) => r.id);
}

/** Borra lo vencido. Devuelve los ids borrados (para limpiar también sus fotos). */
export async function purgeTrash(now = Date.now()) {
  const ids = expiredIds(await listTrash(), now);
  for (const id of ids) await removeTrashed(id);
  return ids;
}
