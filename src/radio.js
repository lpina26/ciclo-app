// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Radio de equipo: qué dice el director por la radio y cuándo. Voces grabadas (audio/radio/<id>.wav).
// Lógica pura: mira lo que pasa en el ride y elige la frase; radioplayer.js la hace sonar.
// Regla de oro: lo que se dice es verdad en ese momento. Si se pasó el momento, se calla.
import { onHardClimb, crestedClimb } from './cheer.js';
import { haversine } from './metrics.js';
import { isMoving } from './motion.js';

export const RADIO = {
  salida: [{ id: 'salida-0', text: 'Radio lista. Voy contigo todo el camino.' }],
  subida: [
    { id: 'subida-0', text: 'Aquí empieza lo bueno. Tranquilo, busca tu ritmo.' }, // solo para abrir una subida
    { id: 'subida-1', text: 'Eso es, escarabajo. Pedalada redonda, sin apuro.' },
    { id: 'subida-2', text: 'Vas muy bien. Hombros sueltos, respira.' },
    { id: 'subida-3', text: 'Con todo, demoledor. Esta subida es tuya.' },
  ],
  cima: [
    { id: 'cima-0', text: '¡Eso es! Arriba. Qué manera de subir.' },
    { id: 'cima-1', text: 'Coronaste, escarabajo. Ahora respira y recupera.' },
  ],
  ritmo: [
    { id: 'ritmo-0', text: 'Mira cómo vas. Este es tu mejor tramo de hoy.' },
    { id: 'ritmo-1', text: 'Qué ritmo llevas, máquina. Mantenlo.' },
  ],
  mitad: [{ id: 'mitad-0', text: 'Mitad de camino. Lo estás haciendo muy bien.' }],
  faltan: [
    { id: 'faltan-0', text: 'Quedan cinco kilómetros. Guarda algo para el final.' },
    { id: 'faltan-1', text: 'Quedan dos kilómetros. Vamos, máquina, falta poco.' },
    { id: 'faltan-2', text: 'Último kilómetro. Ahora sí: vamos a romperla.' },
  ],
  meta: [{ id: 'meta-0', text: '¡Lo lograste! Objetivo cumplido. Qué gran trabajo.' }],
};
export const RADIO_IDS = Object.values(RADIO).flat().map((c) => c.id);

const GAP_MS = 150000;               // entre una frase y otra, al menos 2,5 min
const GAPS = { cima: 30000, 'faltan-2': 0, 'meta-0': 0 };
const WAIT_MS = 8000;                // si un aviso hablado la demora más que esto, no se dice
// El reporte de los 5 km (unos 20 s) sale justo al cerrar el tramo o cumplir la meta: esas dos frases lo comentan,
// así que lo esperan. Siguen siendo verdad.
const WAITS = { ritmo: 40000, 'meta-0': 60000 };
const MAX_AGE = { cima: 30000, ritmo: 40000, 'meta-0': 60000 };
const ORDER = ['meta-0', 'faltan-2', 'cima', 'faltan-1', 'faltan-0', 'mitad-0', 'ritmo'];
const ONCE = new Set(['meta-0', 'mitad-0', 'faltan-0', 'faltan-1', 'faltan-2']);

const LEFT_KM = { 'faltan-0': 5, 'faltan-1': 2, 'faltan-2': 1 };
const LATE_KM = 0.15;                // pasado esto, "quedan cinco" ya no es verdad
const LEAD_KM = 0.12;                // si la marca cae en un reporte de 5 km, se dice justo antes de él
const OPEN_MS = 30000;               // "aquí empieza lo bueno": solo recién empezada la subida
const NEW_CLIMB_M = 500;             // tras este trecho sin subida dura, la próxima es otra
const JUMP_M = 300;                  // avance de un salto (hueco del GPS): no se sabe qué hubo entre medio

/** ¿Se sigue subiendo ahora? onHardClimb mira 300 m y tarda en notar que la subida terminó. */
function stillUp(points) {
  let d = 0;
  let i = points.length - 1;
  while (i > 0 && d < 80) { d += haversine(points[i - 1], points[i]); i -= 1; }
  return d > 0 && (points[points.length - 1].ele - points[i].ele) / d >= 0.03;
}

/** Marcas de la meta: { id, value, from, to }. Se dicen solo con `value` entre `from` y `to`. */
function goalMarks(goal, m, pct) {
  if (pct == null || !(goal?.value > 0)) return [];
  const km = m.distanceM / 1000;
  const total = goal.type === 'distance' ? goal.value : goal.type === 'speed' ? goal.distanceKm : 0;
  const at = (id, mark) => {
    const onSplit = Math.abs(mark / 5 - Math.round(mark / 5)) < 0.002;
    return { id, value: km, from: mark - (onSplit ? LEAD_KM : 0), to: mark + LATE_KM };
  };
  const out = [total > 0 ? at('mitad-0', total / 2) : { id: 'mitad-0', value: pct, from: 0.5, to: 0.52 }];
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
  constructor({ rand = Math.random } = {}) {
    this.rand = rand;
    this.last = -Infinity;     // hora de la última frase
    this.prev = -Infinity;
    this.used = {};            // frases ya dichas de cada momento
    this.lastId = {};
    this.done = new Set();     // las de una sola vez que ya pasaron
    this.ev = {};              // momentos detectados que esperan turno: { at, busyAt }
    this.goalKey = null;
    this.nSplits = 0;
    this.dist = 0;
    this.climb = null;         // { at, dist, opened }
    this.topAt = -Infinity;    // metros recorridos en la última cima
    this.seenT = null;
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
  }

  // no se sabe si ya venía subiendo o si recién coronó: ni "aquí empieza" ni "coronaste"
  #lost(dist) {
    this.dist = dist;
    this.climb = { at: -Infinity, dist, opened: true };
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
  next({ points, m, goal, pct = null, splits = [], now, busy = false, can = () => true }) {
    const p = points[points.length - 1];
    if (!p || p.t === this.seenT || !isMoving(p, points)) return null; // detenido o sin punto nuevo: silencio
    this.seenT = p.t;
    this.#track({ points, m, goal, pct, splits, now });
    this.#expire(now, busy);
    if (busy) return null;

    for (const k of ORDER) {
      if (!this.ev[k] || now - this.last < (GAPS[k] ?? GAP_MS)) continue;
      if (k === 'cima' && !crestedClimb(points)) continue;
      const id = ONCE.has(k) ? (can(k) ? k : null) : this.#pick(k, can);
      if (!id) continue;
      this.#drop(k);
      return this.#say(id, now);
    }
    if (this.hard && now - this.last >= GAP_MS) {
      const c = this.climb;
      const opening = !c.opened && now - c.at <= OPEN_MS && !this.used.subida?.has('subida-0') && can('subida-0');
      const id = opening ? 'subida-0' : this.#pick('subida', (x) => x !== 'subida-0' && can(x));
      if (id) {
        c.opened = true;
        (this.used.subida ??= new Set()).add(id);
        this.lastId.subida = id;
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
      if (!this.climb || this.dist - this.climb.dist > NEW_CLIMB_M) this.climb = { at: now, dist: this.dist, opened: false };
      else this.climb.dist = this.dist;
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

  // al azar entre las que faltan por decir; agotadas todas, se empieza de nuevo sin repetir la última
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
    const id = left[Math.min(left.length - 1, Math.floor(this.rand() * left.length))];
    used.add(id);
    this.lastId[moment] = id;
    return id;
  }
}
