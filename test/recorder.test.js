import { test } from 'node:test';
import assert from 'node:assert/strict';

// GPS simulado: captura los callbacks de watchPosition
let watcher = null;
let cleared = [];
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    geolocation: {
      watchPosition(ok, err) { watcher = { ok, err }; return 7; },
      clearWatch(id) { cleared.push(id); },
    },
  },
});
const { Recorder } = await import('../src/recorder.js');

const fix = (i, acc = 5) => ({
  coords: { latitude: -33.4 + i * 0.0001, longitude: -70.6, altitude: 500, accuracy: acc },
  timestamp: 1_000_000 + i * 1000,
});

test('graba puntos y avisa a cada uno', () => {
  const seen = [];
  const r = new Recorder({ onPoint: (p) => seen.push(p) });
  assert.ok(r.start());
  watcher.ok(fix(0));
  watcher.ok(fix(1));
  assert.equal(r.points.length, 2);
  assert.equal(seen.length, 2);
  assert.equal(r.points[0].acc, 5);
});

test('pausar detiene el GPS y conserva los puntos; continuar no los borra', () => {
  const r = new Recorder();
  r.start();
  watcher.ok(fix(0));
  r.pause();
  assert.equal(r.state, 'paused');
  assert.equal(cleared.length, 1);
  assert.equal(r.points.length, 1);
  r.start();
  assert.equal(r.state, 'recording');
  watcher.ok(fix(1));
  assert.equal(r.points.length, 2);
});

test('terminar devuelve los puntos y vuelve a reposo', () => {
  const r = new Recorder();
  r.start();
  watcher.ok(fix(0));
  const pts = r.stop();
  assert.equal(pts.length, 1);
  assert.equal(r.state, 'idle');
});

test('los errores de GPS llegan en español según su causa', () => {
  const msgs = [];
  const r = new Recorder({ onError: (m) => msgs.push(m) });
  r.start();
  watcher.err({ code: 1, message: 'User denied' });
  watcher.err({ code: 2, message: 'Unavailable' });
  watcher.err({ code: 99, message: 'raro' });
  assert.match(msgs[0], /Permiso de ubicación denegado/);
  assert.match(msgs[1], /no entregó posición/);
  assert.equal(msgs[2], 'No se pudo leer el GPS.');
});

test('restore carga un borrador en pausa, sin GPS hasta reanudar', () => {
  const r = new Recorder();
  r.restore([{ lat: 1, lon: 2, t: 3, ele: null, acc: 5 }]);
  assert.equal(r.state, 'paused');
  assert.equal(r.points.length, 1);
  r.start();
  watcher.ok(fix(5));
  assert.equal(r.points.length, 2);
});

test('avisa para guardar un borrador cada 5 puntos (se pierde lo mínimo si se acaba la batería)', () => {
  let drafts = 0;
  const r = new Recorder({ onDraft: () => drafts++ });
  r.start();
  for (let i = 0; i < 30; i++) watcher.ok(fix(i));
  assert.equal(drafts, 6);
});

test('tras una pausa, el primer punto abre un tramo nuevo', () => {
  const r = new Recorder();
  r.start();
  watcher.ok(fix(0));
  watcher.ok(fix(1));
  r.pause();
  r.start();
  watcher.ok(fix(2));
  watcher.ok(fix(3));
  assert.equal(r.points[2].seg, true);
  assert.equal(r.points[3].seg, undefined);
  assert.equal(r.points[1].seg, undefined);
});
