import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHEERS, Cheer, effortMoment, onHardClimb, atHrLimit } from '../src/cheer.js';

// puntos cada 2 s hacia el este, a ~18 km/h (10 m por punto)
const track = (n, { grade = 0, hr = null } = {}) => Array.from({ length: n }, (_, i) => ({
  lat: -33.42, lon: -70.6 + (i * 10) / 92900, ele: 600 + i * 10 * grade, t: i * 2000, ...(hr ? { hr } : {}),
}));

test('las frases del rider están incluidas', () => {
  const all = Object.values(CHEERS).flat().join(' ');
  for (const f of ['Vamos máquina, falta poco', 'Vamos con todo, demoledor', 'Vamos a romperla', 'Con todo, escarabajo']) assert.ok(all.includes(f), f);
});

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

test('no satura: pausas entre frases, sin repetir, y el final una sola vez', () => {
  const c = new Cheer({ rand: () => 0.3 });
  const a = c.next('hr', 0);
  assert.ok(CHEERS.hr.includes(a));
  assert.equal(c.next('climb', 60000), null);          // muy pronto
  const b = c.next('climb', 160000);
  assert.ok(CHEERS.climb.includes(b));
  assert.equal(c.next('hr', 200000), null);            // mismo momento antes de 5 min
  const seen = new Set([a]);
  for (let t = 1; t < CHEERS.hr.length; t += 1) seen.add(c.next('hr', 300000 * (t + 1)));
  assert.equal(seen.size, CHEERS.hr.length);           // pasa por todas antes de repetir
  assert.ok(c.next('final', 9e6));
  assert.equal(c.next('final', 9e7), null);
});
