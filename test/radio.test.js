import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RADIO, RADIO_IDS, Radio, bestSplit, nearGoal } from '../src/radio.js';
import { computeMetrics } from '../src/metrics.js';
import { splitReport } from '../src/training.js';

const T0 = 1.7e12;
const goalKm = (value) => ({ type: 'distance', value });
const pctOf = (g, m) => (g.type === 'distance' ? m.distanceM / 1000 / g.value
  : g.type === 'speed' && g.distanceKm ? m.distanceM / 1000 / g.distanceKm
    : g.type === 'time' ? m.movingMs / 60000 / g.value : null);

// Ride simulado con los cálculos reales de la app. kmh y grade dependen del km. Devuelve lo dicho: { id, km, t }.
function ride({ km, goal = { type: 'none' }, kmh = () => 25, grade = () => 0, step = 4, busy = () => false, radio = new Radio({ rand: () => 0.4 }), points = [], can, hr, hrMax }) {
  const said = [];
  let x = points.length ? points.x : 0;
  let ele = points.length ? points[points.length - 1].ele : 500;
  let t = points.length ? points[points.length - 1].t : T0;
  let splits = splitReport(points).filter((s) => !s.partial);
  let first = true;
  while (x < km * 1000) {
    if (!first || !points.length) {
      const d = first ? 0 : (kmh(x / 1000) / 3.6) * step;
      x += d;
      ele += d * grade(x / 1000);
      t += step * 1000;
      points.push({ lat: -33.4, lon: -70.6 + x / 92828, ele, acc: 5, t, ...(hr ? { hr: hr(x / 1000) } : {}) });
      points.x = x;
    }
    first = false;
    const m = computeMetrics(points);
    if (Math.floor(m.distanceM / 5000) > splits.length) splits = splitReport(points).filter((s) => !s.partial);
    const a = { points, m, goal, pct: pctOf(goal, m), splits, hrMax, now: t, busy: busy({ km: m.distanceM / 1000, t: t - T0 }), ...(can ? { can } : {}) };
    const id = radio.next(a);
    if (id) said.push({ id, km: m.distanceM / 1000, t: t - T0 });
  }
  said.points = points;
  return said;
}
const ids = (said) => said.map((s) => s.id);
const one = (said, id) => said.find((s) => s.id === id);
const only = (said, re) => ids(said).filter((i) => re.test(i));

test('las frases son exactamente las grabadas', () => {
  assert.equal(RADIO_IDS.length, 38);
  assert.equal(new Set(RADIO_IDS).size, 38);
  const at = (id) => Object.keys(RADIO).filter((k) => RADIO[k].some((c) => c.id === id));
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => at(`real-${n}`)), [['ultimo'], ['final'], ['subida'], ['subida', 'pulso'], ['subida']]);
  assert.equal(new Radio().start(0), 'salida-0');
});

test('meta de 30 km: mitad, 5, 2, último km y meta, una vez cada una y a tiempo', () => {
  const said = ride({ km: 33, goal: goalKm(30) });
  assert.deepEqual(only(said, /mitad|faltan|meta|real-1/), ['mitad-0', 'faltan-0', 'faltan-1', 'real-1', 'meta-0']);
  for (const [id, at] of [['mitad-0', 15], ['faltan-0', 25], ['faltan-1', 28], ['real-1', 29]]) {
    assert.ok(Math.abs(one(said, id).km - at) <= 0.151, `${id} en ${one(said, id).km}`);
  }
  assert.ok(one(said, 'meta-0').km >= 30);
  // la del km 25 cae en un reporte de 5 km: va justo antes, no después de 20 s de aviso
  assert.ok(one(said, 'faltan-0').km < 25);
  assert.ok(one(said, 'mitad-0').km >= 15, '"ya hiciste la mitad" nunca antes');
  // las que no chocan con un reporte no se adelantan
  assert.ok(one(said, 'faltan-1').km >= 28 && one(said, 'real-1').km >= 29);
});

test('metas cortas: sin "quedan cinco" bajo 15 km ni "último km" en 2 km', () => {
  assert.deepEqual(only(ride({ km: 12, goal: goalKm(12) }), /faltan|real-1/), ['faltan-1', 'real-1']);
  assert.deepEqual(only(ride({ km: 5, goal: goalKm(5) }), /faltan|real-1/), ['real-1']);
  assert.deepEqual(only(ride({ km: 2.2, goal: goalKm(2) }), /faltan|real-1/), []);
});

test('sin meta no se habla de mitad, km que faltan ni objetivo', () => {
  assert.deepEqual(only(ride({ km: 12 }), /mitad|faltan|meta|final|real/), []);
});

