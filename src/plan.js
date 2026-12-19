// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Plan de entrenamiento por objetivo: semanas progresivas con semana de descarga, ajustadas a tu nivel actual.
// Funciones puras.
const WEEK_MS = 7 * 24 * 3600000;

export const SESSION_TYPES = {
  suave: { title: 'Rodaje suave', rpe: [3, 4], detail: 'Conversación cómoda todo el rato. Construye la base aeróbica sin cansarte.' },
  fondo: { title: 'Fondo', rpe: [4, 5], detail: 'Largo y constante. Come algo cada 45 min y bebe cada 15–20 min.' },
  tempo: { title: 'Tempo', rpe: [6, 7], detail: 'Calienta 15 min y luego 2 × 12 min a ritmo sostenido, respiración fuerte pero controlada.' },
  intervalos: { title: 'Intervalos', rpe: [8, 9], detail: 'Calienta 15 min. 5 × 3 min fuerte con 3 min suave. Enfría 10 min.' },
  cuestas: { title: 'Cuestas', rpe: [7, 8], detail: 'Busca una subida de 3–5 min: 5 repeticiones a buen ritmo, bajando suave para recuperar.' },
  sprints: { title: 'Velocidad', rpe: [6, 9], detail: 'Rodaje cómodo con 8 sprints de 15 s, recuperando 3 min entre cada uno.' },
  objetivo: { title: 'Día objetivo', rpe: [6, 8], detail: '¡Es el día! Parte suave, come y bebe desde el inicio y guarda energía para el final.' },
};

export const PLAN_GOALS = [
  { id: 'fondo100', title: 'Mi primer fondo de 100 km', weeks: 8, desc: 'Aumenta tu fondo semana a semana hasta completar 100 km.', mix: ['suave', 'tempo', 'fondo'] },
  { id: 'velocidad', title: 'Más velocidad', weeks: 6, desc: 'Sube tu promedio con intervalos, tempo y sprints.', mix: ['intervalos', 'suave', 'tempo', 'sprints'] },
  { id: 'subidas', title: 'Subir más fuerte', weeks: 6, desc: 'Más fuerza y ritmo en subida con cuestas y tempo.', mix: ['cuestas', 'suave', 'tempo', 'fondo'] },
  { id: 'forma', title: 'Volver a la forma', weeks: 4, desc: 'Retoma la constancia sin lesionarte.', mix: ['suave', 'suave', 'tempo'] },
];

export const goalById = (id) => PLAN_GOALS.find((g) => g.id === id);

/** Nivel de partida desde las últimas 6 semanas: minutos por semana y ride más largo. */
export function baseFrom(rides, now = Date.now()) {
  const recent = rides.filter((r) => r.startedAt >= now - 6 * WEEK_MS);
  const minutes = recent.reduce((a, r) => a + (r.metrics?.movingMs || 0) / 60000, 0) / 6;
  const longestKm = Math.max(0, ...recent.map((r) => (r.metrics?.distanceM || 0) / 1000));
  const kmh = recent.length ? recent.reduce((a, r) => a + (r.metrics?.avgKmh || 0), 0) / recent.length : 18;
  return { weeklyMin: Math.max(90, minutes), longestKm: Math.max(20, longestKm), kmh: Math.min(30, Math.max(12, kmh || 18)) };
}

const round5 = (v) => Math.max(20, Math.round(v / 5) * 5);

/** Semanas del plan con sus sesiones. */
export function buildPlan(goalId, base) {
  const g = goalById(goalId);
  const weeks = [];
  for (let n = 1; n <= g.weeks; n++) {
    const last = n === g.weeks;
    const recovery = !last && n % 4 === 0;
    const growth = 1 + 0.08 * (n - 1);
    const vol = base.weeklyMin * growth * (recovery ? 0.65 : last ? 0.7 : 1);
    const types = last && goalId === 'fondo100' ? ['suave', 'sprints', 'objetivo'] : recovery ? ['suave', 'suave', g.mix[0]] : g.mix;
    const weights = types.map((t) => (t === 'fondo' ? 2 : t === 'objetivo' ? 0 : 1));
    const wsum = weights.reduce((a, b) => a + b, 0) || 1;
    const sessions = types.map((t, i) => {
      const s = { id: `${n}-${i}`, type: t, ...SESSION_TYPES[t] };
      if (t === 'objetivo') {
        s.km = 100;
        s.minutes = Math.round((100 / base.kmh) * 60);
      } else if (t === 'fondo' && goalId === 'fondo100') {
        const from = Math.min(base.longestKm, 60);
        s.km = Math.round(from + ((85 - from) * (n - 1)) / Math.max(1, g.weeks - 2)) * (recovery ? 0.7 : 1);
        s.km = Math.round(Math.min(90, s.km) / 5) * 5;
        s.minutes = round5((s.km / base.kmh) * 60);
      } else {
        s.minutes = round5((vol * weights[i]) / wsum);
      }
      return s;
    });
    weeks.push({ n, recovery, focus: last ? 'Semana objetivo' : recovery ? 'Descarga: asimila el trabajo' : n <= 2 ? 'Adaptación' : 'Construcción', sessions });
  }
  return weeks;
}

/** Semana actual y sesiones cumplidas según los rides de cada semana. */
export function planStatus(plan, rides, now = Date.now()) {
  const weeks = buildPlan(plan.goalId, plan.base);
  const idx = Math.floor((now - plan.start) / WEEK_MS);
  const marked = weeks.map((w, i) => {
    const from = plan.start + i * WEEK_MS;
    const mine = rides.filter((r) => r.startedAt >= from && r.startedAt < from + WEEK_MS).sort((a, b) => a.startedAt - b.startedAt);
    const sessions = w.sessions.map((s) => ({ ...s, done: false, rideId: null }));
    for (const r of mine) {
      const km = (r.metrics?.distanceM || 0) / 1000;
      const min = (r.metrics?.movingMs || 0) / 60000;
      const open = sessions.filter((s) => !s.done);
      const s = open.find((x) => x.km && km >= x.km * 0.85) || open.find((x) => !x.km && min >= x.minutes * 0.7) || null;
      if (s) {
        s.done = true;
        s.rideId = r.id;
      }
    }
    return { ...w, start: from, sessions, done: sessions.every((s) => s.done) };
  });
  const current = marked[Math.min(Math.max(idx, 0), marked.length - 1)];
  const finished = idx >= weeks.length;
  return { weeks: marked, index: idx, current, finished, next: finished ? null : current.sessions.find((s) => !s.done) || null };
}

export function weekMonday(t) {
  const d = new Date(t);
  const dow = (d.getDay() + 6) % 7;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - dow);
  return d.getTime();
}
