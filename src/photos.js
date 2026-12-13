// Fotos del ride: se leen en el navegador, se guardan como miniatura en IndexedDB y no salen del teléfono.
import { parse } from '../vendor/exifr.mjs';
import { nearestIndex, nearestIndexByTime } from './flyover.js';

const DB_NAME = 'rodada';
const STORE = 'photos';
const MAX_EDGE = 1600;            // px del lado mayor: nítida en el video 1080p
const TIME_WINDOW_MS = 5 * 60000; // margen alrededor del ride para ubicar por hora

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

export function listPhotos(rideId) {
  return run('readonly', (s) => s.index('rideId').getAll(rideId)).then((rows) => rows.sort((a, b) => a.t - b.t));
}

export function deletePhoto(id) {
  return run('readwrite', (s) => s.delete(id));
}

/** Pasa las fotos de un ride a otro id (el ride en curso recibe su id definitivo al guardarse). */
export async function movePhotos(fromId, toId) {
  const rows = await listPhotos(fromId);
  if (!rows.length) return 0;
  await run('readwrite', (s) => { for (const r of rows) s.put({ ...r, rideId: toId }); });
  return rows.length;
}

/** Clave de las fotos del ride en curso, que aún no tiene id. */
export const liveRideKey = (startedAt) => `live-${startedAt}`;

export async function deleteRidePhotos(rideId) {
  const rows = await listPhotos(rideId);
  for (const r of rows) await deletePhoto(r.id);
}

// Lee la ubicación y la fecha de la foto. Devuelve null si el archivo no trae metadatos.
async function readMeta(file) {
  try {
    const meta = await parse(file, { gps: true, pick: ['DateTimeOriginal'] });
    return meta ?? null;
  } catch {
    return null;
  }
}

// Miniatura JPEG. Chrome en Windows no decodifica HEIC; en ese caso se lanza un error claro.
async function makeThumb(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k);
  const h = Math.round(bmp.height * k);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('miniatura'))), 'image/jpeg', 0.86));
  return { blob, w, h };
}

// Agrega fotos a un ride. Devuelve, por cada archivo, cómo quedó ubicada.
// points: puntos del ride; ride: { id, startedAt, endedAt }.
export async function addPhotos(ride, points, files) {
  const results = [];
  for (const file of files) {
    const name = file.name;
    try {
      const meta = await readMeta(file);
      const hasGps = meta && Number.isFinite(meta.latitude) && Number.isFinite(meta.longitude);
      const when = meta?.DateTimeOriginal ? new Date(meta.DateTimeOriginal).getTime() : file.lastModified;

      let index = null;
      let source = null;
      let gapM = null;
      if (hasGps) {
        const near = nearestIndex(points, meta.latitude, meta.longitude);
        // Solo cuenta si la foto está cerca de la ruta (300 m)
        if (near.distanceM <= 300) {
          index = near.index;
          source = 'gps';
          gapM = Math.round(near.distanceM);
        }
      }
      if (index == null && Number.isFinite(when)) {
        const inWindow = when >= ride.startedAt - TIME_WINDOW_MS && when <= ride.endedAt + TIME_WINDOW_MS;
        if (inWindow) {
          index = nearestIndexByTime(points, when).index;
          source = 'hora';
        }
      }

      const thumb = await makeThumb(file);
      const rec = {
        id: `${ride.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        rideId: ride.id,
        name,
        t: Number.isFinite(when) ? when : ride.startedAt,
        idx: index,
        source,
        gapM,
        w: thumb.w,
        h: thumb.h,
        blob: thumb.blob,
      };
      await run('readwrite', (s) => s.put(rec));
      results.push({ name, ok: true, source });
    } catch {
      results.push({ name, ok: false, reason: 'formato no compatible (usa JPEG o PNG)' });
    }
  }
  return results;
}
