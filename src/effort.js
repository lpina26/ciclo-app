// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Nivel de esfuerzo del ride. Funciones puras.
// Con pulso (reloj, pulsómetro o archivo): carga por zonas de frecuencia cardíaca (método de Edwards):
// minutos en cada zona × 1..5. Sin pulso: se estima con la intensidad metabólica (MET) de cada tramo,
// que es lo mismo que mide el gasto de calorías por minuto, más un ajuste por pendiente.
import { haversine, metForKmh, MOVING_KMH, MAX_GAP_S } from './metrics.js';

export const DEFAULT_HR_MAX = 190;
export const ZONES = [
  { n: 1, from: 0.5, label: 'Z1 Recuperación' },
  { n: 2, from: 0.6, label: 'Z2 Resistencia' },
  { n: 3, from: 0.7, label: 'Z3 Tempo' },
  { n: 4, from: 0.8, label: 'Z4 Umbral' },
  { n: 5, from: 0.9, label: 'Z5 Máximo' },
];

export const LEVELS = [
  { level: 1, max: 50, label: 'Suave', recoveryH: 12, tip: 'Ideal para recuperar o rodar con amigos.' },
  { level: 2, max: 110, label: 'Moderado', recoveryH: 24, tip: 'Buena base aeróbica. Mañana puedes volver a salir.' },
  { level: 3, max: 190, label: 'Exigente', recoveryH: 36, tip: 'Hidrátate, come proteína y duerme bien hoy.' },
  { level: 4, max: 280, label: 'Muy exigente', recoveryH: 48, tip: 'Mañana mejor un rodaje suave o descanso.' },
  { level: 5, max: Infinity, label: 'Máximo', recoveryH: 72, tip: 'Esfuerzo muy alto: da 2 o 3 días de descanso activo.' },
];

/** FC máxima: la indicada por el rider, o estimada por edad (Tanaka: 208 − 0,7 × edad), o 190. */
export function hrMaxFor({ hrMax, age } = {}) {
  if (hrMax >= 120 && hrMax <= 230) return hrMax;
  if (age >= 10 && age <= 100) return Math.round(208 - 0.7 * age);
  return DEFAULT_HR_MAX;
}

/** Zona (1–5) de un pulso, o 0 si está bajo el 50 % de la FC máxima. */
export function zoneOf(bpm, hrMax) {
  const f = bpm / hrMax;
  let z = 0;
  for (const zone of ZONES) if (f >= zone.from) z = zone.n;
  return z;
}

/** Nivel por intensidad media (carga por minuto, 1–5): sirve para comparar tramos de distinto largo. */
export function intensityLevel(perMin) {
  const i = Math.max(1, Math.min(5, Math.round(perMin)));
  return LEVELS[i - 1];
}

export function levelFor(score) {
  return LEVELS.find((l) => score < l.max) || LEVELS[LEVELS.length - 1];
}

// Tramos válidos entre puntos: sin pausas ni huecos largos.
function* segments(points) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dt = (b.t - a.t) / 1000;
    if (b.seg || !(dt > 0) || (!b.gap && dt > MAX_GAP_S)) continue;
    yield { a, b, dt };
  }
}

/** Carga por pulso. Devuelve null si menos de la mitad del tiempo en movimiento tiene pulso. */
export function effortFromHr(points, hrMax) {
  const zonesMs = [0, 0, 0, 0, 0, 0]; // [bajo Z1, Z1..Z5]
  let hrMs = 0;
  let movingMs = 0;
  let sum = 0;
  for (const { a, b, dt } of segments(points)) {
    const kmh = (haversine(a, b) / dt) * 3.6;
    const moving = kmh >= MOVING_KMH;
    if (moving) movingMs += dt * 1000;
    const hr = a.hr > 0 ? a.hr : b.hr > 0 ? b.hr : null;
    if (!hr || dt > 30) continue; // sin pulso o hueco de sensor: no se inventa
    hrMs += dt * 1000;
    sum += hr * dt;
    zonesMs[zoneOf(hr, hrMax)] += dt * 1000;
  }
  if (!(hrMs > 0) || (movingMs > 0 && hrMs < movingMs * 0.5)) return null;
  const score = zonesMs.reduce((acc, ms, z) => acc + (ms / 60000) * z, 0);
  return { score, source: 'pulso', zonesMs: zonesMs.slice(1), belowMs: zonesMs[0], avgHr: sum / (hrMs / 1000), hrMax };
}