test('meta de velocidad: "objetivo cumplido" solo si el promedio se cumplió', () => {
  const g = (value) => ({ type: 'speed', value, distanceKm: 8 });
  assert.deepEqual(only(ride({ km: 9, goal: g(24) }), /faltan|meta/), ['meta-0']);
  assert.deepEqual(only(ride({ km: 9, goal: g(28) }), /faltan|meta/), []);
  // si el promedio sube después de cerrar la distancia, ya no viene al caso
  assert.deepEqual(only(ride({ km: 14, goal: g(26), kmh: (k) => (k < 8.1 ? 25 : 40) }), /meta/), []);
});

test('meta de tiempo: mitad y meta, sin km que faltan', () => {
  assert.deepEqual(only(ride({ km: 9, goal: { type: 'time', value: 20 } }), /mitad|faltan|meta/), ['mitad-0', 'meta-0']);
});

test('ritmo: solo si el último tramo es el más rápido de al menos tres', () => {
  const s = (...v) => v.map((avgKmh) => ({ avgKmh }));
  assert.equal(bestSplit(s(20, 25)), false);
  assert.equal(bestSplit(s(20, 22, 25)), true);
  assert.equal(bestSplit(s(20, 26, 25)), false);
  assert.equal(bestSplit(s(20, 25, 25)), false);
  const said = ride({ km: 21, kmh: (k) => (k < 10 ? 24 : k < 15 ? 30 : 22) });
  assert.equal(only(said, /ritmo/).length, 1);
  const r = said.find((x) => /ritmo/.test(x.id));
  assert.ok(r.km >= 15 && r.km < 15.4);
});

const hill = (k) => (k > 1.5 && k < 6 ? 0.08 : 0);
const slow = (k) => (k > 1.5 && k < 6 ? 9 : 25);

test('subida larga: abre con subida-0, sigue cada 2,5 min sin repetir, y corona', () => {
  const said = ride({ km: 8, kmh: slow, grade: hill });
  const up = said.filter((s) => /subida|real/.test(s.id));
  assert.equal(new Set(ids(up)).size, up.length); // sin repetir
  assert.deepEqual(only(up.slice(1, 4), /real/).sort(), ['real-3', 'real-4', 'real-5']); // las reales, primero
  assert.equal(up[0].id, 'subida-0');
  assert.ok(up.length >= 5);
  assert.ok(up.slice(1).every((s) => s.id !== 'subida-0'));
  assert.ok(up.every((s) => s.km < 6.05), 'ninguna frase de subida después de la cima');
  assert.equal(only(said, /cima/).length, 1);
  assert.ok(said.find((s) => /cima/.test(s.id)).km > 6);
});

test('si la subida ya lleva rato, no se dice "aquí empieza"', () => {
  const said = ride({ km: 5, kmh: slow, grade: hill, busy: ({ km }) => km < 2.6 });
  assert.ok(only(said, /subida|real/).length > 0);
  assert.ok(!ids(said).includes('subida-0'));
  // detenerse a medio camino no abre una subida nueva
  const r = new Radio();
  const a = ride({ km: 3, kmh: slow, grade: hill, radio: r });
  a.points[a.points.length - 1].t += 600000;
  assert.ok(!ids(ride({ km: 5, kmh: slow, grade: hill, radio: r, points: a.points })).includes('subida-0'));
});

test('pausas: 2,5 min entre frases, salvo cima (30 s), último km y meta', () => {
  const said = ride({ km: 21, goal: goalKm(20), kmh: (k) => (k % 4 > 2 ? 12 : 30), grade: (k) => (k % 4 > 2 ? 0.07 : -0.07) });
  assert.ok(said.length > 8);
  for (let i = 1; i < said.length; i += 1) {
    const gap = said[i].t - said[i - 1].t;
    if (/cima/.test(said[i].id)) assert.ok(gap >= 30000);
    else if (!/faltan-2|real-1|meta/.test(said[i].id)) assert.ok(gap >= 150000, `${said[i].id} a ${gap}`);
  }
});

test('el saludo también cuenta para la pausa; si no llegó a sonar, no', () => {
  const run = (undo) => {
    const radio = new Radio();
    radio.start(T0);
    if (undo) radio.undo();
    return ride({ km: 1, grade: () => 0.08, kmh: () => 12, radio });
  };
  assert.ok(run(false)[0].t >= 150000);
  assert.ok(run(true)[0].t < 150000);
});

