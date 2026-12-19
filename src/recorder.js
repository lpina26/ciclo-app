// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Lectura del GPS del dispositivo y acumulación de puntos. Solo navegador.

const DRAFT_EVERY = 5; // frecuente: si se acaba la batería se pierde lo mínimo // cada cuántos puntos se avisa para guardar un borrador

const GPS_ERRORS = {
  1: 'Permiso de ubicación denegado. Actívalo en los ajustes del navegador para grabar.',
  2: 'El GPS no entregó posición. Busca un lugar con cielo despejado.',
  3: 'El GPS tardó en responder. Seguimos intentando.',
};

export class Recorder {
  constructor({ onPoint, onError, onDraft } = {}) {
    this.onPoint = onPoint ?? (() => {});
    this.onError = onError ?? (() => {});
    this.onDraft = onDraft ?? (() => {});
    this.points = [];
    this.watchId = null;
    this.state = 'idle'; // idle | recording | paused
  }

  start() {
    if (!('geolocation' in navigator)) {
      this.onError('Este navegador no tiene GPS disponible.');
      return false;
    }
    if (this.state === 'recording') return true;
    if (this.state === 'idle') this.points = [];
    // tras una pausa, el primer punto abre un tramo nuevo: lo recorrido en pausa no cuenta
    this.newSegment = this.points.length > 0;
    this.state = 'recording';
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => this.#handle(pos),
      (err) => this.onError(GPS_ERRORS[err.code] ?? 'No se pudo leer el GPS.'),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
    return true;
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
    const point = {
      lat: c.latitude,
      lon: c.longitude,
      ele: c.altitude ?? null,
      acc: c.accuracy ?? null,
      t: pos.timestamp,
    };
    if (this.newSegment) {
      point.seg = true;
      this.newSegment = false;
    }
    this.points.push(point);
    this.onPoint(point, this.points);
    if (this.points.length % DRAFT_EVERY === 0) this.onDraft(this.points);
  }
}
