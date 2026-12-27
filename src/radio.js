// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Radio de equipo: qué se dice por la radio y cuándo. Frases grabadas en dos voces (audio/radio/<voz>/<id>.m4a).
// Lógica pura: mira lo que pasa en el ride y elige la frase; radioplayer.js la hace sonar.
// Regla de oro: lo que se dice es verdad en ese momento. Si se pasó el momento, se calla.
import { onHardClimb, crestedClimb, atHrLimit } from './cheer.js';
import { haversine } from './metrics.js';
import { isMoving } from './motion.js';

// Las real-N son la voz del propio rider, sin sintetizar: en cada ride salen primero dentro de su momento.
const REAL_4 = { id: 'real-4', text: '¡El cerebro manda, el cuerpo obedece!' }; // sirve en dos momentos
export const RADIO = {
  salida: [
    { id: 'salida-0', text: '¡Vamos, escarabajo! ¡Hoy la rompemos!' },
  ],
  subida: [
    { id: 'subida-0', text: '¡Aquí empieza lo bueno! ¡Esta subida es tuya!' }, // solo para abrir una subida
    { id: 'subida-1', text: '¡Vamos, vamos, vamos! ¡No pares! ¡No pares!' },
    { id: 'subida-2', text: '¡Arriba, arriba, que tú puedes!' },
    { id: 'subida-3', text: '¡Eres una bestia! ¡Qué fuerza tienes!' },
    { id: 'subida-4', text: '¡Con todo, escarabajo! ¡Qué bien subes!' },
    { id: 'subida-5', text: '¡Vamos con todo, demoledor!' },
    { id: 'subida-6', text: '¡Dale, dale, dale! ¡Vamos a romperla!' },
    { id: 'subida-7', text: '¡Cada pedalada te acerca a la cima!' },
    { id: 'subida-8', text: '¡Aquí se hacen los campeones! ¡Vamos!' },
    { id: 'subida-9', text: '¡Eso es! ¡Así se sube, máquina!' },
    { id: 'subida-10', text: '¡Qué piernas tienes! ¡Sigue, sigue, sigue!' },
    { id: 'subida-11', text: '¡Vamos, carajo! ¡Tú puedes!' },
    { id: 'subida-12', text: '¡Ánimo, escarabajo! ¡Vas increíble!' },
    { id: 'real-3', text: '¡Un poco más y llegas a la cumbre!' }, // solo con la subida ya avanzada
    REAL_4,
    { id: 'real-5', text: '¡Vamos con todo, escarabajo! ¡Vamos, vamos, vamos!' },
  ],
  cima: [
    { id: 'cima-0', text: '¡Eso es! ¡Llegaste arriba! ¡Qué manera de subir!' },
    { id: 'cima-1', text: '¡Coronaste, escarabajo! ¡Qué grande eres!' },
    { id: 'cima-2', text: '¡Cima conquistada! ¡Eres un crack!' },
    { id: 'cima-3', text: '¡Lo hiciste! ¡Esa subida ya es tuya!' },
    { id: 'cima-4', text: '¡Tremenda subida, demoledor!' },
  ],
  ritmo: [
    { id: 'ritmo-0', text: '¡Mira cómo vuelas! ¡Es tu mejor tramo de hoy!' },
    { id: 'ritmo-1', text: '¡Qué ritmo llevas, máquina! ¡Vamos!' },
  ],
  mitad: [
    { id: 'mitad-0', text: '¡Ya hiciste la mitad! ¡Vas increíble!' },
  ],
  faltan: [
    { id: 'faltan-0', text: '¡Quedan cinco kilómetros! ¡Ya casi es tuyo!' },
    { id: 'faltan-1', text: '¡Dos kilómetros! ¡Vamos, máquina! ¡Falta poco y la rompes!' },
  ],
  ultimo: [
    { id: 'real-1', text: '¡Vamos, escarabajo, no pares! ¡Queda el último kilómetro y la rompes!' },
    { id: 'faltan-2', text: '¡Ánimo, escarabajo! ¡El último kilómetro!' },
  ],
  final: [
    { id: 'real-2', text: '¡Vamos con todo! ¡Déjalo todo en la pista!' },
    { id: 'final-0', text: '¡Vamos, carajo! ¡Queda poco!' },
    { id: 'final-1', text: '¡Vamos, máquina, falta poco!' },
    { id: 'final-2', text: '¡Se huele la meta! ¡Vamos con todo!' },
    { id: 'final-3', text: '¡Ya casi llegas! ¡No pares ahora!' },
    { id: 'final-4', text: '¡Vamos a cerrarlo con todo, máquina!' },
  ],
  pulso: [
    REAL_4,
    { id: 'pulso-0', text: '¡Qué corazón tienes, campeón! ¡Vamos!' },
    { id: 'pulso-1', text: '¡Lo estás dando todo, campeón! ¡Qué garra!' },
  ],
  meta: [
    { id: 'meta-0', text: '¡Lo lograste! ¡Objetivo cumplido! ¡La rompiste!' },
  ],
};
export const RADIO_IDS = [...new Set(Object.values(RADIO).flat().map((c) => c.id))];
export const RADIO_VOICES = { el: 'Hombre', ella: 'Mujer' };
// Frases que en esa voz no se entienden bien: no se dicen, y en su momento suena otra.
const RADIO_FUERA = { ella: ['subida-6', 'subida-7', 'subida-10', 'cima-1', 'cima-4', 'ritmo-1', 'final-2', 'final-3', 'pulso-0', 'real-3', 'real-4'] };
/** Las frases que existen en esa voz. */
export const radioIds = (voice) => RADIO_IDS.filter((id) => !RADIO_FUERA[voice]?.includes(id));

