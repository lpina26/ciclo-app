// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Progreso: totales por semana, racha, récords personales y récords nuevos. Funciones puras.
import { haversine, MOVING_KMH, MAX_GAP_S } from './metrics.js';

const WEEK_MS = 7 * 24 * 3600000;

/** Lunes 00:00 (hora local) de la semana de t. */
export function weekStart(t) {
  const d = new Date(t);
  const dow = (d.getDay() + 6) % 7; // lunes = 0
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - dow);
  return d.getTime();
}

const val = (r) => {
  const m = r.metrics || {};
  return {
    km: (m.distanceM || 0) / 1000,
    movingMs: m.movingMs || 0,
    climbM: m.climbM || 0,
    kcal: m.kcal || 0,
    avgKmh: m.avgKmh || 0,
  };
};

/** Totales de las últimas `weeks` semanas, de la más antigua a la actual. */
export function weeklyTotals(rides, { now = Date.now(), weeks = 12 } = {}) {
  const cur = weekStart(now);
  const out = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = weekStart(cur - i * WEEK_MS + 3 * 3600000); // +3 h salva el cambio de horario
    out.push({ start, km: 0, movingMs: 0, climbM: 0, kcal: 0, rides: 0 });
  }
  const idx = new Map(out.map((w, i) => [w.start, i]));
  for (const r of rides) {
    const i = idx.get(weekStart(r.startedAt));
    if (i == null) continue;
    const v = val(r);
    const w = out[i];
    w.km += v.km;
    w.movingMs += v.movingMs;
    w.climbM += v.climbM;
    w.kcal += v.kcal;
    w.rides += 1;
  }
  return out;
}

const fmt1 = (n) => (Math.round(n * 10) / 10).toLocaleString('es-CL', { maximumFractionDigits: 1 });

/**
 * "¿Cómo voy esta semana?": totales de la semana actual frente al promedio de las 4 anteriores
 * (sin contar las semanas antes de que empezaras a usar la app) y una frase que dice qué hacer.
 * tone: 'new' (sin historial), 'idle' (aún sin rides), 'low' (bajo el promedio), 'ok' (lo igualó), 'up' (muy sobre).
 */
export function weekInsight(rides, { now = Date.now() } = {}) {
  const weeks = weeklyTotals(rides, { now, weeks: 5 });
  const cur = weeks[4];
  const prev = weeks.slice(0, 4);
  const first = prev.findIndex((w) => w.rides > 0);
  const base = first < 0 ? [] : prev.slice(first);
  const avgKm = base.length ? base.reduce((a, w) => a + w.km, 0) / base.length : 0;
  const lastKm = prev[3].km;
  const dow = (new Date(now).getDay() + 6) % 7; // lunes = 0
  const daysLeft = 6 - dow; // días que quedan después de hoy
  const end = cur.start + 6 * 24 * 3600000;
  const streak = streakWeeks(rides, { now });
  const pct = avgKm > 0 ? cur.km / avgKm : null;
  const remainingKm = avgKm > 0 ? Math.max(0, avgKm - cur.km) : 0;
  let tone;
  let message;
  if (!avgKm) {
    tone = 'new';
    message = cur.rides
      ? 'Tu primera semana con Rodada. Desde la próxima te muestro cómo vas frente a tu promedio.'
      : 'Graba tu primer ride y aquí verás cómo avanza tu semana.';
  } else if (!cur.rides) {
    tone = 'idle';
    message = `Aún no sales esta semana. Tu promedio es de ${fmt1(avgKm)} km${lastKm > 0 ? ` y la semana pasada hiciste ${fmt1(lastKm)} km` : ''}.`;
    if (streak > 0) message += ` Sal antes del domingo y mantienes tu racha de ${streak} ${streak === 1 ? 'semana' : 'semanas'}.`;
  } else if (pct >= 1.15) {
    tone = 'up';
    message = `Vas ${Math.round((pct - 1) * 100)} % sobre tu promedio: semana fuerte. Si vuelves a salir, que sea suave para recuperar.`;
  } else if (pct >= 1) {
    tone = 'ok';
    message = 'Ya igualaste tu promedio semanal. Todo lo que sumes ahora es avance.';
  } else {
    tone = 'low';
    const rem = fmt1(remainingKm);
    message = daysLeft === 0
      ? `Hoy cierra la semana: con ${rem} km igualas tu promedio.`
      : `Te faltan ${rem} km para tu promedio y quedan ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}: ${remainingKm <= 25 ? 'una salida corta' : 'una buena salida'} y lo logras.`;
  }
  return { start: cur.start, end, km: cur.km, rides: cur.rides, movingMs: cur.movingMs, climbM: cur.climbM, avgKm, lastKm, pct, remainingKm, daysLeft, streak, tone, message };
}

