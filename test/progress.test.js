import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekStart, weeklyTotals, streakWeeks, fastestWindow, personalRecords, newRecords } from '../src/progress.js';

const DAY = 24 * 3600000;
const now = new Date(2026, 11, 13, 10).getTime(); // domingo 13 dic 2026
const ride = (id, daysAgo, km, extra = {}) => ({
  id,
  startedAt: now - daysAgo * DAY,
  points: [],
  metrics: { distanceM: km * 1000, movingMs: (km / 20) * 3600000, climbM: km * 10, kcal: km * 30, avgKmh: 20, ...extra },
});

test('la semana empieza el lunes', () => {
  const ws = new Date(weekStart(now));
  assert.equal(ws.getDay(), 1);
  assert.equal(ws.getDate(), 7);
  assert.equal(ws.getHours(), 0);
});

test('totales por semana, de la más antigua a la actual', () => {
  const rides = [ride('a', 0, 30), ride('b', 2, 20), ride('c', 8, 40), ride('d', 200, 99)];
  const w = weeklyTotals(rides, { now, weeks: 4 });
  assert.equal(w.length, 4);
  assert.equal(w[3].km, 50);
  assert.equal(w[3].rides, 2);
  assert.equal(w[2].km, 40);
  assert.equal(w[0].km + w[1].km, 0);
});

test('racha de semanas seguidas', () => {
  assert.equal(streakWeeks([ride('a', 0, 10), ride('b', 7, 10), ride('c', 14, 10), ride('d', 28, 10)], { now }), 3);
  // la semana actual aún sin ride no corta la racha
  assert.equal(streakWeeks([ride('b', 7, 10), ride('c', 14, 10)], { now }), 2);
  assert.equal(streakWeeks([], { now }), 0);
});

// Recta: primeros 5 km a 20 km/h, luego 5 km a 30 km/h, con una pausa larga en medio.
function track() {
  const pts = [];
  let d = 0;
  let t = 0;
  const push = (seg) => pts.push({ lat: -33.5 + d / 111195, lon: -70.6, t, ...(seg ? { seg: true } : {}) });
  push();
  while (d < 5000) { d += (20 / 3.6) * 10; t += 10000; push(); }
  t += 20 * 60000; // 20 min de pausa
  push(true);
  while (d < 10500) { d += (30 / 3.6) * 10; t += 10000; push(); }
  return pts;
}

test('5 km más rápidos: encuentra el tramo y no cuenta la pausa', () => {
  const f = fastestWindow(track());
  assert.ok(Math.abs(f.kmh - 30) < 0.8, `kmh ${f.kmh}`);
  assert.ok(f.fromKm > 4.9);
  assert.equal(fastestWindow(track(), 50000), null);
});

test('récords personales y récords nuevos de un ride', () => {
  const best = { a: { ms: 15 * 60000 }, b: { ms: 12 * 60000 } };
  const b5 = (r) => best[r.id] || null;
  const old = [ride('a', 10, 40), ride('b', 5, 25, { avgKmh: 26 })];
  const rec = personalRecords(old, { best5k: b5 });
  assert.equal(rec.distance.rideId, 'a');
  assert.equal(rec.speed.rideId, 'b');
  assert.equal(rec.best5k.value, 12 * 60000);
  const hoy = ride('h', 0, 45, { avgKmh: 24 });
  best.h = { ms: 11 * 60000 };
  const nuevos = newRecords(hoy, [...old, hoy], { best5k: b5 }).map((n) => n.type);
  assert.deepEqual(nuevos.sort(), ['best5k', 'climb', 'distance', 'time']);
  // el primer ride no genera récords (no hay con qué comparar)
  assert.deepEqual(newRecords(hoy, [hoy], { best5k: b5 }), []);
});

test('weekInsight: compara la semana con el promedio de las anteriores y dice qué hacer', async () => {
  const { weekInsight } = await import('../src/progress.js');
  const sat = new Date(2026, 11, 19, 12).getTime(); // sábado 19 dic 2026
  const ride = (y, mo, d, km) => ({ startedAt: new Date(y, mo, d, 9).getTime(), metrics: { distanceM: km * 1000, movingMs: km * 150000 } });
  // sin historial
  assert.equal(weekInsight([], { now: sat }).tone, 'new');
  assert.equal(weekInsight([ride(2026, 11, 19, 30)], { now: sat }).tone, 'new');
  // semanas anteriores de 50 km (empezó hace 2 semanas: las vacías de antes no bajan el promedio)
  const hist = [ride(2026, 11, 2, 50), ride(2026, 11, 9, 30), ride(2026, 11, 10, 20)];
  const low = weekInsight([...hist, ride(2026, 11, 17, 40)], { now: sat });
  assert.equal(Math.round(low.avgKm), 50);
  assert.equal(low.tone, 'low');
  assert.equal(low.daysLeft, 1);
  assert.equal(Math.round(low.remainingKm), 10);
  assert.match(low.message, /10 km/);
  assert.match(low.message, /1 día/);
  const ok = weekInsight([...hist, ride(2026, 11, 17, 52)], { now: sat });
  assert.equal(ok.tone, 'ok');
  const up = weekInsight([...hist, ride(2026, 11, 17, 70)], { now: sat });
  assert.equal(up.tone, 'up');
  assert.match(up.message, /40 %/);
  const idle = weekInsight(hist, { now: sat });
  assert.equal(idle.tone, 'idle');
  assert.match(idle.message, /racha de 2 semanas/);
  // domingo: la semana cierra hoy
  const sun = new Date(2026, 11, 20, 10).getTime();
  assert.match(weekInsight([...hist, ride(2026, 11, 17, 40)], { now: sun }).message, /Hoy cierra la semana/);
  // la semana va de lunes a domingo
  const w = weekInsight(hist, { now: sat });
  assert.equal(new Date(w.start).getDate(), 14);
  assert.equal(new Date(w.end).getDate(), 20);
});