const GAP_MS = 150000;               // entre una frase y otra, al menos 2,5 min
const GAPS = { cima: 30000, ultimo: 0, 'meta-0': 0 };
const PULSE_GAP_MS = 300000;         // pulso al límite: a lo más cada 5 min
const WAIT_MS = 8000;                // si un aviso hablado la demora más que esto, no se dice
// El reporte de los 5 km (unos 20 s) sale justo al cerrar el tramo, y a menudo ahí caen la mitad y la meta: estas
// frases hablan de algo ya hecho, así que lo esperan y siguen siendo verdad.
const WAITS = { ritmo: 40000, 'mitad-0': 40000, 'meta-0': 60000 };
const MAX_AGE = { cima: 30000, ritmo: 40000, 'meta-0': 60000 };
const ORDER = ['meta-0', 'ultimo', 'cima', 'faltan-1', 'faltan-0', 'mitad-0', 'ritmo'];
const ONCE = new Set(['meta-0', 'mitad-0', 'faltan-0', 'faltan-1', 'ultimo']);

const LEFT_KM = { 'faltan-0': 5, 'faltan-1': 2, ultimo: 1 };
const LATE_KM = 0.15;                // pasado esto, "quedan cinco" ya no es verdad
const HALF_LATE_KM = 0.4;            // "ya hiciste la mitad" sigue siendo verdad un poco después; antes, no
const LEAD_KM = 0.12;                // si "quedan cinco" cae en un reporte de 5 km, se dice justo antes de él
const OPEN_MS = 30000;               // "aquí empieza lo bueno": solo recién empezada la subida
const DEEP_M = 500;                  // "un poco más y llegas": con la subida ya avanzada, no al empezar
const DEEP_MS = 90000;
const FINAL_MAX = 2;                 // recta final: a lo más dos por ride
const NEW_CLIMB_M = 500;             // tras este trecho sin subida dura, la próxima es otra
const JUMP_M = 300;                  // avance de un salto (hueco del GPS): no se sabe qué hubo entre medio

/** ¿Se sigue subiendo ahora? onHardClimb mira 300 m y tarda en notar que la subida terminó. */
function stillUp(points) {
  let d = 0;
  let i = points.length - 1;
  while (i > 0 && d < 80) { d += haversine(points[i - 1], points[i]); i -= 1; }
  return d > 0 && (points[points.length - 1].ele - points[i].ele) / d >= 0.03;
}

const totalKm = (goal) => (goal?.type === 'distance' ? goal.value : goal?.type === 'speed' ? goal.distanceKm : 0) || 0;

/**
 * Recta final: desde el 90 % de la meta y antes del último km. En una meta larga el 10 % que falta puede ser
 * media hora, y "ya casi llegas" sería mentira: además tiene que quedar poco de verdad.
 */
export function nearGoal(goal, m, pct) {
  if (!(goal?.value > 0) || !(pct >= 0.9 && pct < 1)) return false;
  const total = totalKm(goal);
  if (total) {
    const left = total - m.distanceM / 1000;
    return left <= 5 && !(goal.type === 'distance' && total >= LEFT_KM.ultimo * 3 && left <= LEFT_KM.ultimo + LEAD_KM);
  }
  const left = goal.value * (1 - pct);
  return goal.type === 'time' ? left <= 15 : goal.type === 'kcal' && left <= 150;
}

