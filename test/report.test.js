import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rideReport, similarRides, compareRoute, timeline, mmss } from '../src/report.js';

// Ride sintético hacia el este, un punto por segundo. speedAt(m) da km/h según la distancia.
const M_PER_DEG = 92900; // metros por grado de longitud a -33,4°
function ride({ id = 'r', km = 10, speedAt = () => 25, lat = -33.4, eleAt = () => 600, t0 = 0, endStopS = 0 } = {}) {
  const pts = [];
  let d = 0;
  let t = t0;
  while (d <= km * 1000) {
    pts.push({ lat, lon: -70.6 + d / M_PER_DEG, ele: eleAt(d), t });
    d += speedAt(d) / 3.6;
    t += 1000;
  }
  const last = pts.at(-1);
  for (let s = 0; s < endStopS; s += 5) pts.push({ ...last, t: last.t + (s + 5) * 1000 });
  return { id, points: pts, startedAt: t0 };
}

test('marca dónde acelerar: un plano lento en medio de la ruta', () => {
  const r = ride({ speedAt: (d) => (d >= 4000 && d < 5000 ? 12 : 25) });
  const rep = rideReport(r, [r]);
  const accel = rep.ideas.filter((i) => i.kind === 'accel');
  assert.ok(accel.length >= 1);
  assert.match(accel[0].title, /km 4/);
  assert.ok(accel[0].at >= 4000 && accel[0].at < 5000);
});

test('siempre termina con un próximo entrenamiento', () => {
  const r = ride();
  const rep = rideReport(r, [r]);
  assert.equal(rep.ideas.at(-1).kind, 'next');
  assert.equal(rep.route, null);
});

test('la detención al final (ya llegaste) no cuenta como detención', () => {
  const r = ride({ endStopS: 1800 });
  const tl = timeline(r.points);
  assert.equal(tl.stops, 0);
  assert.ok(!rideReport(r, [r]).ideas.some((i) => i.kind === 'stops'));
});

test('un hueco sin señal mientras pedaleas cuenta como movimiento', () => {
  const r = ride({ km: 6 });
  // se quitan 10 minutos de puntos (2,5 km a 15 km/h simulados por el salto)
  const pts = r.points.filter((p, i) => i < 200 || i > 560);
  const tl = timeline(pts);
  const real = timeline(r.points).mv.at(-1);
  assert.ok(Math.abs(tl.mv.at(-1) - real) < 5, `movimiento ${tl.mv.at(-1)} vs ${real}`);
});

test('detecta la ruta repetida y no confunde una ruta distinta', () => {
  const a = ride({ id: 'a', t0: 0 });
  const b = ride({ id: 'b', t0: 7 * 864e5, speedAt: () => 24 });
  const other = ride({ id: 'c', lat: -33.45 }); // 5,5 km más al sur
  const sim = similarRides(b, [a, b, other]);
  assert.deepEqual(sim.map((r) => r.id), ['a']);
});

test('compara con la mejor pasada y encuentra el tramo donde se perdió tiempo', () => {
  const best = ride({ id: 'best', t0: 0 });
  const today = ride({ id: 'today', t0: 864e5, speedAt: (d) => (d >= 6000 && d < 8000 ? 15 : 25) });
  const cmp = compareRoute(today, [best]);
  assert.equal(cmp.times, 2);
  assert.equal(cmp.rank, 2);
  assert.ok(cmp.mineS > cmp.bestS);
  const worst = [...cmp.sections].sort((x, y) => y.deltaS - x.deltaS)[0];
  assert.ok(worst.fromKm >= 5.9 && worst.toKm <= 8.1, `tramo ${worst.fromKm}–${worst.toKm}`);
  const rep = rideReport(today, [best, today]);
  assert.equal(rep.ideas[0].kind, 'route', 'la ruta repetida va primero');
  assert.match(rep.headline, /Ruta repetida \(2\.ª vez\)/);
});

test('si hoy fue la mejor pasada, lo celebra', () => {
  const old = ride({ id: 'old', t0: 0, speedAt: () => 22 });
  const today = ride({ id: 'today', t0: 864e5 });
  const rep = rideReport(today, [old, today]);
  assert.ok(rep.route.isBest);
  assert.match(rep.headline, /mejor marca/);
});

test('mmss da minutos y horas', () => {
  assert.equal(mmss(65), '1:05');
  assert.equal(mmss(3725), '1:02:05');
});

test('un ride muy corto no inventa ideas', () => {
  const rep = rideReport({ id: 'x', points: [] }, []);
  assert.equal(rep.ideas.length, 0);
});
