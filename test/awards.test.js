import { test } from 'node:test';
import assert from 'node:assert/strict';
import { earnedAwards, newAwards, nextAwards, AWARDS } from '../src/awards.js';
import { rpeFromScore, rpeLevel } from '../src/effort.js';
import { loadSeries, loadStatus, sessionLoad } from '../src/progress.js';

const DAY = 24 * 3600000;
const now = new Date(2026, 11, 13, 10).getTime();
const ride = (id, daysAgo, km, extra = {}) => ({
  id, startedAt: now - daysAgo * DAY, points: [],
  metrics: { distanceM: km * 1000, movingMs: (km / 20) * 3600000, climbM: km * 8 },
  ...extra,
});

test('escala 1–10 coherente con los 5 niveles', () => {
  assert.equal(rpeFromScore(0), 1);
  assert.equal(rpeFromScore(60), 3);
  assert.equal(rpeLevel(3).label, 'Moderado');
  assert.equal(rpeFromScore(209), 7);
  assert.equal(rpeLevel(7).label, 'Muy exigente');
  assert.equal(rpeFromScore(999), 10);
  assert.equal(rpeLevel(10).label, 'Máximo');
});

test('carga 7 vs 28 días', () => {
  assert.equal(sessionLoad(60 * 60000, 5), 300);
  // 3 semanas a 3 rides de 1 h con esfuerzo 5, y esta semana solo 1
  const rides = [];
  for (const d of [8, 10, 12, 15, 17, 19, 22, 24, 26]) rides.push(ride('r' + d, d, 20));
  rides.push(ride('hoy', 1, 20));
  const s = loadSeries(rides, { now, days: 42, loadOf: (r) => sessionLoad(r.metrics.movingMs, 5) });
  assert.equal(s.length, 42);
  const last = s[s.length - 1];
  assert.ok(Math.abs(last.acute - 300 / 7) < 0.01);
  assert.ok(Math.abs(last.chronic - 3000 / 28) < 0.01);
  const st = loadStatus(last.acute, last.chronic);
  assert.equal(st.key, 'muy-bajo');
  assert.equal(loadStatus(100, 100).key, 'estable');
  assert.equal(loadStatus(150, 100).key, 'muy-alto');
  assert.equal(loadStatus(0, 0), null);
});

test('premios: distancia, subida, total, racha y especiales', () => {
  const rides = [
    ride('a', 30, 12),
    ride('b', 21, 30),
    ride('c', 14, 52, { rpe: 10 }),
    ride('d', 7, 20, { records: ['distance'] }),
    ride('e', 0, 15),
  ];
  const got = new Map(earnedAwards(rides).map((e) => [e.id, e.rideId]));
  assert.equal(got.get('first'), 'a');
  assert.equal(got.get('ride-km-10'), 'a');
  assert.equal(got.get('ride-km-25'), 'b');
  assert.equal(got.get('ride-km-50'), 'c');
  assert.equal(got.get('climb-300'), 'c');
  assert.equal(got.get('total-km-100'), 'd'); // 12 + 30 + 52 = 94, llega a 100 con el cuarto
  assert.equal(got.get('limit'), 'c');
  assert.equal(got.get('record'), 'd');
  assert.equal(got.get('streak-4'), 'd'); // 5 semanas seguidas: la cuarta llega con d
  assert.ok(!got.has('ride-km-100'));
  const nuevos = newAwards(rides[4], rides).map((a) => a.id);
  assert.deepEqual(nuevos, ['streak-2', 'streak-4'].filter((id) => got.get(id) === 'e'));
  const next = nextAwards(rides, earnedAwards(rides));
  const km = next.find((x) => x.award.kind === 'ride-km');
  assert.equal(km.award.value, 100);
  assert.ok(Math.abs(km.progress - 0.52) < 1e-9);
  assert.ok(AWARDS.every((a) => a.title && a.desc && a.icon && a.tier));
});

test('5 km rápidos y madrugador', () => {
  const early = { ...ride('m', 2, 10), startedAt: new Date(2026, 11, 11, 6, 30).getTime() };
  const got = earnedAwards([early], { best5k: () => ({ ms: 11 * 60000 }) }).map((e) => e.id);
  assert.ok(got.includes('early'));
  assert.ok(got.includes('fast5k-12'));
  assert.ok(!got.includes('fast5k-10'));
});
