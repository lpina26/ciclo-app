// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Entrenamiento: reporte cada 5 km (tiempo, velocidad, calorías) y recomendaciones según el objetivo.
// Funciones puras: se usan en vivo, en el detalle del ride y en el video.
import { computeMetrics, haversine, MAX_ACCURACY_M, MAX_GAP_ACCURACY_M, MIN_STEP_M, MAX_GAP_S, GAP_RIDE_KMH, MAX_PLAUSIBLE_KMH } from './metrics.js';
import { rideEffort, intensityLevel } from './effort.js';

// Distancia acumulada por punto, con los mismos filtros que los km de la pantalla (computeMetrics):
// sin puntos imprecisos, sin el ruido del GPS detenido, sin saltos imposibles y sin el trayecto
// de una pausa. Así el aviso del km 5 coincide con lo que muestra la pantalla.
function trainingCum(points) {
  const cum = [];
  let d = 0;
  let prev = null;
  let pendingSeg = false;
  for (const p of points) {
    if (p.acc != null && p.acc > (p.gap ? MAX_GAP_ACCURACY_M : MAX_ACCURACY_M)) {
      if (p.seg) pendingSeg = true;
      cum.push(d);
      continue;
    }
    const seg = p.seg || (pendingSeg && !p.gap);
    pendingSeg = false;
    if (!prev || seg) {
      prev = p;
      cum.push(d);
      continue;
    }
    const step = haversine(prev, p);
    const dtS = (p.t - prev.t) / 1000;
    const kmh = dtS > 0 ? (step / dtS) * 3.6 : Infinity;
    if (step < Math.max(MIN_STEP_M, Math.min(p.acc ?? 0, 20) * 0.5)) {
      cum.push(d); // detenido o ruido: no avanza, el ancla se mantiene
      continue;
    }
    if (kmh > MAX_PLAUSIBLE_KMH) {
      cum.push(d); // salto imposible
      continue;
    }
    if (!p.gap && dtS > MAX_GAP_S && kmh < GAP_RIDE_KMH) {
      prev = p; // hueco largo detenido: no suma
      cum.push(d);
      continue;
    }
    d += step;
    prev = p;
    cum.push(d);
  }
  return cum;
}

export const SPLIT_M = 5000;

export const GOALS = {
  none: { label: 'Sin objetivo' },
  distance: { label: 'Distancia', unit: 'km', min: 1, max: 500, step: 1, def: 30 },
  speed: { label: 'Velocidad promedio', unit: 'km/h', min: 5, max: 60, step: 0.5, def: 22 },
  kcal: { label: 'Calorías activas', unit: 'kcal', min: 50, max: 6000, step: 50, def: 600 },
  time: { label: 'Tiempo pedaleando', unit: 'min', min: 10, max: 900, step: 5, def: 90 },
};

const fmt = (n, d = 0) => n.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });

export function clockText(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
}

// Duración para leer en voz alta: "12 minutos y 30 segundos", "1 hora y 5 minutos".
export function spokenDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const part = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  if (h) return m ? `${part(h, 'hora', 'horas')} y ${part(m, 'minuto', 'minutos')}` : part(h, 'hora', 'horas');
  if (m) return ss ? `${part(m, 'minuto', 'minutos')} y ${part(ss, 'segundo', 'segundos')}` : part(m, 'minuto', 'minutos');
  return part(ss, 'segundo', 'segundos');
}

// Un hueco del GPS contado en línea recta puede cruzar varios límites de tramo de un salto: sin puntos en
// medio salían tramos de "0 km en 0 segundos". Se agrega un punto estimado justo en cada límite.
function fillBoundaries(points, unitM) {
  const cum = trainingCum(points);
  const out = [];
  points.forEach((p, i) => {
    const hop = i ? cum[i] - cum[i - 1] : 0;
    if (hop > 200) {
      const a = points[i - 1];
      let cut = false;
      for (let d = (Math.floor(cum[i - 1] / unitM) + 1) * unitM; d < cum[i]; d += unitM) {
        const f = (d - cum[i - 1]) / hop;
        out.push({ lat: a.lat + (p.lat - a.lat) * f, lon: a.lon + (p.lon - a.lon) * f, ele: a.ele != null && p.ele != null ? a.ele + (p.ele - a.ele) * f : null, acc: null, t: a.t + (p.t - a.t) * f, gap: true });
        cut = true;
      }
      out.push(cut ? { ...p, gap: true } : p);
    } else out.push(p);
  });
  return out;
}

