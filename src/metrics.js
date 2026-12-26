// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Cálculos puros sobre una lista de puntos GPS. Sin dependencias de navegador.
// Punto: { lat, lon, t (ms epoch), ele (metros o null), acc (metros o null) }

const EARTH_RADIUS_M = 6371000;

export const MIN_STEP_M = 2;              // saltos menores son ruido de GPS
export const MAX_GAP_ACCURACY_M = 100;    // el punto que cierra un hueco pedaleado puede ser algo impreciso
export const MAX_ACCURACY_M = 30;         // puntos con peor precisión se descartan
export const MAX_GAP_S = 300;             // un hueco mayor sin puntos se trata como pausa...
export const GAP_RIDE_KMH = 8;            // ...salvo que entre ambos extremos hayas avanzado a ritmo de pedaleo
export const STILL_S = 10;                // sin avanzar más que esto, se considera detenido
export const MOVING_KMH = 1.5;            // por debajo de esto no cuenta como movimiento
export const CLIMB_THRESHOLD_M = 3;       // histéresis de altitud
export const MAX_PLAUSIBLE_KMH = 100;     // velocidades imposibles se tratan como error
export const MAX_CONSECUTIVE_REJECTS = 3; // tras tantos rechazos seguidos, el rastro es real
export const STOPPED_AFTER_MS = 10000;    // sin avance aceptado en 10 s, la velocidad actual es 0
export const DEFAULT_WEIGHT_KG = 70;      // peso por defecto para estimar calorías y potencia

// Modelo de potencia para ciclismo en ruta (resistencia aerodinámica, rodadura, pendiente)
export const BIKE_KG = 9;
export const CDA = 0.35;                  // m², postura de manos en el manillar
export const CRR = 0.005;                 // coeficiente de rodadura, asfalto liso
export const AIR_DENSITY = 1.2;           // kg/m³ a nivel del mar
export const DRIVETRAIN_EFF = 0.97;
const G = 9.81;

const toRad = (deg) => (deg * Math.PI) / 180;

export function haversine(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Equivalente metabólico (MET) del ciclismo según la velocidad (Compendio de Actividades Físicas).
export function metForKmh(kmh) {
  if (kmh < 16) return 6.8;
  if (kmh < 19) return 8.0;
  if (kmh < 22.5) return 10.0;
  if (kmh < 25.7) return 12.0;
  return 15.8;
}

// Altitud suavizada con media móvil. Los valores faltantes heredan el anterior.
// Devuelve null si ningún punto tiene altitud.
export function smoothEle(eles, win = 5) {
  const known = eles.find((v) => v != null);
  if (known === undefined) return null;
  const base = [];
  let last = known;
  for (const v of eles) {
    if (v != null) last = v;
    base.push(last);
  }
  const half = Math.floor(win / 2);
  return base.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(base.length - 1, i + half); k++) {
      s += base[k];
      n += 1;
    }
    return s / n;
  });
}

