// Guarda rides y un borrador del ride en curso en el navegador (localStorage).

const KEY = 'ciclo:rides';
const DRAFT_KEY = 'ciclo:draft';
const MAX_RIDES = 60;

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false; // cuota llena o almacenamiento bloqueado
  }
}

export function listRides() {
  return read().sort((a, b) => b.startedAt - a.startedAt);
}

export function getRide(id) {
  return read().find((r) => r.id === id) ?? null;
}

export function saveRide(ride) {
  const list = read().filter((r) => r.id !== ride.id);
  list.unshift(ride);
  return write(list.slice(0, MAX_RIDES));
}

export function deleteRide(id) {
  return write(read().filter((r) => r.id !== id));
}

export function newRideId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// Borrador: el ride en curso se guarda mientras se graba, para no perderlo si la página se cierra.
export function saveDraft(draft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

export function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const d = raw ? JSON.parse(raw) : null;
    return d && Array.isArray(d.points) ? d : null;
  } catch {
    return null;
  }
}

export function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // nada que limpiar
  }
}

// Peso del ciclista para estimar calorías. Null si no está guardado o no es válido.
const WEIGHT_KEY = 'ciclo:weight';

export function getWeight() {
  try {
    const v = Number(localStorage.getItem(WEIGHT_KEY));
    return v >= 30 && v <= 200 ? v : null;
  } catch {
    return null;
  }
}

export function setWeight(kg) {
  try {
    localStorage.setItem(WEIGHT_KEY, String(kg));
    return true;
  } catch {
    return false;
  }
}

// Objetivo del entrenamiento ({type, value, distanceKm}) y si se anuncian los tramos por voz.
const GOAL_KEY = 'ciclo:goal';
const VOICE_KEY = 'ciclo:voice';

export function getGoal() {
  try {
    const g = JSON.parse(localStorage.getItem(GOAL_KEY));
    return g && typeof g.type === 'string' ? g : { type: 'none' };
  } catch {
    return { type: 'none' };
  }
}

export function setGoal(goal) {
  try {
    localStorage.setItem(GOAL_KEY, JSON.stringify(goal));
  } catch { /* sin espacio: el objetivo vale solo para esta sesión */ }
}

export function getVoice() {
  try {
    return localStorage.getItem(VOICE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setVoice(on) {
  try {
    localStorage.setItem(VOICE_KEY, on ? 'on' : 'off');
  } catch { /* nada */ }
}

// Pausa automática: el cronómetro se detiene solo cuando el ciclista se detiene.
const AUTOPAUSE_KEY = 'ciclo:autopause';

export function getAutoPause() {
  try {
    return localStorage.getItem(AUTOPAUSE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setAutoPause(on) {
  try {
    localStorage.setItem(AUTOPAUSE_KEY, on ? 'on' : 'off');
  } catch { /* nada */ }
}
