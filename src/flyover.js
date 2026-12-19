// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Recorrido 3D: cálculos puros para mover la cámara a lo largo de la ruta.
// Sin dependencias del navegador; se prueban en Node.
import { haversine } from './metrics.js';

const LOOKAHEAD_M = 90;  // la cámara mira hacia un punto 90 m adelante: así el rumbo no tiembla con el ruido del GPS

// Rumbo en grados desde a hacia b (0 = norte, 90 = este).
export function bearingDeg(a, b) {
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dl = ((b.lon - a.lon) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// Distancia acumulada en metros desde el inicio, para cada punto.
export function cumulativeM(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + haversine(points[i - 1], points[i]));
  return cum;
}

// Primer índice con cum[i] >= target.
function lowerBound(cum, target) {
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Posición de la cámara a una fracción p (0 a 1) del recorrido.
export function cameraAt(points, cum, p) {
  const total = cum[cum.length - 1] || 1;
  const target = Math.min(1, Math.max(0, p)) * total;
  const i = lowerBound(cum, target);
  let a;
  let b;
  let f;
  if (i === 0) {
    a = points[0];
    b = points[Math.min(1, points.length - 1)];
    f = 0;
  } else {
    a = points[i - 1];
    b = points[i];
    const span = cum[i] - cum[i - 1];
    f = span > 0 ? (target - cum[i - 1]) / span : 0;
  }
  const lat = a.lat + (b.lat - a.lat) * f;
  const lon = a.lon + (b.lon - a.lon) * f;
  const ele = a.ele != null && b.ele != null ? a.ele + (b.ele - a.ele) * f : a.ele ?? b.ele ?? null;

  // mira hacia adelante, sin pasarse del final
  let j = lowerBound(cum, Math.min(total, target + LOOKAHEAD_M));
  if (j === 0) j = Math.min(1, points.length - 1);
  const ahead = points[j];
  const here = { lat, lon };
  const bearing = cum[j] - target > 1 ? bearingDeg(here, ahead) : bearingDeg(points[Math.max(0, i - 2)], points[Math.max(0, i - 1)]) || 0;
  return { lat, lon, ele, bearing, index: Math.min(i, points.length - 1), km: target / 1000 };
}

// Índice del punto más cercano a una coordenada (para ubicar fotos en la ruta).
export function nearestIndex(points, lat, lon) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < points.length; i++) {
    const d = haversine({ lat, lon }, points[i]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return { index: best, distanceM: bestD };
}

// Índice del punto cuyo tiempo está más cerca de t (ms).
export function nearestIndexByTime(points, t) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < points.length; i++) {
    const d = Math.abs(points[i].t - t);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return { index: best, gapMs: bestD };
}

// Duración del recorrido en segundos: 20 s para rides cortos, hasta 60 s para los largos.
export function durationForKm(km) {
  return Math.min(60, Math.max(20, 20 + km * 2));
}

// Suaviza la cámara entre cuadros: el GPS mete ruido y, sin esto, la vista tiembla.
// El rumbo se interpola por el camino corto (de 350° a 10° pasa por 0°, no por 180°).
export function smoothCamera(prev, next, k = 0.18) {
  if (!prev) return { lat: next.lat, lon: next.lon, bearing: next.bearing };
  const d = ((next.bearing - prev.bearing + 540) % 360) - 180;
  return {
    lat: prev.lat + (next.lat - prev.lat) * k,
    lon: prev.lon + (next.lon - prev.lon) * k,
    bearing: (prev.bearing + d * k + 360) % 360,
  };
}