export function computeMetrics(points, { weightKg = DEFAULT_WEIGHT_KG } = {}) {
  const result = {
    kcal: 0,
    kcalTotal: 0,
    avgPowerW: null,
    distanceM: 0,
    elapsedMs: 0,
    movingMs: 0,
    avgKmh: 0,
    maxKmh: 0,
    currentKmh: 0,
    paceMinPerKm: null,
    climbM: 0,
    descentM: 0,
    minEle: null,
    maxEle: null,
    currentEle: null,
    avgAccuracyM: null,
    startedAt: null,
    endedAt: null,
    pointsUsed: 0,
    avgHr: null,
    maxHr: null,
    avgCad: null,
    measuredPowerW: null,
    maxPowerW: null,
    kcalSource: 'velocidad',
    pausedMs: 0,
  };
  // sensores del reloj o del ciclocomputador, si el archivo los trae
  let hrSum = 0;
  let hrN = 0;
  let cadSum = 0;
  let cadN = 0;
  let pwJ = 0;
  let pwS = 0;
  let pwPrev = null;
  for (const p of points) {
    if (p.hr > 0) {
      hrSum += p.hr;
      hrN += 1;
      result.maxHr = Math.max(result.maxHr ?? 0, p.hr);
    }
    if (p.cad > 0) {
      cadSum += p.cad;
      cadN += 1;
    }
    if (p.seg) pwPrev = null;
    if (p.pw != null && p.pw >= 0) {
      result.maxPowerW = Math.max(result.maxPowerW ?? 0, p.pw);
      if (pwPrev && p.t > pwPrev.t) {
        const dt = (p.t - pwPrev.t) / 1000;
        if (dt <= 10) {
          pwJ += pwPrev.pw * dt;
          pwS += dt;
        }
      }
      pwPrev = p;
    }
  }
  if (hrN) result.avgHr = hrSum / hrN;
  if (cadN) result.avgCad = cadSum / cadN;
  if (pwS > 0) result.measuredPowerW = pwJ / pwS;

  let prev = null;       // último punto aceptado
  let ref = null;        // altitud de referencia para el filtro de desnivel
  let rejects = 0;
  let first = null;
  let last = null;
  let lastKmh = 0;       // velocidad del último tramo aceptado
  let lastGoodT = null;  // instante del último avance aceptado
  let accSum = 0;
  let accN = 0;
  const accepted = [];   // puntos que cuentan como avance, en orden
  const segs = [];       // tramos en movimiento: índice del punto final, distancia y tiempo

  let backs = 0;            // puntos seguidos con hora anterior a la del último aceptado
  let pendingSeg = false;   // pausa marcada en un punto impreciso: pasa al siguiente punto válido
  for (const raw of points) {
    // el punto que cierra un hueco pedaleado se acepta con señal débil: si no, se perdían esos km
    if (raw.acc != null && raw.acc > (raw.gap ? MAX_GAP_ACCURACY_M : MAX_ACCURACY_M)) {
      if (raw.seg) pendingSeg = true;
      continue;
    }
    const p = pendingSeg && !raw.seg && !raw.gap ? { ...raw, seg: true } : raw;
    pendingSeg = false;

    if (!first) first = p;
    last = p;
    if (p.acc != null) {
      accSum += p.acc;
      accN += 1;
    }
    if (p.ele != null) {
      result.minEle = result.minEle == null ? p.ele : Math.min(result.minEle, p.ele);
      result.maxEle = result.maxEle == null ? p.ele : Math.max(result.maxEle, p.ele);
    }

    if (!prev) {
      prev = p;
      lastGoodT = p.t;
      result.pointsUsed = 1;
      accepted.push(p);
      if (p.ele != null) ref = p.ele;
      continue;
    }

    // Pausa del usuario (o del reloj): se retoma desde aquí sin sumar el trayecto ni el tiempo detenido.
    // Un hueco largo sin puntos (pantalla bloqueada, GPS cortado) es pausa solo si no avanzaste:
    // si entre ambos extremos hay distancia a ritmo de pedaleo, se cuenta en línea recta.
    const gapS = (p.t - prev.t) / 1000;
    const rodeGap = !p.seg && gapS > MAX_GAP_S && (() => {
      const kmh = (haversine(prev, p) / gapS) * 3.6;
      return kmh >= GAP_RIDE_KMH && kmh <= MAX_PLAUSIBLE_KMH * 0.6;
    })();
    if (p.seg || (!p.gap && !rodeGap && gapS > MAX_GAP_S)) {
      if (p.t > prev.t) result.pausedMs += p.t - prev.t;
      prev = p;
      lastGoodT = p.t;
      rejects = 0;
      result.pointsUsed += 1;
      accepted.push(p);
      if (p.ele != null) ref = p.ele;
      continue;
    }

    // Una hora errada adelantada (o el reloj atrasado) dejaba todo lo que sigue "en el pasado" y los km pegados:
    // si se repite, el errado era el anterior y se sigue desde aquí.
    if (p.t < prev.t) {
      backs += 1;
      if (backs < MAX_CONSECUTIVE_REJECTS) continue;
      backs = 0;
      rejects = 0;
      prev = p;
      lastGoodT = p.t;
      result.pointsUsed += 1;
      accepted.push(p);
      continue;
    }
    backs = 0;

    const step = haversine(prev, p);
    // Con mala precisión, el movimiento menor al error del GPS es ruido, no avance.
    const noise = Math.max(MIN_STEP_M, Math.min(p.acc ?? 0, 20) * 0.5);
    if (step < noise) {
      // Detenido (semáforo, cruce): pasado STILL_S sin avanzar, el reloj del tramo se mueve al presente
      // para que ese tiempo muerto no se sume como movimiento al volver a pedalear.
      if ((p.t - prev.t) / 1000 > STILL_S) prev = { ...prev, t: p.t };
      continue;
    }

    const dtS = (p.t - prev.t) / 1000;
    if (dtS <= 0) continue;

    const kmh = (step / dtS) * 3.6;
    if (kmh > MAX_PLAUSIBLE_KMH) {
      // Un pico aislado se descarta. Si varios puntos seguidos rechazan el mismo
      // camino, el primer punto era el malo: se re-ancla sin sumar el salto.
      rejects += 1;
      if (rejects < MAX_CONSECUTIVE_REJECTS) continue;
      rejects = 0;
      prev = p;
      lastGoodT = p.t;
      result.pointsUsed += 1;
      accepted.push(p);
      continue;
    }
    rejects = 0;

    result.distanceM += step;
    if (kmh >= MOVING_KMH) {
      result.movingMs += dtS * 1000;
      // kcal activas: lo que suma el ejercicio por encima del gasto en reposo (1 MET)
      result.kcal += (Math.max(0, metForKmh(kmh) - 1) * weightKg * dtS) / 3600;
      segs.push({ k: accepted.length, stepM: step, dtS });
    }
    if (kmh > result.maxKmh) result.maxKmh = kmh;
    lastKmh = kmh;
    lastGoodT = p.t;
    accepted.push(p);

    if (p.ele != null) {
      if (ref == null) {
        ref = p.ele;
      } else {
        const dz = p.ele - ref;
        if (dz > CLIMB_THRESHOLD_M) {
          result.climbM += dz;
          ref = p.ele;
        } else if (dz < -CLIMB_THRESHOLD_M) {
          result.descentM += -dz;
          ref = p.ele;
        }
      }
    }

    prev = p;
    result.pointsUsed += 1;
  }

  if (first && last) {
    result.elapsedMs = last.t - first.t;
    // el gasto en reposo se suma solo por el tiempo de entrenamiento, no por las pausas
    result.kcalTotal = result.kcal + (weightKg * (result.elapsedMs - result.pausedMs)) / 3600000;
    result.startedAt = first.t;
    result.endedAt = last.t;
  }
  if (result.movingMs > 0) {
    result.avgKmh = (result.distanceM / (result.movingMs / 1000)) * 3.6;
  }
  if (result.distanceM > 0 && result.movingMs > 0) {
    result.paceMinPerKm = result.movingMs / 60000 / (result.distanceM / 1000);
  }
  if (segs.length > 0) {
    // Potencia = (aire + rodadura + pendiente) × velocidad, sobre el tiempo en movimiento.
    const es = smoothEle(accepted.map((p) => p.ele));
    const mass = weightKg + BIKE_KG;
    let energyJ = 0;
    let timeS = 0;
    for (const s of segs) {
      const grade = es && s.stepM > 0
        ? Math.max(-0.25, Math.min(0.25, (es[s.k] - es[s.k - 1]) / s.stepM))
        : 0;
      const sin = grade / Math.sqrt(1 + grade * grade);
      const v = s.stepM / s.dtS;
      const force =
        0.5 * AIR_DENSITY * CDA * v * v +
        CRR * mass * G * Math.sqrt(1 - sin * sin) +
        mass * G * sin;
      // En bajada sin pedalear la potencia no baja de cero
      energyJ += Math.max(0, (force * v) / DRIVETRAIN_EFF) * s.dtS;
      timeS += s.dtS;
    }
    result.avgPowerW = energyJ / timeS;
  }
  if (accN > 0) result.avgAccuracyM = accSum / accN;
  // Con potencia medida, las kcal activas salen del trabajo real: 1 kJ en el pedal ≈ 1 kcal gastada
  // (eficiencia muscular ~24 % compensa la conversión de 4,18 kJ por kcal).
  if (pwS > 0 && pwJ > 0) {
    result.kcal = pwJ / 1000;
    result.kcalTotal = result.kcal + (weightKg * (result.elapsedMs - result.pausedMs)) / 3600000;
    result.kcalSource = 'potencia';
  }
  if (last && lastGoodT != null && last.t - lastGoodT <= STOPPED_AFTER_MS) {
    result.currentKmh = lastKmh;
  }
  if (last && last.ele != null) result.currentEle = last.ele;
  return result;
}

// Ritmo en minutos por kilómetro, como "5:32". Sin dato, guion.
export function fmtPace(paceMinPerKm) {
  if (paceMinPerKm == null || !Number.isFinite(paceMinPerKm) || paceMinPerKm <= 0 || paceMinPerKm > 60) return '—';
  const total = Math.round(paceMinPerKm * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function formatDuration(ms) {
  if (ms < 60000) return `${Math.max(0, Math.round(ms / 1000))} s`;
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}
