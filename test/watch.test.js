import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFit, isFit } from '../src/fit.js';
import { parseTcx, isTcx } from '../src/tcx.js';
import { parseGpx } from '../src/gpx.js';
import { computeMetrics } from '../src/metrics.js';

const FIT_EPOCH_S = 631065600;
const toSemi = (deg) => Math.round(deg * (2 ** 31 / 180));

// Arma un FIT mínimo: definición de "record" con pulso, cadencia y potencia, más casos difíciles.
function buildFit(samples, { bigEndian = false } = {}) {
  const bytes = [];
  const u8 = (v) => bytes.push(v & 0xff);
  const u16 = (v) => (bigEndian ? [v >> 8, v] : [v, v >> 8]).forEach(u8);
  const u32 = (v) => (bigEndian ? [v >>> 24, v >>> 16, v >>> 8, v] : [v, v >>> 8, v >>> 16, v >>> 24]).forEach(u8);
  const fields = [
    [253, 4, 0x86], // timestamp
    [0, 4, 0x85],   // lat
    [1, 4, 0x85],   // lon
    [78, 4, 0x86],  // enhanced_altitude
    [3, 1, 0x02],   // heart_rate
    [4, 1, 0x02],   // cadence
    [7, 2, 0x84],   // power
  ];
  // definición local 0 → record (20), con 1 campo de desarrollador de 2 bytes
  u8(0x40 | 0x20);
  u8(0);
  u8(bigEndian ? 1 : 0);
  u16(20);
  u8(fields.length);
  for (const [n, s, t] of fields) { u8(n); u8(s); u8(t); }
  u8(1);
  u8(0); u8(2); u8(0);
  // un mensaje ajeno (file_id, global 0) para comprobar que se ignora
  u8(0x41); u8(0); u8(bigEndian ? 1 : 0); u16(0); u8(1); u8(0); u8(1); u8(0x00);
  u8(0x01); u8(4);
  for (const s of samples) {
    if (s.compressed) {
      // cabecera comprimida: local 0... pero la definición 0 trae timestamp; usamos local 2 sin él
      continue;
    }
    u8(0x00);
    u32(s.ts);
    u32(toSemi(s.lat) >>> 0);
    u32(toSemi(s.lon) >>> 0);
    u32(Math.round((s.ele + 500) * 5));
    u8(s.hr ?? 0xff);
    u8(s.cad ?? 0xff);
    u16(s.pw ?? 0xffff);
    u16(0xabcd); // campo de desarrollador, se salta
  }
  // definición local 2 sin timestamp, para el punto con marca comprimida
  const last = samples[samples.length - 1];
  u8(0x42); u8(0); u8(bigEndian ? 1 : 0); u16(20); u8(2);
  u8(0); u8(4); u8(0x85);
  u8(1); u8(4); u8(0x85);
  const off = (last.ts + 3) & 0x1f;
  u8(0x80 | (2 << 5) | off);
  u32(toSemi(last.lat + 0.0001) >>> 0);
  u32(toSemi(last.lon) >>> 0);

  const data = Uint8Array.from(bytes);
  const header = new Uint8Array(14);
  const hv = new DataView(header.buffer);
  hv.setUint8(0, 14);
  hv.setUint8(1, 0x20);
  hv.setUint16(2, 2132, true);
  hv.setUint32(4, data.length, true);
  header.set([0x2e, 0x46, 0x49, 0x54], 8);
  const out = new Uint8Array(14 + data.length + 2);
  out.set(header, 0);
  out.set(data, 14);
  return out.buffer;
}

const t0 = Date.parse('2026-12-06T10:00:00Z') / 1000 - FIT_EPOCH_S;
const samples = [0, 1, 2].map((i) => ({ ts: t0 + i * 5, lat: -33.45 + i * 0.0003, lon: -70.66, ele: 600 + i, hr: 140 + i, cad: 85, pw: 200 + i * 10 }));

