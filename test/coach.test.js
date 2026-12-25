import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formSeries, formStatus } from '../src/progress.js';
import { suggestTargets, challengeProgress, monthKey, paceFor } from '../src/challenges.js';
import { newBike, partsStatus, newAlerts } from '../src/bike.js';
import { buildSegments, matchEffort, segmentBoard, LiveSegments, segmentName } from '../src/segments.js';
import { buildPlan, planStatus, baseFrom, weekMonday } from '../src/plan.js';
import { FallDetector, locationMessage, smsLink } from '../src/safety.js';

const DAY = 24 * 3600000;
const now = new Date(2026, 11, 13, 10).getTime();
const ride = (id, t, km, extra = {}) => ({
  id, startedAt: t, points: [],
  metrics: { distanceM: km * 1000, movingMs: (km / 20) * 3600000, climbM: km * 10, avgKmh: 20 }, ...extra,
});

test('forma: tras mucha carga reciente hay fatiga; tras descansar, frescura', () => {
  const rides = [];
  for (let d = 60; d >= 8; d -= 2) rides.push(ride('a' + d, now - d * DAY, 30));
  const loadOf = () => 300;
  const rested = formSeries(rides, { now, loadOf }).at(-1);
  assert.ok(rested.form > 0);
  assert.ok(['fresco', 'muy-fresco'].includes(formStatus(rested.fitness, rested.fatigue).key));
  const busy = [...rides, ...[3, 2, 1, 0].map((d) => ride('b' + d, now - d * DAY, 30))];
  const tired = formSeries(busy, { now, loadOf: () => 300 }).at(-1);
  assert.ok(tired.form < 0);
  assert.ok(['cargado', 'fatiga'].includes(formStatus(tired.fitness, tired.fatigue).key));
  assert.equal(formStatus(0, 0).key, 'inicio');
});

test('retos mensuales: metas desde el historial y avance', () => {
  const key = monthKey(now);
  assert.equal(key, '2026-12');
  const t0 = suggestTargets([], key);
  assert.deepEqual(t0, { km: 100, climb: 500, days: 8 });
  const hist = [];
  for (let i = 0; i < 10; i++) hist.push(ride('n' + i, new Date(2026, 10, 1 + i * 2, 9).getTime(), 40));
  const t = suggestTargets(hist, key);
  assert.equal(t.km, 450); // 400 × 1,1 = 440 → 450
  assert.equal(t.climb, 4500);
  assert.equal(t.days, 11);
  const dec = [ride('d1', new Date(2026, 11, 2).getTime(), 60), ride('d2', new Date(2026, 11, 2, 18).getTime(), 50)];
  const p = challengeProgress(dec, key, { km: 100, climb: 2000, days: 4 });
  assert.equal(p[0].done, true);
  assert.equal(p[2].current, 1); // mismo día cuenta una vez
  assert.ok(Math.abs(paceFor(310, key, new Date(2026, 11, 16, 12).getTime()) - 155) < 6);
});

test('bici: km por componente y avisos al cruzar el umbral', () => {
  const bike = newBike(now - 30 * DAY);
  const rides = [ride('x', now - 40 * DAY, 500), ride('a', now - 20 * DAY, 200), ride('b', now - 10 * DAY, 30)];
  const st = partsStatus(bike.parts, rides);
  const lube = st.find((p) => p.id === 'lube');
  assert.equal(lube.km, 230);
  assert.equal(lube.state, 'pronto');
  const c = ride('c', now, 25);
  const alerts = newAlerts(bike.parts, [...rides, c], c);
  assert.deepEqual(alerts.map((p) => [p.id, p.state]), [['lube', 'cambiar']]);
  const withOffset = partsStatus([{ ...bike.parts[1], offsetKm: 2400 }], rides); // 2400 + 230 = 2630 de 3000
  assert.equal(withOffset[0].state, 'pronto');
});

// Recorrido con una subida de ~1,2 km al 6 %, en línea recta hacia el norte.
function climbRide(id, t0, kmhUp) {
  const pts = [];
  let d = 0;
  let t = t0;
  const step = 20;
  const push = () => pts.push({ lat: -33.5 + d / 111195, lon: -70.6, ele: 500 + Math.max(0, Math.min(1200, d - 1000)) * 0.06, t });
  push();
  while (d < 3500) {
    const up = d >= 1000 && d < 2200;
    d += step;
    t += (step / ((up ? kmhUp : 25) / 3.6)) * 1000;
    push();
  }
  return { id, startedAt: t0, points: pts, metrics: { distanceM: 3500 } };
}

