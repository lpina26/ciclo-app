import { test } from 'node:test';
import assert from 'node:assert/strict';
import { haversine, computeMetrics, formatDuration, CLIMB_THRESHOLD_M } from '../src/metrics.js';

const T0 = Date.UTC(2026, 11, 13, 10, 0, 0);
// 0,001° de latitud ≈ 111,2 m
const STEP_DEG = 0.001;

const pt = (i, { dLat = 0, lon = -70.6, ele = null, acc = 5, secs = 60 } = {}) => ({
  lat: -33.4 + i * dLat,
  lon,
  ele,
  acc,
  t: T0 + i * secs * 1000,
});

test('haversine: un grado de latitud mide unos 111,2 km', () => {
  const d = haversine({ lat: 0, lon: 0 }, { lat: 1, lon: 0 });
  assert.ok(Math.abs(d - 111195) < 100, `obtenido ${d}`);
});

test('haversine: distancia cero entre el mismo punto', () => {
  assert.equal(haversine({ lat: -33.4, lon: -70.6 }, { lat: -33.4, lon: -70.6 }), 0);
});

test('distancia acumulada de una recta de 10 puntos', () => {
  const pts = Array.from({ length: 10 }, (_, i) => pt(i, { dLat: STEP_DEG, ele: 600 }));
  const m = computeMetrics(pts);
  const expected = 9 * haversine(pts[0], pts[1]);
  assert.ok(Math.abs(m.distanceM - expected) < 0.01, `obtenido ${m.distanceM}, esperado ${expected}`);
  assert.equal(m.pointsUsed, 10);
});

test('ignora saltos menores a 2 m (ruido de GPS)', () => {
  const p0 = pt(0);
  const jitter = { ...p0, lat: p0.lat + 0.00001, t: T0 + 60000 }; // ≈1 m
  const p2 = { ...p0, lat: p0.lat + STEP_DEG, t: T0 + 120000 };   // ≈111 m
  const m = computeMetrics([p0, jitter, p2]);
  assert.ok(m.distanceM > 105 && m.distanceM < 118, `obtenido ${m.distanceM}`);
  assert.equal(m.pointsUsed, 2);
});

test('con mala precisión, un movimiento menor al error del GPS no cuenta', () => {
  const p0 = { lat: -33.4, lon: -70.6, ele: null, acc: 15, t: T0 };
  const p1 = { ...p0, lat: -33.4 + 0.000036, t: T0 + 60000 }; // ≈4 m, bajo el error de 15 m
  const m = computeMetrics([p0, p1]);
  assert.equal(m.distanceM, 0);
});

test('descarta puntos con precisión peor a 30 m', () => {
  const pts = [pt(0), pt(1, { dLat: STEP_DEG, acc: 80 }), pt(2, { dLat: STEP_DEG * 2, acc: 5 })];
  const m = computeMetrics(pts);
  assert.equal(m.pointsUsed, 2);
});

test('descarta saltos imposibles (más de 100 km/h)', () => {
  // el punto 1 salta ~5,5 km en 60 s (≈330 km/h) y debe descartarse
  const pts = [pt(0), pt(1, { dLat: 0.05 }), pt(2, { dLat: STEP_DEG })];
  const m = computeMetrics(pts);
  assert.equal(m.pointsUsed, 2);
  assert.ok(m.maxKmh < 100, `velocidad máxima ${m.maxKmh}`);
});

test('desnivel: oscilación de ±2 m no suma subida', () => {
  const eles = [600, 602, 600, 602, 600, 602, 600];
  const pts = eles.map((ele, i) => pt(i, { dLat: STEP_DEG, ele }));
  const m = computeMetrics(pts);
  assert.equal(m.climbM, 0);
  assert.equal(m.descentM, 0);
});

test('desnivel: una subida real de 10 m en pasos de 1 m suma 10 m', () => {
  const pts = Array.from({ length: 11 }, (_, i) => pt(i, { dLat: STEP_DEG, ele: 600 + i }));
  const m = computeMetrics(pts);
  // El filtro de histéresis no cuenta el residuo menor a 3 m al llegar a la cima: error máximo = umbral.
  assert.ok(Math.abs(m.climbM - 10) <= CLIMB_THRESHOLD_M, `subida ${m.climbM}`);
  assert.equal(m.descentM, 0);
});

test('desnivel: bajada se cuenta por separado', () => {
  const pts = [600, 610, 600].map((ele, i) => pt(i, { dLat: STEP_DEG, ele }));
  const m = computeMetrics(pts);
  assert.ok(Math.abs(m.climbM - 10) < 0.01);
  assert.ok(Math.abs(m.descentM - 10) < 0.01);
});

test('tiempo en movimiento excluye los tramos detenidos', () => {
  // 3 tramos en movimiento de 60 s y luego 3 tramos quietos de 60 s
  const moving = Array.from({ length: 4 }, (_, i) => pt(i, { dLat: STEP_DEG }));
  const stopped = Array.from({ length: 3 }, (_, i) => ({ ...pt(4 + i), lat: moving.at(-1).lat, t: moving.at(-1).t + (i + 1) * 60000 }));
  const m = computeMetrics([...moving, ...stopped]);
  assert.equal(m.movingMs, 3 * 60000);
  assert.equal(m.elapsedMs, 6 * 60000);
});

test('velocidad promedio se calcula sobre el tiempo en movimiento', () => {
  const pts = Array.from({ length: 5 }, (_, i) => pt(i, { dLat: STEP_DEG }));
  const m = computeMetrics(pts);
  const expected = (m.distanceM / (m.movingMs / 1000)) * 3.6;
  assert.ok(Math.abs(m.avgKmh - expected) < 0.0001);
});

test('lista vacía y un solo punto no rompen los cálculos', () => {
  const empty = computeMetrics([]);
  assert.equal(empty.distanceM, 0);
  assert.equal(empty.avgKmh, 0);
  const one = computeMetrics([pt(0)]);
  assert.equal(one.distanceM, 0);
  assert.equal(one.pointsUsed, 1);
});

test('formatDuration', () => {
  assert.equal(formatDuration(0), '0 s');
  assert.equal(formatDuration(23400), '23 s');
  assert.equal(formatDuration(90 * 1000), '2 min');
  assert.equal(formatDuration(59 * 60000), '59 min');
  assert.equal(formatDuration(65 * 60000), '1 h 05 min');
  assert.equal(formatDuration(2 * 3600000), '2 h 00 min');
});

test('si el primer punto es un pico malo, el rastro se re-ancla tras varios rechazos', () => {
  // El primer punto está ~5,5 km al norte del rastro real; los siguientes son buenos.
  const bad = { lat: -33.4 + 0.05, lon: -70.6, ele: null, acc: 5, t: T0 };
  const good = Array.from({ length: 6 }, (_, i) => pt(i + 1, { dLat: STEP_DEG }));
  const m = computeMetrics([bad, ...good]);
  // Sin re-anclaje, la distancia sería 0. Con re-anclaje, sólo suman los tramos buenos
  // a partir del punto en que se confirma el rastro (no el salto de 5,5 km).
  assert.ok(m.distanceM > 300 && m.distanceM < 450, `distancia ${m.distanceM}`);
  assert.ok(m.maxKmh < 100);
});
