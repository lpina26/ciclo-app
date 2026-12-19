// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Retos mensuales: metas del mes calculadas desde tu historial (un poco más que tu promedio),
// fijas durante todo el mes. Funciones puras.
import { extraTotals } from './complete.js';
const pad = (n) => String(n).padStart(2, '0');

export const monthKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

export function monthRange(key) {
  const [y, m] = key.split('-').map(Number);
  return { start: new Date(y, m - 1, 1).getTime(), end: new Date(y, m, 1).getTime() };
}

export const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const monthName = (key) => MONTHS[Number(key.split('-')[1]) - 1];

const kmOf = (r) => ((r.metrics?.distanceM || 0) + (extraTotals(r)?.distanceM || 0)) / 1000;
const climbOf = (r) => (r.metrics?.climbM || 0) + (extraTotals(r)?.climbM || 0);
const roundTo = (v, step) => Math.round(v / step) * step;

function totals(rides, key) {
  const { start, end } = monthRange(key);
  const mine = rides.filter((r) => r.startedAt >= start && r.startedAt < end);
  return {
    km: mine.reduce((a, r) => a + kmOf(r), 0),
    climb: mine.reduce((a, r) => a + climbOf(r), 0),
    days: new Set(mine.map((r) => new Date(r.startedAt).toDateString())).size,
  };
}

/** Metas del mes: 10 % sobre el promedio de los meses anteriores con actividad (hasta 3). */
export function suggestTargets(rides, key) {
  const { start } = monthRange(key);
  const prev = [];
  for (let i = 1; i <= 3; i++) {
    const d = new Date(start);
    d.setMonth(d.getMonth() - i);
    const t = totals(rides, monthKey(d.getTime()));
    if (t.days > 0) prev.push(t);
  }
  const avg = (k) => (prev.length ? prev.reduce((a, t) => a + t[k], 0) / prev.length : 0);
  return {
    km: Math.max(100, roundTo(avg('km') * 1.1, 50)),
    climb: Math.max(500, roundTo(avg('climb') * 1.1, 250)),
    days: Math.min(25, Math.max(6, Math.round(avg('days') * 1.1) || 8)),
  };
}

export const CHALLENGES = [
  { id: 'km', label: 'Distancia', unit: 'km', icon: 'road', verb: (v) => `Rueda ${v.toLocaleString('es-CL')} km` },
  { id: 'climb', label: 'Subida', unit: 'm', icon: 'mountain', verb: (v) => `Sube ${v.toLocaleString('es-CL')} m` },
  { id: 'days', label: 'Constancia', unit: 'días', icon: 'flame', verb: (v) => `Sal a rodar ${v} días` },
];

/** Avance de cada reto del mes. */
export function challengeProgress(rides, key, targets) {
  const t = totals(rides, key);
  return CHALLENGES.map((c) => ({
    ...c,
    key,
    target: targets[c.id],
    current: t[c.id],
    progress: Math.min(1, t[c.id] / targets[c.id]),
    done: t[c.id] >= targets[c.id],
  }));
}

/** Ritmo: cuánto deberías llevar a esta altura del mes para cumplir. */
export function paceFor(target, key, now = Date.now()) {
  const { start, end } = monthRange(key);
  const f = Math.min(1, Math.max(0, (now - start) / (end - start)));
  return target * f;
}
