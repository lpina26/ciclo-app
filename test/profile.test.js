import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elevationPath } from '../src/profile.js';

const pt = (i, ele) => ({ lat: -33.4 + i * 0.001, lon: -70.6, ele, acc: 5, t: i * 1000 });

test('dibuja un perfil con mínimo y máximo de altitud', () => {
  const p = elevationPath([pt(0, 600), pt(1, 620), pt(2, 610)]);
  assert.ok(p.line.startsWith('M0.0 '));
  assert.equal(p.minE, 600);
  assert.equal(p.maxE, 620);
  assert.ok(p.totalM > 200);
  assert.ok(p.area.endsWith('Z'));
});

test('sin altitud no hay perfil', () => {
  assert.equal(elevationPath([pt(0, null), pt(1, null)]), null);
});

test('un solo punto o un recorrido sin distancia no tienen perfil', () => {
  assert.equal(elevationPath([pt(0, 600)]), null);
  assert.equal(elevationPath([pt(0, 600), pt(0, 602)]), null);
});

test('un relieve plano no se exagera: rango mínimo de 20 m', () => {
  const p = elevationPath([pt(0, 600), pt(1, 601)]);
  // con rango de 20 m, un metro de diferencia queda a 5% de la altura
  assert.ok(p.line.includes('M0.0 90.0'));
});