test('detrás de un aviso largo, la frase se pierde y no sale tarde', () => {
  const block = (at, ms) => { let t0 = null; return ({ km, t }) => { if (km >= at) t0 ??= t; return t0 != null && t - t0 < ms; }; };
  assert.ok(ids(ride({ km: 19.5, goal: goalKm(20), busy: block(18, 6000) })).includes('faltan-1'));
  assert.ok(!ids(ride({ km: 19.5, goal: goalKm(20), busy: block(18, 14000) })).includes('faltan-1'));
  // la meta y el mejor tramo esperan el reporte de 5 km que los anuncia (unos 20 s)
  assert.ok(ids(ride({ km: 21, goal: goalKm(20), busy: block(20, 20000) })).includes('meta-0'));
  assert.ok(!ids(ride({ km: 22, goal: goalKm(20), busy: block(20, 70000) })).includes('meta-0'));
  assert.equal(only(ride({ km: 16, kmh: (k) => (k < 10 ? 24 : 30), busy: block(15, 20000) }), /ritmo/).length, 1);
  assert.ok(ids(ride({ km: 16, goal: goalKm(30), busy: block(15, 20000) })).includes('mitad-0'));
});

test('detenido o sin punto nuevo no habla', () => {
  const radio = new Radio();
  const said = ride({ km: 29.9, goal: goalKm(30), radio });
  const { points } = said;
  const base = { points, goal: goalKm(30), splits: [], m: { ...computeMetrics(points), distanceM: 30010 }, pct: 1.0003 };
  assert.equal(radio.next({ ...base, now: T0 + 9e6 }), null); // el mismo punto de antes
  const last = points[points.length - 1];
  for (let i = 1; i <= 10; i += 1) {
    points.push({ ...last, t: last.t + i * 1000 });
    if (i > 8) assert.equal(radio.next({ ...base, now: last.t + i * 1000 }), null);
  }
});

test('al recargar a mitad del ride no repite lo que ya pasó', () => {
  const goal = goalKm(30);
  const a = ride({ km: 25.1, goal });
  assert.ok(ids(a).includes('faltan-0'));
  const radio = new Radio();
  const m = computeMetrics(a.points);
  radio.resume({ points: a.points, m, goal, pct: pctOf(goal, m), splits: splitReport(a.points).filter((s) => !s.partial), now: a.points[a.points.length - 1].t });
  const b = ride({ km: 31, goal, radio, points: a.points });
  assert.deepEqual(only(b, /mitad|faltan|meta|ritmo|real-1/), ['faltan-1', 'real-1', 'meta-0']);

  const c = ride({ km: 30.2, goal });
  const r2 = new Radio();
  const m2 = computeMetrics(c.points);
  r2.resume({ points: c.points, m: m2, goal, pct: pctOf(goal, m2), splits: [], now: c.points[c.points.length - 1].t });
  assert.deepEqual(only(ride({ km: 32, goal, radio: r2, points: c.points }), /mitad|faltan|meta/), []);
});

test('al recargar en plena subida o recién coronada: ni "aquí empieza" ni otra cima', () => {
  for (const [at, bad] of [[3, /subida-0/], [6.25, /cima/]]) {
    const a = ride({ km: at, kmh: slow, grade: hill });
    const radio = new Radio();
    radio.resume({ points: a.points, m: computeMetrics(a.points), goal: { type: 'none' }, now: a.points[a.points.length - 1].t });
    assert.deepEqual(only(ride({ km: at === 3 ? 5.5 : 7, kmh: slow, grade: hill, radio, points: a.points }), bad), []);
  }
});

test('un hueco del GPS que se salta la marca no la dice tarde', () => {
  const goal = goalKm(20);
  const radio = new Radio();
  const a = ride({ km: 14, goal, radio });
  const p = a.points[a.points.length - 1];
  a.points.push({ ...p, lon: p.lon + 2600 / 92828, t: p.t + 400000, gap: true });
  a.points.x += 2600;
  const b = ride({ km: 21, goal, radio, points: a.points });
  assert.deepEqual(only(b, /faltan|real-1/), ['faltan-1', 'real-1']);
});

test('cambiar la meta en pleno ride no da por cumplido ni a mitad lo que ya quedó atrás', () => {
  const radio = new Radio();
  const a = ride({ km: 12, goal: goalKm(40), radio });
  assert.deepEqual(only(ride({ km: 14, goal: goalKm(10), radio, points: a.points }), /mitad|faltan|meta/), []);
});

