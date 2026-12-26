// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Informe del ride: ideas concretas para entrenar mejor, con el lugar exacto de la ruta.
// Dónde acelerar, cómo subir, cómo administrar el ritmo y, si la ruta se repite,
// dónde se ganó o perdió tiempo frente a la mejor pasada. Funciones puras.
import { haversine, smoothEle } from './metrics.js';
import { detectClimbs } from './analysis.js';

const STOP_KMH = 3; // por debajo, el intervalo cuenta como detenido
const MAX_DT_S = 300; // un hueco mayor no suma tiempo en movimiento...
const GAP_RIDE_KMH = 8; // ...salvo que entre ambos extremos se haya avanzado pedaleando (sin señal)

const km = (m) => (m / 1000).toLocaleString('es-CL', { maximumFractionDigits: 1 });
const kmh = (v) => Math.round(v).toLocaleString('es-CL');
export function mmss(s) {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Distancia acumulada (m), tiempo en movimiento acumulado (s) y altura suavizada por punto. */
export function timeline(points) {
  const d = [0];
  const mv = [0];
  let stops = 0;
  let stoppedS = 0;
  let inStop = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const step = haversine(a, b);
    const dt = Math.max(0, (b.t - a.t) / 1000);
    const v = dt > 0 ? (step / dt) * 3.6 : 0;
    const moving = !b.seg && v >= STOP_KMH && (b.gap || dt <= MAX_DT_S || v >= GAP_RIDE_KMH);
    d.push(d[i - 1] + step);
    mv.push(mv[i - 1] + (moving ? dt : 0));
    if (!moving && !b.seg && dt <= MAX_DT_S) {
      inStop += dt;
    } else if (inStop) {
      if (inStop >= 20) {
        stops += 1;
        stoppedS += inStop;
      }
      inStop = 0;
    }
  }
  // la detención final (llegaste y aún no terminas el ride) no cuenta
  const ele = smoothEle(points.map((p) => p.ele));
  return { d, mv, ele, stops, stoppedS };
}

// Valor interpolado de arr en la distancia x (arr alineado con d).
function at(d, arr, x) {
  if (x <= 0) return arr[0];
  const n = d.length - 1;
  if (x >= d[n]) return arr[n];
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (d[mid] <= x) lo = mid;
    else hi = mid;
  }
  const span = d[hi] - d[lo];
  return arr[lo] + (span > 0 ? (arr[hi] - arr[lo]) * ((x - d[lo]) / span) : 0);
}

