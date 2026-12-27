// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Momentos de esfuerzo del ride: subida dura, cima y pulso al límite. Funciones puras.
// La radio de equipo (radio.js) decide con ellas qué decir.

const FINAL_FROM = 0.9;        // recta final: desde el 90 % del objetivo

const moving = (pts) => {
  const a = pts[pts.length - 2];
  const b = pts[pts.length - 1];
  if (!a || !b || b.t <= a.t) return 0;
  return (distM(a, b) / ((b.t - a.t) / 1000)) * 3.6;
};

function distM(a, b) {
  const R = 6371000;
  const toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR;
  const dLon = (b.lon - a.lon) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Subida dura: los últimos ~300 m suben al menos 6 % y se sigue pedaleando. */
export function onHardClimb(points) {
  if (points.length < 4 || moving(points) < 3) return false;
  let d = 0;
  let i = points.length - 1;
  while (i > 0 && d < 300) {
    d += distM(points[i - 1], points[i]);
    i -= 1;
  }
  if (d < 200) return false;
  const e0 = points[i].ele;
  const e1 = points[points.length - 1].ele;
  if (!Number.isFinite(e0) || !Number.isFinite(e1)) return false;
  const gain = e1 - e0;
  return gain >= 15 && gain / d >= 0.06;
}

/** Índice del punto que queda a `m` metros antes del final (o -1 si no hay tanto recorrido). */
function backBy(points, m) {
  let d = 0;
  for (let i = points.length - 1; i > 0; i -= 1) {
    d += distM(points[i - 1], points[i]);
    if (d >= m) return i - 1;
  }
  return -1;
}

/** Coronó: los 500 m previos fueron subida dura y los últimos ~200 m ya son planos o bajada. */
export function crestedClimb(points) {
  if (points.length < 6 || moving(points) < 3) return false;
  const iA = backBy(points, 200);
  const iB = backBy(points, 700);
  if (iA < 0 || iB < 0) return false;
  const eNow = points[points.length - 1].ele;
  const eA = points[iA].ele;
  const eB = points[iB].ele;
  if (![eNow, eA, eB].every(Number.isFinite)) return false;
  const climbD = 500;
  const gain = eA - eB;
  return gain >= 25 && gain / climbD >= 0.05 && (eNow - eA) / 200 < 0.02;
}

/** Pulso al límite: los últimos 30 s, en promedio, sobre el 92 % del pulso máximo. */
export function atHrLimit(points, hrMax) {
  if (!(hrMax > 0) || !points.length) return false;
  const end = points[points.length - 1].t;
  const hrs = [];
  for (let i = points.length - 1; i >= 0 && end - points[i].t <= 30000; i -= 1) {
    if (Number.isFinite(points[i].hr)) hrs.push(points[i].hr);
  }
  if (hrs.length < 5) return false;
  return hrs.reduce((s, x) => s + x, 0) / hrs.length >= 0.92 * hrMax;
}

/** El momento de esfuerzo de ahora: 'final', 'hr', 'climb', 'top' o null. */
export function effortMoment(points, { hrMax = 0, goalPct = null } = {}) {
  if (goalPct != null && goalPct >= FINAL_FROM && goalPct < 1) return 'final';
  if (atHrLimit(points, hrMax)) return 'hr';
  if (onHardClimb(points)) return 'climb';
  if (crestedClimb(points)) return 'top';
  return null;
}
