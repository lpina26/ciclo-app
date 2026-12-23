// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// ¿Estás avanzando? Lo usa la pausa automática.
// Se mide la distancia en una ventana de unos 8 s y no entre dos puntos seguidos: con ±25 m de precisión
// el GPS salta cada segundo, y comparar punto a punto hacía que avanzar rápido pareciera estar detenido.
// Si en esos 8 s el avance no supera el ruido del GPS (subida lenta, paso tranquilo, señal mala bajo
// árboles), se mira una ventana más larga, de 30 s: avanzar despacio pero sin parar también es avanzar.
import { haversine } from './metrics.js';

export const RESUME_KMH = 4;
export const MOVE_WINDOW_MS = 8000;
export const SLOW_WINDOW_MS = 30000;
// la ventana larga es solo para ir despacio: a más velocidad, una detención se nota en la ventana corta
export const SLOW_MAX_KMH = 12;

// el punto más antiguo dentro de la ventana, sin cruzar un corte de tramo
function refFor(point, all, windowMs) {
  let ref = null;
  for (let i = all.length - 2; i >= 0; i--) {
    const p = all[i];
    // tras un hueco del GPS no hay puntos en la ventana: se compara con el último que llegó
    if (point.t - p.t > windowMs) { if (!ref) ref = p; break; }
    ref = p;
    if (p.seg) break;
  }
  return ref;
}

function advance(point, ref) {
  if (!ref || !(point.t > ref.t)) return null;
  const dt = (point.t - ref.t) / 1000;
  const d = haversine(ref, point);
  return { dt, d, kmh: (d / dt) * 3.6 };
}

export function isMoving(point, all, { windowMs = MOVE_WINDOW_MS, minKmh = RESUME_KMH, slowWindowMs = SLOW_WINDOW_MS } = {}) {
  if (!point || point.seg) return false; // primer punto tras una pausa: aún no hay con qué comparar
  // el avance tiene que superar el ruido típico de la precisión del GPS
  const noise = Math.max(5, Math.min(point.acc ?? 0, 30) * 0.5);
  const short = advance(point, refFor(point, all, windowMs));
  if (!short || short.dt < 3) return false; // poca historia: todavía no se puede decidir
  if (short.kmh >= minKmh && short.d >= noise) return true;
  // avance lento y constante: en 30 s supera el ruido, y en sus últimos 15 s también se avanzó
  const long = advance(point, refFor(point, all, slowWindowMs));
  if (!long || long.dt < (windowMs / 1000) * 2) return false;
  if (long.kmh < minKmh || long.kmh > SLOW_MAX_KMH || long.d < noise) return false;
  const half = advance(point, refFor(point, all, slowWindowMs / 2));
  return !!half && half.kmh >= minKmh && half.d >= noise / 2;
}

export const AUTO_PAUSE_MS = 8000;

/**
 * ¿Pausar ahora? Solo con evidencia: tienen que haber llegado puntos del GPS durante `pauseMs`
 * sin avance. Si el GPS deja de enviar (Safari lo hace a menudo con la pantalla apagada), no se pausa:
 * el silencio no prueba que estés detenido.
 */
export function shouldAutoPause({ lastMoveAt, lastPointAt, pauseMs = AUTO_PAUSE_MS }) {
  if (!lastMoveAt || !lastPointAt) return false;
  return lastPointAt - lastMoveAt >= pauseMs;
}
