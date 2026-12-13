import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toGpx, parseGpx } from '../src/gpx.js';

const T0 = Date.UTC(2026, 11, 13, 10, 0, 0);
const sample = [
  { lat: -33.448901, lon: -70.648303, ele: 560.25, acc: 4, t: T0 },
  { lat: -33.449512, lon: -70.649001, ele: 561.0, acc: 4, t: T0 + 60000 },
  { lat: -33.450100, lon: -70.650222, ele: null, acc: 4, t: T0 + 120000 },
];

test('toGpx genera un documento GPX 1.1 con un trkpt por punto', () => {
  const xml = toGpx(sample, { name: 'Prueba' });
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<gpx version="1\.1" creator="Rodada App"/);
  assert.equal((xml.match(/<trkpt /g) || []).length, 3);
  assert.match(xml, /<type>cycling<\/type>/);
});

test('toGpx escribe coordenadas con 6 decimales y altitud sólo si existe', () => {
  const xml = toGpx(sample);
  assert.match(xml, /lat="-33\.448901" lon="-70\.648303"/);
  assert.match(xml, /<ele>560\.3<\/ele>/);
  // el tercer punto no tiene altitud
  const third = xml.split('<trkpt ')[3];
  assert.ok(!third.includes('<ele>'));
});

test('toGpx escapa caracteres especiales en el nombre', () => {
  const xml = toGpx(sample, { name: 'Rodada <Cerro> & "Co"' });
  assert.match(xml, /Rodada &lt;Cerro&gt; &amp; &quot;Co&quot;/);
  assert.ok(!xml.includes('<Cerro>'));
});

test('parseGpx lee lo que toGpx escribe (ida y vuelta)', () => {
  const back = parseGpx(toGpx(sample));
  assert.equal(back.length, 3);
  assert.ok(Math.abs(back[0].lat - -33.448901) < 1e-6);
  assert.ok(Math.abs(back[0].lon - -70.648303) < 1e-6);
  assert.ok(Math.abs(back[0].ele - 560.25) < 0.06);
  assert.equal(back[0].t, T0);
  assert.equal(back[2].ele, null);
});

test('parseGpx acepta trkpt autocerrados sin altitud ni tiempo', () => {
  const text = '<gpx><trk><trkseg><trkpt lat="-33.4" lon="-70.6"/><trkpt lat="-33.41" lon="-70.61"></trkpt></trkseg></trk></gpx>';
  const pts = parseGpx(text);
  assert.equal(pts.length, 2);
  assert.equal(pts[0].ele, null);
  assert.equal(pts[0].t, null);
});

test('parseGpx ignora trkpt sin coordenadas válidas', () => {
  const text = '<trkpt lat="abc" lon="-70.6"></trkpt><trkpt lat="-33.4" lon="-70.6"></trkpt>';
  assert.equal(parseGpx(text).length, 1);
});

test('parseGpx devuelve lista vacía para texto sin recorrido', () => {
  assert.deepEqual(parseGpx('<html>nada</html>'), []);
});
