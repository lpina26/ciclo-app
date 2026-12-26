// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Lectura del GPS del dispositivo y acumulación de puntos. Solo navegador.

export const REARM_MS = 12000;     // sin GPS este tiempo: se vuelve a pedir
export const REARM_MAX_MS = 45000; // y se insiste, a lo más con esta separación
const DRAFT_EVERY = 5; // frecuente: si se acaba la batería se pierde lo mínimo // cada cuántos puntos se avisa para guardar un borrador

const GPS_ERRORS = {
  1: 'Permiso de ubicación denegado. Actívalo en los ajustes del navegador para grabar.',
  2: 'El GPS no entregó posición. Busca un lugar con cielo despejado.',
  3: 'El GPS tardó en responder. Seguimos intentando.',
};

export class Recorder {
  constructor({ onPoint, onError, onDraft, onFault, clock } = {}) {
    this.onPoint = onPoint ?? (() => {});
    this.onError = onError ?? (() => {});
    this.onDraft = onDraft ?? (() => {});
    this.onFault = onFault ?? (() => {}); // falló un aviso de pantalla: la grabación sigue igual
    this.clock = clock ?? (() => performance.now()); // reloj que nunca retrocede
    this.points = [];
    this.newAt = 0;    // clock() de la última posición distinta (repetir siempre la misma también es estar mudo)
    this.fixAt = 0;    // clock() de la última lectura útil (o del inicio del tramo)
    this.armedAt = 0;  // clock() de la última vez que se pidió el GPS
    this.rearms = 0;   // pedidos seguidos sin respuesta
    this.gen = 0;
    this.skew = 0;     // corrección si el reloj del teléfono retrocede durante el ride
    this.old = null;   // lecturas con hora anterior a la última grabada
    this.watchId = null;
    this.state = 'idle'; // idle | recording | paused
  }

  start() {
    if (!('geolocation' in navigator)) {
      this.onError('Este navegador no tiene GPS disponible.');
      return false;
    }
    if (this.state === 'recording') return true;
    if (this.state === 'idle') { this.points = []; this.skew = 0; }
    // tras una pausa, el primer punto abre un tramo nuevo: lo recorrido en pausa no cuenta
    this.newSegment = this.points.length > 0;
    this.state = 'recording';
    this.fixAt = this.clock();
    this.newAt = this.fixAt;
    this.rearms = 0;
    this.old = null;
    this.cached = null;
    this.#watch();
    return true;
  }

  #watch() {
    this.#stopWatch();
    this.armedAt = this.clock();
    this.gen += 1;
    const gen = this.gen; // lo que entregue un pedido anterior ya no cuenta
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => { if (gen === this.gen) this.#handle(pos); },
      (err) => { if (gen === this.gen) this.onError(GPS_ERRORS[err.code] ?? 'No se pudo leer el GPS.', err.code); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
  }

  /** Cuánto lleva el GPS sin una lectura útil (ms). */
  silentMs() {
    return this.state === 'recording' ? this.clock() - this.fixAt : 0;
  }

  /**
   * Vigilante. iPhone a veces deja de enviar el GPS sin avisar (llamada, cámara, pantalla apagada, otra app)
   * y ese pedido no revive solo: los km quedaban pegados. Tras REARM_MS en silencio se pide de nuevo,
   * y se insiste, algo más espaciado, hasta que responda. Devuelve true si volvió a pedirlo.
   */
  watchdog({ steady = false } = {}) {
    if (this.state !== 'recording') return false;
    // en pausa automática no se espacia: si vuelves a pedalear, hay que notarlo enseguida
    // (cada tercer intento espera más, por si el GPS necesita más de 12 s para responder)
    const wait = steady ? (this.rearms % 3 === 2 ? 25000 : REARM_MS) : Math.min(REARM_MS * 2 ** Math.min(this.rearms, 3), REARM_MAX_MS);
    if (this.clock() - Math.max(this.newAt, this.armedAt) < wait) return false;
    this.rearms += 1;
    this.#watch();
    return true;
  }

  /** Vuelve a pedir el GPS ahora (al regresar a la app). */
  rearm() {
    if (this.state === 'recording') this.#watch();
  }

  // Hora del punto, siempre creciente. Una sola lectura con hora futura dejaba los km pegados,
  // porque todo lo que venía después parecía "pasado". Devuelve null si la lectura no sirve.
  #timeOf(pos, mono) {
    const now = Date.now();
    let raw = Number.isFinite(pos.timestamp) ? pos.timestamp : now;
    if (raw > now + 1000) raw = now;
    const last = this.points[this.points.length - 1];
    if (!last || raw + this.skew > last.t) {
      this.old = null;
      return raw + this.skew;
    }
    // lectura repetida o guardada de antes: se ignora. Pero si la hora avanza y sigue "atrasada" por varios
    // segundos, el que retrocedió fue el reloj del teléfono: se corrige y se sigue grabando.
    if (!this.old || raw <= this.old.raw) { this.old = { raw, since: mono }; return null; }
    this.old.raw = raw;
    if (mono - this.old.since < 4000) return null;
    this.skew = last.t + Math.max(1000, mono - this.fixAt) - raw;
    this.old = null;
    return raw + this.skew;
  }

  // Al empezar o reanudar, el iPhone puede entregar primero una ubicación guardada de hace rato (de otro
  // lugar), y el salto hasta la actual se sumaba como km. Se ignora hasta que llegue una actual; si la hora
  // de las lecturas avanza, el GPS está vivo aunque el reloj difiera, y se acepta.
  #isCached(pos) {
    if (this.points.length && !this.newSegment) return false;
    const age = Date.now() - pos.timestamp;
    // de más de un día no hace daño: el salto queda como detención, no como km
    if (!(age > 10000 && age < 86400000)) return false;
    if (this.cached == null) this.cached = pos.timestamp;
    return pos.timestamp - this.cached < 3000;
  }

  pause() {
    if (this.state !== 'recording') return;
    this.state = 'paused';
    this.#stopWatch();
  }

  stop() {
    this.#stopWatch();
    this.state = 'idle';
    return this.points;
  }

  // Carga un borrador guardado. Queda en pausa: el usuario decide cuándo seguir.
  restore(points) {
    this.points = points.slice();
    this.state = 'paused';
  }

  #stopWatch() {
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  #handle(pos) {
    if (this.state !== 'recording') return; // un punto rezagado tras pausar no cuenta
    const c = pos.coords;
    // una lectura sin coordenadas reales arruinaría todos los cálculos del ride
    if (!Number.isFinite(c?.latitude) || !Number.isFinite(c?.longitude)) return;
    const mono = this.clock();
    if (this.#isCached(pos)) return;
    const t = this.#timeOf(pos, mono);
    if (t == null) return;
    this.fixAt = mono;
    const before = this.points[this.points.length - 1];
    if (!before || before.lat !== c.latitude || before.lon !== c.longitude) {
      this.newAt = mono;
      this.rearms = 0;
    }
    const point = {
      lat: c.latitude,
      lon: c.longitude,
      ele: c.altitude ?? null,
      acc: c.accuracy ?? null,
      t,
    };
    if (this.newSegment) {
      point.seg = true;
      this.newSegment = false;
    }
    this.points.push(point);
    // si algo de la pantalla falla, el ride se sigue grabando y guardando
    this.#safe(() => this.onPoint(point, this.points));
    if (this.points.length % DRAFT_EVERY === 0) this.#safe(() => this.onDraft(this.points));
  }

  #safe(fn) {
    try { fn(); } catch (err) { try { this.onFault(err); } catch { /* nada corta la grabación */ } }
  }
}
