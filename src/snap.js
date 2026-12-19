// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Ajuste a calles ("map matching") con Mapbox: el recorrido GPS se envía al servicio, que lo
// compara con el mapa de calles y devuelve la ruta por donde realmente se pasó.
// Solo cambia el dibujo: km, tiempos, récords e informes siguen saliendo del GPS original,
// que se guarda intacto. La línea ajustada lleva la hora de cada punto para calzar con todo.
import { haversine } from './metrics.js';

export const MAX_COORDS = 100; // límite de Mapbox por consulta
const STEP_M = 30; // un punto cada ~30 m basta para seguir las calles
const MIN_CONFIDENCE = 0.15; // por debajo, ese tramo se deja con el GPS original
const API = 'https://api.mapbox.com/matching/v5/mapbox/cycling/';

/** Puntos para enviar: uno cada ~30 m, con hora estrictamente creciente (en segundos). */
export function sampleTrace(points, stepM = STEP_M) {
  const out = [];
  let lastSec = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const sec = Math.round(p.t / 1000);
    if (!(sec > lastSec)) continue;
    const last = out[out.length - 1];
    const isEnd = i === points.length - 1;
    if (!last || isEnd || haversine(last, p) >= stepM) {
      out.push(p);
      lastSec = sec;
    }
  }
  return out;
}

/** Tramos de hasta 100 puntos que se solapan en uno, para que la línea no se corte entre consultas. */
export function chunkTrace(sample, size = MAX_COORDS) {
  const out = [];
  for (let a = 0; a < sample.length - 1; a += size - 1) out.push(sample.slice(a, a + size));
  return out;
}

export function matchUrl(chunk, token) {
  const coords = chunk.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  // margen de búsqueda según la precisión del punto: entre 10 y 50 m (máximo de Mapbox)
  const radiuses = chunk.map((p) => Math.round(Math.min(50, Math.max(10, (p.acc ?? 20) * 1.5)))).join(';');
  const timestamps = chunk.map((p) => Math.round(p.t / 1000)).join(';');
  const q = new URLSearchParams({ geometries: 'geojson', overview: 'full', radiuses, timestamps, access_token: token });
  return `${API}${coords}?${q.toString().replace(/%3B/g, ';')}`;
}

// Distancia a lo largo de una línea [lon, lat] hasta la proyección de p, buscando desde el tramo `from`.
function project(coords, cum, p, from) {
  let best = { d: cum[from] ?? 0, seg: from, dist: Infinity };
  const k = Math.cos((p.lat * Math.PI) / 180);
  for (let j = Math.max(0, from); j < coords.length - 1; j++) {
    const [ax, ay] = coords[j];
    const [bx, by] = coords[j + 1];
    const dx = (bx - ax) * k;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? (((p.lon - ax) * k) * dx + (p.lat - ay) * dy) / len2 : 0;
    t = Math.min(1, Math.max(0, t));
    const ex = (ax + (bx - ax) * t - p.lon) * k;
    const ey = ay + (by - ay) * t - p.lat;
    const dist = ex * ex + ey * ey;
    if (dist < best.dist) best = { d: cum[j] + (cum[j + 1] - cum[j]) * t, seg: j, dist };
    // la búsqueda avanza: no tiene sentido mirar mucho más allá del mejor tramo
    if (j - best.seg > 60) break;
  }
  return best;
}

/**
 * Le pone hora y altura a cada vértice de la geometría ajustada, interpolando entre los
 * puntos de anclaje (los puntos GPS ya ubicados sobre la calle, en orden).
 */
export function timedGeometry(coords, anchors) {
  if (coords.length < 2 || !anchors.length) return [];
  const cum = [0];
  for (let j = 1; j < coords.length; j++) {
    cum.push(cum[j - 1] + haversine({ lat: coords[j - 1][1], lon: coords[j - 1][0] }, { lat: coords[j][1], lon: coords[j][0] }));
  }
  let seg = 0;
  const at = anchors.map((a) => {
    const pr = project(coords, cum, a, seg);
    seg = pr.seg;
    return { d: pr.d, t: a.t, ele: a.ele };
  });
  // las distancias de los anclajes no pueden retroceder
  for (let i = 1; i < at.length; i++) if (at[i].d < at[i - 1].d) at[i].d = at[i - 1].d;
  let i = 0;
  return coords.map(([lon, lat], j) => {
    const d = cum[j];
    while (i < at.length - 2 && at[i + 1].d <= d) i++;
    const a = at[i];
    const b = at[Math.min(i + 1, at.length - 1)];
    let t;
    let ele;
    if (d <= at[0].d) ({ t, ele } = at[0]);
    else if (d >= at[at.length - 1].d) ({ t, ele } = at[at.length - 1]);
    else {
      const f = b.d > a.d ? (d - a.d) / (b.d - a.d) : 0;
      t = a.t + (b.t - a.t) * f;
      ele = a.ele != null && b.ele != null ? a.ele + (b.ele - a.ele) * f : a.ele ?? b.ele;
    }
    return { lat, lon, t: Math.round(t), ele: ele ?? null };
  });
}

/**
 * Une las respuestas de Mapbox (una por tramo) en una sola línea con hora.
 * Los tramos que el servicio no logró ubicar, o con poca confianza, quedan con el GPS original.
 * results[k] = { chunk, json } ; devuelve { points, matched } (fracción de puntos ajustados).
 */
