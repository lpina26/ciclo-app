// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Segmentos propios: las subidas que haces seguido se detectan solas y se cronometran en cada pasada,
// como un segmento personal. Funciones puras.
import { detectClimbs } from './analysis.js';
import { haversine, MAX_GAP_S } from './metrics.js';

export const NEAR_M = 40;

function cumulative(points) {
  const d = [0];
  for (let i = 1; i < points.length; i++) {
    const b = points[i];
    const dt = (b.t - points[i - 1].t) / 1000;
    const jump = b.seg || (!b.gap && dt > MAX_GAP_S);
    d.push(d[i - 1] + (jump ? 0 : haversine(points[i - 1], b)));
  }
  return d;
}

function pointAt(points, d, m) {
  let i = 1;
  while (i < d.length - 1 && d[i] < m) i++;
  const a = points[i - 1];
  const b = points[i];
  const f = d[i] > d[i - 1] ? Math.min(1, Math.max(0, (m - d[i - 1]) / (d[i] - d[i - 1]))) : 0;
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, ele: a.ele != null && b.ele != null ? a.ele + (b.ele - a.ele) * f : null };
}

/** Tiempo de un ride en un segmento: pasa cerca del inicio y luego cerca del final, con un largo coherente. */
export function matchEffort(points, seg) {
  if (!points || points.length < 3) return null;
  const d = cumulative(points);
  let best = null;
  for (let i = 0; i < points.length; i++) {
    if (haversine(points[i], seg.start) > NEAR_M) continue;
    // el punto más cercano al inicio en esta pasada
    let si = i;
    while (si + 1 < points.length && haversine(points[si + 1], seg.start) < haversine(points[si], seg.start)) si++;
    for (let j = si + 1; j < points.length; j++) {
      const len = d[j] - d[si];
      if (len > seg.lenM * 1.3) break;
      if (haversine(points[j], seg.end) > NEAR_M) continue;
      let ej = j;
      while (ej + 1 < points.length && haversine(points[ej + 1], seg.end) < haversine(points[ej], seg.end)) ej++;
      const l = d[ej] - d[si];
      if (l < seg.lenM * 0.8) break;
      let ms = 0;
      for (let k = si + 1; k <= ej; k++) if (!points[k].seg) ms += points[k].t - points[k - 1].t;
      if (ms > 0 && (!best || ms < best.ms)) best = { ms, kmh: l / 1000 / (ms / 3600000), at: points[si].t };
      break;
    }
    i = si;
  }
  return best;
}

/** Segmentos a partir de las subidas detectadas en todos los rides, sin duplicar la misma subida. */
export function buildSegments(rides) {
  const segs = [];
  const sorted = [...rides].sort((a, b) => a.startedAt - b.startedAt);
  for (const r of sorted) {
    if (!r.points?.length) continue;
    const d = cumulative(r.points);
    detectClimbs(r.points, { minGainM: 25, minLenM: 400 }).forEach((c, k) => {
      // el detector ancla la subida en el punto más bajo, que puede incluir llano previo: se recorta
      let from = c.startM;
      const e0 = pointAt(r.points, d, from).ele;
      if (e0 != null) while (from < c.endM - 300 && pointAt(r.points, d, from + 20).ele - e0 < 1.5) from += 20;
      c = { ...c, startM: from, lenM: c.endM - from };
      c.grade = c.gainM / c.lenM;
      const start = pointAt(r.points, d, c.startM);
      const end = pointAt(r.points, d, c.endM);
      const dup = segs.find((s) => haversine(s.start, start) < 150 && haversine(s.end, end) < 150);
      if (!dup) segs.push({ id: `s-${r.id}-${k}`, start, end, lenM: c.lenM, gainM: c.gainM, grade: c.grade });
    });
  }
  return segs;
}

/** Pasadas de cada segmento en todos los rides, de la más rápida a la más lenta. effortOf(ride, seg) memoriza. */
export function segmentBoard(rides, segs, effortOf = (r, s) => matchEffort(r.points, s)) {
  return segs.map((s) => {
    const efforts = [];
    for (const r of rides) {
      const e = effortOf(r, s);
      if (e) efforts.push({ ...e, rideId: r.id });
    }
    efforts.sort((a, b) => a.ms - b.ms);
    return { ...s, efforts, best: efforts[0] || null };
  }).filter((s) => s.efforts.length).sort((a, b) => b.efforts.length - a.efforts.length || b.gainM - a.gainM);
}

export const segmentName = (s, names = {}) =>
  names[s.id] || `Subida de ${(s.lenM / 1000).toLocaleString('es-CL', { maximumFractionDigits: 1 })} km al ${Math.round(s.grade * 100)} %`;

/**
 * Seguimiento en vivo: avisa al entrar a un segmento, compara a mitad de camino y da el tiempo al final.
 * feed(point) devuelve un evento {type: 'start'|'half'|'finish'|'lost', ...} o null.
 */
export class LiveSegments {
  constructor(segs) {
    this.segs = segs.filter((s) => s.best);
    this.active = null;
  }
  feed(p) {
    if (!this.active) {
      const s = this.segs.find((x) => haversine(p, x.start) < 30);
      if (s) {
        this.active = { s, t0: p.t, dist: 0, last: p, half: false };
        return { type: 'start', seg: s };
      }
      return null;
    }
    const a = this.active;
    if (!p.seg) a.dist += haversine(a.last, p);
    a.last = p;
    const ms = p.t - a.t0;
    if (haversine(p, a.s.end) < 30 && a.dist > a.s.lenM * 0.8) {
      this.active = null;
      return { type: 'finish', seg: a.s, ms, diffMs: ms - a.s.best.ms, pr: ms < a.s.best.ms };
    }
    if (a.dist > a.s.lenM * 1.5) {
      this.active = null;
      return { type: 'lost', seg: a.s };
    }
    if (!a.half && a.dist >= a.s.lenM / 2) {
      a.half = true;
      const ref = a.s.best.ms * (a.dist / a.s.lenM);
      return { type: 'half', seg: a.s, diffMs: ms - ref };
    }
    return null;
  }
}
