import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestCompletion, buildExtra, rideMetrics } from '../src/complete.js';
import { computeMetrics } from '../src/metrics.js';

// 10 km hacia el norte a 20 km/h, un punto cada 10 s; luego se acaba la batería.
function route(km, kmh) {
  const pts = [];
  const step = (kmh / 3.6) * 10;
  for (let d = 0, i = 0; d <= km * 1000; d += step, i++) pts.push({ lat: -33.5 + d / 111195, lon: -70.6, ele: 500, t: i * 10000, acc: 5 });
  return pts;
}

const pts = route(10, 20);
const last = pts[pts.length - 1];

test('sugerencia: distancia por calles y hora de llegada a su ritmo', () => {
  const end = { lat: last.lat + 4000 / 111195, lon: last.lon };
  const s = suggestCompletion(pts, end);
  assert.ok(Math.abs(s.straightM - 4000) < 5);
  assert.equal(s.distanceM, 5000); // 4 km × 1,25
  assert.ok(Math.abs(s.kmh - 20) < 0.3);
  assert.ok(Math.abs((s.endedAt - last.t) - 15 * 60000) < 30000); // 5 km a 20 km/h = 15 min
});

test('tramo completado suma distancia, tiempo, subida y calorías', () => {
  const x = buildExtra(pts, { distanceKm: 6, endedAt: last.t + 20 * 60000, pauseMin: 2, climbM: 40 });
  assert.equal(x.movingMs, 18 * 60000);
  const ride = { startedAt: 0, points: pts, extra: x };
  const base = computeMetrics(pts);
  const m = rideMetrics(ride);
  assert.ok(Math.abs(m.distanceM - base.distanceM - 6000) < 1);
  assert.equal(m.movingMs, base.movingMs + 18 * 60000);
  assert.equal(m.climbM, base.climbM + 40);
  assert.ok(m.kcal > base.kcal);
  assert.ok(Math.abs(m.extra.kmh - 20) < 0.01);
  assert.equal(m.endedAt, last.t + 20 * 60000);
  assert.ok(Math.abs(m.avgKmh - 20) < 0.4, `promedio ${m.avgKmh}`);
});

test('sin tramo extra, las métricas no cambian', () => {
  assert.deepEqual(rideMetrics({ startedAt: 0, points: pts }), computeMetrics(pts));
});

test('valida datos imposibles con mensajes claros', () => {
  assert.throws(() => buildExtra(pts, { distanceKm: 0, endedAt: last.t + 60000 }), /cuántos km/);
  assert.throws(() => buildExtra(pts, { distanceKm: 5, endedAt: last.t - 1000 }), /después/);
  assert.throws(() => buildExtra(pts, { distanceKm: 50, endedAt: last.t + 20 * 60000 }), /150,0 km\/h/);
  assert.throws(() => buildExtra(pts, { distanceKm: 1, endedAt: last.t + 60 * 60000 }), /minutos de pausa/);
  assert.throws(() => buildExtra(pts, { distanceKm: 5, endedAt: last.t + 10 * 60000, pauseMin: 15 }), /pausas/);
});
