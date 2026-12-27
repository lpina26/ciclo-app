import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effortMoment, onHardClimb, atHrLimit, crestedClimb } from '../src/cheer.js';

// puntos cada 2 s hacia el este, a ~18 km/h (10 m por punto)
const track = (n, { grade = 0, hr = null } = {}) => Array.from({ length: n }, (_, i) => ({
  lat: -33.42, lon: -70.6 + (i * 10) / 92900, ele: 600 + i * 10 * grade, t: i * 2000, ...(hr ? { hr } : {}),
}));

test('subida dura: 8 % sostenido sí, plano no', () => {
  assert.equal(onHardClimb(track(40, { grade: 0.08 })), true);
  assert.equal(onHardClimb(track(40, { grade: 0.01 })), false);
});

test('pulso al límite: sobre el 92 % del máximo', () => {
  assert.equal(atHrLimit(track(30, { hr: 162 }), 171), true);
  assert.equal(atHrLimit(track(30, { hr: 140 }), 171), false);
  assert.equal(atHrLimit(track(30), 171), false);
});

test('"falta poco" solo cerca del final del objetivo', () => {
  assert.equal(effortMoment(track(5), { goalPct: 0.93 }), 'final');
  assert.equal(effortMoment(track(5), { goalPct: 0.5 }), null);
  assert.equal(effortMoment(track(5), { goalPct: 1.02 }), null);
});

test('al coronar una subida dura se felicita, y no en el plano', () => {
  // 600 m subiendo al 8 % y luego 250 m planos
  const pts = [];
  for (let i = 0; i < 85; i += 1) {
    const x = i * 10;
    const ele = 600 + Math.min(x, 600) * 0.08;
    pts.push({ lat: -33.42, lon: -70.6 + x / 92900, ele, t: i * 2000 });
  }
  assert.equal(effortMoment(pts), 'top');
  assert.equal(crestedClimb(track(85)), false);
  assert.equal(crestedClimb(pts.slice(0, 55)), false); // todavía subiendo
  assert.equal(effortMoment(pts.slice(0, 55)), 'climb');
});
