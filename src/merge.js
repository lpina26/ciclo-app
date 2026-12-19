// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Unir dos rides en uno: por ejemplo, cuando la app se cerró a mitad de la salida y quedó en dos partes.
// Funciones puras: no guardan nada; app.js guarda el resultado y borra el ride que se absorbió.

const DAY_MS = 24 * 3600e3;
const first = (r) => r.points?.[0]?.t ?? r.startedAt;
const last = (r) => r.points?.at(-1)?.t ?? r.endedAt;

/** Rides que se pueden unir con `ride`: del mismo día (±12 h), con puntos, sin cruzarse en el tiempo. */
export function mergeCandidates(ride, rides) {
  if (!(ride?.points?.length > 1)) return [];
  return rides
    .filter((r) => r.id !== ride.id && r.points?.length > 1)
    .filter((r) => Math.abs(first(r) - first(ride)) < DAY_MS / 2)
    .filter((r) => last(r) <= first(ride) || last(ride) <= first(r))
    .sort((a, b) => Math.abs(first(a) - first(ride)) - Math.abs(first(b) - first(ride)));
}

/**
 * Une dos rides. El que empezó antes se queda con su id y su nombre; el otro se absorbe.
 * Entre ambos no se marca pausa: el cálculo de km decide si el hueco se rodó (8–60 km/h) o fue una detención.
 * Los tramos completados a mano se conservan solo en los extremos (el inicio del primero y el final del segundo).
 */
export function mergeRides(a, b, { midKm = 0 } = {}) {
  const [early, late] = first(a) <= first(b) ? [a, b] : [b, a];
  if (last(early) > first(late)) throw new Error('Estos rides se cruzan en el tiempo y no se pueden unir.');
  const tail = late.points.filter((p) => p.t > last(early)).map((p) => ({ ...p }));
  const gapMs = first(late) - last(early);
  let extraMid = null;
  if (midKm > 0) {
    // Los km que no se grabaron pueden estar entre las dos partes o dentro de ellas (pantalla apagada,
    // app cerrada). El tiempo se estima a la velocidad media de lo grabado; nunca menos que el hueco.
    const dist = (early.metrics?.distanceM || 0) + (late.metrics?.distanceM || 0);
    const mov = (early.metrics?.movingMs || 0) + (late.metrics?.movingMs || 0);
    if (dist > 0 && midKm * 1000 > dist) throw new Error(`${String(midKm).replace('.', ',')} km no cuadra: es más de lo que grabaron los dos rides juntos. Revisa los km.`);
    const kmh = dist > 0 && mov > 0 ? (dist / 1000) / (mov / 3600e3) : 18;
    const movingMs = Math.max(gapMs, Math.round((midKm / Math.min(Math.max(kmh, 8), 40)) * 3600e3));
    extraMid = { distanceM: Math.round(midKm * 1000), movingMs, pauseMs: 0, climbM: 0 };
    // el tramo lo dio el rider: la línea recta entre las dos partes ya no se cuenta
    if (tail[0]) tail[0].seg = true;
  }
  const points = [...early.points, ...tail];
  const ride = {
    ...early,
    endedAt: Math.max(early.endedAt ?? last(early), late.endedAt ?? last(late)),
    activeMs: (early.activeMs || 0) + (late.activeMs || 0),
    points,
    source: [early.source, late.source].includes('recorded') ? 'recorded' : early.source,
    mergedFrom: [...(early.mergedFrom || [early.id]), ...(late.mergedFrom || [late.id])],
  };
  delete ride.extra;
  delete ride.records;
  if (late.extra) ride.extra = late.extra;
  delete ride.extraMid;
  if (extraMid) ride.extraMid = extraMid;
  if (!ride.weather && late.weather) ride.weather = late.weather;
  if (ride.rpe == null && late.rpe != null) { ride.rpe = late.rpe; ride.rpeBy = late.rpeBy; }
  const dropped = [early.extra, late.extraStart].filter(Boolean).reduce((s, x) => s + x.distanceM, 0);
  return { ride, removedId: late.id, droppedExtraM: dropped };
}