/**
 * Tramos de 5 km (o unitM): tiempo, tiempo en movimiento, km/h, kcal activas, subida y pulso.
 * El último tramo incompleto aparece si mide al menos 300 m (marcado como parcial).
 */
export function splitReport(raw, { unitM = SPLIT_M, weightKg, hrMax } = {}) {
  if (!raw || raw.length < 2) return [];
  const points = fillBoundaries(raw, unitM);
  const cum = trainingCum(points);
  const total = cum[cum.length - 1];
  const out = [];
  let i0 = 0;
  for (let k = 0; k * unitM < total; k++) {
    const b = Math.min(total, (k + 1) * unitM);
    let i1 = i0;
    while (i1 < points.length - 1 && cum[i1] < b - 0.5) i1++;
    const distM = cum[i1] - cum[i0];
    const partial = b < (k + 1) * unitM - 1;
    if (partial && distM < 300) break;
    const slice = points.slice(i0, i1 + 1);
    const m = computeMetrics(slice, weightKg ? { weightKg } : undefined);
    const eff = rideEffort(slice, { hrMax });
    const minutes = m.movingMs / 60000;
    const intensity = minutes > 0 ? eff.score / minutes : 0;
    out.push({
      n: k + 1,
      fromKm: (k * unitM) / 1000,
      toKm: b / 1000,
      distM,
      elapsedMs: points[i1].t - points[i0].t,
      movingMs: m.movingMs,
      avgKmh: m.movingMs > 0 ? (distM / (m.movingMs / 1000)) * 3.6 : 0,
      kcal: m.kcal,
      climbM: m.climbM,
      avgHr: m.avgHr,
      effort: eff.score,
      intensity,
      intensityLabel: intensity > 0 ? intensityLevel(intensity).label : null,
      partial,
    });
    i0 = i1;
  }
  return out;
}

function trendAdvice(splits) {
  const full = splits.filter((s) => !s.partial);
  if (full.length < 2) return null;
  const last = full[full.length - 1];
  const prev = full[full.length - 2];
  if (!(prev.avgKmh > 0)) return null;
  const change = (last.avgKmh - prev.avgKmh) / prev.avgKmh;
  if (change < -0.1) {
    const climbed = last.climbM > prev.climbM + 40;
    return climbed
      ? `Este tramo tuvo ${fmt(last.climbM)} m de subida y bajaste un ${fmt(-change * 100)} %: es normal. Recupera en la bajada y vuelve a tu ritmo en el plano.`
      : `Bajaste un ${fmt(-change * 100)} % respecto al tramo anterior. Toma agua, come algo y baja un cambio para mantener la cadencia.`;
  }
  if (change > 0.08) return `Subiste el ritmo un ${fmt(change * 100)} %. Si quieres llegar entero, sostén este esfuerzo sin acelerar más.`;
  return `Ritmo parejo, a ${fmt(last.avgKmh, 1)} km/h. Sigue así.`;
}

/**
 * Recomendación para lograr el objetivo, con lo que va del ride.
 * goal: {type, value, distanceKm?}; now: {distanceM, movingMs, kcal, avgKmh}; splits: splitReport.
 * Devuelve {status, text, short}: text para la pantalla, short para la voz.
 */