/** Marcas de la meta: { id, value, from, to }. Se dicen solo con `value` entre `from` y `to`. */
function goalMarks(goal, m, pct) {
  if (pct == null || !(goal?.value > 0)) return [];
  const km = m.distanceM / 1000;
  const total = totalKm(goal);
  const at = (id, mark) => {
    const onSplit = Math.abs(mark / 5 - Math.round(mark / 5)) < 0.002;
    return { id, value: km, from: mark - (onSplit ? LEAD_KM : 0), to: mark + LATE_KM };
  };
  const out = [total > 0 ? { id: 'mitad-0', value: km, from: total / 2, to: total / 2 + HALF_LATE_KM } : { id: 'mitad-0', value: pct, from: 0.5, to: 0.52 }];
  if (goal.type === 'distance') {
    // en una meta corta, "quedan cinco" sonaría apenas saliendo
    for (const [id, left] of Object.entries(LEFT_KM)) if (total >= left * 3) out.push(at(id, total - left));
  }
  return out;
}

/** El último tramo de 5 km es el más rápido de al menos tres. */
export function bestSplit(splits) {
  const last = splits[splits.length - 1];
  return splits.length >= 3 && last.avgKmh > 0 && splits.slice(0, -1).every((s) => s.avgKmh < last.avgKmh);
}

export class Radio {
  // lastKm: la frase de último km del ride anterior, para alternarlas
  constructor({ rand = Math.random, lastKm = null } = {}) {
    this.rand = rand;
    this.lastKm = lastKm;
    this.last = -Infinity;     // hora de la última frase
    this.prev = -Infinity;
    this.used = {};            // frases ya dichas de cada momento
    this.lastId = {};
    this.done = new Set();     // las de una sola vez que ya pasaron
    this.ev = {};              // momentos detectados que esperan turno: { at, busyAt }
    this.goalKey = null;
    this.nSplits = 0;
    this.dist = 0;
    this.climb = null;         // { at, from, dist, opened }
    this.topAt = -Infinity;    // metros recorridos en la última cima
    this.seenT = null;
    this.finals = 0;
    this.pulseAt = -Infinity;
  }

  /** Al salir (o al encender la radio): saluda y desde ahí corre la pausa entre frases. */
  start(now) {
    this.prev = this.last;
    this.last = now;
    return 'salida-0';
  }

  /** Ride retomado: lo que ya pasó no se vuelve a decir. */
  resume({ points = [], m, goal, pct = null, splits = [], now }) {
    this.last = now;
    this.prev = now;
    this.nSplits = splits.length;
    this.seenT = points[points.length - 1]?.t ?? null;
    this.#pass(goal, m, pct);
    this.#lost(m.distanceM);
    if (nearGoal(goal, m, pct)) this.finals = FINAL_MAX; // no se sabe cuántas se dijeron ya
    this.pulseAt = now;
  }

