import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, trapezoid, flyDurationS, FPS, INTRO_S, PHOTO_S, OUTRO_S, SUMMARY_S } from '../src/cinema.js';

// Ruta recta hacia el norte: ~111 m por milésima de grado, un punto cada 10 s.
function northRoute(km, { ele = true } = {}) {
  const pts = [];
  const n = Math.round(km * 10);
  for (let i = 0; i <= n; i++) {
    pts.push({ lat: -33.5 + i * 0.0009, lon: -70.6, ele: ele ? 500 + i * 0.5 : null, t: 1_700_000_000_000 + i * 20_000 });
  }
  return pts;
}

test('trapezoid: parte en 0, termina en 1 y nunca retrocede', () => {
  for (const r of [0, 0.1, 0.45]) {
    assert.equal(trapezoid(0, r), 0);
    assert.ok(Math.abs(trapezoid(1, r) - 1) < 1e-9);
    let prev = 0;
    for (let u = 0; u <= 1.0001; u += 0.01) {
      const v = trapezoid(u, r);
      assert.ok(v >= prev - 1e-12);
      prev = v;
    }
  }
});

test('duración de vuelo acotada entre 16 y 48 s', () => {
  assert.equal(flyDurationS(0), 16);
  assert.equal(flyDurationS(500), 48);
});

test('la duración total suma portada, vuelo, fotos, órbita y resumen', () => {
  const pts = northRoute(10);
  const tl = buildTimeline(pts, { photos: [{ idx: 30 }, { idx: 70 }] });
  const fly = flyDurationS(tl.total / 1000);
  const expected = INTRO_S + fly + 2 * PHOTO_S + OUTRO_S + SUMMARY_S;
  assert.ok(Math.abs(tl.duration - expected) < 0.05, `${tl.duration} vs ${expected}`);
  assert.equal(tl.frames, Math.ceil(tl.duration * FPS));
});

test('escenas en orden y avance de la ruta sin retroceder', () => {
  const pts = northRoute(6);
  const tl = buildTimeline(pts, { photos: [{ idx: 20 }] });
  assert.equal(tl.at(0).scene, 'intro');
  assert.equal(tl.at(tl.duration).scene, 'summary');
  let prevD = 0;
  const seen = new Set();
  for (let f = 0; f <= tl.frames; f++) {
    const s = tl.at(f / FPS);
    seen.add(s.scene);
    assert.ok(s.d >= prevD - 1e-6, `retrocede en el cuadro ${f}`);
    prevD = s.d;
    for (const v of [s.cam.lat, s.cam.lon, s.cam.zoom, s.cam.pitch, s.cam.bearing]) assert.ok(Number.isFinite(v));
  }
  for (const sc of ['intro', 'fly', 'photo', 'outro', 'summary']) assert.ok(seen.has(sc), `falta ${sc}`);
  assert.ok(Math.abs(prevD - tl.total) < 1e-6);
});

test('durante la pausa de una foto la ruta no avanza y la foto viaja en el estado', () => {
  const pts = northRoute(5);
  const tl = buildTimeline(pts, { photos: [{ idx: 25, id: 'f1' }] });
  const seg = tl.segments.find((s) => s.kind === 'photo');
  const a = tl.at(seg.t0 + 0.2);
  const b = tl.at(seg.t0 + seg.dur - 0.2);
  assert.equal(a.scene, 'photo');
  assert.equal(a.photo.id, 'f1');
  assert.equal(a.d, b.d);
});

test('ruta hacia el norte: la cámara mira al norte', () => {
  const tl = buildTimeline(northRoute(4));
  const s = tl.at(INTRO_S + 5);
  const b = ((s.cam.bearing % 360) + 360) % 360;
  assert.ok(b < 5 || b > 355, `rumbo ${b}`);
});

test('el cambio de rumbo entre cuadros es suave', () => {
  // ruta en L: norte y luego este
  const pts = [];
  let t = 0;
  for (let i = 0; i <= 30; i++) pts.push({ lat: -33.5 + i * 0.0009, lon: -70.6, ele: 500, t: (t += 20000) });
  for (let i = 1; i <= 30; i++) pts.push({ lat: -33.5 + 30 * 0.0009, lon: -70.6 + i * 0.0011, ele: 500, t: (t += 20000) });
  const tl = buildTimeline(pts);
  let prev = null;
  let maxJump = 0;
  for (let f = Math.ceil(INTRO_S * FPS); f < tl.flyEnd * FPS; f++) {
    const b = tl.at(f / FPS).cam.bearing;
    if (prev != null) maxJump = Math.max(maxJump, Math.abs(b - prev));
    prev = b;
  }
  assert.ok(maxJump < 3, `salto máximo de ${maxJump.toFixed(2)}° por cuadro`);
});

test('avisos de kilómetros y velocidad máxima, sin superponerse', () => {
  const tl = buildTimeline(northRoute(8));
  const kms = tl.events.filter((e) => e.kind === 'km');
  assert.ok(kms.length >= 5);
  assert.ok(tl.events.some((e) => e.kind === 'max'));
  for (let i = 1; i < tl.events.length; i++) assert.ok(tl.events[i].t >= tl.events[i - 1].t + 2.6);
  const e = kms[0];
  const s = tl.at(e.t + 1);
  assert.ok(s.callouts.some((c) => c.kind === 'km' && c.alpha > 0.9));
});

test('subidas generan aviso de subida y de cima', () => {
  const tl = buildTimeline(northRoute(6), { climbs: [{ startM: 1000, endM: 2500, lenM: 1500, gainM: 80, grade: 0.053 }] });
  assert.ok(tl.events.some((e) => e.kind === 'climb'));
  assert.ok(tl.events.some((e) => e.kind === 'top'));
});

test('panel: cifras crecen y terminan en el total', () => {
  const pts = northRoute(5);
  const tl = buildTimeline(pts);
  const end = tl.at(tl.duration);
  assert.ok(Math.abs(end.hud.km - tl.total / 1000) < 1e-9);
  assert.equal(end.hud.elapsedMs, pts[pts.length - 1].t - pts[0].t);
  assert.ok(end.hud.ele > 500);
  assert.equal(tl.profile.values.length, 160);
});

test('ride sin altitud no falla', () => {
  const tl = buildTimeline(northRoute(3, { ele: false }));
  assert.equal(tl.hasEle, false);
  assert.equal(tl.at(10).hud.ele, null);
});

test('rechaza rides sin recorrido', () => {
  assert.throws(() => buildTimeline([{ lat: 0, lon: 0, t: 0 }]));
});