/** Semanas seguidas con al menos un ride (la actual cuenta si ya tiene uno; si no, desde la anterior). */
export function streakWeeks(rides, { now = Date.now() } = {}) {
  const weeks = new Set(rides.map((r) => weekStart(r.startedAt)));
  let w = weekStart(now);
  if (!weeks.has(w)) w = weekStart(w - WEEK_MS + 3 * 3600000);
  let n = 0;
  while (weeks.has(w)) {
    n += 1;
    w = weekStart(w - WEEK_MS + 3 * 3600000);
  }
  return n;
}

/**
 * Los 5 km (o distM) más rápidos dentro de un ride, en tiempo de movimiento: no cuentan pausas ni detenciones.
 * Devuelve {ms, kmh, fromKm} o null si el ride es más corto.
 */
export function fastestWindow(points, distM = 5000) {
  if (!points || points.length < 2) return null;
  const cum = [0];
  const mov = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dt = (b.t - a.t) / 1000;
    const pause = b.seg || (!b.gap && dt > MAX_GAP_S) || !(dt > 0);
    const d = pause ? 0 : haversine(a, b);
    const moving = !pause && (d / dt) * 3.6 >= MOVING_KMH;
    cum.push(cum[i - 1] + d);
    mov.push(mov[i - 1] + (moving ? dt * 1000 : 0));
  }
  if (cum[cum.length - 1] < distM) return null;
  let best = null;
  let i = 0;
  for (let j = 1; j < cum.length; j++) {
    while (i + 1 < j && cum[j] - cum[i + 1] >= distM) i++;
    const d = cum[j] - cum[i];
    if (d < distM) continue;
    const ms = ((mov[j] - mov[i]) * distM) / d;
    if (ms > 0 && (!best || ms < best.ms)) best = { ms, fromKm: cum[i] / 1000 };
  }
  if (!best) return null;
  return { ...best, kmh: distM / 1000 / (best.ms / 3600000) };
}

export const RECORDS = {
  distance: { label: 'Ride más largo', better: (a, b) => a > b },
  time: { label: 'Más tiempo pedaleando', better: (a, b) => a > b },
  climb: { label: 'Más subida', better: (a, b) => a > b },
  speed: { label: 'Mejor promedio (10 km o más)', better: (a, b) => a > b },
  best5k: { label: '5 km más rápidos', better: (a, b) => a < b },
};

function recordValues(r, best5k) {
  const v = val(r);
  const out = { distance: v.km, time: v.movingMs, climb: v.climbM };
  if (v.km >= 10 && v.avgKmh > 0) out.speed = v.avgKmh;
  const f = best5k ? best5k(r) : null;
  if (f) out.best5k = f.ms;
  return out;
}

/**
 * Récords personales: {tipo: {value, rideId, startedAt}}.
 * best5k(ride) → resultado de fastestWindow (la app lo memoriza por ride).
 */
export function personalRecords(rides, { best5k } = {}) {
  const rec = {};
  for (const r of rides) {
    const vals = recordValues(r, best5k);
    for (const [k, v] of Object.entries(vals)) {
      if (!(v > 0)) continue;
      if (!rec[k] || RECORDS[k].better(v, rec[k].value)) rec[k] = { value: v, rideId: r.id, startedAt: r.startedAt };
    }
  }
  return rec;
}

/** Récords que este ride supera frente a los demás (necesita al menos un ride previo para comparar). */
export function newRecords(ride, rides, { best5k } = {}) {
  const others = rides.filter((r) => r.id !== ride.id);
  if (!others.length) return [];
  const prev = personalRecords(others, { best5k });
  const mine = recordValues(ride, best5k);
  const out = [];
  for (const [k, v] of Object.entries(mine)) {
    if (!(v > 0)) continue;
    if (!prev[k] || RECORDS[k].better(v, prev[k].value)) out.push({ type: k, label: RECORDS[k].label, value: v, previous: prev[k]?.value ?? null });
  }
  return out;
}

// ---------- Carga de entrenamiento: 7 días frente a 28 días ----------
// Carga de un ride = minutos de entrenamiento × esfuerzo 1–10 (método de la sesión, de Foster).
const DAY_MS = 24 * 3600000;
const dayStart = (t) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export function sessionLoad(movingMs, rpe) {
  return movingMs > 0 && rpe > 0 ? (movingMs / 60000) * rpe : 0;
}

/**
 * Serie diaria de los últimos `days` días: {t, load, acute (prom. 7 días), chronic (prom. 28 días)}.
 * loadOf(ride) → carga del ride.
 */