/** Carga estimada sin pulso: intensidad MET de cada tramo en movimiento, con ajuste por pendiente. */
export function effortFromMet(points) {
  const zonesMs = [0, 0, 0, 0, 0];
  for (const { a, b, dt } of segments(points)) {
    const d = haversine(a, b);
    const kmh = (d / dt) * 3.6;
    if (kmh < MOVING_KMH) continue;
    const met = metForKmh(kmh);
    let z = met < 7 ? 1 : met < 9 ? 2 : met < 11 ? 3 : met < 13 ? 4 : 5;
    if (a.ele != null && b.ele != null && d > 0) {
      const grade = (b.ele - a.ele) / d;
      if (grade > 0.08) z += 2;
      else if (grade > 0.04) z += 1;
    }
    zonesMs[Math.min(5, z) - 1] += dt * 1000;
  }
  const score = zonesMs.reduce((acc, ms, i) => acc + (ms / 60000) * (i + 1), 0);
  return { score, source: 'estimado', zonesMs, belowMs: 0, avgHr: null };
}

/**
 * Esfuerzo del ride: pulso si alcanza, si no la estimación. extra: tramo completado a mano ({movingMs, kmh}).
 * Devuelve {score, level, label, recoveryH, tip, source, zonesMs, avgHr}.
 */
export function rideEffort(points, { hrMax, age, extra } = {}) {
  const max = hrMaxFor({ hrMax, age });
  const base = effortFromHr(points, max) || effortFromMet(points);
  let score = base.score;
  if (extra?.movingMs > 0) {
    const met = metForKmh(extra.kmh || 0);
    const w = met < 7 ? 1 : met < 9 ? 2 : met < 11 ? 3 : met < 13 ? 4 : 5;
    score += (extra.movingMs / 60000) * w;
  }
  const lv = levelFor(score);
  return { ...base, score, level: lv.level, label: lv.label, recoveryH: lv.recoveryH, tip: lv.tip };
}

/**
 * Serie de pulso a lo largo del ride para el gráfico: [{km, hr}], promediada en `maxN` tramos.
 * Devuelve null si el ride no tiene pulso.
 */
export function hrSeries(points, maxN = 240) {
  const raw = [];
  let km = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i > 0) {
      const dt = (p.t - points[i - 1].t) / 1000;
      if (!p.seg && dt > 0 && (p.gap || dt <= MAX_GAP_S)) km += haversine(points[i - 1], p) / 1000;
    }
    if (p.hr > 0) raw.push({ km, hr: p.hr });
  }
  if (raw.length < 2) return null;
  const per = Math.max(1, Math.ceil(raw.length / maxN));
  const pts = [];
  for (let i = 0; i < raw.length; i += per) {
    const chunk = raw.slice(i, i + per);
    pts.push({ km: chunk[chunk.length - 1].km, hr: chunk.reduce((a, c) => a + c.hr, 0) / chunk.length });
  }
  const hrs = raw.map((r) => r.hr);
  return { pts, minHr: Math.min(...hrs), maxHr: Math.max(...hrs), totalKm: km };
}

// ---------- Escala de esfuerzo 1–10 ----------
// La app estima el número con los indicadores (pulso o velocidad, calorías y pendiente, más la duración)
// y el rider puede corregirlo con lo que sintió. Cada par de números corresponde a un nivel (1–2 Suave … 9–10 Máximo).
export const RPE_TEXT = [
  '',
  'Paseo: podrías conversar sin esfuerzo',
  'Muy cómodo, casi sin cansancio',
  'Cómodo, respiras tranquilo',
  'Puedes hablar con frases completas',
  'Hablar ya cuesta un poco',
  'Solo frases cortas',
  'Duro: apenas unas palabras',
  'Muy duro: cuesta sostenerlo',
  'Casi al máximo',
  'Lo diste todo',
];
const RPE_BP = [0, 25, 50, 80, 110, 150, 190, 235, 280, 340];

export const clampRpe = (n) => Math.max(1, Math.min(10, Math.round(n) || 1));

/** Número 1–10 a partir de la carga del ride (los cortes coinciden con los 5 niveles). */
export function rpeFromScore(score) {
  let n = 0;
  for (const b of RPE_BP) if (score >= b) n += 1;
  return clampRpe(n);
}

/** Nivel (Suave … Máximo) de un número 1–10. */
export function rpeLevel(n) {
  return LEVELS[Math.ceil(clampRpe(n) / 2) - 1];
}