export function assemble(results) {
  const out = [];
  let anchored = 0;
  let total = 0;
  const push = (p) => {
    const last = out[out.length - 1];
    if (last && !(p.t >= last.t)) return; // el solape entre tramos no se repite
    if (last && last.lat === p.lat && last.lon === p.lon) return;
    out.push(p);
  };
  for (const { chunk, json } of results) {
    total += chunk.length;
    const tps = json?.tracepoints ?? [];
    const matchings = json?.code === 'Ok' ? json.matchings ?? [] : [];
    // por cada punto: a qué ajuste pertenece (o null)
    let i = 0;
    while (i < chunk.length) {
      const tp = tps[i];
      const m = tp ? matchings[tp.matchings_index] : null;
      if (!m || (m.confidence ?? 1) < MIN_CONFIDENCE) {
        push({ lat: chunk[i].lat, lon: chunk[i].lon, t: chunk[i].t, ele: chunk[i].ele ?? null });
        i += 1;
        continue;
      }
      // todos los puntos seguidos que pertenecen a este mismo ajuste
      const mi = tp.matchings_index;
      const anchors = [];
      while (i < chunk.length && tps[i] && tps[i].matchings_index === mi) {
        const [lon, lat] = tps[i].location;
        anchors.push({ lat, lon, t: chunk[i].t, ele: chunk[i].ele ?? null });
        i += 1;
      }
      anchored += anchors.length;
      for (const p of timedGeometry(m.geometry.coordinates, anchors)) push(p);
    }
  }
  return { points: out, matched: total ? anchored / total : 0 };
}

/**
 * Rellena los tramos largos (las calles rectas traen pocos vértices) con puntos cada ~10 m,
 * para que la cámara del 3D y de los videos avance suave y las fotos se ubiquen con precisión.
 */
export function densify(points, maxGapM = 10) {
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[i + 1];
    out.push(p);
    if (!q) break;
    const n = Math.floor(haversine(p, q) / maxGapM);
    for (let k = 1; k <= n; k++) {
      const f = k / (n + 1);
      out.push({
        lat: p.lat + (q.lat - p.lat) * f,
        lon: p.lon + (q.lon - p.lon) * f,
        t: Math.round(p.t + (q.t - p.t) * f),
        ele: p.ele != null && q.ele != null ? p.ele + (q.ele - p.ele) * f : p.ele ?? q.ele ?? null,
      });
    }
  }
  return out;
}

/**
 * Ajusta un ride a las calles. fetchJson(url) → objeto (inyectable para probar).
 * onProgress(0..1). Lanza un Error con mensaje para el usuario si la clave es inválida o no hay red.
 */
export async function snapRide(points, token, { fetchJson, onProgress } = {}) {
  if (!token) throw new Error('Falta la clave de Mapbox');
  const chunks = chunkTrace(sampleTrace(points));
  if (!chunks.length) throw new Error('El ride es muy corto para ajustarlo');
  const get = fetchJson ?? (async (url) => {
    const res = await fetch(url);
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) throw new Error('La clave de Mapbox no es válida o no permite este sitio');
    if (res.status === 429) throw new Error('Mapbox pidió esperar: intenta en un minuto');
    if (!res.ok && body.code !== 'NoMatch' && body.code !== 'NoSegment') throw new Error(body.message || `Mapbox respondió ${res.status}`);
    return body;
  });
  const results = [];
  for (let k = 0; k < chunks.length; k++) {
    results.push({ chunk: chunks[k], json: await get(matchUrl(chunks[k], token)) });
    onProgress?.((k + 1) / chunks.length);
  }
  const r = assemble(results);
  if (r.points.length < 2 || r.matched < 0.3) throw new Error('No se pudo ubicar este recorrido en las calles (¿fue por senderos?)');
  // coordenadas con 6 decimales (~10 cm): suficiente y el ride guardado pesa menos
  const line = densify(r.points).map((p) => ({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), t: p.t, ele: p.ele == null ? null : Math.round(p.ele * 10) / 10 }));
  return { points: line, matched: r.matched, provider: 'mapbox', at: Date.now() };
}

/** Puntos para dibujar: la ruta ajustada si existe y se usa; si no, el GPS original. */
export function displayPoints(ride) {
  const s = ride?.snapped;
  return s && !s.off && s.points?.length > 1 ? s.points : ride?.points ?? [];
}

/** El ride listo para dibujar: igual al original, pero con la ruta ajustada como recorrido. */
export function displayRide(ride) {
  const dp = displayPoints(ride);
  return dp === ride.points ? ride : { ...ride, points: dp };
}

/** Índice en la ruta dibujada que corresponde al punto `idx` del GPS original (por la hora). */
export function remapIndex(ride, idx) {
  const dp = displayPoints(ride);
  if (dp === ride.points || idx == null || !ride.points[idx]) return idx;
  const t = ride.points[idx].t;
  let lo = 0;
  let hi = dp.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dp[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && Math.abs(dp[lo - 1].t - t) < Math.abs(dp[lo].t - t) ? lo - 1 : lo;
}

/** Una clave pública de Mapbox empieza con "pk."; las secretas ("sk.") nunca van en el teléfono. */
export function checkToken(raw) {
  const token = String(raw || '').trim();
  if (!token) return { ok: false, error: 'Pega tu clave pública de Mapbox' };
  if (token.startsWith('sk.')) return { ok: false, error: 'Esa es una clave secreta: usa la pública, que empieza con pk.' };
  if (!/^pk\.[A-Za-z0-9._-]{20,}$/.test(token)) return { ok: false, error: 'La clave debe empezar con pk. y copiarse completa' };
  return { ok: true, token };
}
