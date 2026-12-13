import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeRides, mergeCandidates } from '../src/merge.js';
import { computeMetrics } from '../src/metrics.js';

// Ride recto hacia el sur a ~18 km/h, un punto por segundo.
function ride(id, t0, lat0, secs, extra = {}) {
  const points = [];
  for (let i = 0; i < secs; i++) points.push({ lat: lat0 - i * 0.000045, lon: -70.6, ele: 600, t: t0 + i * 1000 });
  return { metrics: computeMetrics(points), id, name: id, startedAt: t0, endedAt: t0 + secs * 1000, activeMs: secs * 1000, points, source: 'recorded', ...extra };
}
const T = Date.UTC(2026, 11, 13, 11, 53);

test('une dos partes: el primero conserva id y nombre, los puntos quedan en orden', () => {
  const a = ride('a', T, -33.40, 600);
  const b = ride('b', T + 20 * 60e3, -33.43, 600);
  const { ride: m, removedId } = mergeRides(b, a);
  assert.equal(m.id, 'a');
  assert.equal(removedId, 'b');
  assert.equal(m.points.length, 1200);
  assert.ok(m.points.every((p, i) => !i || p.t > m.points[i - 1].t));
  assert.equal(m.activeMs, 1200e3);
  assert.equal(m.endedAt, b.endedAt);
  assert.deepEqual(m.mergedFrom, ['a', 'b']);
  // sin hueco largo entre las dos partes, los km son la suma más el tramo entre ambas
  const km = computeMetrics(m.points).distanceM;
  assert.ok(km >= computeMetrics(a.points).distanceM + computeMetrics(b.points).distanceM);
});

test('conserva los tramos a mano de los extremos y descarta los del medio', () => {
  const a = ride('a', T, -33.40, 300, { extraStart: { distanceM: 1000 }, extra: { distanceM: 500 } });
  const b = ride('b', T + 30 * 60e3, -33.43, 300, { extraStart: { distanceM: 700 }, extra: { distanceM: 200 } });
  const { ride: m, droppedExtraM } = mergeRides(a, b);
  assert.equal(m.extraStart.distanceM, 1000);
  assert.equal(m.extra.distanceM, 200);
  assert.equal(droppedExtraM, 1200);
});

test('no une rides que se cruzan; candidatos solo del mismo día', () => {
  const a = ride('a', T, -33.40, 600);
  const over = ride('o', T + 300e3, -33.43, 600);
  const later = ride('l', T + 90 * 60e3, -33.43, 600);
  const other = ride('x', T + 2 * 86400e3, -33.43, 600);
  assert.throws(() => mergeRides(a, over), /se cruzan/);
  assert.deepEqual(mergeCandidates(a, [a, over, later, other]).map((r) => r.id), ['l']);
});

test('km del medio: se suman como tramo a mano y la línea recta del hueco no se cuenta', async () => {
  const { rideMetrics } = await import('../src/complete.js');
  const a = ride('a', T, -33.40, 600);
  const b = ride('b', T + 20 * 60e3, -33.43, 600);
  const base = rideMetrics(mergeRides(a, b).ride).distanceM;
  const { ride: m } = mergeRides(a, b, { midKm: 2.65 });
  assert.equal(m.extraMid.distanceM, 2650);
  assert.equal(m.extraMid.movingMs, b.points[0].t - a.points.at(-1).t);
  const total = rideMetrics(m).distanceM;
  const parts = computeMetrics(a.points).distanceM + computeMetrics(b.points).distanceM;
  assert.ok(Math.abs(total - (parts + 2650)) < 5, total + ' vs ' + (parts + 2650));
  assert.ok(total > base);
  assert.throws(() => mergeRides(a, b, { midKm: 30 }), /no cuadra/);
  assert.ok(!a.points.some((p) => p.seg) && !b.points.some((p) => p.seg)); // no toca los originales
});

test('km perdidos dentro de los rides: se aceptan aunque el hueco entre ambos sea de 1 minuto', async () => {
  const { rideMetrics } = await import('../src/complete.js');
  const a = ride('a', T, -33.40, 1800);
  const b = ride('b', T + 1860e3, -33.48, 1800);
  const { ride: m } = mergeRides(a, b, { midKm: 2.76 });
  assert.equal(m.extraMid.distanceM, 2760);
  // a la velocidad media de lo grabado (~18 km/h), 2,76 km son unos 9 minutos
  assert.ok(m.extraMid.movingMs > 8 * 60e3 && m.extraMid.movingMs < 10 * 60e3, String(m.extraMid.movingMs));
  const parts = computeMetrics(a.points).distanceM + computeMetrics(b.points).distanceM;
  assert.ok(Math.abs(rideMetrics(m).distanceM - (parts + 2760)) < 5);
});