test('sin el audio listo elige otra frase o calla', () => {
  assert.deepEqual(ids(ride({ km: 21, goal: goalKm(20), can: () => false })), []);
  assert.deepEqual(only(ride({ km: 21, goal: goalKm(20), can: (id) => id !== 'faltan-1' && id !== 'real-1' }), /faltan/), ['faltan-0', 'faltan-2']);
  assert.equal(ride({ km: 5, kmh: slow, grade: hill, can: (id) => id === 'subida-2' })[0].id, 'subida-2');
});

test('último km: se turnan la voz real y la otra de un ride al siguiente', () => {
  const last = (lastKm) => only(ride({ km: 8, goal: goalKm(8), radio: new Radio({ lastKm }) }), /real-1|faltan-2/);
  assert.deepEqual(last(null), ['real-1']);
  assert.deepEqual(last('real-1'), ['faltan-2']);
  assert.deepEqual(last('faltan-2'), ['real-1']);
});

test('"un poco más y llegas" solo con la subida avanzada', () => {
  const said = ride({ km: 5.9, kmh: slow, grade: hill });
  const up = said.find((s) => /subida|real/.test(s.id));
  const r = one(said, 'real-3');
  assert.ok(r.km - up.km >= 0.5 && r.t - up.t >= 90000);
  // en una subida corta no alcanza a ser verdad
  const short = (k) => k > 1.5 && k < 2.1;
  assert.ok(!ids(ride({ km: 4, kmh: (k) => (short(k) ? 6 : 25), grade: (k) => (short(k) ? 0.08 : 0) })).includes('real-3'));
});

test('recta final: desde el 90 %, antes del último km, primero la real y a lo más dos', () => {
  const said = ride({ km: 41, goal: goalKm(40) });
  const fin = said.filter((s) => /final|real-2/.test(s.id));
  assert.equal(fin[0].id, 'real-2');
  assert.equal(fin.length, 2);
  assert.ok(fin.every((s) => s.km >= 36 && s.km < 39));
  const time = ride({ km: 30, kmh: () => 25, goal: { type: 'time', value: 60 } }).filter((s) => /final|real-2/.test(s.id));
  assert.equal(time.length, 2);
  assert.ok(time.every((s) => s.t >= 0.9 * 3600000 && s.t < 3600000 + 5000));
});

test('"queda poco" tiene que ser verdad: en una meta larga el 90 % no basta', () => {
  const near = (goal, km, pct, m = {}) => nearGoal(goal, { distanceM: km * 1000, ...m }, pct);
  assert.equal(near(goalKm(200), 181, 0.905), false); // faltan 19 km
  assert.equal(near(goalKm(200), 195.5, 0.9775), true);
  assert.equal(near(goalKm(20), 19.1, 0.955), false); // ya es el último km
  assert.equal(near(goalKm(20), 20.1, 1.005), false);
  assert.equal(near({ type: 'time', value: 300 }, 90, 0.91), false); // faltan 27 min
  assert.equal(near({ type: 'time', value: 300 }, 90, 0.96), true);
  assert.equal(near({ type: 'kcal', value: 3000 }, 90, 0.92), false);
  assert.equal(near({ type: 'kcal', value: 600 }, 20, 0.92), true);
  assert.equal(near({ type: 'speed', value: 25 }, 20, null), false);
  assert.equal(near({ type: 'none' }, 20, null), false);
});

test('pulso al límite: solo con sensor, a lo más cada 5 min', () => {
  const beat = (s) => s.filter((x) => /pulso|real-4/.test(x.id));
  assert.equal(beat(ride({ km: 6, hrMax: 180 })).length, 0);
  assert.equal(beat(ride({ km: 6, hrMax: 180, hr: () => 150 })).length, 0);
  const said = beat(ride({ km: 9, hrMax: 180, hr: () => 172 }));
  assert.equal(said[0].id, 'real-4');
  assert.ok(said.length >= 3);
  for (let i = 1; i < said.length; i += 1) assert.ok(said[i].t - said[i - 1].t >= 300000);
});

test('una frase dicha en un momento no vuelve enseguida en otro', () => {
  const said = ride({ km: 3.4, kmh: slow, grade: hill, hrMax: 180, hr: () => 172 });
  assert.equal(only(said, /real-4/).length, 1);
});

test('recargar en la recta final no pasa de dos frases', () => {
  const goal = goalKm(40);
  const a = ride({ km: 38.6, goal });
  const radio = new Radio();
  const m = computeMetrics(a.points);
  radio.resume({ points: a.points, m, goal, pct: pctOf(goal, m), now: a.points[a.points.length - 1].t - 200000 });
  assert.deepEqual(only(ride({ km: 38.8, goal, radio, points: a.points }), /final|real-2/), []);
});