export function recommend(goal, now, splits = []) {
  const km = now.distanceM / 1000;
  const hours = now.movingMs / 3600000;
  const avg = now.avgKmh || (hours > 0 ? km / hours : 0);
  const lastFull = [...splits].reverse().find((s) => !s.partial);
  const tramo = lastFull?.avgKmh || avg;
  const trend = trendAdvice(splits);
  const extra = [];
  if (now.movingMs >= 45 * 60000) extra.push(`Llevas ${fmt(now.movingMs / 60000)} min: hidrátate y, si vas por más de 90 min, come 30 a 60 g de carbohidratos por hora.`);

  const done = (text) => ({ status: 'logrado', text, short: text });
  const wrap = (status, main, short) => ({ status, text: [main, trend && status !== 'logrado' ? trend : null, ...extra].filter(Boolean).join(' '), short });

  if (!goal || goal.type === 'none' || !(goal.value > 0)) {
    const t = trend || `Vas a ${fmt(avg, 1)} km/h de promedio.`;
    return { status: 'libre', text: [t, ...extra].join(' '), short: t };
  }

  if (goal.type === 'distance') {
    const rem = goal.value - km;
    if (rem <= 0) return done(`¡Objetivo cumplido! Llevas ${fmt(km, 1)} de ${fmt(goal.value)} km.`);
    const eta = avg > 0 ? (rem / avg) * 3600000 : null;
    const main = `Te faltan ${fmt(rem, 1)} km para tus ${fmt(goal.value)} km.${eta ? ` A ${fmt(avg, 1)} km/h llegas en ${clockText(eta)}.` : ''}`;
    return wrap('en-camino', main, `Te faltan ${fmt(rem, 1)} kilómetros.${eta ? ` Llegas en ${spokenDuration(eta)}.` : ''}`);
  }

  if (goal.type === 'speed') {
    const g = goal.value;
    const D = goal.distanceKm;
    if (D > 0) {
      const remD = D - km;
      const remH = D / g - hours;
      if (remD <= 0) {
        return avg >= g
          ? done(`¡Meta lograda! Promediaste ${fmt(avg, 1)} km/h en ${fmt(D)} km.`)
          : { status: 'atrasado', text: `Terminaste los ${fmt(D)} km a ${fmt(avg, 1)} km/h; la meta era ${fmt(g, 1)}.`, short: `Terminaste a ${fmt(avg, 1)} kilómetros por hora.` };
      }
      if (remH <= 0) {
        const main = `Ya no alcanzas ${fmt(g, 1)} km/h de promedio en ${fmt(D)} km. Mantén ${fmt(tramo, 1)} km/h para cerrar fuerte.`;
        return wrap('atrasado', main, `Ya no alcanzas la meta de promedio. Mantén el ritmo para cerrar fuerte.`);
      }
      const req = remD / remH;
      if (req <= tramo * 1.02) {
        const main = `Vas bien: necesitas ${fmt(req, 1)} km/h en los ${fmt(remD, 1)} km que faltan y este tramo fuiste a ${fmt(tramo, 1)}. Mantén el esfuerzo.`;
        return wrap('adelantado', main, `Vas bien. Necesitas ${fmt(req, 1)} kilómetros por hora en lo que queda. Mantén el esfuerzo.`);
      }
      const main = `Para promediar ${fmt(g, 1)} km/h necesitas ${fmt(req, 1)} km/h en los ${fmt(remD, 1)} km restantes, ${fmt(req - tramo, 1)} más que este tramo. Sube un cambio en los planos y aprovecha las bajadas.`;
      return wrap('atrasado', main, `Necesitas ${fmt(req, 1)} kilómetros por hora en lo que queda. Sube un cambio en los planos.`);
    }
    const diff = avg - g;
    if (diff >= 0) {
      const main = `Tu promedio es ${fmt(avg, 1)} km/h, ${fmt(diff, 1)} sobre la meta de ${fmt(g, 1)}. Mantén el ritmo.`;
      return wrap('adelantado', main, `Vas sobre la meta de promedio. Mantén el ritmo.`);
    }
    const main = `Tu promedio es ${fmt(avg, 1)} km/h, ${fmt(-diff, 1)} bajo la meta de ${fmt(g, 1)}. Apura en los planos y bajadas, y reduce las detenciones.`;
    return wrap('atrasado', main, `Vas ${fmt(-diff, 1)} kilómetros por hora bajo la meta. Apura en los planos.`);
  }

  if (goal.type === 'kcal') {
    const rem = goal.value - now.kcal;
    if (rem <= 0) return done(`¡Quemaste ${fmt(now.kcal)} kcal! Meta cumplida.`);
    const rate = hours > 0 ? now.kcal / hours : 0;
    const eta = rate > 0 ? (rem / rate) * 3600000 : null;
    const main = `Llevas ${fmt(now.kcal)} kcal: faltan ${fmt(rem)}.${eta ? ` A este ritmo las quemas en ${clockText(eta)}.` : ''} Subir un poco el ritmo las quema más rápido.`;
    return wrap('en-camino', main, `Faltan ${fmt(rem)} calorías.${eta ? ` A este ritmo, ${spokenDuration(eta)}.` : ''}`);
  }

  if (goal.type === 'time') {
    const remMs = goal.value * 60000 - now.movingMs;
    if (remMs <= 0) return done(`¡Cumpliste ${fmt(goal.value)} minutos pedaleando!`);
    const more = (remMs / 3600000) * avg;
    const main = `Faltan ${clockText(remMs)} de pedaleo. A ${fmt(avg, 1)} km/h sumarías unos ${fmt(more, 1)} km más.`;
    return wrap('en-camino', main, `Faltan ${spokenDuration(remMs)} de pedaleo.`);
  }
  return { status: 'libre', text: trend || '', short: trend || '' };
}

