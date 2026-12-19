// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Guion del video del ride: escenas, cámara cinematográfica suavizada, pausas en fotos y avisos.
// Puro (sin navegador): recibe puntos y devuelve, para cada instante, dónde va la cámara y qué mostrar.
import { bearingDeg, cumulativeM } from './flyover.js';

export const FPS = 30;
export const INTRO_HOLD_S = 1.6;  // portada quieta sobre la ruta completa
export const INTRO_S = 4.6;       // portada + descenso hasta la partida
export const PHOTO_S = 3.4;       // pausa en cada foto
export const OUTRO_S = 4.6;       // la cámara se eleva y orbita la ruta completa
export const SUMMARY_S = 4.4;     // resumen final
export const CALLOUT_S = 2.6;     // duración de cada aviso en pantalla
const STEP_M = 25;                // separación de las llaves de cámara
const PITCH = 62;

export const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const lerp = (a, b, k) => a + (b - a) * k;
// diferencia angular más corta de a hacia b, en grados
const angleDelta = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;

// Segundos de vuelo según la distancia: 16 s para rides cortos, hasta 48 s para los largos.
export function flyDurationS(km) {
  return Math.min(48, Math.max(16, 14 + km * 0.7));
}

function lowerBound(arr, x) {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function interpAt(cum, values, d) {
  const i = lowerBound(cum, d);
  if (i === 0) return values[0];
  const span = cum[i] - cum[i - 1];
  const f = span > 0 ? (d - cum[i - 1]) / span : 0;
  return values[i - 1] + (values[i] - values[i - 1]) * f;
}

// Suavizado gaussiano de una serie, con radio en número de muestras.
function gaussian(values, radius) {
  if (radius < 1) return values.slice();
  const sigma = radius / 2;
  const w = [];
  for (let k = -radius; k <= radius; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  return values.map((_, i) => {
    let sum = 0;
    let ws = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j < 0 || j >= values.length) continue;
      sum += values[j] * w[k + radius];
      ws += w[k + radius];
    }
    return sum / ws;
  });
}

// Altitudes sin huecos: rellena los nulos con el vecino conocido.
function filledEle(points) {
  const out = points.map((p) => (Number.isFinite(p.ele) ? p.ele : null));
  let last = out.find((v) => v != null);
  if (last == null) return { ele: out.map(() => 0), hasEle: false };
  for (let i = 0; i < out.length; i++) {
    if (out[i] == null) out[i] = last;
    else last = out[i];
  }
  return { ele: out, hasEle: true };
}

// Velocidad de una rampa trapezoidal: acelera, avanza parejo y frena. u y r entre 0 y 1.
export function trapezoid(u, r) {
  const x = clamp01(u);
  if (r <= 0) return x;
  const v = 1 / (1 - r);
  if (x < r) return (v * x * x) / (2 * r);
  if (x <= 1 - r) return v * (r / 2 + (x - r));
  return 1 - (v * (1 - x) * (1 - x)) / (2 * r);
}

// Perfil de altitud muestreado parejo por distancia, para el gráfico del video.
function sampleProfile(cum, ele, n) {
  const total = cum[cum.length - 1] || 1;
  const values = [];
  for (let i = 0; i < n; i++) values.push(interpAt(cum, ele, (i / (n - 1)) * total));
  const smooth = gaussian(values, 2);
  return { values: smooth, min: Math.min(...smooth), max: Math.max(...smooth) };
}

/**
 * Arma el guion completo del video.
 * points: [{lat, lon, ele, t}]; opciones:
 *  overview: {lat, lon, zoom} cámara que muestra la ruta entera (la calcula el mapa)
 *  zoom: zoom de seguimiento; photos: [{idx, ...}]; climbs: salida de detectClimbs
 */