/** Ventanas de lenM metros: velocidad en movimiento, pendiente y tiempo detenido dentro. */
export function windows(points, tl = timeline(points), lenM = 500) {
  const total = tl.d[tl.d.length - 1];
  const out = [];
  for (let a = 0; a + lenM * 0.6 <= total; a += lenM) {
    const b = Math.min(total, a + lenM);
    const moveS = at(tl.d, tl.mv, b) - at(tl.d, tl.mv, a);
    const grade = tl.ele ? (at(tl.d, tl.ele, b) - at(tl.d, tl.ele, a)) / (b - a) : 0;
    out.push({ fromM: a, toM: b, lenM: b - a, moveS, kmh: moveS > 0 ? ((b - a) / moveS) * 3.6 : 0, grade });
  }
  return out;
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

// --- ruta repetida -------------------------------------------------------------------

const CELL = 0.0009; // ≈100 m
const cellOf = (p) => `${Math.round(p.lat / CELL)}:${Math.round(p.lon / CELL)}`;
function cells(points) {
  const set = new Set();
  for (const p of points) set.add(cellOf(p));
  return set;
}
function near(set, p) {
  const y = Math.round(p.lat / CELL);
  const x = Math.round(p.lon / CELL);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (set.has(`${y + dy}:${x + dx}`)) return true;
  return false;
}
// Fracción de los puntos de a (uno cada ~100 m) que pasan cerca de la ruta b.
function coverage(a, bCells) {
  let last = null;
  let n = 0;
  let hit = 0;
  for (const p of a) {
    if (last && haversine(last, p) < 100) continue;
    last = p;
    n += 1;
    if (near(bCells, p)) hit += 1;
  }
  return n ? hit / n : 0;
}

const routeLen = (r) => r.metrics?.distanceM ?? timeline(r.points).d.at(-1);

/** Rides anteriores con la misma ruta: largo parecido, misma partida y ≥80 % del trazado en común. */
export function similarRides(ride, rides) {
  const pts = ride.points;
  if (!pts || pts.length < 10) return [];
  const len = routeLen(ride);
  if (len < 2000) return [];
  const mine = cells(pts);
  return rides.filter((r) => {
    if (r.id === ride.id || !r.points || r.points.length < 10) return false;
    const l = routeLen(r);
    if (Math.abs(l - len) > len * 0.15) return false;
    if (haversine(r.points[0], pts[0]) > 600) return false;
    return coverage(pts, cells(r.points)) >= 0.8 && coverage(r.points, mine) >= 0.8;
  });
}

// Tiempo en movimiento por sección (divisiones iguales de la distancia de cada ride).
function sectionTimes(points, n) {
  const tl = timeline(points);
  const total = tl.d.at(-1);
  return Array.from({ length: n }, (_, i) => at(tl.d, tl.mv, (total * (i + 1)) / n) - at(tl.d, tl.mv, (total * i) / n));
}

/** Comparación con la mejor pasada por la misma ruta y con el promedio. */
export function compareRoute(ride, similar, sections = 5) {
  if (!similar.length) return null;
  const moving = (r) => timeline(r.points).mv.at(-1);
  const mine = moving(ride);
  const all = [...similar.map((r) => ({ r, s: moving(r) })), { r: ride, s: mine }].sort((a, b) => a.s - b.s);
  const best = all[0].r === ride ? all[1] : all[0];
  const rank = all.findIndex((x) => x.r === ride) + 1;
  const avg = similar.reduce((s, r) => s + moving(r), 0) / similar.length;
  const total = routeLen(ride);
  const mineSec = sectionTimes(ride.points, sections);
  const bestSec = sectionTimes(best.r.points, sections);
  const diffs = mineSec.map((s, i) => ({
    fromKm: (total * i) / sections / 1000,
    toKm: (total * (i + 1)) / sections / 1000,
    deltaS: s - bestSec[i], // positivo: más lento que la mejor pasada
  }));
  return { times: similar.length + 1, rank, mineS: mine, bestS: best.s, bestAt: best.r.startedAt, avgS: avg, isBest: rank === 1, sections: diffs };
}

// --- informe -------------------------------------------------------------------------

/**
 * ride: {id, points, startedAt, metrics}; rides: historial (puede incluir el ride).
 * Devuelve { headline, route, ideas: [{kind, title, text, at?}] } con las ideas más útiles primero.
 */
export function rideReport(ride, rides = []) {
  const pts = ride.points ?? [];
  const ideas = [];
  if (pts.length < 10) return { headline: 'Este ride es muy corto para analizarlo.', route: null, ideas };
  const tl = timeline(pts);
  const total = tl.d.at(-1);
  const movingS = tl.mv.at(-1);
  const wins = windows(pts, tl);

  // 1. Ruta repetida: va primero y con más detalle
  // solo pasadas anteriores: un ride no se compara con los que hiciste después
  const similar = similarRides(ride, rides.filter((r) => r.startedAt < ride.startedAt));
  const route = compareRoute(ride, similar);
  if (route) {
    const lost = [...route.sections].sort((a, b) => b.deltaS - a.deltaS)[0];
    const won = [...route.sections].sort((a, b) => a.deltaS - b.deltaS)[0];
    if (route.isBest) {
      ideas.push({ kind: 'route', title: 'Tu mejor pasada por esta ruta', text: `Bajaste ${mmss(route.bestS - route.mineS)} tu marca anterior. La ruta ya es tu banco de pruebas: la próxima vez apunta a ganar 30 s en el tramo del km ${km(lost.fromKm * 1000)} al ${km(lost.toKm * 1000)}, donde menos mejoraste.` });
    } else {
      if (lost.deltaS > 15) {
        ideas.push({ kind: 'route', title: `Aquí está tu mayor margen: km ${km(lost.fromKm * 1000)}–${km(lost.toKm * 1000)}`, text: `En ese tramo fuiste ${mmss(lost.deltaS)} más lento que en tu mejor pasada. Es el lugar con más tiempo por recuperar: la próxima vez entra ahí con piernas frescas y sostén el ritmo.`, at: lost.fromKm * 1000 });
      }
      if (won.deltaS < -10) {
        ideas.push({ kind: 'win', title: `Donde fuiste mejor: km ${km(won.fromKm * 1000)}–${km(won.toKm * 1000)}`, text: `Le ganaste ${mmss(-won.deltaS)} a tu mejor pasada en ese tramo. Lo que hiciste ahí funciona: repítelo en el resto de la ruta.`, at: won.fromKm * 1000 });
      }
    }
  }

  // 2. Dónde acelerar: planos donde fuiste bajo tu propio ritmo de plano
  const flat = wins.filter((w) => Math.abs(w.grade) < 0.015 && w.kmh > 5);
  const flatKmh = median(flat.map((w) => w.kmh));
  if (flatKmh > 0 && flat.length >= 4) {
    // sin la salida ni la llegada: ahí se va lento por naturaleza
    const slow = flat
      .filter((w) => w.fromM >= 500 && w.toM <= total - 500)
      .filter((w) => w.kmh < flatKmh * 0.8)
      .map((w) => ({ ...w, lostS: w.moveS - w.lenM / (flatKmh / 3.6) }))
      .sort((a, b) => b.lostS - a.lostS)
      .slice(0, 2);
    for (const w of slow) {
      ideas.push({ kind: 'accel', title: `Acelera en el km ${km(w.fromM)}–${km(w.toM)}`, text: `Es plano y fuiste a ${kmh(w.kmh)} km/h; en plano tu ritmo es ${kmh(flatKmh)} km/h. Sostenerlo ahí te ahorra ${mmss(w.lostS)}. Si fue por tráfico o un cruce, busca otra línea o anticipa el cambio.`, at: w.fromM });
    }
  }

  // 3. Subidas: ritmo parejo y VAM
  const climbs = detectClimbs(pts).sort((a, b) => b.gainM - a.gainM);
  if (climbs.length) {
    const c = climbs[0];
    const mid = (c.startM + c.endM) / 2;
    const s1 = at(tl.d, tl.mv, mid) - at(tl.d, tl.mv, c.startM);
    const s2 = at(tl.d, tl.mv, c.endM) - at(tl.d, tl.mv, mid);
    const climbS = s1 + s2;
    const vam = climbS > 0 ? (c.gainM / climbS) * 3600 : 0;
    const v1 = s1 > 0 ? ((mid - c.startM) / s1) * 3.6 : 0;
    const v2 = s2 > 0 ? ((c.endM - mid) / s2) * 3.6 : 0;
    const where = `km ${km(c.startM)}–${km(c.endM)} (+${Math.round(c.gainM)} m, ${Math.round(c.grade * 100)} %)`;
    if (v1 > 0 && v2 > 0 && v2 < v1 * 0.85) {
      ideas.push({ kind: 'climb', title: `Sube más parejo: ${where}`, text: `Empezaste a ${kmh(v1)} km/h y terminaste a ${kmh(v2)} km/h. Parte 1–2 km/h más suave, sentado y con cadencia constante, y guarda el ataque para los últimos 200 m: llegarás antes arriba.`, at: c.startM });
    } else if (vam > 0) {
      ideas.push({ kind: 'climb', title: `Más rendimiento en la subida: ${where}`, text: `Subiste parejo a ${Math.round(vam).toLocaleString('es-CL')} m/h de ascenso (VAM). Para subir esa cifra: 4 repeticiones de 4 min en esa cuesta a ritmo exigente, bajando suave entre cada una, una vez por semana.`, at: c.startM });
    }
  }

  // 4. Ritmo: segunda mitad
  if (total > 8000) {
    const half = total / 2;
    const m1 = at(tl.d, tl.mv, half);
    const m2 = movingS - m1;
    const v1 = m1 > 0 ? (half / m1) * 3.6 : 0;
    const v2 = m2 > 0 ? (half / m2) * 3.6 : 0;
    const g1 = tl.ele ? at(tl.d, tl.ele, half) - tl.ele[0] : 0;
    const g2 = tl.ele ? tl.ele.at(-1) - at(tl.d, tl.ele, half) : 0;
    // una segunda mitad más lenta que no se explica por más subida
    if (v2 < v1 * 0.9 && g2 <= g1 + 40) {
      ideas.push({ kind: 'pace', title: 'Cuida la segunda mitad', text: `Pasaste de ${kmh(v1)} km/h en la primera mitad a ${kmh(v2)} km/h en la segunda. Come algo cada 45 min, bebe antes de tener sed y parte un 5 % más suave: terminarás más rápido en total.` });
    } else if (v2 > v1 * 1.05 && g2 >= g1 - 40) {
      ideas.push({ kind: 'pace', title: 'Cerraste fuerte', text: `La segunda mitad fue más rápida (${kmh(v2)} vs ${kmh(v1)} km/h): buen control. Tienes margen para partir algo más rápido.` });
    }
  }

  // 5. Detenciones
  if (tl.stops >= 3 && tl.stoppedS > movingS * 0.08) {
    ideas.push({ kind: 'stops', title: `${tl.stops} detenciones sumaron ${mmss(tl.stoppedS)}`, text: 'Cada detención enfría las piernas y cuesta volver al ritmo. Si son semáforos, una ruta con menos cruces te deja entrenar continuo; si son descansos, prueba bajar la intensidad en vez de parar.' });
  }

  // 6. Siguiente entrenamiento según lo que más pesó
  const kinds = new Set(ideas.map((i) => i.kind));
  let next;
  if (kinds.has('climb')) next = 'Cuestas: 4 × 4 min en subida a ritmo exigente, recuperando 3 min bajando suave.';
  else if (ideas.some((i) => i.kind === 'pace' && i.title.startsWith('Cuida'))) next = 'Fondo: 2 h a ritmo cómodo (puedes conversar), comiendo cada 45 min. Construye la resistencia que te faltó al final.';
  else if (kinds.has('accel')) next = 'Ritmo en plano: 3 × 10 min a tu ritmo de plano + 2 km/h, con 5 min suaves entre cada uno.';
  else next = 'Intervalos cortos: 6 × 1 min muy fuerte con 2 min suaves. Te da la chispa para cambiar de ritmo.';
  ideas.push({ kind: 'next', title: 'Tu próximo entrenamiento', text: next });

  let headline;
  if (route?.isBest) headline = `Ruta repetida (${route.times}.ª vez) y es tu mejor marca: ${mmss(route.mineS)} en movimiento.`;
  else if (route) headline = `Ruta repetida (${route.times}.ª vez). Hoy ${mmss(route.mineS)}; tu mejor ${mmss(route.bestS)} (+${mmss(route.mineS - route.bestS)}).`;
  else headline = `${km(total)} km en ${mmss(movingS)} de movimiento. Esto es lo que más rendimiento te puede dar:`;
  return { headline, route, ideas };
}