// Texto para la voz al cumplir cada tramo.
export function splitVoice(split, rec) {
  return `Kilómetro ${fmt(split.toKm)}. Últimos ${fmt(split.distM / 1000)} kilómetros en ${spokenDuration(split.movingMs || split.elapsedMs)}, a ${fmt(split.avgKmh, 1)} kilómetros por hora, ${fmt(split.kcal)} calorías.${split.intensityLabel ? ` Esfuerzo ${split.intensityLabel.toLowerCase()}.` : ''} ${rec.short}`;
}

/**
 * Recomendación para el próximo entrenamiento, al terminar el ride.
 * Mira el reparto del esfuerzo (primera vs segunda mitad), el objetivo y la duración.
 */
export function nextTraining(goal, m, splits) {
  const tips = [];
  const full = splits.filter((s) => !s.partial && s.avgKmh > 0);
  if (full.length >= 2) {
    const half = Math.floor(full.length / 2);
    const avgOf = (arr) => arr.reduce((a, s) => a + s.avgKmh, 0) / arr.length;
    const first = avgOf(full.slice(0, half));
    const second = avgOf(full.slice(half));
    const change = (second - first) / first;
    if (change < -0.07) {
      tips.push(`Saliste rápido: tu segunda mitad fue un ${fmt(-change * 100)} % más lenta. La próxima vez parte a unos ${fmt(first * 0.95, 1)} km/h los primeros 10 km y guarda energía para el final.`);
    } else if (change > 0.05) {
      tips.push(`Buen cierre: terminaste un ${fmt(change * 100)} % más rápido que al inicio. Tienes margen para partir un poco más fuerte.`);
    } else {
      tips.push('Ritmo muy parejo de principio a fin: así se entrena la resistencia.');
    }
    const best = full.reduce((a, s) => (s.avgKmh > a.avgKmh ? s : a));
    tips.push(`Tu mejor tramo fue del km ${fmt(best.fromKm)} al ${fmt(best.toKm)}, a ${fmt(best.avgKmh, 1)} km/h.`);
  }
  if (goal && goal.type !== 'none' && goal.value > 0) {
    const r = recommend(goal, m, splits);
    if (r.status === 'logrado') {
      const next = { distance: `${fmt(Math.round(goal.value * 1.1))} km`, speed: `${fmt(goal.value + 1, 1)} km/h`, kcal: `${fmt(Math.round(goal.value * 1.1))} kcal`, time: `${fmt(Math.round(goal.value * 1.1))} min` }[goal.type];
      tips.push(`Cumpliste tu objetivo. Para seguir progresando, prueba ${next} en tu próxima salida.`);
    } else {
      const km = m.distanceM / 1000;
      const gap = {
        distance: () => `Te faltaron ${fmt(goal.value - km, 1)} km para tus ${fmt(goal.value)} km.`,
        speed: () => `Promediaste ${fmt(m.avgKmh, 1)} km/h y tu meta era ${fmt(goal.value, 1)} km/h${goal.distanceKm > km + 0.05 ? ` en ${fmt(goal.distanceKm)} km (hiciste ${fmt(km, 1)})` : ''}.`,
        kcal: () => `Quemaste ${fmt(m.kcal)} de ${fmt(goal.value)} kcal.`,
        time: () => `Pedaleaste ${fmt(m.movingMs / 60000)} de ${fmt(goal.value)} minutos.`,
      }[goal.type];
      tips.push(`Esta vez no alcanzaste el objetivo. ${gap ? gap() : ''}`.trim());
      if (goal.type === 'speed') tips.push('Para subir el promedio, agrega una vez por semana 4 a 6 intervalos de 3 minutos fuertes con 3 minutos suaves.');
    }
  }
  if (m.movingMs > 90 * 60000) tips.push('En salidas de más de 90 min, come 30 a 60 g de carbohidratos por hora y bebe 500 a 750 ml de agua por hora.');
  return tips;
}