export function loadSeries(rides, { now = Date.now(), days = 42, loadOf }) {
  const span = days + 27;
  const today = dayStart(now);
  const first = today - (span - 1) * DAY_MS;
  const daily = new Array(span).fill(0);
  for (const r of rides) {
    const i = Math.round((dayStart(r.startedAt) - first) / DAY_MS);
    if (i >= 0 && i < span) daily[i] += loadOf(r);
  }
  const out = [];
  for (let i = 27; i < span; i++) {
    let a = 0;
    let c = 0;
    for (let k = 0; k < 28; k++) {
      c += daily[i - k];
      if (k < 7) a += daily[i - k];
    }
    out.push({ t: dayStart(first + i * DAY_MS + 3 * 3600000), load: daily[i], acute: a / 7, chronic: c / 28 });
  }
  return out;
}

/** Estado de la carga: compara el promedio de 7 días con el de 28 días. */
export function loadStatus(acute, chronic) {
  if (!(chronic > 0)) return acute > 0 ? { key: 'inicio', pct: null, label: 'Empezando', text: 'Sigue sumando salidas: con 4 semanas de registros la comparación es más precisa.' } : null;
  const pct = acute / chronic - 1;
  if (pct < -0.3) return { key: 'muy-bajo', pct, label: 'Muy por debajo', text: 'Esta semana entrenaste bastante menos que tu promedio del mes. Sirve para recuperar, pero si se mantiene vas a perder forma.' };
  if (pct < -0.1) return { key: 'bajo', pct, label: 'Por debajo', text: 'Semana más liviana que tu promedio. Buen momento para recuperar o sumar una salida suave.' };
  if (pct <= 0.1) return { key: 'estable', pct, label: 'En tu rango', text: 'Tu carga de la semana está en línea con tu último mes: así se progresa sin sobrecargar.' };
  if (pct <= 0.3) return { key: 'alto', pct, label: 'Por encima', text: 'Estás entrenando más que tu promedio. Bien para progresar: cuida el sueño y la hidratación.' };
  return { key: 'muy-alto', pct, label: 'Muy por encima', text: 'Subiste mucho la carga de golpe. Los aumentos bruscos elevan el riesgo de lesión: intercala días suaves.' };
}

// ---------- Forma y frescura ----------
// Condición física = promedio exponencial de la carga de 42 días; fatiga = el de 7 días; frescura = condición − fatiga.
export function formSeries(rides, { now = Date.now(), days = 42, loadOf, warmup = 120 }) {
  const span = days + warmup;
  const today = dayStart(now);
  const first = today - (span - 1) * DAY_MS;
  const daily = new Array(span).fill(0);
  for (const r of rides) {
    const i = Math.round((dayStart(r.startedAt) - first) / DAY_MS);
    if (i >= 0 && i < span) daily[i] += loadOf(r);
  }
  let fit = 0;
  let fat = 0;
  const out = [];
  daily.forEach((load, i) => {
    fit += (load - fit) / 42;
    fat += (load - fat) / 7;
    if (i >= warmup) out.push({ t: dayStart(first + i * DAY_MS + 3 * 3600000), load, fitness: fit, fatigue: fat, form: fit - fat });
  });
  return out;
}

/** Estado del día según la frescura relativa a la condición, con la sesión que conviene hoy. */
export function formStatus(fitness, fatigue) {
  if (!(fitness > 8)) {
    return { key: 'inicio', label: 'Construyendo base', today: 'Rodaje cómodo', rpe: [3, 5], text: 'Aún hay pocos datos para medir tu forma. Suma salidas cómodas y constantes: es lo que más rinde al comienzo.' };
  }
  const r = (fitness - fatigue) / fitness;
  if (r > 0.25) return { key: 'muy-fresco', r, label: 'Muy fresco', today: 'Fondo largo o test', rpe: [5, 8], text: 'Descansaste bastante: hoy es un gran día para un fondo largo o medir tus 5 km. Si sigues sin entrenar, empezarás a perder forma.' };
  if (r > 0.05) return { key: 'fresco', r, label: 'Fresco', today: 'Intervalos o ride exigente', rpe: [7, 9], text: 'Llegas con energía: aprovecha para intervalos, cuestas o un ride exigente.' };
  if (r > -0.1) return { key: 'equilibrado', r, label: 'Equilibrado', today: 'Rodaje con tramos de tempo', rpe: [5, 6], text: 'Carga y descanso en equilibrio: rodaje con algunos tramos a ritmo sostenido.' };
  if (r > -0.3) return { key: 'cargado', r, label: 'Cargado', today: 'Rodaje suave', rpe: [3, 4], text: 'Vienes acumulando trabajo: hoy mejor un rodaje suave, de conversación cómoda.' };
  return { key: 'fatiga', r, label: 'Fatiga alta', today: 'Descanso', rpe: [1, 2], text: 'Mucha fatiga acumulada: descansa o sal a pasear muy suave. El progreso se consolida al recuperar.' };
}
