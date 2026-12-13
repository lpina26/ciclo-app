// Cálculos puros sobre una lista de puntos GPS. Sin dependencias de navegador.
// Punto: { lat, lon, t (ms epoch), ele (metros o null), acc (metros o null) }

const EARTH_RADIUS_M = 6371000;

export const MIN_STEP_M = 2;        // saltos menores son ruido de GPS
export const MAX_ACCURACY_M = 30;   // puntos con peor precisión se descartan
export const MOVING_KMH = 1.5;      // por debajo de esto no cuenta como movimiento
export const CLIMB_THRESHOLD_M = 3; // histéresis de altitud
export const MAX_PLAUSIBLE_KMH = 100; // velocidades imposibles se tratan como error
export const MAX_CONSECUTIVE_REJECTS = 3; // tras tantos rechazos seguidos, el rastro es real y se re-ancla

const toRad = (deg) => (deg * Math.PI) / 180;

export function haversine(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function computeMetrics(points) {
  const result = {
    distanceM: 0,
    elapsedMs: 0,
    movingMs: 0,
    avgKmh: 0,
    maxKmh: 0,
    climbM: 0,
    descentM: 0,
    pointsUsed: 0,
  };

  let prev = null;
  let rejects = 0;
  let ref = null; // altitud de referencia para el filtro de desnivel
  let first = null;
  let last = null;

  for (const p of points) {
    if (p.acc != null && p.acc > MAX_ACCURACY_M) continue;

    // El tiempo total se mide sobre todos los puntos válidos, incluidos los detenidos.
    if (!first) first = p;
    last = p;

    if (!prev) {
      prev = p;
      result.pointsUsed = 1;
      if (p.ele != null) ref = p.ele;
      continue;
    }

    const step = haversine(prev, p);
    // Con mala precisión, el movimiento menor al error del GPS es ruido, no avance.
    const noise = Math.max(MIN_STEP_M, Math.min(p.acc ?? 0, 20) * 0.5);
    if (step < noise) continue;

    const dtS = (p.t - prev.t) / 1000;
    if (dtS <= 0) continue;

    const kmh = (step / dtS) * 3.6;
    if (kmh > MAX_PLAUSIBLE_KMH) {
      // Un pico aislado se descarta. Si varios puntos seguidos rechazan el mismo
      // camino, el primer punto era el malo: se re-ancla sin sumar el salto.
      rejects += 1;
      if (rejects < MAX_CONSECUTIVE_REJECTS) continue;
      rejects = 0;
      prev = p;
      result.pointsUsed += 1;
      continue;
    }
    rejects = 0;

    result.distanceM += step;
    if (kmh >= MOVING_KMH) result.movingMs += dtS * 1000;
    if (kmh > result.maxKmh) result.maxKmh = kmh;

    if (p.ele != null) {
      if (ref == null) {
        ref = p.ele;
      } else {
        const dz = p.ele - ref;
        if (dz > CLIMB_THRESHOLD_M) {
          result.climbM += dz;
          ref = p.ele;
        } else if (dz < -CLIMB_THRESHOLD_M) {
          result.descentM += -dz;
          ref = p.ele;
        }
      }
    }

    prev = p;
    result.pointsUsed += 1;
  }

  if (first && last) result.elapsedMs = last.t - first.t;
  if (result.movingMs > 0) {
    result.avgKmh = (result.distanceM / (result.movingMs / 1000)) * 3.6;
  }
  return result;
}

export function formatDuration(ms) {
  if (ms < 60000) return `${Math.max(0, Math.round(ms / 1000))} s`;
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}