test('segmentos: detecta la subida, la reconoce en otros rides y cronometra', () => {
  const a = climbRide('a', now - 5 * DAY, 12);
  const b = climbRide('b', now - 2 * DAY, 15);
  const segs = buildSegments([a, b]);
  assert.equal(segs.length, 1);
  assert.ok(Math.abs(segs[0].lenM - 1200) < 120, `len ${segs[0].lenM}`);
  const eb = matchEffort(b.points, segs[0]);
  assert.ok(Math.abs(eb.kmh - 15) < 1.5, `kmh ${eb.kmh}`);
  const board = segmentBoard([a, b], segs);
  assert.equal(board[0].efforts.length, 2);
  assert.equal(board[0].best.rideId, 'b');
  assert.match(segmentName(board[0]), /^Subida de 1,\d km al [56] %$/);
  // en vivo: un ride más rápido da récord
  const live = new LiveSegments(board);
  const events = climbRide('c', now, 18).points.map((p) => live.feed(p)).filter(Boolean).map((e) => e.type);
  assert.deepEqual(events, ['start', 'half', 'finish']);
  const live2 = new LiveSegments(board);
  const fin = climbRide('d', now, 18).points.map((p) => live2.feed(p)).filter(Boolean).at(-1);
  assert.equal(fin.pr, true);
});

test('subida seguida de llano con ruido de altitud: la subida no se alarga', async () => {
  const { detectClimbs } = await import('../src/analysis.js');
  const pts = [];
  let d = 0;
  let t = 0;
  const push = () => pts.push({ lat: -33.4 + d / 111195, lon: -70.57, ele: 700 + Math.max(0, Math.min(1500, d - 3000)) * 0.065 + Math.sin(d / 50) * 0.3, t });
  push();
  while (d < 9000) { d += 15; t += 3000; push(); }
  const c = detectClimbs(pts, { minGainM: 25, minLenM: 400 });
  assert.equal(c.length, 1);
  assert.ok(Math.abs(c[0].lenM - 1500) < 450, `len ${c[0].lenM}`);
  assert.ok(c[0].gainM > 90);
});

test('plan: progresión, semana de descarga y sesiones cumplidas', () => {
  const base = baseFrom([ride('r', now - 3 * DAY, 40)], now);
  assert.equal(base.longestKm, 40);
  const weeks = buildPlan('fondo100', base);
  assert.equal(weeks.length, 8);
  assert.equal(weeks[3].recovery, true);
  const fondos = weeks.map((w) => w.sessions.find((s) => s.type === 'fondo' || s.type === 'objetivo')?.km);
  assert.equal(fondos.at(-1), 100);
  assert.ok(fondos[6] > fondos[0]);
  const start = weekMonday(now - 8 * DAY);
  const plan = { goalId: 'fondo100', start, base };
  const rides = [ride('w1', start + DAY, 15), ride('w2', start + 3 * DAY, 45)];
  const st = planStatus(plan, rides, now);
  assert.equal(st.index, 1);
  assert.ok(st.weeks[0].sessions.filter((s) => s.done).length >= 2);
  assert.ok(st.next);
});

test('caídas: golpe + quietud avisa; si se mueve, no', () => {
  let falls = 0;
  const f = new FallDetector({ onFall: () => falls++ });
  f.feedSpeed(20, 0);
  f.feedMotion(45, 1000);
  f.feedSpeed(0, 2000);
  for (let t = 3000; t <= 12000; t += 500) f.feedMotion(9.8, t);
  assert.equal(falls, 1);
  const g = new FallDetector({ onFall: () => falls++ });
  g.feedMotion(45, 0);
  g.feedSpeed(0, 500);
  g.feedMotion(9.8, 3000);
  g.feedMotion(16, 4000); // se levantó
  for (let t = 4500; t <= 12000; t += 500) g.feedMotion(9.8, t);
  assert.equal(falls, 1);
  const msg = locationMessage({ lat: -33.45, lon: -70.66, t: now }, { fall: true, name: 'Ana' });
  assert.match(msg, /posible caída.*openstreetmap\.org\/\?mlat=-33\.45000&mlon=-70\.66000/);
  assert.ok(smsLink('+56 9 1234 5678', 'hola').startsWith('sms:+56912345678?&body=hola'));
});

test('un hueco largo en línea recta se reparte entre los tramos: nunca "0 km en 0 segundos"', async () => {
  const { splitReport: sr } = await import('../src/training.js');
  const pts = [];
  let x = 0;
  let t = 0;
  const add = (n) => { for (let i = 0; i < n; i++) { t += 1000; x += 4.5; pts.push({ lat: -33.42 + x / 111195, lon: -70.63, ele: 540, acc: 8, t }); } };
  add(1480);                                    // 6,66 km
  t += 40 * 60000; x += 11000;                  // el teléfono detuvo la app 40 min
  add(1); pts.at(-1).gap = true;
  add(400);
  const full = sr(pts).filter((s) => !s.partial);
  assert.equal(full.length, 3);
  for (const s of full) {
    assert.ok(Math.abs(s.distM - 5000) < 30, `tramo ${s.n}: ${s.distM} m`);
    assert.ok(s.movingMs > 15 * 60000 && s.avgKmh > 14 && s.avgKmh < 18, `tramo ${s.n}: ${s.avgKmh} km/h`);
  }
});
