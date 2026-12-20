// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Videos creados del ride: se guardan en el teléfono (IndexedDB) para no volver a renderizarlos.
// Una base propia, para no tocar la de las fotos.
import { idbRunner } from './idb.js';

const DB_NAME = 'rodada-videos';
const STORE = 'videos';

const run = idbRunner(DB_NAME, STORE, (d) => { d.createObjectStore(STORE, { keyPath: 'id' }).createIndex('rideId', 'rideId'); });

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
