import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMoving } from '../src/motion.js';

// Un punto por segundo, avanzando `kmh` hacia el sur, con precisión `acc` metros.
function track(kmh, n, { acc = 25, jitterM = 0, t0 = 1_000_000 } = {}) {
  const mps = kmh / 3.6;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const j = jitterM ? (i % 2 ? jitterM : -jitterM) / 111320 : 0;
    pts.push({ lat: -33.4 - (mps * i) / 111320 + j, lon: -70.6, acc, t: t0 + i * 1000 });
  }
  return pts;
}

test('pedaleando a 25 km/h con precisión de 25 m cuenta como avance (antes pausaba cada 8 s)', () => {
  const pts = track(25, 20, { acc: 25 });
  assert.equal(isMoving(pts.at(-1), pts), true);
});

test('pedaleando a 25 km/h con precisión de 10 m también cuenta', () => {
  const pts = track(25, 20, { acc: 10 });
  assert.equal(isMoving(pts.at(-1), pts), true);
});

test('caminar despacio (5 km/h) también cuenta como avance', () => {
  const pts = track(5, 20, { acc: 20 });
  assert.equal(isMoving(pts.at(-1), pts), true);
});

test('detenido con el ruido típico del GPS no cuenta como avance', () => {
  const pts = track(0, 20, { acc: 5, jitterM: 3 });
  assert.equal(isMoving(pts.at(-1), pts), false);
});

test('el primer punto tras una pausa no decide nada', () => {
  const pts = track(25, 20, { acc: 10 });
  pts.at(-1).seg = true;
  assert.equal(isMoving(pts.at(-1), pts), false);
});

test('con poca historia (menos de 3 s) todavía no se decide', () => {
  const pts = track(25, 3, { acc: 10 });
  assert.equal(isMoving(pts.at(-1), pts), false);
});

test('un corte de tramo no se usa como referencia', () => {
  const pts = track(25, 20, { acc: 10 });
  // el punto de corte está a mitad de la ventana: la referencia empieza en él, no antes
  pts[pts.length - 4].seg = true;
  assert.equal(isMoving(pts.at(-1), pts), true);
});