export function buildTimeline(points, { overview, zoom = 14.6, photos = [], climbs = [] } = {}) {
  if (!points || points.length < 2) throw new Error('El ride necesita al menos 2 puntos');
  const cum = cumulativeM(points);
  const total = Math.max(1, cum[cum.length - 1]);
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const times = points.map((p) => p.t);
  const { ele, hasEle } = filledEle(points);
  const t0 = times[0];

  // Llaves de cámara cada 25 m: posición suavizada, rumbo suavizado y velocidad local.
  const n = Math.floor(total / STEP_M) + 2;
  const kd = [];
  for (let k = 0; k < n; k++) kd.push(Math.min(total, k * STEP_M));
  const rawLat = kd.map((d) => interpAt(cum, lats, d));
  const rawLon = kd.map((d) => interpAt(cum, lons, d));
  const rPos = Math.max(1, Math.round(Math.min(200, total / 10) / STEP_M));
  const sLat = gaussian(rawLat, rPos);
  const sLon = gaussian(rawLon, rPos);
  const look = Math.max(1, Math.round(Math.min(350, total / 5) / STEP_M));
  const rawBear = [];
  for (let k = 0; k < n; k++) {
    const j = Math.min(n - 1, k + look);
    if (j > k && (sLat[j] !== sLat[k] || sLon[j] !== sLon[k])) {
      rawBear.push(bearingDeg({ lat: sLat[k], lon: sLon[k] }, { lat: sLat[j], lon: sLon[j] }));
    } else {
      rawBear.push(rawBear.length ? rawBear[rawBear.length - 1] : 0);
    }
  }
  // desenrolla el ángulo para que pasar de 359° a 1° no dé una vuelta completa
  const unwrapped = [rawBear[0]];
  for (let k = 1; k < n; k++) unwrapped.push(unwrapped[k - 1] + angleDelta(rawBear[k - 1], rawBear[k]));
  const rBear = Math.max(1, Math.round(Math.min(600, total / 6) / STEP_M));
  const sBear = gaussian(unwrapped, rBear);
  const rawKmh = kd.map((d) => {
    const d0 = Math.max(0, d - 60);
    const d1 = Math.min(total, d + 60);
    const dt = interpAt(cum, times, d1) - interpAt(cum, times, d0);
    return dt > 0 ? Math.min(90, ((d1 - d0) / (dt / 1000)) * 3.6) : 0;
  });
  const sKmh = gaussian(rawKmh, 3);

  const keyAt = (d) => {
    const f = clamp01(d / total) * (total / STEP_M);
    const i = Math.min(n - 2, Math.floor(f));
    const g = Math.min(1, f - i);
    return {
      lat: lerp(sLat[i], sLat[i + 1], g),
      lon: lerp(sLon[i], sLon[i + 1], g),
      bearing: lerp(sBear[i], sBear[i + 1], g),
      kmh: lerp(sKmh[i], sKmh[i + 1], g),
    };
  };

  // Posición real (sin suavizar) del ciclista y cifras del panel a una distancia d.
  const riderAt = (d) => ({ lat: interpAt(cum, lats, d), lon: interpAt(cum, lons, d) });
  const hudAt = (d) => ({
    km: d / 1000,
    elapsedMs: interpAt(cum, times, d) - t0,
    ele: hasEle ? interpAt(cum, ele, d) : null,
    kmh: keyAt(d).kmh,
  });

  // El centro de la cámara va un poco adelante: el ciclista queda en el tercio inferior.
  const ahead = Math.min(140, total * 0.03);
  const follow = (d) => {
    const c = keyAt(Math.min(total, d + ahead));
    const b = keyAt(d).bearing;
    return { lat: c.lat, lon: c.lon, zoom, pitch: PITCH, bearing: b };
  };

  // Fotos ordenadas por distancia (máximo 10), cada una con una pausa.
  const stops = photos
    .filter((p) => Number.isInteger(p.idx) && p.idx >= 0 && p.idx < points.length)
    .map((p) => ({ photo: p, d: cum[p.idx] }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 10);

  const flyS = flyDurationS(total / 1000);
  const segs = [];
  let t = INTRO_S;
  let cur = 0;
  const pushMove = (to) => {
    const dist = to - cur;
    if (dist <= 0) return;
    const dur = Math.max(0.8, (flyS * dist) / total);
    segs.push({ kind: 'move', t0: t, dur, d0: cur, d1: to, r: Math.min(0.45, 1.4 / dur) });
    t += dur;
    cur = to;
  };
  for (const s of stops) {
    pushMove(s.d);
    segs.push({ kind: 'photo', t0: t, dur: PHOTO_S, d: s.d, photo: s.photo });
    t += PHOTO_S;
  }
  pushMove(total);
  const flyEnd = t;
  const outroEnd = flyEnd + OUTRO_S;
  const duration = outroEnd + SUMMARY_S;

  const dAtMove = (seg, tt) => lerp(seg.d0, seg.d1, trapezoid((tt - seg.t0) / seg.dur, seg.r));

  // Instante en que la cámara pasa por la distancia d (para programar avisos).
  const timeForD = (d) => {
    for (const s of segs) {
      if (s.kind === 'photo' && Math.abs(s.d - d) < 1e-6) return s.t0;
      if (s.kind !== 'move' || d < s.d0 || d > s.d1) continue;
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (dAtMove(s, s.t0 + mid * s.dur) < d) lo = mid;
        else hi = mid;
      }
      return s.t0 + hi * s.dur;
    }
    return flyEnd;
  };

  // Avisos: kilómetros, subidas, cimas y velocidad máxima.
  const events = [];
  const step = total >= 40000 ? 10 : total >= 12000 ? 5 : total >= 3000 ? 1 : 0;
  if (step) {
    for (let km = step; km * 1000 < total - 300; km += step) events.push({ kind: 'km', d: km * 1000, km });
  }
  for (const c of climbs) {
    if (!(c.startM >= 0) || !(c.endM <= total + 1)) continue;
    events.push({ kind: 'climb', d: c.startM, lenM: c.lenM, gainM: c.gainM, grade: c.grade });
    events.push({ kind: 'top', d: Math.min(total, c.endM), ele: hasEle ? interpAt(cum, ele, c.endM) : null, gainM: c.gainM });
  }
  let maxK = -1;
  for (let k = Math.floor(n * 0.03); k < Math.ceil(n * 0.97); k++) if (maxK < 0 || sKmh[k] > sKmh[maxK]) maxK = k;
  if (maxK >= 0 && sKmh[maxK] > 5) events.push({ kind: 'max', d: kd[maxK], kmh: sKmh[maxK] });
  events.sort((a, b) => a.d - b.d);
  let lastT = -Infinity;
  for (const e of events) {
    e.t = Math.max(timeForD(e.d), lastT + CALLOUT_S + 0.2);
    lastT = e.t;
  }
  const shownEvents = events.filter((e) => e.t + CALLOUT_S <= flyEnd + 0.01);

  const startCam = follow(0);
  const over = {
    lat: overview?.lat ?? (Math.min(...lats) + Math.max(...lats)) / 2,
    lon: overview?.lon ?? (Math.min(...lons) + Math.max(...lons)) / 2,
    zoom: overview?.zoom ?? 12,
  };
  const endCam = follow(total);
  const outroTarget = { lat: over.lat, lon: over.lon, zoom: over.zoom - 0.15, pitch: 50, bearing: endCam.bearing + 60 };

  function at(time) {
    const tt = Math.min(duration, Math.max(0, time));
    const base = { t: tt, duration };

    if (tt < INTRO_S) {
      const k = easeInOut(clamp01((tt - INTRO_HOLD_S) / (INTRO_S - INTRO_HOLD_S)));
      const fromBearing = startCam.bearing - 40;
      return {
        ...base,
        scene: 'intro',
        k: tt / INTRO_S,
        d: 0,
        cam: {
          lat: lerp(over.lat, startCam.lat, k),
          lon: lerp(over.lon, startCam.lon, k),
          zoom: lerp(over.zoom, startCam.zoom, k),
          pitch: lerp(0, startCam.pitch, k),
          bearing: fromBearing + angleDelta(fromBearing, startCam.bearing) * k,
        },
        rider: riderAt(0),
        hud: hudAt(0),
        callouts: [],
      };
    }

    if (tt < flyEnd) {
      let seg = segs[segs.length - 1];
      for (const s of segs) {
        if (tt < s.t0 + s.dur) {
          seg = s;
          break;
        }
      }
      const callouts = shownEvents
        .filter((e) => tt >= e.t && tt < e.t + CALLOUT_S)
        .map((e) => {
          const age = tt - e.t;
          return { ...e, alpha: Math.min(1, age / 0.35, (CALLOUT_S - age) / 0.35) };
        });
      if (seg.kind === 'photo') {
        const k = clamp01((tt - seg.t0) / seg.dur);
        const cam = follow(seg.d);
        cam.bearing += 14 * Math.sin(Math.PI * k);
        cam.zoom += 0.35 * Math.sin(Math.PI * k);
        return { ...base, scene: 'photo', k, d: seg.d, cam, rider: riderAt(seg.d), hud: hudAt(seg.d), photo: seg.photo, callouts };
      }
      const d = dAtMove(seg, tt);
      return { ...base, scene: 'fly', k: d / total, d, cam: follow(d), rider: riderAt(d), hud: hudAt(d), callouts };
    }

    const end = { ...base, d: total, rider: riderAt(total), hud: hudAt(total), callouts: [] };
    if (tt < outroEnd) {
      const k = easeInOut(clamp01((tt - flyEnd) / OUTRO_S));
      return {
        ...end,
        scene: 'outro',
        k,
        cam: {
          lat: lerp(endCam.lat, outroTarget.lat, k),
          lon: lerp(endCam.lon, outroTarget.lon, k),
          zoom: lerp(endCam.zoom, outroTarget.zoom, k),
          pitch: lerp(endCam.pitch, outroTarget.pitch, k),
          bearing: lerp(endCam.bearing, outroTarget.bearing, k),
        },
      };
    }
    const k = clamp01((tt - outroEnd) / SUMMARY_S);
    return { ...end, scene: 'summary', k, cam: { ...outroTarget, bearing: outroTarget.bearing + 12 * k } };
  }

  return {
    duration,
    frames: Math.ceil(duration * FPS),
    total,
    flyEnd,
    segments: segs,
    events: shownEvents,
    profile: sampleProfile(cum, ele, 160),
    hasEle,
    at,
  };
}
