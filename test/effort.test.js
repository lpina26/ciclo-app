import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hrMaxFor, zoneOf, levelFor, effortFromHr, effortFromMet, rideEffort } from '../src/effort.js';
import { parseHeartRate } from '../src/hrm.js';

// Ride recto: `min` minutos a `kmh`, un punto cada 5 s, con pulso opcional y pendiente opcional.
function ride(min, kmh, { hr = null, grade = 0 } = {}) {
  const pts = [];
  const step = (kmh / 3.6) * 5;
  for (let i = 0; i <= (min * 60) / 5; i++) {
    pts.push({ lat: -33.5 + (i * step) / 111195, lon: -70.6, ele: 500 + i * step * grade, t: i * 5000, ...(hr ? { hr: typeof hr === 'function' ? hr(i) : hr } : {}) });
  }
  return pts;
}

test('FC máxima: indicada, por edad o por defecto', () => {
  assert.equal(hrMaxFor({ hrMax: 182 }), 182);
  assert.equal(hrMaxFor({ age: 40 }), 180);
  assert.equal(hrMaxFor({}), 190);
  assert.equal(hrMaxFor({ hrMax: 50 }), 190);
});

test('zonas de pulso', () => {
  assert.equal(zoneOf(90, 200), 0);
  assert.equal(zoneOf(100, 200), 1);
  assert.equal(zoneOf(150, 200), 3);
  assert.equal(zoneOf(185, 200), 5);
});

test('niveles: 60 min en Z3 = 180 = Exigente', () => {
  const e = effortFromHr(ride(60, 22, { hr: 145 }), 190); // 76 % → Z3
  assert.ok(Math.abs(e.score - 180) < 1, `score ${e.score}`);
  assert.equal(levelFor(e.score).label, 'Exigente');
  assert.ok(Math.abs(e.zonesMs[2] - 3600000) < 1000);
  assert.equal(Math.round(e.avgHr), 145);
});

test('sin pulso suficiente se usa la estimación', () => {
  const pts = ride(60, 22, { hr: (i) => (i < 100 ? 140 : undefined) });
  assert.equal(effortFromHr(pts, 190), null);
  const e = rideEffort(pts);
  assert.equal(e.source, 'estimado');
});

test('estimación: más velocidad y más pendiente, más esfuerzo', () => {
  const suave = effortFromMet(ride(60, 14)).score;
  const rapido = effortFromMet(ride(60, 28)).score;
  const subida = effortFromMet(ride(60, 14, { grade: 0.06 })).score;
  assert.equal(Math.round(suave), 60);   // 6,8 MET → peso 1
  assert.equal(Math.round(rapido), 300); // 15,8 MET → peso 5
  assert.equal(Math.round(subida), 120); // +1 por pendiente
  assert.equal(levelFor(suave).label, 'Moderado');
  assert.equal(levelFor(rapido).label, 'Máximo');
});

test('el tramo completado a mano suma esfuerzo', () => {
  const pts = ride(30, 20, { hr: 150 });
  const sin = rideEffort(pts, { hrMax: 190 }).score;
  const con = rideEffort(pts, { hrMax: 190, extra: { movingMs: 30 * 60000, kmh: 20 } }).score;
  assert.ok(Math.abs(con - sin - 90) < 0.5); // 30 min × peso 3 (10 MET)
});

test('pulsómetro Bluetooth: lee 8 y 16 bits', () => {
  const v8 = new DataView(Uint8Array.from([0x00, 142]).buffer);
  const v16 = new DataView(Uint8Array.from([0x01, 0x2c, 0x01]).buffer);
  assert.equal(parseHeartRate(v8), 142);
  assert.equal(parseHeartRate(v16), 300);
});

test('cada tramo de 5 km trae su intensidad', async () => {
  const { splitReport } = await import('../src/training.js');
  const pts = ride(40, 22, { hr: (i) => (i < 150 ? 120 : 175) }); // primero suave, luego fuerte
  const s = splitReport(pts, { hrMax: 190 });
  assert.ok(s.length >= 2);
  assert.ok(s[0].intensity < s[s.length - 1].intensity);
  assert.equal(s[0].intensityLabel, 'Moderado');   // 63 % → Z2
  assert.equal(s[s.length - 1].intensityLabel, 'Máximo'); // 92 % → Z5
});

test('serie de pulso para el gráfico', async () => {
  const { hrSeries } = await import('../src/effort.js');
  const pts = ride(30, 20, { hr: (i) => 120 + (i % 40) });
  const s = hrSeries(pts, 50);
  assert.ok(s.pts.length <= 50 && s.pts.length > 30);
  assert.equal(s.minHr, 120);
  assert.equal(s.maxHr, 159);
  assert.ok(Math.abs(s.totalKm - 10) < 0.1);
  assert.equal(hrSeries(ride(10, 20)), null);
});
