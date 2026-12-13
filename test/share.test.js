import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speedColor, projectSegments, cardStats, shareFileName } from '../src/share.js';

const T0 = Date.UTC(2026, 11, 13, 10, 0, 0);

test('color de velocidad: extremos y punto medio', () => {
  assert.equal(speedColor(0), 'rgb(127,211,255)');
  assert.equal(speedColor(5), 'rgb(127,211,255)');
  assert.equal(speedColor(50), 'rgb(255,90,60)');
  assert.equal(speedColor(15), 'rgb(212,255,60)');
  // a mitad de camino entre 5 y 15 km/h el color queda entre azul y volt
  const mid = speedColor(10).match(/\d+/g).map(Number);
  assert.ok(mid[1] > 211 && mid[1] < 255);
});

test('proyección: el recorrido queda dentro de la caja', () => {
  const pts = Array.from({ length: 10 }, (_, i) => ({
    lat: -33.4 + i * 0.001, lon: -70.6 + i * 0.0015, t: T0 + i * 10000, ele: null, acc: 5,
  }));
  const box = { x: 100, y: 200, w: 600, h: 400 };
  const segs = projectSegments(pts, box);
  assert.equal(segs.length, 9);
  for (const s of segs) {
    for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) {
      assert.ok(x >= box.x - 0.5 && x <= box.x + box.w + 0.5, 'x ' + x);
      assert.ok(y >= box.y - 0.5 && y <= box.y + box.h + 0.5, 'y ' + y);
    }
  }
});

test('sin puntos suficientes no hay recorrido que dibujar', () => {
  assert.deepEqual(projectSegments([], { x: 0, y: 0, w: 10, h: 10 }), []);
});

test('cifras de la tarjeta: distancia, kcal activas y ritmo', () => {
  const ride = { startedAt: T0, activeMs: 600000 };
  const m = { distanceM: 3420, kcal: 109, avgKmh: 20.7, climbM: 145, paceMinPerKm: 2.9, movingMs: 600000 };
  const s = cardStats(ride, m);
  assert.equal(s[0].value, '3,42');
  assert.equal(s[0].unit, 'km');
  assert.equal(s[2].value, '109');
  assert.equal(s[2].unit, 'kcal');
  assert.equal(s[4].value, '+145');
  assert.equal(s[5].value, '2:54');
});

test('nombre de archivo PNG seguro', () => {
  assert.equal(shareFileName('Vuelta de prueba'), 'vuelta-de-prueba.png');
  assert.equal(shareFileName('  '), 'ride.png');
});

test('routeRuns: el GPS cortado y las uniones quedan como huecos, no como tramo rodado', async () => {
  const { routeRuns } = await import('../src/share.js');
  const T = Date.UTC(2026, 11, 13, 13, 0);
  const pts = [];
  let lat = -33.40, t = T;
  for (let i = 0; i < 100; i++) { pts.push({ lat, lon: -70.6, t }); lat -= 0.00018; t += 4000; } // ~2 km a 18 km/h
  lat -= 0.03; t += 600e3; // salto de ~3,3 km: pantalla apagada
  for (let i = 0; i < 100; i++) { pts.push({ lat, lon: -70.6, t }); lat -= 0.00018; t += 4000; }
  pts[150].seg = true; // unión de dos rides
  const { runs, gaps } = routeRuns(pts);
  assert.equal(gaps.length, 2);
  assert.equal(runs.length, 3);
  for (const run of runs) for (const p of run) assert.ok(p.kmh > 15 && p.kmh < 21, String(p.kmh));
});
