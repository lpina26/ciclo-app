import { test } from 'node:test';
import assert from 'node:assert/strict';
import { smoothRoute, turnPoint, colorAt, routeGradient, IDA, VUELTA } from '../src/routeline.js';

// Ruta de prueba: ~11 m por punto hacia el este, con temblor de GPS cada tanto.
const line = (n, dLon = 0.0001, from = { lat: -33.4, lon: -70.6 }) =>
  Array.from({ length: n }, (_, i) => ({ lat: from.lat + (i % 3 === 1 ? 0.00002 : 0), lon: from.lon + i * dLon, t: i * 1000 }));

test('el suavizado conserva el inicio y el final exactos', () => {
  const pts = line(40);
  const r = smoothRoute(pts);
  assert.deepEqual(r.coords[0], [pts[0].lon, pts[0].lat]);
  assert.deepEqual(r.coords.at(-1), [pts.at(-1).lon, pts.at(-1).lat]);
  assert.ok(r.coords.length > pts.length, 'Chaikin agrega puntos para redondear');
});

test('una esquina de 90° se redondea sin cortar más de unos metros (no pasa sobre las casas)', () => {
  // 200 m al este y luego 200 m al norte, un punto cada ~20 m
  const east = Array.from({ length: 11 }, (_, i) => ({ lat: -33.4, lon: -70.6 + i * 0.000215, t: i }));
  const corner = east[10];
  const north = Array.from({ length: 10 }, (_, i) => ({ lat: corner.lat + (i + 1) * 0.00018, lon: corner.lon, t: 11 + i }));
  const r = smoothRoute([...east, ...north]);
  // distancia mínima de la línea suavizada al vértice de la esquina
  const toM = ([lon, lat]) => Math.hypot((lon - corner.lon) * 92900, (lat - corner.lat) * 111320);
  const closest = Math.min(...r.coords.map(toM));
  assert.ok(closest < 2.5, `la curva pasa a ${closest.toFixed(1)} m de la esquina`);
});

test('el temblor del GPS detenido no ensucia la línea', () => {
  const stop = Array.from({ length: 30 }, (_, i) => ({ lat: -33.4 + (i % 2) * 0.00001, lon: -70.6, t: i * 1000 }));
  const moving = line(10, 0.0002, { lat: -33.4, lon: -70.6 });
  const withStop = smoothRoute([...stop, ...moving.slice(1)]);
  const clean = smoothRoute(moving);
  // 30 puntos quietos (≈1 m de temblor) colapsan a uno: la línea queda igual que sin la detención
  assert.equal(withStop.coords.length, clean.coords.length);
});

test('fracAt avanza siempre y llega de 0 a 1', () => {
  const pts = line(60);
  const r = smoothRoute(pts);
  let prev = -1;
  for (let d = 0; d <= 700; d += 7) {
    const f = r.fracAt(d);
    assert.ok(f >= prev - 1e-9, `retrocede en d=${d}`);
    prev = f;
  }
  assert.equal(r.fracAt(0), 0);
  assert.equal(r.fracAt(1e9), 1);
  const mid = r.fracAt(r.total / 2);
  assert.ok(Math.abs(mid - 0.5) < 0.05, `mitad ≈ 0,5 (fue ${mid})`);
});

test('ida y vuelta: el retorno está en el punto más lejano', () => {
  const ida = line(50);
  const vuelta = ida.slice(0, -1).reverse().map((p, i) => ({ ...p, t: (50 + i) * 1000 }));
  const t = turnPoint([...ida, ...vuelta]);
  assert.ok(t);
  assert.equal(t.index, 49);
});

test('un ride que no vuelve no tiene punto de retorno', () => {
  assert.equal(turnPoint(line(80)), null);
});

test('colores: ida al inicio, vuelta al final', () => {
  const rgb = (h) => `rgb(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',')})`;
  assert.equal(colorAt(0.1, 0.5), rgb(IDA));
  assert.equal(colorAt(0.9, 0.5), rgb(VUELTA));
  assert.equal(colorAt(0, null), rgb(IDA));
  assert.equal(colorAt(1, null), rgb(VUELTA));
});

test('el degradé es una expresión step válida, creciente, con corte transparente', () => {
  const g = routeGradient({ turn: 0.5, upTo: 0.42 });
  assert.equal(g[0], 'step');
  const stops = g.slice(3).filter((_, i) => i % 2 === 0);
  for (let i = 1; i < stops.length; i++) assert.ok(stops[i] > stops[i - 1]);
  assert.equal(stops.at(-1), 0.42);
  assert.equal(g.at(-1), 'rgba(0,0,0,0)');
  // completo: sin corte
  const full = routeGradient({ turn: null });
  assert.notEqual(full.at(-1), 'rgba(0,0,0,0)');
  // al inicio del video (nada revelado) sigue siendo válida
  const none = routeGradient({ upTo: 0 });
  assert.ok(none.length >= 5 && none[3] > 0);
  const halo = routeGradient({ solid: '#000', upTo: 1 });
  assert.equal(halo.length, 5);
});

test('sliceLine entrega el trozo exacto entre dos fracciones', async () => {
  const { sliceLine } = await import('../src/routeline.js');
  const r = smoothRoute(line(40));
  const part = sliceLine(r, 0.25, 0.5);
  assert.ok(part.length >= 2);
  const lonAt = (f) => r.coords[0][0] + (r.coords.at(-1)[0] - r.coords[0][0]) * f;
  assert.ok(Math.abs(part[0][0] - lonAt(0.25)) < 2e-5);
  assert.ok(Math.abs(part.at(-1)[0] - lonAt(0.5)) < 2e-5);
  assert.deepEqual(sliceLine(r, 0.5, 0.5), []);
});
