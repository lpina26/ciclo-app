// Completar un recorrido que se cortó (batería agotada en el teléfono o el reloj) con datos del rider.
// El tramo que faltó se guarda aparte (ride.extra) y se suma a las métricas; los puntos GPS no se inventan.
import { computeMetrics, haversine, metForKmh, DEFAULT_WEIGHT_KG } from './metrics.js';

export const ROAD_FACTOR = 1.25; // las calles suman ~25 % a la línea recta

const fmt = (n, d = 1) => n.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });

/**
 * Valores sugeridos para el tramo que faltó.
 * end: {lat, lon} donde terminó el rider (opcional).
 * Devuelve {straightM, distanceM, endedAt, kmh}: distancia sugerida y hora de llegada a su ritmo promedio.
 */
export function suggestCompletion(points, end, { weightKg } = {}) {
  const last = points[points.length - 1];
  const m = computeMetrics(points, weightKg ? { weightKg } : undefined);
  const kmh = m.avgKmh > 3 ? m.avgKmh : 18;
  const straightM = end ? haversine(last, end) : null;
  const distanceM = straightM != null ? Math.round((straightM * ROAD_FACTOR) / 100) * 100 : null;
  const endedAt = distanceM ? last.t + (distanceM / 1000 / kmh) * 3600000 : null;
  return { straightM, distanceM, endedAt, kmh };
}

/**
 * Valida lo que ingresó el rider y arma el tramo extra.
 * input: {distanceKm, endedAt (ms), pauseMin, climbM, end}. Lanza Error con un mensaje para mostrar.
 */
export function buildExtra(points, input) {
  const last = points[points.length - 1];
  const distanceM = Number(input.distanceKm) * 1000;
  const pauseMs = Math.max(0, Number(input.pauseMin) || 0) * 60000;
  const climbM = Math.max(0, Number(input.climbM) || 0);
  if (!(distanceM > 0) || distanceM > 300000) throw new Error('Indica cuántos km faltaron (entre 0,1 y 300).');
  if (!(input.endedAt > last.t)) throw new Error('La hora de llegada debe ser después de que se cortó el GPS.');
  const movingMs = input.endedAt - last.t - pauseMs;
  if (!(movingMs > 0)) throw new Error('Las pausas no pueden durar más que el tramo.');
  const kmh = (distanceM / 1000) / (movingMs / 3600000);
  if (kmh > 70) throw new Error(`Eso da ${fmt(kmh)} km/h de promedio: revisa la hora o los km.`);
  if (kmh < 3) throw new Error(`Eso da ${fmt(kmh)} km/h: si paraste, indica los minutos de pausa.`);
  if (climbM > 5000) throw new Error('La subida extra parece demasiado alta.');
  return {
    distanceM,
    movingMs,
    pauseMs,
    climbM,
    endedAt: input.endedAt,
    from: { lat: last.lat, lon: last.lon, t: last.t },
    end: input.end ? { lat: input.end.lat, lon: input.end.lon } : null,
    addedAt: Date.now(),
  };
}

/** Métricas del ride sumando el tramo completado a mano, si lo hay. */
export function rideMetrics(ride, { weightKg = DEFAULT_WEIGHT_KG } = {}) {
  const m = computeMetrics(ride.points, { weightKg });
  const x = ride.extra;
  if (!x) return m;
  const kmh = (x.distanceM / 1000) / (x.movingMs / 3600000);
  const kcal = (Math.max(0, metForKmh(kmh) - 1) * weightKg * x.movingMs) / 3600000;
  const out = { ...m };
  out.distanceM += x.distanceM;
  out.movingMs += x.movingMs;
  out.climbM += x.climbM || 0;
  out.kcal += kcal;
  out.pausedMs = (out.pausedMs || 0) + (x.pauseMs || 0);
  const t0 = m.startedAt ?? ride.startedAt;
  out.elapsedMs = Math.max(m.elapsedMs, x.endedAt - t0);
  out.endedAt = x.endedAt;
  out.kcalTotal = out.kcal + (weightKg * (out.elapsedMs - out.pausedMs)) / 3600000;
  out.avgKmh = out.movingMs > 0 ? (out.distanceM / (out.movingMs / 1000)) * 3.6 : 0;
  out.paceMinPerKm = out.distanceM > 0 ? out.movingMs / 60000 / (out.distanceM / 1000) : null;
  if (m.avgPowerW != null && m.movingMs > 0) {
    // la potencia estimada se pondera por tiempo; el tramo extra se asume al mismo esfuerzo medio
    out.avgPowerW = m.avgPowerW;
  }
  out.extra = { distanceM: x.distanceM, movingMs: x.movingMs, kmh, kcal, climbM: x.climbM || 0 };
  return out;
}
