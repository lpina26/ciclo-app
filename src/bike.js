// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Mantenimiento de la bici: km desde el último cambio de cada componente. Funciones puras.
import { extraTotals } from './complete.js';
export const DEFAULT_PARTS = [
  { id: 'lube', name: 'Lubricar cadena', everyKm: 250, tip: 'Limpia y lubrica la cadena: rueda más suave y dura más.' },
  { id: 'chain', name: 'Cadena', everyKm: 3000, tip: 'Mide el estiramiento con un medidor: cambiarla a tiempo cuida piñones y platos.' },
  { id: 'pads', name: 'Pastillas de freno', everyKm: 2000, tip: 'Revisa el grosor: con menos de 1 mm de material, cámbialas.' },
  { id: 'tire-r', name: 'Neumático trasero', everyKm: 4000, tip: 'Revisa desgaste, cortes y presión: el trasero se gasta más rápido.' },
  { id: 'tire-f', name: 'Neumático delantero', everyKm: 6000, tip: 'Revisa desgaste y cortes; puedes rotarlo al trasero.' },
  { id: 'cassette', name: 'Cassette', everyKm: 9000, tip: 'Si la cadena nueva salta, el cassette está gastado.' },
  { id: 'service', name: 'Mantención general', everyKm: 5000, tip: 'Rodamientos, cables, ajuste de cambios y apriete general.' },
];

const kmOf = (r) => ((r.metrics?.distanceM || 0) + (extraTotals(r)?.distanceM || 0)) / 1000;

/** Estado de cada componente: km desde `since` (+ los que ya traía), porcentaje y alerta. */
export function partsStatus(parts, rides) {
  return parts.map((p) => {
    const km = (p.offsetKm || 0) + rides.filter((r) => r.startedAt >= (p.since || 0)).reduce((a, r) => a + kmOf(r), 0);
    const pct = km / p.everyKm;
    return { ...p, km, pct, left: Math.max(0, p.everyKm - km), state: pct >= 1 ? 'cambiar' : pct >= 0.85 ? 'pronto' : 'ok' };
  });
}

/** Componentes que cambiaron de estado con un ride nuevo (para avisar al guardarlo). */
export function newAlerts(parts, rides, ride) {
  const before = partsStatus(parts, rides.filter((r) => r.id !== ride.id));
  const after = partsStatus(parts, rides);
  return after.filter((p, i) => p.state !== 'ok' && p.state !== before[i].state);
}

export function newBike(now = Date.now()) {
  return { name: 'Mi bici', parts: DEFAULT_PARTS.map((p) => ({ ...p, since: now, offsetKm: 0 })) };
}
