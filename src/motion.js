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
    if (point.t - p.t > windowMs) break;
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
