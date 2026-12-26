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

// ---------- GPS que falla a mitad del ride (los km no pueden quedar pegados) ----------
test('si el GPS deja de llegar, se vuelve a pedir solo y los km siguen', async () => {
  const { computeMetrics } = await import('../src/metrics.js');
  let mono = 0;
  const r = new Recorder({ clock: () => mono });
  r.start();
  for (let i = 0; i < 100; i++) { mono += 1000; watcher.ok(fix(i)); r.watchdog(); }
  const before = computeMetrics(r.points).distanceM;
  const dead = watcher; // este pedido quedó mudo
  let asked = 0;
  for (let s = 0; s < 40 && watcher === dead; s++) { mono += 1000; if (r.watchdog()) asked += 1; }
  assert.equal(asked, 1, 'se pidió de nuevo');
  assert.notEqual(watcher, dead);
  assert.ok(r.silentMs() <= 13000, 'en menos de 13 s');
  for (let i = 113; i < 200; i++) { mono += 1000; watcher.ok(fix(i)); r.watchdog(); }
  assert.equal(r.silentMs(), 0);
  const after = computeMetrics(r.points).distanceM;
  assert.ok(after > before * 1.9, `siguió sumando, con el hueco incluido (${before} → ${after})`);
  dead.ok(fix(500)); // lo que entregue el pedido viejo ya no cuenta
  assert.equal(r.points.length, 187);
});

test('si sigue mudo, insiste con más separación pero no se rinde', () => {
  let mono = 0;
  let asked = 0;
  const r = new Recorder({ clock: () => mono });
  r.start();
  for (let s = 0; s < 600; s++) { mono += 1000; if (r.watchdog()) asked += 1; }
  assert.ok(asked >= 12 && asked <= 20, `${asked} pedidos en 10 min`);
  r.pause();
  mono += 60000;
  assert.equal(r.watchdog(), false, 'en pausa no pide nada');
});

test('una lectura con hora futura no deja pegados los km', async () => {
  const { computeMetrics } = await import('../src/metrics.js');
  const t0 = Date.now() - 200000;
  const at = (i, extra = 0) => ({ ...fix(i), timestamp: t0 + i * 1000 + extra });
  const r = new Recorder({ clock: () => 0 });
  r.start();
  for (let i = 0; i < 60; i++) watcher.ok(at(i));
  watcher.ok({ ...at(60), timestamp: t0 + 200000 + 3600000 }); // una hora adelantada
  assert.ok(r.points.at(-1).t <= Date.now(), 'se corrige al presente');
  assert.ok(computeMetrics(r.points).distanceM > 600);
});

test('si el reloj del teléfono retrocede, se sigue grabando a los pocos segundos', () => {
  let mono = 0;
  const r = new Recorder({ clock: () => mono });
  r.start();
  for (let i = 0; i < 60; i++) { mono += 1000; watcher.ok(fix(i)); }
  for (let i = 60; i < 120; i++) { mono += 1000; watcher.ok({ ...fix(i), timestamp: fix(i).timestamp - 1800000 }); }
  assert.ok(r.points.length > 110, `${r.points.length} puntos`);
  for (let i = 1; i < r.points.length; i++) assert.ok(r.points[i].t > r.points[i - 1].t, 'hora siempre creciente');
});

test('lecturas repetidas o sin coordenadas se ignoran', () => {
  const r = new Recorder();
  r.start();
  watcher.ok(fix(0));
  watcher.ok(fix(0));
  watcher.ok({ coords: { latitude: NaN, longitude: -70, accuracy: 5 }, timestamp: fix(1).timestamp });
  watcher.ok(fix(2));
  assert.equal(r.points.length, 2);
});

test('si la pantalla falla en cada punto, el ride se sigue grabando y guardando', () => {
  let drafts = 0;
  let faults = 0;
  const r = new Recorder({ onPoint: () => { throw new Error('pantalla rota'); }, onDraft: () => { drafts += 1; }, onFault: () => { faults += 1; } });
  r.start();
  for (let i = 0; i < 20; i++) watcher.ok(fix(i));
  assert.equal(r.points.length, 20);
  assert.equal(drafts, 4);
  assert.equal(faults, 20);
});

