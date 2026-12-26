// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Análisis del recorrido: parciales por kilómetro y subidas sostenidas. Funciones puras.
import { haversine, smoothEle, fmtPace, MAX_GAP_S, GAP_RIDE_KMH } from './metrics.js';

// Distancia acumulada y tiempo por punto.
function track(points) {
  const d = [0];
  const t = [points[0].t];
  for (let i = 1; i < points.length; i++) {
    d.push(d[i - 1] + haversine(points[i - 1], points[i]));
    t.push(points[i].t);
  }
  return { d, t };
}

// Parciales de cada unidad (1 km por defecto). El último tramo se muestra si mide al menos 100 m.
// Los tramos sin señal (pantalla apagada, app cerrada) llegan como un salto largo entre dos puntos:
// el tiempo y la altura se interpolan a lo largo del salto para que ningún km quede en blanco.
// Esos km se marcan como estimados. Los cortes de pausa y las detenciones largas no suman tiempo.
const GAP_STEP_M = 300;
const STOP_KMH = 2;
export function splitsFor(points, unitM = 1000) {
  if (points.length < 2) return [];
  const ele = smoothEle(points.map((p) => p.ele));
  const d = [0];
  const t = [0]; // tiempo en movimiento acumulado
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const step = p.seg ? 0 : haversine(points[i - 1], p);
    const dtS = Math.max(0, (p.t - points[i - 1].t) / 1000);
    const kmh = dtS > 0 ? (step / dtS) * 3.6 : 0;
    // detenido (semáforo, llegada a casa) o hueco largo sin avanzar: ese tiempo no cuenta en el ritmo del km
    const stopped = p.seg || kmh < STOP_KMH || (!p.gap && dtS > MAX_GAP_S && kmh < GAP_RIDE_KMH);
    d.push(d[i - 1] + step);
    t.push(t[i - 1] + (stopped ? 0 : dtS * 1000));
  }
  const total = d[d.length - 1];
  let j = 0;
  // posición fraccional de una distancia: índice del punto y fracción hacia el siguiente
  const at = (dist) => {
    if (j > 0 && d[j] > dist) j = 0;
    while (j < d.length - 2 && d[j + 1] <= dist) j++;
    const span = d[j + 1] - d[j];
    const f = span > 0 ? Math.min(1, Math.max(0, (dist - d[j]) / span)) : 0;
    return { i: j, f };
  };
  const lerp = (arr, { i, f }) => arr[i] + (arr[i + 1] - arr[i]) * f;
  const out = [];
  for (let k = 0; k * unitM < total; k++) {
    const a = k * unitM;
    const b = Math.min(total, (k + 1) * unitM);
    const len = b - a;
    if (len < 100) continue;
    const full = len >= unitM - 1; // tolera redondeo de punto flotante
    const pa = at(a);
    const pb = at(b);
    const elapsedMs = lerp(t, pb) - lerp(t, pa);
    let climb = 0;
    let gapM = 0;
    if (ele) {
      let prev = lerp(ele, pa);
      for (let i = pa.i + 1; i <= pb.i; i++) { if (ele[i] > prev) climb += ele[i] - prev; prev = ele[i]; }
      const end = lerp(ele, pb);
      if (end > prev) climb += end - prev;
    }
    for (let i = pa.i; i <= pb.i && i < d.length - 1; i++) {
      const span = d[i + 1] - d[i];
      if (span < GAP_STEP_M) continue;
      gapM += Math.min(b, d[i + 1]) - Math.max(a, d[i]);
    }
    out.push({
      km: k + 1,
      distM: len,
      elapsedMs,
      paceMinPerKm: elapsedMs > 0 ? elapsedMs / 60000 / (len / 1000) : null,
      avgKmh: elapsedMs > 0 ? (len / (elapsedMs / 1000)) * 3.6 : null,
      climbM: climb,
      partial: !full,
      estimated: gapM > len / 2,
    });
  }
  return out;
}

// Subidas sostenidas: al menos `minGainM` de desnivel, `minLenM` de largo y `minGrade` de pendiente media.
export function detectClimbs(points, { minGainM = 30, minLenM = 300, minGrade = 0.03 } = {}) {
  if (points.length < 3) return [];
  const { d, t } = track(points);
  const e = smoothEle(points.map((p) => p.ele));
  if (!e) return [];
  const out = [];
  const close = (low, top) => {
    const gain = e[top] - e[low];
    const len = d[top] - d[low];
    if (len < minLenM || gain < minGainM || gain / len < minGrade) return;
    const elapsedMs = t[top] - t[low];
    out.push({
      startM: d[low],
      endM: d[top],
      lenM: len,
      gainM: gain,
      grade: gain / len,
      elapsedMs,
      avgKmh: elapsedMs > 0 ? (len / (elapsedMs / 1000)) * 3.6 : null,
    });
  };

  let low = 0;
  let top = 0;
  let open = false;
  for (let i = 1; i < e.length; i++) {
    if (!open) {
      if (e[i] < e[low]) low = i;
      if (e[i] - e[low] >= minGainM) {
        open = true;
        top = i;
      }
    } else if (e[i] > e[top] + 1) {
      // la cima avanza solo si sube de verdad: el ruido de altitud en un llano no alarga la subida
      top = i;
    } else if (e[top] - e[i] >= minGainM / 2) {
      // bajó lo suficiente desde la cima: la subida termina ahí
      close(low, top);
      open = false;
      low = i;
      top = i;
    }
  }
  if (open) close(low, top);
  return out;
}

// Tramos entre puntos consecutivos con velocidad suavizada, para colorear la ruta por rapidez.
export function speedSegments(points, win = 5) {
  const raw = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dt = (b.t - a.t) / 1000;
    const kmh = dt > 0 ? (haversine(a, b) / dt) * 3.6 : 0;
    raw.push({ a: [a.lon, a.lat], b: [b.lon, b.lat], kmh: Math.min(60, kmh) });
  }
  const half = Math.floor(win / 2);
  return raw.map((s, i) => {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(raw.length - 1, i + half); k++) {
      sum += raw[k].kmh;
      n += 1;
    }
    return { a: s.a, b: s.b, kmh: sum / n };
  });
}

export { fmtPace };