  // no se sabe si ya venía subiendo o si recién coronó: ni "aquí empieza" ni "coronaste"
  #lost(dist) {
    this.dist = dist;
    this.climb = { at: -Infinity, from: null, dist, opened: true };
    this.topAt = dist;
    delete this.ev.cima;
  }

  // meta nueva o ride retomado: las marcas que ya quedaron atrás se dan por dichas
  #pass(goal, m, pct) {
    this.goalKey = JSON.stringify(goal ?? null);
    for (const id of ONCE) delete this.ev[id];
    for (const k of goalMarks(goal, m, pct)) if (k.value >= k.from) this.done.add(k.id);
    if (pct >= 1) this.done.add('meta-0');
  }

  /**
   * La frase para este momento (id) o null. Se llama con cada punto nuevo.
   * busy: hay un aviso hablado u otra frase sonando, o la radio no puede sonar; can(id): el audio está listo.
   */
  next({ points, m, goal, pct = null, splits = [], hrMax = 0, now, busy = false, can = () => true }) {
    const p = points[points.length - 1];
    if (!p || p.t === this.seenT || !isMoving(p, points)) return null; // detenido o sin punto nuevo: silencio
    this.seenT = p.t;
    this.#track({ points, m, goal, pct, splits, now });
    this.#expire(now, busy);
    if (busy) return null;

    for (const k of ORDER) {
      if (!this.ev[k] || now - this.last < (GAPS[k] ?? GAP_MS)) continue;
      if (k === 'cima' && !crestedClimb(points)) continue;
      const id = k === 'ultimo' ? this.#lastKmLine(can) : ONCE.has(k) ? (can(k) ? k : null) : this.#pick(k, can);
      if (!id) continue;
      this.#drop(k);
      return this.#say(id, now);
    }
    if (now - this.last < GAP_MS) return null;
    if (this.finals < FINAL_MAX && nearGoal(goal, m, pct)) {
      const id = this.#pick('final', can);
      if (id) { this.finals += 1; return this.#say(id, now); }
    }
    if (now - this.pulseAt >= PULSE_GAP_MS && atHrLimit(points, hrMax)) {
      const id = this.#pick('pulso', can);
      if (id) { this.pulseAt = now; return this.#say(id, now); }
    }
    if (this.hard) {
      const c = this.climb;
      const opening = !c.opened && now - c.at <= OPEN_MS && !this.used.subida?.has('subida-0') && can('subida-0');
      const deep = c.opened && this.dist - c.from >= DEEP_M && now - c.at >= DEEP_MS;
      const id = opening ? 'subida-0' : this.#pick('subida', (x) => x !== 'subida-0' && (deep || x !== 'real-3') && can(x));
      if (id) {
        c.opened = true;
        this.#mark(id);
        return this.#say(id, now);
      }
    }
    return null;
  }

  /** La frase elegida no llegó a sonar: no cuenta para la pausa entre frases. */
  undo() { this.last = this.prev; }

  #say(id, now) {
    this.prev = this.last;
    this.last = now;
    return id;
  }

  #track({ points, m, goal, pct, splits, now }) {
    if (JSON.stringify(goal ?? null) !== this.goalKey) this.#pass(goal, m, pct);
    if (m.distanceM - this.dist > JUMP_M) this.#lost(m.distanceM);
    this.dist = m.distanceM;

    for (const k of goalMarks(goal, m, pct)) {
      if (this.done.has(k.id)) continue;
      if (k.value > k.to) this.#drop(k.id);
      else if (k.value >= k.from) this.ev[k.id] ??= { at: now };
    }
    if (pct >= 1 && !this.done.has('meta-0')) {
      // en una meta de velocidad, llegar a la distancia no basta: hay que haber cumplido el promedio
      if (goal.type === 'speed' && !(m.avgKmh >= goal.value)) this.#drop('meta-0');
      else this.ev['meta-0'] ??= { at: now };
    }

    if (splits.length !== this.nSplits) {
      delete this.ev.ritmo;
      if (splits.length === this.nSplits + 1 && bestSplit(splits)) this.ev.ritmo = { at: now };
      this.nSplits = splits.length;
    }

    this.hard = onHardClimb(points) && stillUp(points);
    if (this.hard) {
      if (!this.climb || this.dist - this.climb.dist > NEW_CLIMB_M) this.climb = { at: now, from: this.dist, dist: this.dist, opened: false };
      else this.climb.dist = this.dist;
      this.climb.from ??= this.dist;
    } else if (this.dist - this.topAt > NEW_CLIMB_M && crestedClimb(points)) this.ev.cima ??= { at: now };
  }

  #expire(now, busy) {
    for (const [k, e] of Object.entries(this.ev)) {
      if (busy) e.busyAt ??= now;
      const waited = e.busyAt == null ? 0 : now - e.busyAt;
      if (waited > (WAITS[k] ?? WAIT_MS) || now - e.at > (MAX_AGE[k] ?? Infinity)) this.#drop(k);
      else if (!busy) e.busyAt = null;
    }
  }

  // el momento pasó, dicho o no
  #drop(k) {
    delete this.ev[k];
    if (ONCE.has(k)) this.done.add(k);
    if (k === 'cima') { this.topAt = this.dist; this.climb = null; }
  }

  // una por ride: se turnan de un ride al siguiente; si falta el audio de una, va la otra
  #lastKmLine(can) {
    const ids = RADIO.ultimo.map((c) => c.id).filter(can);
    return ids.find((id) => id !== this.lastKm) ?? ids[0] ?? null;
  }

  // dicha: no vuelve en ninguno de sus momentos hasta agotar las demás
  #mark(id) {
    for (const [moment, list] of Object.entries(RADIO)) {
      if (!list.some((c) => c.id === id)) continue;
      (this.used[moment] ??= new Set()).add(id);
      this.lastId[moment] = id;
    }
  }

  // primero las reales; después, al azar entre las que faltan por decir. Agotadas todas, se empieza de nuevo
  // sin repetir la última
  #pick(moment, can) {
    const ids = RADIO[moment].map((c) => c.id).filter(can);
    if (!ids.length) return null;
    const used = (this.used[moment] ??= new Set());
    let left = ids.filter((id) => !used.has(id));
    if (!left.length) {
      used.clear();
      left = ids.filter((id) => id !== this.lastId[moment]);
      if (!left.length) left = ids;
    }
    const real = left.filter((id) => id.startsWith('real-'));
    if (real.length) left = real;
    const id = left[Math.min(left.length - 1, Math.floor(this.rand() * left.length))];
    this.#mark(id);
    return id;
  }
}