for (const bigEndian of [false, true]) {
  test(`FIT ${bigEndian ? 'big' : 'little'} endian: posición, altitud, tiempo y sensores`, () => {
    const buf = buildFit(samples, { bigEndian });
    assert.ok(isFit(buf));
    const pts = parseFit(buf);
    assert.equal(pts.length, 4);
    assert.ok(Math.abs(pts[0].lat - -33.45) < 1e-6);
    assert.ok(Math.abs(pts[0].lon - -70.66) < 1e-6);
    assert.ok(Math.abs(pts[0].ele - 600) < 0.2);
    assert.equal(pts[0].t, Date.parse('2026-12-06T10:00:00Z'));
    assert.equal(pts[1].hr, 141);
    assert.equal(pts[2].pw, 220);
    assert.equal(pts[0].cad, 85);
    // el último llega con marca de tiempo comprimida: 3 s después del anterior
    assert.equal(pts[3].t - pts[2].t, 3000);
    assert.equal(pts[3].hr, null);
  });
}

test('FIT: rechaza archivos que no son FIT', () => {
  assert.equal(isFit(new ArrayBuffer(20)), false);
  assert.throws(() => parseFit(new ArrayBuffer(20)));
});

const TCX = `<?xml version="1.0"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
<Activities><Activity Sport="Biking"><Lap><Track>
<Trackpoint><Time>2026-12-06T10:00:00Z</Time><Position><LatitudeDegrees>-33.45</LatitudeDegrees><LongitudeDegrees>-70.66</LongitudeDegrees></Position><AltitudeMeters>600.5</AltitudeMeters><HeartRateBpm><Value>132</Value></HeartRateBpm><Cadence>88</Cadence><Extensions><ns3:TPX><ns3:Watts>210</ns3:Watts></ns3:TPX></Extensions></Trackpoint>
<Trackpoint><Time>2026-12-06T10:00:05Z</Time><HeartRateBpm><Value>133</Value></HeartRateBpm></Trackpoint>
<Trackpoint><Time>2026-12-06T10:00:10Z</Time><Position><LatitudeDegrees>-33.4497</LatitudeDegrees><LongitudeDegrees>-70.66</LongitudeDegrees></Position><AltitudeMeters>601</AltitudeMeters><HeartRateBpm><Value>135</Value></HeartRateBpm></Trackpoint>
</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;

test('TCX: lee puntos con sensores y omite los que no tienen posición', () => {
  assert.ok(isTcx(TCX));
  const pts = parseTcx(TCX);
  assert.equal(pts.length, 2);
  assert.equal(pts[0].hr, 132);
  assert.equal(pts[0].cad, 88);
  assert.equal(pts[0].pw, 210);
  assert.equal(pts[1].pw, null);
  assert.equal(pts[1].t - pts[0].t, 10000);
});

test('GPX con extensiones de reloj (Garmin / HealthFit)', () => {
  const gpx = `<gpx><trk><trkseg>
<trkpt lat="-33.45" lon="-70.66"><ele>600</ele><time>2026-12-06T10:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>150</gpxtpx:hr><gpxtpx:cad>90</gpxtpx:cad></gpxtpx:TrackPointExtension><power>250</power></extensions></trkpt>
<trkpt lat="-33.4497" lon="-70.66"><ele>601</ele><time>2026-12-06T10:00:10Z</time></trkpt>
</trkseg></trk></gpx>`;
  const pts = parseGpx(gpx);
  assert.equal(pts[0].hr, 150);
  assert.equal(pts[0].cad, 90);
  assert.equal(pts[0].pw, 250);
  assert.equal(pts[1].hr, null);
});

test('métricas con sensores: pulso, cadencia y kcal por potencia medida', () => {
  const pts = [];
  for (let i = 0; i <= 3600; i++) {
    pts.push({ lat: -33.45 + i * 0.00005, lon: -70.66, ele: 600, t: i * 1000, acc: null, hr: 140, cad: 90, pw: 200 });
  }
  const m = computeMetrics(pts, { weightKg: 70 });
  assert.equal(m.avgHr, 140);
  assert.equal(m.maxHr, 140);
  assert.equal(m.avgCad, 90);
  assert.ok(Math.abs(m.measuredPowerW - 200) < 1e-9);
  // 200 W durante 1 h = 720 kJ ≈ 720 kcal
  assert.ok(Math.abs(m.kcal - 720) < 1);
  assert.equal(m.kcalSource, 'potencia');
});

test('métricas sin sensores no cambian', () => {
  const pts = [{ lat: 0, lon: 0, ele: 0, t: 0 }, { lat: 0.001, lon: 0, ele: 0, t: 20000 }];
  const m = computeMetrics(pts);
  assert.equal(m.avgHr, null);
  assert.equal(m.measuredPowerW, null);
  assert.equal(m.kcalSource, 'velocidad');
});
