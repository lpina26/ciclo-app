// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// ¿Estás avanzando? Lo usa la pausa automática.
// Se mide la distancia en una ventana de unos 8 s y no entre dos puntos seguidos: con ±25 m de precisión
// el GPS salta cada segundo, y comparar punto a punto hacía que pedalear a 25 km/h pareciera estar detenido.
import { haversine } from './metrics.js';

export const RESUME_KMH = 4;
export const MOVE_WINDOW_MS = 8000;

export function isMoving(point, all, { windowMs = MOVE_WINDOW_MS, minKmh = RESUME_KMH } = {}) {
  if (!point || point.seg) return false; // primer punto tras una pausa: aún no hay con qué comparar
  // el punto más antiguo dentro de la ventana, sin cruzar un corte de tramo
  let ref = null;
  for (let i = all.length - 2; i >= 0; i--) {
    const p = all[i];
    // tras un hueco del GPS no hay puntos en la ventana: se compara con el último que llegó
    if (point.t - p.t > windowMs) { if (!ref) ref = p; break; }
    ref = p;
    if (p.seg) break;
  }
  if (!ref || !(point.t > ref.t)) return false;
  const dt = (point.t - ref.t) / 1000;
  if (dt < 3) return false; // poca historia: todavía no se puede decidir
  const d = haversine(ref, point);
  const kmh = (d / dt) * 3.6;
  // el avance tiene que superar el ruido típico de la precisión del GPS
  return kmh >= minKmh && d >= Math.max(5, Math.min(point.acc ?? 0, 30) * 0.5);
}

export const AUTO_PAUSE_MS = 8000;

/**
 * ¿Pausar ahora? Solo con evidencia: tienen que haber llegado puntos del GPS durante `pauseMs`
 * sin avance. Si el GPS deja de enviar (Safari lo hace a menudo mientras pedaleas), no se pausa:
 * el silencio no prueba que estés detenido.
 */
export function shouldAutoPause({ lastMoveAt, lastPointAt, pauseMs = AUTO_PAUSE_MS }) {
  if (!lastMoveAt || !lastPointAt) return false;
  return lastPointAt - lastMoveAt >= pauseMs;
}
