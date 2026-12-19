import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleTrace, chunkTrace, matchUrl, timedGeometry, assemble, snapRide, displayPoints, MAX_COORDS } from '../src/snap.js';

const ROAD_LAT = -33.4;
// GPS que zigzaguea ±12 m alrededor de una calle recta hacia el este; un punto por segundo a ~25 km/h
const gps = (n) => Array.from({ length: n }, (_, i) => ({
  lat: ROAD_LAT + (i % 2 ? 0.00011 : -0.00011),
  lon: -70.6 + i * 0.000075,
  ele: 600 + i * 0.1,
  t: 1_800_000_000_000 + i * 1000,
  acc: 8,
}));

// Mapbox simulado: la calle real es la recta en ROAD_LAT
function fakeMapbox(url) {
  const coords = url.split('/cycling/')[1].split('?')[0].split(';').map((c) => c.split(',').map(Number));
  return {
    code: 'Ok',
    matchings: [{ confidence: 0.9, geometry: { coordinates: [[coords[0][0], ROAD_LAT], [coords.at(-1)[0], ROAD_LAT]] } }],
    tracepoints: coords.map(([lon]) => ({ location: [lon, ROAD_LAT], matchings_index: 0 })),
  };
}

test('la muestra toma un punto cada ~30 m con hora creciente', () => {
  const s = sampleTrace(gps(400));
  assert.ok(s.length > 60 && s.length < 140, `muestra de ${s.length}`);
  for (let i = 1; i < s.length; i++) assert.ok(Math.round(s[i].t / 1000) > Math.round(s[i - 1].t / 1000));
});

test('los tramos respetan el límite de 100 puntos y se solapan en uno', () => {
  const s = Array.from({ length: 250 }, (_, i) => ({ lat: 0, lon: i, t: i * 1000 }));
  const ch = chunkTrace(s);
  assert.ok(ch.every((c) => c.length <= MAX_COORDS));
  assert.equal(ch[1][0], ch[0].at(-1));
  assert.equal(ch.at(-1).at(-1), s.at(-1));
});

test('la URL lleva un margen y una hora por punto, separados por ;', () => {
  const s = sampleTrace(gps(200)).slice(0, 5);
  const u = new URL(matchUrl(s, 'pk.test'));
  assert.equal(u.searchParams.get('radiuses').split(';').length, 5);
  assert.equal(u.searchParams.get('timestamps').split(';').length, 5);
  assert.equal(u.searchParams.get('geometries'), 'geojson');
  assert.ok(u.pathname.includes('/matching/v5/mapbox/cycling/'));
  assert.equal(u.pathname.split('/cycling/')[1].split(';').length, 5);
});

test('la geometría ajustada recibe hora interpolada entre anclajes', () => {
  const coords = [[0, 0], [0.001, 0], [0.002, 0]];
  const anchors = [{ lat: 0, lon: 0, t: 0, ele: 10 }, { lat: 0, lon: 0.002, t: 20000, ele: 30 }];
  const g = timedGeometry(coords, anchors);
  assert.equal(g[1].t, 10000);
  assert.equal(g[1].ele, 20);
  assert.equal(g[2].t, 20000);
});

test('ajusta el zigzag del GPS a la calle, continuo y con hora creciente', async () => {
  const pts = gps(600);
  const r = await snapRide(pts, 'pk.test', { fetchJson: fakeMapbox });
  assert.ok(r.matched > 0.95);
  assert.ok(r.points.every((p) => Math.abs(p.lat - ROAD_LAT) < 1e-9), 'todo sobre la calle');
  for (let i = 1; i < r.points.length; i++) assert.ok(r.points[i].t >= r.points[i - 1].t);
  assert.equal(r.points[0].t, pts[0].t);
  assert.equal(r.points.at(-1).t, pts.at(-1).t);
});

test('un tramo sin ajuste queda con el GPS original, sin cortar la línea', () => {
  const chunk = sampleTrace(gps(200)).slice(0, 6);
  const { points, matched } = assemble([{ chunk, json: { code: 'NoMatch', matchings: [], tracepoints: [] } }]);
  assert.equal(matched, 0);
  assert.equal(points.length, 6);
  assert.equal(points[2].lat, chunk[2].lat);
});

test('si casi nada se ajusta (senderos), avisa en vez de guardar algo malo', async () => {
  await assert.rejects(
    snapRide(gps(300), 'pk.test', { fetchJson: () => ({ code: 'NoMatch' }) }),
    /No se pudo ubicar/,
  );
});

test('sin clave no se envía nada', async () => {
  let called = false;
  await assert.rejects(snapRide(gps(100), '', { fetchJson: () => { called = true; } }), /Falta la clave/);
  assert.equal(called, false);
});

test('displayPoints usa la ruta ajustada solo si existe y no está desactivada', () => {
  const ride = { points: [{ lat: 1 }, { lat: 2 }] };
  assert.equal(displayPoints(ride), ride.points);
  const snapped = [{ lat: 3 }, { lat: 4 }];
  assert.equal(displayPoints({ ...ride, snapped: { points: snapped } }), snapped);
  assert.equal(displayPoints({ ...ride, snapped: { points: snapped, off: true } }), ride.points);
});

test('las fotos se reubican en la ruta ajustada según su hora', async () => {
  const { remapIndex, displayRide } = await import('../src/snap.js');
  const points = gps(10);
  const snapped = [0, 3, 6, 9].map((i) => ({ ...points[i], lat: ROAD_LAT }));
  const ride = { points, snapped: { points: snapped } };
  assert.equal(remapIndex(ride, 0), 0);
  assert.equal(remapIndex(ride, 4), 1);
  assert.equal(remapIndex(ride, 5), 2);
  assert.equal(remapIndex(ride, 9), 3);
  assert.equal(displayRide(ride).points, snapped);
  assert.equal(remapIndex({ points }, 4), 4);
});

test('solo acepta claves públicas de Mapbox', async () => {
  const { checkToken } = await import('../src/snap.js');
  assert.equal(checkToken('').ok, false);
  assert.match(checkToken('sk.abcdefghijklmnopqrstuvwxyz123').error, /secreta/);
  assert.equal(checkToken('pk.eyJ1Ijoicm9kYWRhIiwiYSI6ImNsYWJjIn0.abc_DEF-123').ok, true);
  assert.equal(checkToken('  pk.eyJ1Ijoicm9kYWRhIiwiYSI6ImNsYWJjIn0.abc  ').token, 'pk.eyJ1Ijoicm9kYWRhIiwiYSI6ImNsYWJjIn0.abc');
});

test('la ruta ajustada se rellena cada ~10 m, con hora y altura interpoladas', async () => {
  const { densify } = await import('../src/snap.js');
  const a = { lat: -33.43, lon: -70.612, t: 0, ele: 600 };
  const b = { lat: -33.43, lon: -70.6, t: 300000, ele: 620 }; // ~1,1 km
  const d = densify([a, b]);
  assert.ok(d.length > 100 && d.length < 125, `${d.length} puntos`);
  assert.equal(d[0], a);
  assert.equal(d.at(-1), b);
  const mid = d[Math.floor(d.length / 2)];
  assert.ok(mid.t > 140000 && mid.t < 160000);
  assert.ok(mid.ele > 609 && mid.ele < 611);
});
