// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Premios por logros. Funciones puras: se recalculan desde los rides, en orden cronológico,
// y cada premio queda asociado al ride en que se ganó.
import { extraTotals } from './complete.js';
import { weekStart } from './progress.js';

const WEEK_MS = 7 * 24 * 3600000;
const TIERS = ['bronce', 'plata', 'oro', 'volt'];

const ladder = (kind, unit, values, title, desc, icon) =>
  values.map((v, i) => ({
    id: `${kind}-${v}`,
    kind,
    value: v,
    unit,
    tier: TIERS[Math.min(TIERS.length - 1, Math.floor((i * TIERS.length) / values.length))],
    title: title(v),
    desc: desc(v),
    icon,
  }));

const n = (v) => v.toLocaleString('es-CL');

export const AWARDS = [
  { id: 'first', kind: 'special', value: 1, unit: 'ride', tier: 'bronce', title: 'Primera rodada', desc: 'Guardaste tu primer ride en Rodada.', icon: 'bike' },
  ...ladder('ride-km', 'km', [10, 25, 50, 100, 150, 200], (v) => `Ride de ${v} km`, (v) => `Completaste ${v} km en un solo ride.`, 'road'),
  ...ladder('climb', 'm', [300, 500, 1000, 1500, 2000], (v) => `Subida de ${n(v)} m`, (v) => `Acumulaste ${n(v)} m de subida en un ride.`, 'mountain'),
  ...ladder('total-km', 'km', [100, 500, 1000, 2500, 5000], (v) => `${n(v)} km en Rodada`, (v) => `Sumaste ${n(v)} km entre todos tus rides.`, 'globe'),
  ...ladder('streak', 'sem', [2, 4, 8, 12, 26, 52], (v) => `${v} semanas seguidas`, (v) => `Saliste a rodar ${v} semanas seguidas.`, 'flame'),
  ...ladder('rides', 'rides', [10, 25, 50, 100], (v) => `${v} rides`, (v) => `Guardaste ${v} rides.`, 'stack'),
  { id: 'fast5k-12', kind: 'fast5k', value: 12, unit: 'min', tier: 'plata', title: '5 km bajo 12 min', desc: 'Hiciste 5 km en menos de 12 minutos (más de 25 km/h).', icon: 'bolt' },
  { id: 'fast5k-10', kind: 'fast5k', value: 10, unit: 'min', tier: 'oro', title: '5 km bajo 10 min', desc: 'Hiciste 5 km en menos de 10 minutos (más de 30 km/h).', icon: 'bolt' },
  { id: 'early', kind: 'special', value: 7, unit: 'am', tier: 'bronce', title: 'Madrugador', desc: 'Empezaste un ride antes de las 7:00.', icon: 'sun' },
  { id: 'limit', kind: 'special', value: 10, unit: '/10', tier: 'oro', title: 'Al límite', desc: 'Calificaste un ride con esfuerzo 10.', icon: 'heart' },
  { id: 'record', kind: 'special', value: 1, unit: 'PR', tier: 'plata', title: 'Récord personal', desc: 'Superaste uno de tus récords.', icon: 'trophy' },
];

const byId = new Map(AWARDS.map((a) => [a.id, a]));
export const awardById = (id) => byId.get(id);

/**
 * Premios ganados: [{id, rideId, at}], en el orden en que se ganaron.
 * opts.best5k(ride) → {ms} | null. Usa ride.metrics, ride.rpe y ride.records.
 */
export function earnedAwards(rides, { best5k } = {}) {
  const list = [...rides].sort((a, b) => a.startedAt - b.startedAt);
  const got = new Map();
  const give = (id, r) => {
    if (!got.has(id)) got.set(id, { id, rideId: r.id, at: r.startedAt });
  };
  let totalKm = 0;
  const weeks = new Set();
  list.forEach((r, i) => {
    const m = r.metrics || {};
    const km = ((m.distanceM || 0) + (extraTotals(r)?.distanceM || 0)) / 1000;
    totalKm += km;
    give('first', r);
    for (const a of AWARDS) {
      if (a.kind === 'ride-km' && km >= a.value) give(a.id, r);
      if (a.kind === 'climb' && (m.climbM || 0) >= a.value) give(a.id, r);
      if (a.kind === 'total-km' && totalKm >= a.value) give(a.id, r);
      if (a.kind === 'rides' && i + 1 >= a.value) give(a.id, r);
    }
    // racha: semanas seguidas hasta la semana de este ride
    let w = weekStart(r.startedAt);
    weeks.add(w);
    let streak = 0;
    while (weeks.has(w)) {
      streak += 1;
      w = weekStart(w - WEEK_MS + 3 * 3600000);
    }
    for (const a of AWARDS) if (a.kind === 'streak' && streak >= a.value) give(a.id, r);
    const f = best5k ? best5k(r) : null;
    if (f?.ms) {
      if (f.ms < 12 * 60000) give('fast5k-12', r);
      if (f.ms < 10 * 60000) give('fast5k-10', r);
    }
    if (new Date(r.startedAt).getHours() < 7) give('early', r);
    if (r.rpe === 10) give('limit', r);
    if (r.records?.length) give('record', r);
  });
  return [...got.values()];
}

/** Premios que se ganaron con este ride. */
export function newAwards(ride, rides, opts) {
  return earnedAwards(rides, opts).filter((e) => e.rideId === ride.id).map((e) => awardById(e.id));
}

/** Próximos premios de cada escalera con su avance (0–1), para motivar. */
export function nextAwards(rides, earned) {
  const have = new Set(earned.map((e) => e.id));
  const totalKm = rides.reduce((a, r) => a + ((r.metrics?.distanceM || 0) + (extraTotals(r)?.distanceM || 0)) / 1000, 0);
  const bestKm = Math.max(0, ...rides.map((r) => ((r.metrics?.distanceM || 0) + (extraTotals(r)?.distanceM || 0)) / 1000));
  const bestClimb = Math.max(0, ...rides.map((r) => r.metrics?.climbM || 0));
  const now = { 'ride-km': bestKm, climb: bestClimb, 'total-km': totalKm, rides: rides.length };
  const out = [];
  for (const kind of Object.keys(now)) {
    const a = AWARDS.find((x) => x.kind === kind && !have.has(x.id));
    if (a) out.push({ award: a, current: now[kind], progress: Math.min(1, now[kind] / a.value) });
  }
  return out.sort((a, b) => b.progress - a.progress);
}
