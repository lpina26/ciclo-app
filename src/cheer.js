// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Voz de ánimo: en los momentos de esfuerzo límite del ride, una frase corta que empuja.
// Funciones puras: detectan el momento y eligen la frase; la app decide si habla.

// Frases por momento. "Falta poco" solo cuando de verdad falta poco (final del objetivo).
// Las subidas llevan también las frases de fuerza: en iPhone no hay sensor de pulso, y la subida es
// donde de verdad se sufre.
// Se escriben como las gritaría un compañero de ruta: arranque corto, apoyo y remate.
export const CHEERS = {
  final: [
    '¡Vamos máquina, falta poco! ¡Ya la tienes!',
    '¡Dale, dale, dale! ¡Esto ya es tuyo!',
    '¡Mira todo lo que hiciste! ¡Un último empujón!',
    '¡Ya casi, ya casi! ¡No aflojes ahora!',
    '¡Eso es! ¡Se huele la meta! ¡Vamos con todo!',
    '¡Qué tremendo ride! ¡Ciérralo como tú sabes!',
    '¡Queda nada! ¡Yo sé que puedes! ¡Vamos!',
  ],
  climb: [
    '¡Con todo, escarabajo! ¡Arriba, arriba, arriba!',
    '¡Vamos con todo, demoledor! ¡Esta subida es tuya!',
    '¡Eso! ¡Vamos a romperla!',
    '¡Vamos, vamos, vamos! ¡Que no te gane la subida!',
    '¡Qué fuerza tienes! ¡Sigue así, no pares!',
    '¡Dale, máquina! ¡Una más! ¡Y otra más!',
    '¡Yo sé que duele! ¡Pero tú eres más fuerte!',
    '¡Buena, buena! ¡Así se sube!',
    '¡Aguanta, aguanta! ¡Ya viene lo bueno!',
    '¡Respira! ¡Eso! ¡Y ahora empuja!',
    '¡Eres una bestia! ¡Vamos, que tú puedes!',
    '¡Arriba ese ánimo! ¡No vas solo, vamos juntos!',
  ],
  top: [
    '¡Sí! ¡Coronaste, escarabajo! ¡Qué grande!',
    '¡Eso! ¡Cima conquistada! Ahora respira, te lo ganaste.',
    '¡Bravo, máquina! ¡Qué manera de subir!',
    '¡Lo hiciste! ¡Sabía que podías!',
    '¡Tremendo, demoledor! ¡Esa subida ya es tuya!',
  ],
  hr: [
    '¡Qué corazón tienes! Respira, y sigue a tu ritmo.',
    '¡Vas al límite, campeón! Suelta los hombros, respira hondo.',
    '¡Eso es entrega! Cabeza fría, tú mandas.',
    '¡Vamos bien! Respira conmigo. ¡Eso!',
    '¡Qué garra! Busca tu ritmo, que vas muy bien.',
    '¡Estás dando todo! Tranquilo, respira y sigue.',
  ],
};

const GLOBAL_GAP_MS = 150000;  // entre una frase y otra, al menos 2,5 min
// Cada cuánto puede repetirse el mismo momento: en una subida larga, ánimo cada 2,5 min.
const SAME_GAP_MS = { climb: 150000, hr: 300000, top: 300000, final: Infinity };
const TOP_AFTER_MS = 30000;    // al coronar se felicita aunque la última frase sea reciente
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

/** Índice del punto que queda a `m` metros antes del final (o -1 si no hay tanto recorrido). */
function backBy(points, m) {
  let d = 0;
  for (let i = points.length - 1; i > 0; i -= 1) {
    d += distM(points[i - 1], points[i]);
    if (d >= m) return i - 1;
  }
  return -1;
}

/** Coronó: los 500 m previos fueron subida dura y los últimos ~200 m ya son planos o bajada. */
export function crestedClimb(points) {
  if (points.length < 6 || moving(points) < 3) return false;
  const iA = backBy(points, 200);
  const iB = backBy(points, 700);
  if (iA < 0 || iB < 0) return false;
  const eNow = points[points.length - 1].ele;
  const eA = points[iA].ele;
  const eB = points[iB].ele;
  if (![eNow, eA, eB].every(Number.isFinite)) return false;
  const climbD = 500;
  const gain = eA - eB;
  return gain >= 25 && gain / climbD >= 0.05 && (eNow - eA) / 200 < 0.02;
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

/** El momento de esfuerzo de ahora: 'final', 'hr', 'climb', 'top' o null. */
export function effortMoment(points, { hrMax = 0, goalPct = null } = {}) {
  if (goalPct != null && goalPct >= FINAL_FROM && goalPct < 1) return 'final';
  if (atHrLimit(points, hrMax)) return 'hr';
  if (onHardClimb(points)) return 'climb';
  if (crestedClimb(points)) return 'top';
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
    const gap = moment === 'top' ? TOP_AFTER_MS : GLOBAL_GAP_MS;
    if (nowMs - this.last < gap) return null;
    if (nowMs - (this.lastBy[moment] ?? -Infinity) < SAME_GAP_MS[moment]) return null;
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
