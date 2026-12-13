import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bearingDeg, cumulativeM, cameraAt, nearestIndex, nearestIndexByTime, durationForKm, smoothCamera } from '../src/flyover.js';

const T0 = Date.UTC(2026, 11, 13, 10, 0, 0);
// 40 puntos hacia el norte, cada 50 m (≈ 0,00045° de latitud)
const north = Array.from({ length: 40 }, (_, i) => ({ lat: -33.4 + i * 0.00045, lon: -70.6, t: T0 + i * 10000, ele: 600 + i, acc: 5 }));

test('rumbo: norte = 0, este = 90, sur = 180', () => {
  assert.ok(Math.abs(bearingDeg({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })) < 0.01);
  assert.ok(Math.abs(bearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 90) < 0.01);
  assert.ok(Math.abs(bearingDeg({ lat: 1, lon: 0 }, { lat: 0, lon: 0 }) - 180) < 0.01);
});

test('cámara al inicio y al final de la ruta', () => {
  const cum = cumulativeM(north);
  const start = cameraAt(north, cum, 0);
  const end = cameraAt(north, cum, 1);
  assert.ok(Math.abs(start.lat - north[0].lat) < 1e-9);
  assert.ok(Math.abs(end.lat - north[39].lat) < 1e-9);
  assert.ok(Math.abs(end.km - cum[39] / 1000) < 1e-9);
});

test('cámara a mitad de ruta mira hacia el norte y altitud interpolada', () => {
  const cum = cumulativeM(north);
  const mid = cameraAt(north, cum, 0.5);
  assert.ok(Math.abs(mid.bearing) < 1 || Math.abs(mid.bearing - 360) < 1, 'rumbo ' + mid.bearing);
  assert.ok(mid.ele > 600 && mid.ele < 639);
});

test('punto más cercano por coordenada y por tiempo', () => {
  const near = nearestIndex(north, north[12].lat + 0.00001, -70.6);
  assert.equal(near.index, 12);
  assert.ok(near.distanceM < 5);
  assert.equal(nearestIndexByTime(north, north[7].t + 1000).index, 7);
});

test('duración del video: 20 s mínimo, 60 s máximo', () => {
  assert.equal(durationForKm(0.5), 21);
  assert.equal(durationForKm(0), 20);
  assert.equal(durationForKm(100), 60);
});

test('smoothCamera: el rumbo cruza el norte por el camino corto y la vista se acerca al destino', () => {
  const s = smoothCamera({ lat: 0, lon: 0, bearing: 350 }, { lat: 1, lon: 1, bearing: 10 }, 0.5);
  assert.ok(Math.abs(((s.bearing - 0 + 540) % 360) - 180) < 1e-9 || s.bearing < 1 || s.bearing > 359, String(s.bearing));
  assert.ok(Math.abs(s.lat - 0.5) < 1e-9 && Math.abs(s.lon - 0.5) < 1e-9);
  const first = smoothCamera(null, { lat: 2, lon: 3, bearing: 90 });
  assert.deepEqual(first, { lat: 2, lon: 3, bearing: 90 });
});
