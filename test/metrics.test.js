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

import { fmtPace } from '../src/metrics.js';

test('ritmo en min/km y su formato', () => {
  assert.equal(fmtPace(5.5333), '5:32');
  assert.equal(fmtPace(null), '—');
  assert.equal(fmtPace(0), '—');
  assert.equal(fmtPace(120), '—');
});

test('extremos de altitud y precisión media', () => {
  const pts = [
    { lat: -33.4, lon: -70.6, ele: 600, acc: 4, t: T0 },
    { lat: -33.4 + STEP_DEG, lon: -70.6, ele: 640, acc: 8, t: T0 + 60000 },
    { lat: -33.4 + 2 * STEP_DEG, lon: -70.6, ele: 610, acc: 6, t: T0 + 120000 },
  ];
  const m = computeMetrics(pts);
  assert.equal(m.minEle, 600);
  assert.equal(m.maxEle, 640);
  assert.equal(m.currentEle, 610);
  assert.ok(Math.abs(m.avgAccuracyM - 6) < 1e-9);
});

test('ritmo se calcula sobre el tiempo en movimiento', () => {
  const pts = Array.from({ length: 5 }, (_, i) => pt(i, { dLat: STEP_DEG }));
  const m = computeMetrics(pts);
  const expected = m.movingMs / 60000 / (m.distanceM / 1000);
  assert.ok(Math.abs(m.paceMinPerKm - expected) < 1e-9);
});

test('velocidad actual es 0 si no hay avance reciente', () => {
  const moving = Array.from({ length: 3 }, (_, i) => pt(i, { dLat: STEP_DEG }));
  const stoppedLong = [{ ...moving[2], t: moving[2].t + 60000 }]; // 60 s sin avance
  const m = computeMetrics([...moving, ...stoppedLong]);
  assert.equal(m.currentKmh, 0);
  assert.ok(computeMetrics(moving).currentKmh > 0);
});

import { metForKmh, DEFAULT_WEIGHT_KG } from '../src/metrics.js';

test('MET por velocidad sigue la tabla del compendio', () => {
  assert.equal(metForKmh(12), 6.8);
  assert.equal(metForKmh(17), 8.0);
  assert.equal(metForKmh(20), 10.0);
  assert.equal(metForKmh(24), 12.0);
  assert.equal(metForKmh(30), 15.8);
});

test('calorías activas: una hora a 20 km/h con 70 kg ≈ 630 kcal (MET 10 − 1)', () => {
  // 20 km/h = 333 m por minuto; 61 puntos cada 60 s = 60 min de movimiento
  const pts = Array.from({ length: 61 }, (_, i) => pt(i, { dLat: 0.002996 }));
  const m = computeMetrics(pts);
  assert.equal(DEFAULT_WEIGHT_KG, 70);
  assert.ok(Math.abs(m.kcal - 630) / 630 < 0.02, 'kcal ' + m.kcal);
  // totales: activas + 70 kcal/h de reposo durante 1 hora
  assert.ok(Math.abs(m.kcalTotal - 700) / 700 < 0.02, 'total ' + m.kcalTotal);
});

test('calorías escalan con el peso y no cuentan tiempo detenido', () => {
  const pts = Array.from({ length: 61 }, (_, i) => pt(i, { dLat: 0.002996 }));
  const light = computeMetrics(pts, { weightKg: 35 }).kcal;
  const heavy = computeMetrics(pts, { weightKg: 70 }).kcal;
  assert.ok(Math.abs(heavy / light - 2) < 0.001);
  const stopped = Array.from({ length: 5 }, (_, i) => ({ ...pt(0), t: T0 + i * 60000 }));
  assert.equal(computeMetrics(stopped).kcal, 0);
});

test('hueco largo sin GPS: si seguiste pedaleando, la distancia cuenta; si no, es pausa', () => {
  const line = (n, from, t0, stepM, stepS) => Array.from({ length: n }, (_, i) => ({ lat: from + (i * stepM) / 111195, lon: -70.6, t: t0 + i * stepS * 1000, acc: 5 }));
  // 1 km, luego 10 min sin puntos en los que avanzas 3,5 km (21 km/h), luego 1 km más
  const a = line(101, -33.5, 0, 10, 1.5);
  const lastA = a[a.length - 1];
  const b = line(101, lastA.lat + 3500 / 111195, lastA.t + 600000, 10, 1.5);
  const m = computeMetrics([...a, ...b]);
  assert.ok(Math.abs(m.distanceM - 5500) < 30, `distancia ${m.distanceM}`);
  assert.ok(m.movingMs > 600000, 'el hueco cuenta como tiempo en movimiento');
  // mismo hueco, pero solo avanzaste 300 m en 10 min: fue una detención
  const c = line(101, lastA.lat + 300 / 111195, lastA.t + 600000, 10, 1.5);
  const m2 = computeMetrics([...a, ...c]);
  assert.ok(Math.abs(m2.distanceM - 2000) < 30, `distancia ${m2.distanceM}`);
  assert.ok(m2.pausedMs >= 600000);
});

test('la pausa no se pierde si el primer punto al reanudar es impreciso', async () => {
  const { computeMetrics } = await import('../src/metrics.js');
  const pts = [];
  for (let i = 0; i < 20; i++) pts.push({ lat: -33.42, lon: -70.6 + i * 0.0001, t: i * 2000, acc: 5 });
  // 4 min de pausa; al reanudar el primer punto llega impreciso con la marca de pausa
  pts.push({ lat: -33.42, lon: -70.598, t: 19 * 2000 + 240000, acc: 60, seg: true });
  pts.push({ lat: -33.4215, lon: -70.598, t: 19 * 2000 + 242000, acc: 5 });
  const m = computeMetrics(pts);
  assert.ok(m.pausedMs >= 240000, 'la pausa cuenta como pausa');
  assert.ok(m.movingMs < 60000, 'la pausa no suma tiempo en movimiento');
});

test('el hueco pedaleado que se cierra con señal débil no pierde sus km', () => {
  const at = (x, t, more = {}) => ({ lat: -33.4 + x / 111195, lon: -70.6, ele: 500, acc: 6, t: 1_700_000_000_000 + t * 1000, ...more });
  const pts = [];
  for (let i = 0; i <= 300; i++) pts.push(at(i * 6, i));
  const weak = computeMetrics([...pts, at(900 * 6, 900, { gap: true, acc: 40 })]).distanceM;
  assert.ok(Math.abs(weak - 5400) < 60, `${weak} m`);
  const wild = computeMetrics([...pts, at(900 * 6, 900, { gap: true, acc: 1500 })]).distanceM;
  assert.ok(wild < 1900, 'una posición sin sentido sigue sin contar');
});
