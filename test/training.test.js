import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitReport, recommend, splitVoice, nextTraining, spokenDuration, clockText } from '../src/training.js';

// Ruta recta hacia el norte a velocidad constante: 1 punto cada 10 s.
function route(km, kmh, { slowAfterKm = null, slowKmh = null } = {}) {
  const pts = [];
  let lat = -33.5;
  let t = 0;
  const degPerM = 1 / 111195;
  pts.push({ lat, lon: -70.6, ele: 500, t, acc: 5 });
  let d = 0;
  while (d < km * 1000) {
    const v = slowAfterKm != null && d >= slowAfterKm * 1000 ? slowKmh : kmh;
    const step = (v / 3.6) * 10;
    d += step;
    lat += step * degPerM;
    t += 10000;
    pts.push({ lat, lon: -70.6, ele: 500, t, acc: 5 });
  }
  return pts;
}

test('tramos de 5 km: tiempo, velocidad y calorías', () => {
  const splits = splitReport(route(15.2, 24), { weightKg: 70 });
  assert.equal(splits.length, 3); // el resto de 200 m no alcanza los 300 m mínimos
  for (const s of splits.slice(0, 3)) {
    assert.ok(Math.abs(s.avgKmh - 24) < 0.3, `velocidad ${s.avgKmh}`);
    assert.ok(Math.abs(s.movingMs - 12.5 * 60000) < 20000, `tiempo ${s.movingMs}`);
    assert.ok(s.kcal > 50 && s.kcal < 400);
    assert.equal(s.partial, false);
  }
  assert.equal(splits[1].fromKm, 5);
  assert.equal(splits[1].toKm, 10);
});

test('tramo final parcial si mide 300 m o más', () => {
  const splits = splitReport(route(11, 20));
  assert.equal(splits.length, 3);
  assert.equal(splits[2].partial, true);
  assert.ok(Math.abs(splits[2].toKm - 11) < 0.1, `toKm ${splits[2].toKm}`); // la ruta se pasa hasta un paso (55 m)
});

test('meta de velocidad con distancia: pide la velocidad necesaria', () => {
  const now = { distanceM: 20000, movingMs: 3600000, kcal: 500, avgKmh: 20 };
  const r = recommend({ type: 'speed', value: 25, distanceKm: 40 }, now, []);
  // 40 km a 25 km/h = 1,6 h; quedan 0,6 h para 20 km → 33,3 km/h
  assert.equal(r.status, 'atrasado');
  assert.match(r.text, /33,3 km\/h/);
});

test('meta de velocidad imposible avisa y propone cerrar fuerte', () => {
  const now = { distanceM: 20000, movingMs: 2 * 3600000, kcal: 500, avgKmh: 10 };
  const r = recommend({ type: 'speed', value: 25, distanceKm: 40 }, now, []);
  assert.match(r.text, /Ya no alcanzas/);
});

test('meta de distancia: faltan km y hora estimada de llegada', () => {
  const now = { distanceM: 10000, movingMs: 1800000, kcal: 300, avgKmh: 20 };
  const r = recommend({ type: 'distance', value: 30 }, now, []);
  assert.match(r.text, /Te faltan 20,0 km/);
  assert.match(r.text, /1:00:00/);
  const ok = recommend({ type: 'distance', value: 30 }, { ...now, distanceM: 30500 }, []);
  assert.equal(ok.status, 'logrado');
});

test('meta de calorías y de tiempo', () => {
  const now = { distanceM: 10000, movingMs: 1800000, kcal: 300, avgKmh: 20 };
  assert.match(recommend({ type: 'kcal', value: 600 }, now, []).text, /faltan 300/);
  assert.match(recommend({ type: 'time', value: 90 }, now, []).text, /Faltan 1:00:00/);
  assert.equal(recommend({ type: 'kcal', value: 200 }, now, []).status, 'logrado');
});

test('sin objetivo: detecta caída de ritmo', () => {
  const splits = splitReport(route(10.1, 25, { slowAfterKm: 5, slowKmh: 18 }));
  const r = recommend(null, { distanceM: 10000, movingMs: 2600000, kcal: 300, avgKmh: 21 }, splits);
  assert.match(r.text, /Bajaste un/);
});

test('recordatorio de hidratación después de 45 min', () => {
  const r = recommend(null, { distanceM: 20000, movingMs: 50 * 60000, kcal: 400, avgKmh: 24 }, []);
  assert.match(r.text, /hidrátate/);
});

test('voz del tramo en palabras', () => {
  const s = { toKm: 10, distM: 5000, movingMs: 750000, elapsedMs: 760000, avgKmh: 24, kcal: 180 };
  const v = splitVoice(s, { short: 'Mantén el ritmo.' });
  assert.match(v, /^Kilómetro 10\. Últimos 5 kilómetros en 12 minutos y 30 segundos, a 24,0 kilómetros por hora, 180 calorías\. Mantén el ritmo\.$/);
});

test('próximo entrenamiento: detecta salida muy rápida', () => {
  const pts = route(20.1, 28, { slowAfterKm: 10, slowKmh: 20 });
  const splits = splitReport(pts);
  const tips = nextTraining(null, { distanceM: 20000, movingMs: 3000000, kcal: 600, avgKmh: 24 }, splits);
  assert.match(tips[0], /Saliste rápido/);
  assert.match(tips[1], /mejor tramo/);
});

