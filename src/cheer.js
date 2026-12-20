// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Voz de ánimo: en los momentos de esfuerzo límite del ride, una frase corta que empuja.
// Funciones puras: detectan el momento y eligen la frase; la app decide si habla.

// Frases por momento. "Falta poco" solo cuando de verdad falta poco (final del objetivo).
export const CHEERS = {
  final: [
    '¡Vamos máquina, falta poco!',
    '¡Ya casi, no regales nada!',
    '¡Último esfuerzo, lo tienes!',
    '¡Se huele la meta, vamos con todo!',
    '¡Termina como empezaste, a fondo!',
  ],
  climb: [
    '¡Con todo, escarabajo!',
    '¡Esta subida es tuya!',
    '¡Aguanta, que arriba se descansa!',
    '¡Pedalada redonda, sigue subiendo!',
    '¡Las subidas se hicieron para ti, dale!',
  ],
  hr: [
    '¡Vamos con todo, demoledor!',
    '¡Vamos a romperla!',
    '¡Eres una bestia, no aflojes!',
    '¡Corazón fuerte, cabeza fría!',
    '¡Respira y empuja, campeón!',
    '¡Hoy no se negocia, dale!',
  ],
};

const GLOBAL_GAP_MS = 150000;  // entre una frase y otra, al menos 2,5 min
const SAME_GAP_MS = 300000;    // el mismo tipo de momento, cada 5 min como máximo
const FINAL_FROM = 0.9;        // "falta poco": desde el 90 % del objetivo

const moving = (pts) => {
  const a = pts[pts.length - 2];
  const b = pts[pts.length - 1];
  if (!a || !b || b.t <= a.t) return 0;
  return (distM(a, b) / ((b.t - a.t) / 1000)) * 3.6;
};

function distM(a, b) {
  const R = 6371000;
  const toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR;
  const dLon = (b.lon - a.lon) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Subida dura: los últimos ~300 m suben al menos 6 % y se sigue pedaleando. */
export function onHardClimb(points) {
  if (points.length < 4 || moving(points) < 3) return false;
  let d = 0;
  let i = points.length - 1;
  while (i > 0 && d < 300) {
    d += distM(points[i - 1], points[i]);
    i -= 1;
  }
  if (d < 200) return false;
  const e0 = points[i].ele;
  const e1 = points[points.length - 1].ele;
  if (!Number.isFinite(e0) || !Number.isFinite(e1)) return false;
  const gain = e1 - e0;
  return gain >= 15 && gain / d >= 0.06;
}

/** Pulso al límite: los últimos 30 s, en promedio, sobre el 92 % del pulso máximo. */
export function atHrLimit(points, hrMax) {
  if (!(hrMax > 0) || !points.length) return false;
  const end = points[points.length - 1].t;
  const hrs = [];
  for (let i = points.length - 1; i >= 0 && end - points[i].t <= 30000; i -= 1) {
    if (Number.isFinite(points[i].hr)) hrs.push(points[i].hr);
  }
  if (hrs.length < 5) return false;
  return hrs.reduce((s, x) => s + x, 0) / hrs.length >= 0.92 * hrMax;
}

/** El momento de esfuerzo de ahora: 'final', 'climb', 'hr' o null. */
export function effortMoment(points, { hrMax = 0, goalPct = null } = {}) {
  if (goalPct != null && goalPct >= FINAL_FROM && goalPct < 1) return 'final';
  if (atHrLimit(points, hrMax)) return 'hr';
  if (onHardClimb(points)) return 'climb';
  return null;
}

/** Elige frases sin repetir hasta agotar las de cada momento, respetando las pausas entre ellas. */
export class Cheer {
  constructor({ rand = Math.random } = {}) {
    this.rand = rand;
    this.last = -Infinity;
    this.lastBy = {};
    this.bags = {};
    this.finalDone = false;
  }

  next(moment, nowMs) {
    if (!moment || !CHEERS[moment]) return null;
    if (moment === 'final' && this.finalDone) return null;
    if (nowMs - this.last < GLOBAL_GAP_MS) return null;
    if (nowMs - (this.lastBy[moment] ?? -Infinity) < SAME_GAP_MS) return null;
    if (!this.bags[moment]?.length) {
      const bag = [...CHEERS[moment]];
      for (let i = bag.length - 1; i > 0; i -= 1) {
        const j = Math.floor(this.rand() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      this.bags[moment] = bag;
    }
    this.last = nowMs;
    this.lastBy[moment] = nowMs;
    if (moment === 'final') this.finalDone = true;
    return this.bags[moment].pop();
  }
}
