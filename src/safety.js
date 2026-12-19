// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Seguridad: detección de caídas con el acelerómetro y mensaje con la ubicación. Lógica pura.

/**
 * Caída = golpe fuerte (aceleración > umbral) seguido de quietud: sin avanzar y sin movimiento del teléfono.
 * feedMotion(a en m/s², t) y feedSpeed(km/h, t); onFall() se llama una vez por caída.
 */
export class FallDetector {
  constructor({ impact = 32, stillMs = 10000, onFall = () => {} } = {}) {
    this.impact = impact;
    this.stillMs = stillMs;
    this.onFall = onFall;
    this.hitAt = null;
    this.moved = false;
    this.lastKmh = 0;
  }
  feedMotion(a, t) {
    if (a > this.impact) {
      this.hitAt = t;
      this.moved = false;
      return;
    }
    if (this.hitAt == null) return;
    // después del golpe, movimiento claro del teléfono (más de 13 m/s² o menos de 6) = la persona se movió
    if (t - this.hitAt > 2500 && (a > 13 || a < 6)) this.moved = true;
    this.check(t);
  }
  feedSpeed(kmh, t) {
    this.lastKmh = kmh;
    if (this.hitAt != null && kmh > 6 && t - this.hitAt > 2500) this.hitAt = null;
    this.check(t);
  }
  check(t) {
    if (this.hitAt == null) return;
    if (this.moved) {
      this.hitAt = null;
      return;
    }
    if (t - this.hitAt >= this.stillMs && this.lastKmh < 4) {
      this.hitAt = null;
      this.onFall();
    }
  }
  reset() {
    this.hitAt = null;
  }
}

/** Mensaje con la ubicación y un enlace al mapa (OpenStreetMap), para compartir o enviar por SMS. */
export function locationMessage(p, { fall = false, name = '' } = {}) {
  const lat = p.lat.toFixed(5);
  const lon = p.lon.toFixed(5);
  const hora = new Date(p.t || Date.now()).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  const head = fall
    ? `${name ? `${name}: ` : ''}Rodada detectó una posible caída y no hubo respuesta. Última ubicación (${hora}):`
    : `${name ? `${name}: ` : ''}Voy rodando. Mi ubicación a las ${hora}:`;
  return `${head} https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
}

/** Enlace sms: con el mensaje listo (el rider o el teléfono lo envían). */
export function smsLink(phone, body) {
  const clean = String(phone || '').replace(/[^\d+]/g, '');
  return `sms:${clean}?&body=${encodeURIComponent(body)}`;
}