test('detenido, el iPhone corta el GPS: al volver a pedalear el ride se reanuda en segundos', async () => {
  const { isMoving } = await import('../src/motion.js');
  const { computeMetrics } = await import('../src/metrics.js');
  let mono = 0;
  let paused = true; // la pausa automática ya saltó
  const r = new Recorder({ clock: () => mono, onPoint: (p, all) => { if (isMoving(p, all)) paused = false; } });
  const go = (i, x) => ({ coords: { latitude: -33.4 + x / 111195, longitude: -70.6, altitude: 500, accuracy: 8 }, timestamp: 1_000_000 + i * 1000 });
  r.start();
  let x = 0;
  let i = 0;
  for (; i < 300; i++) { mono += 1000; x += 5; watcher.ok(go(i, x)); }
  paused = true;
  const dead = watcher;
  for (; i < 480; i++) { mono += 1000; r.watchdog({ steady: true }); if (watcher !== dead) break; }
  assert.ok(i <= 313, `pedido de nuevo a los ${i - 300} s`);
  for (; i < 480; i++) { mono += 1000; r.watchdog({ steady: true }); } // sigue detenido y mudo 3 min
  let back = null;
  for (let s = 0; s < 40; s++, i++) {
    mono += 1000; x += 5;
    const w = watcher;
    r.watchdog({ steady: true });
    if (watcher !== w) back = watcher;     // el pedido hecho ya en movimiento sí responde
    if (back) back.ok(go(i, x));
    if (!paused) { assert.ok(s <= 20, `reanudado a los ${s} s`); break; }
  }
  assert.equal(paused, false);
  assert.ok(computeMetrics(r.points).distanceM > 1500);
});

test('si repite siempre la misma posición, también se vuelve a pedir', () => {
  let mono = 0;
  let asked = 0;
  const r = new Recorder({ clock: () => mono });
  r.start();
  for (let i = 0; i < 30; i++) { mono += 1000; watcher.ok({ ...fix(0), timestamp: 1_000_000 + i * 1000 }); if (r.watchdog()) asked += 1; }
  assert.ok(asked >= 1);
});

// ---------- Ubicación guardada de antes ----------
test('al empezar, una ubicación guardada de otro lugar no suma km', async () => {
  const { computeMetrics } = await import('../src/metrics.js');
  const r = new Recorder({ clock: () => 0 });
  const now = Date.now();
  const far = { coords: { latitude: -33.5, longitude: -70.6, altitude: 500, accuracy: 10 }, timestamp: now - 1200000 };
  r.start();
  watcher.ok(far);
  watcher.ok(far);
  for (let i = 0; i < 9; i++) watcher.ok({ ...fix(i), timestamp: now - 9000 + i * 1000 });
  assert.equal(r.points.length, 9);
  assert.ok(computeMetrics(r.points).distanceM < 120);
  r.pause();
  r.start();
  watcher.ok({ ...far, timestamp: now - 600000 });
  assert.equal(r.points.length, 9, 'tampoco al reanudar');
});

test('si el GPS está vivo pero con la hora corrida, graba igual', () => {
  const r = new Recorder({ clock: () => 0 });
  r.start();
  for (let i = 0; i < 30; i++) watcher.ok({ ...fix(i), timestamp: Date.now() - 600000 + i * 1000 });
  assert.ok(r.points.length >= 26, `${r.points.length} puntos`);
});

test('en pausa automática, si el GPS tarda más de 12 s, algún intento le da tiempo', () => {
  let mono = 0;
  let got = null;
  let armed = 0;
  const r = new Recorder({ clock: () => mono });
  r.start();
  let w = watcher;
  for (let s = 0; s < 120 && got == null; s++) {
    mono += 1000;
    r.watchdog({ steady: true });
    if (watcher !== w) { w = watcher; armed = mono; }
    if (mono - armed >= 18000) got = s;
  }
  assert.ok(got != null && got < 70, `respondió a los ${got} s`);
});
