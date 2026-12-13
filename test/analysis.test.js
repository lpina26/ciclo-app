import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitsFor, detectClimbs, speedSegments } from '../src/analysis.js';
import { computeMetrics, fmtPace } from '../src/metrics.js';

const T0 = Date.UTC(2026, 11, 13, 10, 0, 0);
const STEP_100M = 0.00089932; // ≈100 m de latitud

const line = (n, { dLat = STEP_100M, secs = 36, ele = () => null } = {}) =>
  Array.from({ length: n }, (_, i) => ({
    lat: -33.4 + i * dLat,
    lon: -70.6,
    ele: ele(i),
    acc: 5,
    t: T0 + i * secs * 1000,
  }));

test('potencia en llano: 25 km/h con 70 kg ronda 100 W', () => {
  // 25 km/h = 100 m cada 14,4 s
  const m = computeMetrics(line(60, { secs: 14.4 }), { weightKg: 70 });
  assert.ok(m.avgPowerW > 90 && m.avgPowerW < 110, `potencia ${m.avgPowerW}`);
});

test('potencia sube con el peso y en subida', () => {
  const flat = computeMetrics(line(60, { secs: 14.4 }), { weightKg: 70 }).avgPowerW;
  const heavy = computeMetrics(line(60, { secs: 14.4 }), { weightKg: 90 }).avgPowerW;
  assert.ok(heavy > flat);
  const up = computeMetrics(line(60, { secs: 14.4, ele: (i) => i * 3 }), { weightKg: 70 }).avgPowerW;
  assert.ok(up > flat * 1.5, `subida ${up} vs llano ${flat}`);
});

test('sin movimiento no hay potencia', () => {
  assert.equal(computeMetrics(line(1)).avgPowerW, null);
});

test('parciales por km: ritmo de 6 min/km en cada km', () => {
  const splits = splitsFor(line(32)); // 31 tramos de 100 m ≈ 3,1 km
  assert.ok(splits.length >= 3);
  for (const s of splits.slice(0, 3)) {
    assert.ok(Math.abs(s.paceMinPerKm - 6) < 0.05, `ritmo ${s.paceMinPerKm}`);
    assert.ok(Math.abs(s.distM - 1000) < 1);
  }
});

test('parciales suman subida por km', () => {
  // 5 m de subida cada 100 m: ≈50 m por km
  const splits = splitsFor(line(25, { ele: (i) => i * 5 }));
  assert.ok(splits[0].climbM > 40 && splits[0].climbM < 60, `subida ${splits[0].climbM}`);
});

test('subida sostenida: desnivel de 5% se detecta una vez', () => {
  const up = line(20, { ele: (i) => 600 + i * 5 });
  const flat = line(10, { ele: () => 695 }).map((p, i) => ({ ...p, lat: up.at(-1).lat + (i + 1) * STEP_100M, t: up.at(-1).t + (i + 1) * 36000 }));
  const climbs = detectClimbs([...up, ...flat]);
  assert.equal(climbs.length, 1);
  assert.ok(climbs[0].gainM > 60 && climbs[0].gainM < 100, `desnivel ${climbs[0].gainM}`);
  assert.ok(Math.abs(climbs[0].grade - 0.05) < 0.02, `pendiente ${climbs[0].grade}`);
});

test('llano no tiene subidas', () => {
  assert.equal(detectClimbs(line(30, { ele: () => 600 })).length, 0);
});

test('subidas cortas o suaves se ignoran', () => {
  // 10 m de desnivel en 1 km: menos de 30 m, no cuenta
  assert.equal(detectClimbs(line(11, { ele: (i) => 600 + i }) ).length, 0);
});

test('un tramo de 1000 m exacto no se marca como parcial', () => {
  const splits = splitsFor(line(32));
  assert.equal(splits[0].partial, false);
  assert.equal(splits[0].distM, 1000);
});

test('fmtPace reexportado desde analysis', () => {
  assert.equal(fmtPace(6), '6:00');
});

test('velocidad por tramo: a 20 km/h cada tramo marca ≈ 20', () => {
  const segs = speedSegments(line(10, { secs: 18 })); // 100 m cada 18 s = 20 km/h
  assert.equal(segs.length, 9);
  for (const s of segs) assert.ok(Math.abs(s.kmh - 20) < 0.5, 'kmh ' + s.kmh);
  assert.deepEqual(speedSegments(line(1)), []);
});

test('un tramo sin señal de varios km no deja parciales en blanco: se reparten y se marcan como estimados', () => {
  const T0 = Date.UTC(2026, 11, 13, 13, 0);
  const pts = [];
  let lat = -33.40, t = T0;
  for (let i = 0; i < 400; i++) { pts.push({ lat, lon: -70.6, ele: 600, t }); lat -= 0.000045; t += 1000; } // ~2 km
  lat -= 0.045; t += 1000 * 1000; // salto de ~5 km en 1000 s (18 km/h): pantalla apagada
  for (let i = 0; i < 400; i++) { pts.push({ lat, lon: -70.6, ele: 600, t }); lat -= 0.000045; t += 1000; }
  const s = splitsFor(pts);
  const full = s.filter((x) => !x.partial);
  assert.ok(full.length >= 8, String(full.length));
  assert.ok(full.every((x) => x.paceMinPerKm > 0), 'ningún km sin ritmo');
  const est = full.filter((x) => x.estimated);
  assert.ok(est.length >= 4 && est.length <= 6, String(est.length));
  for (const x of est) assert.ok(Math.abs(x.avgKmh - 18) < 1.5, String(x.avgKmh));
  assert.ok(!full[0].estimated);
});

test('una pausa larga detenido no alarga el km', () => {
  const T0 = Date.UTC(2026, 11, 13, 13, 0);
  const pts = [];
  let lat = -33.40, t = T0;
  for (let i = 0; i < 500; i++) { pts.push({ lat, lon: -70.6, ele: 600, t }); lat -= 0.000045; t += 1000; if (i === 100) t += 20 * 60e3; }
  const s = splitsFor(pts);
  assert.ok(s[0].elapsedMs < 5 * 60e3, String(s[0].elapsedMs));
});
