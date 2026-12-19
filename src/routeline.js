// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Línea del recorrido para el 3D y los videos: una sola línea continua y suavizada,
// con un color para la ida y otro para la vuelta que se funden en el punto de retorno.
import { haversine } from './metrics.js';

export const IDA = '#3ddcff'; // cian eléctrico
export const VUELTA = '#c38bff'; // lavanda
const CLEAR = 'rgba(0,0,0,0)';

const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const smoothstep = (x) => x * x * (3 - 2 * x);

// Distancia acumulada en metros sobre [lon, lat].
function cumulative(coords) {
  const out = [0];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    out.push(out[i - 1] + haversine({ lat: a[1], lon: a[0] }, { lat: b[1], lon: b[0] }));
  }
  return out;
}

/**
 * Suaviza el trazo: descarta el temblor del GPS (puntos a menos de minStep metros del anterior)
 * y redondea las esquinas con Chaikin, sin mover el inicio ni el final.
 * Devuelve coords, su largo y fracAt(d): la fracción de la línea suavizada que corresponde
 * a d metros recorridos en la ruta original (para que la línea avance junto al ciclista).
 */
export function smoothRoute(points, { minStep = 4, iterations = 3, maxCut = 3 } = {}) {
  const rawCum = [0];
  for (let i = 1; i < points.length; i++) rawCum.push(rawCum[i - 1] + haversine(points[i - 1], points[i]));
  // puntos que se conservan, con su índice original
  const kept = [0];
  for (let i = 1; i < points.length - 1; i++) {
    if (haversine(points[kept[kept.length - 1]], points[i]) >= minStep) kept.push(i);
  }
  if (points.length > 1) kept.push(points.length - 1);

  // Chaikin con marca del vértice original más cercano: cada punto nuevo recuerda de qué
  // vértice salió (la fracción de su arista), para mapear distancias después.
  let pts = kept.map((idx, j) => ({ c: [points[idx].lon, points[idx].lat], k: j }));
  // El corte de cada esquina se limita a maxCut metros: la curva se redondea sin pasar por
  // encima de las casas de la esquina (un Chaikin normal corta un cuarto de cada tramo).
  for (let it = 0; it < iterations && pts.length > 2; it++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const len = haversine({ lat: a.c[1], lon: a.c[0] }, { lat: b.c[1], lon: b.c[0] });
      const r = len > 0 ? Math.min(0.25, maxCut / len) : 0.25;
      const lerp = (t) => ({ c: [a.c[0] + (b.c[0] - a.c[0]) * t, a.c[1] + (b.c[1] - a.c[1]) * t], k: a.k + (b.k - a.k) * t });
      next.push(lerp(r), lerp(1 - r));
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  const coords = pts.map((p) => p.c);
  const cum = cumulative(coords);
  const total = cum[cum.length - 1] || 1;
  // posición k (vértice conservado, fraccional) → distancia sobre la línea suavizada
  const ks = pts.map((p) => p.k);
  const keptCum = kept.map((idx) => rawCum[idx]);

  function fracAt(d) {
    if (!(d > 0)) return 0;
    if (d >= keptCum[keptCum.length - 1]) return 1;
    // vértice conservado j con keptCum[j] <= d < keptCum[j+1]
    let lo = 0;
    let hi = keptCum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (keptCum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const span = keptCum[hi] - keptCum[lo];
    const k = lo + (span > 0 ? (d - keptCum[lo]) / span : 0);
    // ks es creciente: se busca el tramo suavizado que contiene k
    let a = 0;
    let b = ks.length - 1;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if (ks[mid] <= k) a = mid;
      else b = mid;
    }
    const t = ks[b] > ks[a] ? (k - ks[a]) / (ks[b] - ks[a]) : 0;
    return Math.min(1, Math.max(0, (cum[a] + (cum[b] - cum[a]) * t) / total));
  }

  return { coords, cum, total, fracAt };
}

// Trozo de la línea suavizada entre las fracciones f0 y f1 (con extremos interpolados).
export function sliceLine({ coords, cum, total }, f0, f1) {
  const at = (f) => {
    const d = Math.min(1, Math.max(0, f)) * total;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const span = cum[i] - cum[i - 1];
    const t = span > 0 ? (d - cum[i - 1]) / span : 0;
    const a = coords[i - 1];
    const b = coords[i];
    return { i, c: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
  };
  if (!(f1 > f0)) return [];
  const a = at(f0);
  const b = at(f1);
  return [a.c, ...coords.slice(a.i, b.i), b.c];
}

/**
 * Punto de retorno como fracción de la ruta original, si el ride vuelve hacia donde partió
 * (termina a menos de un 35 % de la distancia máxima alcanzada). Si no vuelve: null.
 */
export function turnPoint(points) {
  if (points.length < 3) return null;
  const start = points[0];
  let far = 0;
  let farIdx = 0;
  for (let i = 1; i < points.length; i++) {
    const d = haversine(start, points[i]);
    if (d > far) {
      far = d;
      farIdx = i;
    }
  }
  if (far < 300) return null;
  if (haversine(start, points[points.length - 1]) > far * 0.35) return null;
  let run = 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const s = haversine(points[i - 1], points[i]);
    total += s;
    if (i <= farIdx) run += s;
  }
  return total > 0 ? { index: farIdx, dist: run } : null;
}

// Color de la línea en la fracción x. Con retorno: ida, fundido corto y vuelta.
// Sin retorno: un degradé suave de ida a vuelta a lo largo de toda la ruta.
export function colorAt(x, turn, band = 0.035) {
  const a = hexRgb(IDA);
  const b = hexRgb(VUELTA);
  let t;
  if (turn == null) t = smoothstep(Math.min(1, Math.max(0, x)));
  else t = smoothstep(Math.min(1, Math.max(0, (x - (turn - band)) / (2 * band))));
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/**
 * Expresión 'line-gradient' de MapLibre: colores hasta `upTo` y transparente después
 * (así la línea se dibuja a medida que avanza el ciclista). Se usa 'step' porque MapLibre
 * le da una textura de alta resolución: el corte queda exacto, sin saltos.
 * `solid` pinta todo de un color (para el halo).
 */
export function routeGradient({ turn = null, upTo = 1, solid = null, steps = 180 } = {}) {
  const color = (x) => solid ?? colorAt(x, turn);
  const expr = ['step', ['line-progress'], color(0)];
  const end = Math.min(1, Math.max(0, upTo));
  if (solid) {
    if (end < 1) expr.push(Math.max(1e-6, end), CLEAR);
    return expr.length === 3 ? ['step', ['line-progress'], solid, 1, solid] : expr;
  }
  for (let k = 1; k < steps; k++) {
    const x = k / steps;
    if (x >= end) break;
    expr.push(x, color(x));
  }
  if (end < 1) expr.push(Math.max(1e-6, end), CLEAR);
  if (expr.length === 3) expr.push(1, color(1));
  return expr;
}