test('formatos de duración', () => {
  assert.equal(spokenDuration(3600000 + 5 * 60000), '1 hora y 5 minutos');
  assert.equal(spokenDuration(61000), '1 minuto y 1 segundo');
  assert.equal(clockText(3723000), '1:02:03');
  assert.equal(clockText(750000), '12:30');
});

test('pausa: lo recorrido y el tiempo en pausa no cuentan', async () => {
  const { computeMetrics } = await import('../src/metrics.js');
  const a = route(5, 20);
  // 30 min de pausa y 2 km de traslado (p. ej. en auto) antes de reanudar
  const gapT = a[a.length - 1].t + 30 * 60000;
  const shift = 2000 / 111195;
  const b = route(5, 20).map((p, i) => ({ ...p, lat: p.lat + (a[a.length - 1].lat - a[0].lat) + shift, t: p.t + gapT, ...(i === 0 ? { seg: true } : {}) }));
  const pts = [...a, ...b];
  const m = computeMetrics(pts);
  assert.ok(Math.abs(m.distanceM - 10000) < 150, `distancia ${m.distanceM}`);
  assert.ok(Math.abs(m.avgKmh - 20) < 0.5, `promedio ${m.avgKmh}`);
  assert.ok(m.pausedMs >= 30 * 60000);
  const splits = splitReport(pts);
  assert.equal(splits.length, 2);
  assert.ok(splits.every((s) => Math.abs(s.avgKmh - 20) < 0.6));
});

test('detenciones (semáforos) no cuentan como tiempo en movimiento', async () => {
  const { computeMetrics } = await import('../src/metrics.js');
  const a = route(3, 24);
  const last = a[a.length - 1];
  // 2 minutos detenido en el mismo lugar, un punto cada 10 s
  const stop = Array.from({ length: 12 }, (_, i) => ({ ...last, t: last.t + (i + 1) * 10000 }));
  const t1 = stop[stop.length - 1].t;
  const b = route(3, 24).slice(1).map((p) => ({ ...p, lat: p.lat + (last.lat - a[0].lat), t: p.t + t1 }));
  const m = computeMetrics([...a, ...stop, ...b]);
  assert.ok(Math.abs(m.avgKmh - 24) < 0.5, `promedio ${m.avgKmh}`);
  assert.ok(m.elapsedMs - m.movingMs >= 115000);
});

test('balance final cuando no se alcanza la meta', () => {
  const m = { distanceM: 11200, movingMs: 29 * 60000, kcal: 391, avgKmh: 23.2 };
  const tips = nextTraining({ type: 'speed', value: 24, distanceKm: 20 }, m, []);
  assert.ok(tips.some((t) => t === 'Esta vez no alcanzaste el objetivo. Promediaste 23,2 km/h y tu meta era 24,0 km/h en 20 km (hiciste 11,2).'), tips.join(' | '));
  const d = nextTraining({ type: 'distance', value: 30 }, m, []);
  assert.ok(d.some((t) => /Te faltaron 18,8 km para tus 30 km/.test(t)));
});

test('pantalla apagada pedaleando: el hueco cuenta en línea recta aunque sea largo', async () => {
  const { computeMetrics } = await import('../src/metrics.js');
  const a = route(3, 20);
  const last = a[a.length - 1];
  // 10 min sin puntos y 3,33 km más adelante (20 km/h)
  const jump = { ...last, lat: last.lat + 3333 / 111195, t: last.t + 600000, gap: true };
  const m = computeMetrics([...a, jump]);
  assert.ok(Math.abs(m.distanceM - 6333) < 120, `distancia ${m.distanceM}`);
  assert.ok(Math.abs(m.avgKmh - 20) < 0.6, `promedio ${m.avgKmh}`);
  // sin la marca también cuenta: avanzar 3,3 km en 10 min es pedalear, no una pausa
  const sin = computeMetrics([...a, { ...jump, gap: undefined }]);
  assert.ok(Math.abs(sin.distanceM - 6333) < 120, `sin marca ${sin.distanceM}`);
});

test('los tramos de 5 km miden igual que los km de la pantalla (ruido de GPS detenido)', async () => {
  const { splitReport } = await import('../src/training.js');
  const { computeMetrics } = await import('../src/metrics.js');
  const pts = [];
  let t = 0;
  // 6 km a 25 km/h, con 10 min detenido en un semáforo largo con ruido de ±1,5 m
  for (let i = 0; i <= 600; i++) { pts.push({ lat: -33.42, lon: -70.6 + (i * 10) / 92900, t, acc: 5 }); t += 1440; }
  const last = pts[pts.length - 1];
  for (let k = 0; k < 300; k++) { pts.push({ lat: last.lat + (k % 2 ? 1 : -1) * 0.0000135, lon: last.lon, t, acc: 8 }); t += 2000; }
  const m = computeMetrics(pts);
  const s = splitReport(pts, {});
  const full = s.filter((x) => !x.partial);
  assert.equal(full.length, Math.floor(m.distanceM / 5000));
});
