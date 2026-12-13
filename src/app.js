// Punto de entrada: conecta la interfaz con grabación, métricas, mapa y almacenamiento.
import { computeMetrics, formatDuration, fmtPace, haversine, DEFAULT_WEIGHT_KG } from './metrics.js';
import { elevationPath } from './profile.js';
import { splitsFor, detectClimbs } from './analysis.js';
import { LEVELS } from './workshop.js';
import { renderRideVideo, FORMATS } from './studio.js';
import { buildTimeline } from './cinema.js';
import { GOALS, SPLIT_M, splitReport, recommend, splitVoice, nextTraining, clockText, spokenDuration } from './training.js';
import { cameraAt, cumulativeM, durationForKm, nearestIndex } from './flyover.js';
import { addPhotos, listPhotos, deletePhoto, deleteRidePhotos } from './photos.js';
import { toGpx, parseGpx } from './gpx.js';
import { parseFit, isFit } from './fit.js';
import { parseTcx, isTcx } from './tcx.js';
import { Recorder } from './recorder.js';
import {
  listRides, getRide, saveRide, deleteRide, newRideId,
  saveDraft, loadDraft, clearDraft, getWeight, setWeight, getGoal, setGoal, getVoice, setVoice, getAutoPause, setAutoPause,
} from './store.js';
import { createMap } from './map.js';
import { shareCardBlob, shareFileName } from './share.js';

const $ = (sel) => document.querySelector(sel);
const els = {
  start: $('#btn-start'),
  startLabel: $('#start-label'),
  grip: $('#grip'),
  sheet: $('#sheet'),
  pause: $('#btn-pause'),
  stop: $('#btn-stop'),
  status: $('#status'),
  statusText: $('#status-text'),
  timer: $('#m-time'),
  dist: $('#m-dist'),
  speed: $('#m-speed'),
  climb: $('#m-climb'),
  accuracy: $('#m-acc'),
  avg: $('#m-avg'),
  max: $('#m-max'),
  pace: $('#m-pace'),
  alt: $('#m-alt'),
  kcal: $('#m-kcal'),
  weight: $('#weight'),
  goalType: $('#goal-type'),
  goalValue: $('#goal-value'),
  goalValWrap: $('#goal-val-wrap'),
  goalUnit: $('#goal-unit'),
  goalDist: $('#goal-dist'),
  goalDistWrap: $('#goal-dist-wrap'),
  voice: $('#voice-toggle'),
  autoPause: $('#autopause-toggle'),
  coach: $('#coach'),
  coachTitle: $('#coach-title'),
  coachGoal: $('#coach-goal'),
  coachSplit: $('#coach-split'),
  coachText: $('#coach-text'),
  goalBar: $('#goal-bar'),
  goalFill: $('#goal-fill'),
  recover: $('#recover'),
  recoverText: $('#recover-text'),
  recoverYes: $('#recover-yes'),
  recoverNo: $('#recover-no'),
  rides: $('#rides'),
  ridesEmpty: $('#rides-empty'),
  detail: $('#detail'),
  detailName: $('#detail-name'),
  detailMeta: $('#detail-meta'),
  detailStats: $('#detail-stats'),
  detailProfile: $('#detail-profile'),
  detailExport: $('#detail-export'),
  detailShare: $('#detail-share'),
  detailDelete: $('#detail-delete'),
  detailClose: $('#detail-close'),
  detailFly: $('#detail-fly'),
  detailPhotos: $('#detail-photos'),
  photoInput: $('#photo-input'),
  fly: $('#fly'),
  flyName: $('#fly-name'),
  flyClose: $('#fly-close'),
  flyPlay: $('#fly-play'),
  flyIcoPlay: $('#fly-ico-play'),
  flyIcoPause: $('#fly-ico-pause'),
  flyScrub: $('#fly-scrub'),
  flyKm: $('#fly-km'),
  flyTime: $('#fly-time'),
  flySpeed: $('#fly-speed'),
  flyEle: $('#fly-ele'),
  flyPhoto: $('#fly-photo'),
  flyPhotoImg: $('#fly-photo-img'),
  flyPhotoCap: $('#fly-photo-cap'),
  importInput: $('#import-input'),
  locate: $('#btn-locate'),
  toast: $('#toast'),
};

const fmtNum = (n, d = 1) => n.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtKm = (m) => (m / 1000).toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Pide la ubicación y centra el mapa. En modo silencioso no muestra avisos si falla.
const GEO_ERRORS = {
  1: 'Permiso de ubicación denegado. Actívalo en la configuración del navegador.',
  2: 'No se pudo determinar tu ubicación.',
  3: 'La búsqueda de ubicación tardó demasiado. Inténtalo de nuevo.',
};
function locateMe({ quiet = false } = {}) {
  if (!('geolocation' in navigator)) {
    if (!quiet) toast('Este navegador no tiene ubicación');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      mapView.locate({ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy });
      if (!quiet) toast('Ubicación encontrada');
    },
    (err) => {
      if (!quiet) toast(GEO_ERRORS[err.code] || 'No se pudo obtener la ubicación', 4500);
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
  );
}

let toastTimer = 0;
function toast(msg, ms = 2800) {
  els.toast.textContent = msg;
  els.toast.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('on'), ms);
}

function setStatus(kind, text) {
  els.status.dataset.kind = kind;
  els.statusText.textContent = text;
}

// --- estado de la grabación -------------------------------------------------
let activeMs = 0;     // tiempo activo acumulado (sin pausas)
let activeSince = 0;  // inicio del tramo activo actual
// Pausa automática: si no avanzas en AUTO_PAUSE_MS el cronómetro se congela (desde el último avance)
// y vuelve a correr apenas pedaleas. Así el tiempo cuenta solo lo que entrenaste.
const AUTO_PAUSE_MS = 8000;
const RESUME_KMH = 4;
let autoPauseOn = getAutoPause();
let autoPaused = false;
let lastMoveAt = 0;   // performance.now() del último avance real
let startedAt = 0;
let tickTimer = 0;
let lastRender = 0;
let wakeLock = null;

const mapView = createMap($('#map'), { maplibregl: window.maplibregl });

let weightKg = getWeight() ?? DEFAULT_WEIGHT_KG;
els.weight.value = weightKg;
els.weight.addEventListener('change', () => {
  const v = Number(els.weight.value);
  if (!(v >= 30 && v <= 200)) {
    els.weight.value = weightKg;
    toast('El peso debe estar entre 30 y 200 kg');
    return;
  }
  weightKg = v;
  setWeight(v);
  renderLive(recorder.points);
  if (openId) openRide(openId);
});

// ---------- Objetivo y reporte cada 5 km ----------
let goal = getGoal();
let voiceOn = getVoice();
let liveSplits = [];   // tramos de 5 km ya completados en el ride en curso
let announced = 0;     // cuántos tramos ya se anunciaron

function fmtGoal(g) {
  if (!g || g.type === 'none' || !(g.value > 0)) return '';
  const v = g.value.toLocaleString('es-CL');
  if (g.type === 'speed') return `Meta: ${v} km/h${g.distanceKm > 0 ? ` en ${g.distanceKm} km` : ''}`;
  return `Meta: ${v} ${GOALS[g.type].unit}`;
}

function renderGoalForm() {
  const def = GOALS[goal.type] || GOALS.none;
  els.goalType.value = goal.type;
  els.goalValWrap.hidden = goal.type === 'none';
  els.goalDistWrap.hidden = goal.type !== 'speed';
  if (def.unit) {
    els.goalUnit.textContent = def.unit;
    Object.assign(els.goalValue, { min: def.min, max: def.max, step: def.step });
    els.goalValue.value = goal.value ?? def.def;
  }
  els.goalDist.value = goal.distanceKm || '';
  els.voice.setAttribute('aria-pressed', String(voiceOn));
  els.autoPause.setAttribute('aria-pressed', String(autoPauseOn));
}

function readGoalForm() {
  const type = els.goalType.value;
  const def = GOALS[type];
  if (type === 'none') goal = { type };
  else {
    let value = Number(els.goalValue.value);
    if (goal.type !== type || !(value >= def.min && value <= def.max)) value = def.def;
    const d = Number(els.goalDist.value);
    goal = { type, value, ...(type === 'speed' && d >= 1 && d <= 500 ? { distanceKm: d } : {}) };
  }
  setGoal(goal);
  renderGoalForm();
}

renderGoalForm();
els.goalType.addEventListener('change', readGoalForm);
els.goalValue.addEventListener('change', readGoalForm);
els.goalDist.addEventListener('change', readGoalForm);
els.autoPause.addEventListener('click', () => {
  autoPauseOn = !autoPauseOn;
  setAutoPause(autoPauseOn);
  if (!autoPauseOn && autoPaused) {
    activeSince = performance.now();
    setAutoPaused(false);
  }
  renderGoalForm();
  toast(autoPauseOn ? 'Pausa automática activada: el tiempo detenido no cuenta' : 'Pausa automática desactivada');
});
els.voice.addEventListener('click', () => {
  voiceOn = !voiceOn;
  setVoice(voiceOn);
  renderGoalForm();
  if (voiceOn) speak('Voz activada. Te aviso cada 5 kilómetros.');
});

function speak(text) {
  if (!voiceOn || !('speechSynthesis' in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-CL';
    const v = speechSynthesis.getVoices().find((x) => x.lang?.startsWith('es'));
    if (v) u.voice = v;
    u.rate = 1.02;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch { /* sin voz disponible */ }
}

function resetCoach(points = []) {
  liveSplits = splitReport(points, { weightKg }).filter((s) => !s.partial);
  announced = liveSplits.length;
}

// Tarjeta del entrenador: último tramo de 5 km, avance del objetivo y recomendación.
function renderCoach(m, points) {
  if (!startedAt) {
    els.coach.hidden = true;
    return;
  }
  // los tramos se recalculan solo al cruzar cada 5 km
  if (Math.floor(m.distanceM / SPLIT_M) > liveSplits.length) {
    liveSplits = splitReport(points, { weightKg }).filter((s) => !s.partial);
  }
  const now = { distanceM: m.distanceM, movingMs: m.movingMs, kcal: m.kcal, avgKmh: m.avgKmh };
  const rec = recommend(goal, now, liveSplits);
  const last = liveSplits[liveSplits.length - 1];
  els.coach.hidden = false;
  els.coach.dataset.status = rec.status;
  els.coachGoal.textContent = fmtGoal(goal);
  if (last) {
    els.coachTitle.textContent = `Km ${last.fromKm.toLocaleString('es-CL')} a ${last.toKm.toLocaleString('es-CL')}`;
    els.coachSplit.innerHTML = [
      [clockText(last.movingMs || last.elapsedMs), 'tiempo del tramo'],
      [fmtNum(last.avgKmh), 'km/h'],
      [Math.round(last.kcal).toLocaleString('es-CL'), 'kcal'],
    ].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('');
  } else {
    const left = (SPLIT_M - m.distanceM) / 1000;
    els.coachTitle.textContent = 'Reporte cada 5 km';
    els.coachSplit.innerHTML = '';
    if (rec.status === 'libre') rec.text = `Primer reporte en ${fmtNum(Math.max(0, left))} km.`;
  }
  els.coachText.textContent = rec.text;
  const pct = goalProgress(goal, m);
  els.goalBar.hidden = pct == null;
  if (pct != null) els.goalFill.style.width = `${Math.min(100, pct * 100).toFixed(1)}%`;

  if (liveSplits.length > announced) {
    announced = liveSplits.length;
    els.coach.classList.remove('pop');
    void els.coach.offsetWidth;
    els.coach.classList.add('pop');
    navigator.vibrate?.([120, 80, 120]);
    speak(splitVoice(last, rec));
    showSplitPop(last, liveSplits[liveSplits.length - 2], rec, pct);
  }
}

// Reporte en pantalla al completar cada 5 km: grande, sobre el mapa, se cierra solo a los 20 s.
let splitPopTimer = 0;
function showSplitPop(s, prev, rec, pct) {
  const pop = $('#split-pop');
  const delta = (cur, before, higherIsBetter = true) => {
    if (before == null || !(before > 0)) return '';
    const d = cur - before;
    if (Math.abs(d) < 0.1) return '';
    const good = higherIsBetter ? d > 0 : d < 0;
    return `<em class="${good ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${fmtNum(Math.abs(d))}</em>`;
  };
  pop.dataset.status = rec.status;
  $('#sp-eyebrow').textContent = `Reporte · tramo ${s.n}`;
  $('#sp-title').textContent = `Km ${s.fromKm.toLocaleString('es-CL')} a ${s.toKm.toLocaleString('es-CL')}`;
  $('#sp-stats').innerHTML = [
    [clockText(s.movingMs || s.elapsedMs), 'tiempo', ''],
    [fmtNum(s.avgKmh), 'km/h', delta(s.avgKmh, prev?.avgKmh)],
    [Math.round(s.kcal).toLocaleString('es-CL'), 'kcal', ''],
  ].map(([v, l, d]) => `<div><b>${v}</b><span>${l} ${d}</span></div>`).join('');
  $('#sp-bar').hidden = pct == null;
  if (pct != null) {
    $('#sp-fill').style.width = `${Math.min(100, pct * 100).toFixed(1)}%`;
    $('#sp-goal').textContent = `${fmtGoal(goal)} · ${Math.min(100, Math.round(pct * 100))} %`;
  }
  $('#sp-text').textContent = rec.text;
  pop.hidden = false;
  const t = $('#sp-timer');
  t.classList.remove('run');
  void t.offsetWidth;
  t.classList.add('run');
  clearTimeout(splitPopTimer);
  splitPopTimer = setTimeout(() => { pop.hidden = true; }, 20000);
}
$('#sp-close').addEventListener('click', () => {
  clearTimeout(splitPopTimer);
  $('#split-pop').hidden = true;
});

function goalProgress(g, m) {
  if (!g || g.type === 'none' || !(g.value > 0)) return null;
  if (g.type === 'distance') return m.distanceM / 1000 / g.value;
  if (g.type === 'kcal') return m.kcal / g.value;
  if (g.type === 'time') return m.movingMs / 60000 / g.value;
  if (g.type === 'speed' && g.distanceKm > 0) return m.distanceM / 1000 / g.distanceKm;
  return null;
}

function currentActiveMs() {
  return activeMs + (recorder.state === 'recording' && !autoPaused ? performance.now() - activeSince : 0);
}

// Suma al tiempo de entrenamiento el tramo activo en curso (si no está en pausa automática).
function commitActive() {
  if (recorder.state === 'recording' && !autoPaused) activeMs += performance.now() - activeSince;
  activeSince = performance.now();
}

function setAutoPaused(on) {
  autoPaused = on;
  document.body.classList.toggle('autopaused', on);
}

// ¿Este punto es avance real? Velocidad desde el punto anterior, filtrando el ruido del GPS.
function isMoving(point, all) {
  const prev = all[all.length - 2];
  if (!prev || point.seg || !(point.t > prev.t)) return false;
  const step = haversine(prev, point);
  const kmh = (step / ((point.t - prev.t) / 1000)) * 3.6;
  return kmh >= RESUME_KMH && step >= Math.max(3, Math.min(point.acc ?? 0, 30) * 0.4);
}

function checkAutoPause() {
  if (!autoPauseOn || autoPaused || recorder.state !== 'recording' || !lastMoveAt) return;
  const now = performance.now();
  if (now - lastMoveAt < AUTO_PAUSE_MS) return;
  // el tiempo detenido no cuenta: se suma solo hasta el último avance
  activeMs += Math.max(0, lastMoveAt - activeSince);
  activeSince = now;
  setAutoPaused(true);
  setStatus('idle', 'Pausa automática');
  updateClock();
  speak('Pausa automática.');
}

// Guarda el ride en curso para no perderlo si la página se cierra o se recarga.
function persistDraft() {
  if (!startedAt || !recorder.points.length) return;
  saveDraft({ startedAt, activeMs: Math.round(currentActiveMs()), points: recorder.points, goal });
}

const recorder = new Recorder({
  onPoint(point, all) {
    if (isMoving(point, all)) {
      lastMoveAt = performance.now();
      if (autoPaused) {
        activeSince = lastMoveAt;
        setAutoPaused(false);
        speak('Entrenamiento reanudado.');
      }
    } else if (!lastMoveAt) {
      lastMoveAt = performance.now();
    }
    mapView.setHere(point);
    if (all.length === 1) mapView.followHere(point);
    const now = performance.now();
    if (now - lastRender > 1000) {
      lastRender = now;
      renderLive(all);
    }
    els.accuracy.textContent = point.acc != null ? `±${Math.round(point.acc)} m` : '—';
    if (!autoPaused) setStatus('ok', 'GPS activo');
  },
  onError(msg) {
    setStatus('error', 'Sin GPS');
    toast(msg, 4500);
  },
  onDraft: persistDraft,
});

// La pantalla se mantiene encendida mientras se graba; el navegador la suelta sola al bloquearse.
async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    wakeLock = null; // sin soporte o sin permiso: la grabación sigue igual
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && recorder.state === 'recording') keepAwake(true);
});

// Si la página se cierra mientras se graba, se guarda el último tramo.
window.addEventListener('pagehide', () => {
  if (recorder.state !== 'idle') persistDraft();
});

function renderLive(points) {
  const m = computeMetrics(points, { weightKg });
  els.kcal.textContent = Math.round(m.kcal).toLocaleString('es-CL');
  els.dist.textContent = fmtKm(m.distanceM);
  els.speed.textContent = fmtNum(m.currentKmh);
  els.climb.textContent = Math.round(m.climbM).toLocaleString('es-CL');
  els.avg.textContent = fmtNum(m.avgKmh);
  els.max.textContent = fmtNum(m.maxKmh);
  els.pace.textContent = fmtPace(m.paceMinPerKm);
  els.alt.textContent = m.currentEle != null ? Math.round(m.currentEle).toLocaleString('es-CL') : '—';
  mapView.setTrack(points);
  renderCoach(m, points);
}

function updateClock() {
  checkAutoPause();
  const s = Math.floor(currentActiveMs() / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  els.timer.textContent = h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function setControls(state) {
  // Iniciar se ve en reposo y en pausa (ahí dice Continuar)
  els.start.hidden = state === 'recording';
  els.pause.hidden = state !== 'recording';
  els.stop.hidden = state === 'idle';
  els.startLabel.textContent = state === 'paused' ? 'Reanudar' : 'Iniciar';
  els.start.setAttribute('aria-label', state === 'paused' ? 'Reanudar entrenamiento' : 'Iniciar entrenamiento');
  els.stop.disabled = state === 'idle';
  document.body.dataset.state = state;
  if (state === 'idle') els.coach.hidden = true;
}

function startRide() {
  if (recorder.state === 'idle') {
    startedAt = Date.now();
    activeMs = 0;
    resetCoach();
    renderLive([]);
    if (voiceOn && 'speechSynthesis' in window) speechSynthesis.getVoices();
  }
  const resuming = recorder.points.length > 0;
  if (!recorder.start()) return;
  activeSince = performance.now();
  lastMoveAt = performance.now();
  setAutoPaused(false);
  clearInterval(tickTimer);
  tickTimer = setInterval(updateClock, 250);
  setControls('recording');
  setStatus('wait', 'Buscando señal GPS…');
  keepAwake(true);
  hideRecover();
  toast(resuming ? 'Entrenamiento reanudado' : 'Entrenamiento iniciado');
  speak(resuming ? 'Entrenamiento reanudado.' : `Entrenamiento iniciado.${goal.type !== 'none' && goal.value > 0 ? ` ${fmtGoal(goal).replace('Meta:', 'Tu meta:').replace('km/h', 'kilómetros por hora').replace(/ km\b/, ' kilómetros')}.` : ''}`);
}

function pauseRide({ silent = false } = {}) {
  if (recorder.state !== 'recording') return;
  commitActive();
  setAutoPaused(false);
  recorder.pause();
  if (!silent) {
    const m = computeMetrics(recorder.points, { weightKg });
    speak(`Entrenamiento en pausa. Llevas ${fmtNum(m.distanceM / 1000)} kilómetros en ${spokenDuration(currentActiveMs())}.`);
  }
  clearInterval(tickTimer);
  updateClock();
  setControls('paused');
  setStatus('idle', 'En pausa');
  keepAwake(false);
  persistDraft();
}

// ---------- Finalizar: pausa, muestra el resumen y pide confirmar ----------
function openFinish() {
  if (recorder.state === 'idle') return;
  pauseRide({ silent: true });
  const m = computeMetrics(recorder.points, { weightKg });
  const trainMs = currentActiveMs();
  $('#finish-stats').innerHTML = [
    [fmtKm(m.distanceM), 'km'],
    [clockText(trainMs), 'tiempo de entrenamiento'],
    [fmtNum(m.avgKmh), 'km/h promedio'],
    [Math.round(m.kcal).toLocaleString('es-CL'), 'kcal activas'],
  ].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('');
  const r = goal.type !== 'none' && goal.value > 0
    ? recommend(goal, { distanceM: m.distanceM, movingMs: m.movingMs, kcal: m.kcal, avgKmh: m.avgKmh }, liveSplits)
    : null;
  $('#finish-goal').textContent = r ? `${fmtGoal(goal)}. ${r.text.split('. ').slice(0, 2).join('. ')}` : '';
  const dead = Math.max(0, Date.now() - startedAt - trainMs);
  $('#finish-note').textContent = dead >= 60000 ? `Pausas y detenciones (${clockText(dead)}) no cuentan en tu tiempo ni en tu promedio.` : '';
  const discard = $('#finish-discard');
  delete discard.dataset.armed;
  discard.textContent = 'Descartar entrenamiento';
  $('#finish').hidden = false;
  $('#finish-save').focus();
}

function closeFinish() {
  $('#finish').hidden = true;
}

function discardRide() {
  recorder.stop();
  clearInterval(tickTimer);
  clearDraft();
  startedAt = 0;
  activeMs = 0;
  setAutoPaused(false);
  setControls('idle');
  setStatus('idle', 'Listo');
  keepAwake(false);
  renderLive([]);
  updateClock();
  toast('Entrenamiento descartado');
}

function defaultName(date) {
  const d = date.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'short' });
  const hh = date.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  return `Ride ${d}, ${hh}`;
}

function stopRide() {
  commitActive();
  setAutoPaused(false);
  const points = recorder.stop();
  clearInterval(tickTimer);
  updateClock();
  setControls('idle');
  setStatus('idle', 'Listo');
  keepAwake(false);

  if (points.length < 2) {
    clearDraft();
    toast('Ride muy corto para guardar');
    return;
  }
  const metrics = computeMetrics(points, { weightKg });
  speak(`Entrenamiento finalizado. ${fmtNum(metrics.distanceM / 1000)} kilómetros en ${spokenDuration(activeMs)}, a ${fmtNum(metrics.avgKmh)} kilómetros por hora de promedio y ${Math.round(metrics.kcal)} calorías.`);
  const ride = {
    id: newRideId(),
    name: defaultName(new Date(startedAt)),
    startedAt,
    endedAt: Date.now(),
    activeMs: Math.round(activeMs),
    metrics,
    points,
    source: 'recorded',
    goal,
  };
  startedAt = 0;
  els.coach.hidden = true;
  if (saveRide(ride)) {
    clearDraft();
    toast('Ride guardado');
    renderRides();
    openRide(ride.id);
  } else {
    // El borrador se conserva: el ride no se pierde aunque no quepa en el almacenamiento.
    toast('No se pudo guardar: el almacenamiento del navegador está lleno', 4500);
  }
}

// --- recuperar un ride interrumpido -----------------------------------------
let pendingDraft = loadDraft();

function showRecover() {
  if (!pendingDraft || !pendingDraft.points?.length) {
    clearDraft();
    pendingDraft = null;
    return;
  }
  const n = pendingDraft.points.length.toLocaleString('es-CL');
  els.recoverText.textContent = `Quedó un ride sin terminar con ${n} puntos GPS. ¿Lo recuperamos?`;
  els.recover.hidden = false;
}

function hideRecover() {
  els.recover.hidden = true;
}

function recoverDraft() {
  const d = pendingDraft;
  pendingDraft = null;
  if (!d) return;
  startedAt = d.startedAt;
  activeMs = d.activeMs || 0;
  recorder.restore(d.points);
  if (d.goal) goal = d.goal;
  resetCoach(d.points);
  renderLive(recorder.points);
  mapView.fitTrack(recorder.points);
  setControls('paused');
  setStatus('idle', 'En pausa');
  updateClock();
  hideRecover();
  toast('Ride recuperado en pausa. Pulsa Continuar para seguir.', 4000);
}

function discardDraft() {
  pendingDraft = null;
  clearDraft();
  hideRecover();
  toast('Borrador descartado');
}

// --- historial ---------------------------------------------------------------
function renderRides() {
  const rides = listRides();
  els.rides.innerHTML = '';
  els.ridesEmpty.hidden = rides.length > 0;
  for (const r of rides) {
    const d = new Date(r.startedAt);
    const mon = d.toLocaleDateString('es-CL', { month: 'short' }).replace('.', '');
    const li = document.createElement('li');
    li.className = 'ride';
    li.dataset.id = r.id;
    li.innerHTML = `
      <button class="ride-btn" type="button">
        <span class="ride-date"><b>${d.getDate()}</b><small>${mon}</small></span>
        <span class="ride-main">
          <span class="ride-name"></span>
          <span class="ride-meta">${fmtKm(r.metrics.distanceM)} km · ${formatDuration(r.activeMs || r.metrics.movingMs)} · ${Math.round(r.metrics.climbM)} m subida</span>
        </span>
        <svg class="chev ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
      </button>`;
    li.querySelector('.ride-name').textContent = r.name;
    li.querySelector('.ride-btn').addEventListener('click', () => openRide(r.id));
    els.rides.appendChild(li);
  }
}

const fmtDist = (m) => (m >= 1000 ? `${fmtKm(m)} km` : `${Math.round(m)} m`);

// Reporte cada 5 km (tiempo, velocidad, calorías) y recomendaciones para el próximo entrenamiento.
function fiveKmHtml(ride, m) {
  const splits = splitReport(ride.points, { weightKg });
  const tips = nextTraining(ride.goal, m, splits);
  if (!splits.length && !tips.length) return '';
  const fastest = Math.max(...splits.filter((s) => !s.partial).map((s) => s.avgKmh), 0);
  const hasHr = splits.some((s) => s.avgHr != null);
  const rows = splits.map((s) => {
    const km = (v) => v.toLocaleString('es-CL', { maximumFractionDigits: 1 });
    const best = !s.partial && s.avgKmh === fastest && splits.length > 1;
    return `<div class="five-row">
      <b>km ${km(s.fromKm)}–${km(s.toKm)}<small>+${Math.round(s.climbM)} m${hasHr && s.avgHr ? ` · ${Math.round(s.avgHr)} lpm` : ''}</small></b>
      <span>${clockText(s.movingMs || s.elapsedMs)}</span>
      <span class="${best ? 'best' : ''}">${fmtNum(s.avgKmh)}</span>
      <span>${Math.round(s.kcal).toLocaleString('es-CL')}</span>
    </div>`;
  }).join('');
  const table = splits.length
    ? `<div class="sec-h">Cada 5 km${ride.goal && ride.goal.type !== 'none' ? ` · ${fmtGoal(ride.goal)}` : ''}</div>
       <div class="five"><div class="five-row head"><b>Tramo</b><span>Tiempo</span><span>km/h</span><span>kcal</span></div>${rows}</div>`
    : '';
  const tipHtml = tips.length
    ? `<div class="sec-h">Para tu próximo entrenamiento</div><ul class="tips">${tips.map((t) => `<li>${t}</li>`).join('')}</ul>`
    : '';
  return table + tipHtml;
}

// Parciales por km: ritmo con barra relativa al mejor km, y subida de cada tramo.
function splitsHtml(points) {
  const splits = splitsFor(points);
  if (!splits.length) return '';
  const paces = splits.map((s) => s.paceMinPerKm).filter((v) => v > 0);
  const best = paces.length ? Math.min(...paces) : 1;
  const rows = splits.map((s) => {
    const w = s.paceMinPerKm ? Math.max(12, Math.min(100, (best / s.paceMinPerKm) * 100)) : 0;
    return `<div class="split">
      <span>${s.partial ? fmtDist(s.distM) : `km ${s.km}`}</span>
      <div class="bar"><i style="width:${w.toFixed(0)}%"></i></div>
      <b>${fmtPace(s.paceMinPerKm)}</b>
      <em>+${Math.round(s.climbM)} m</em>
    </div>`;
  }).join('');
  return `<div class="sec-h">Parciales · ritmo y subida</div><div class="splits">${rows}</div>`;
}

// Subidas sostenidas, con largo, pendiente, desnivel y velocidad media.
function climbsHtml(points) {
  const climbs = detectClimbs(points);
  const head = '<div class="sec-h">Subidas sostenidas</div>';
  if (!climbs.length) {
    return `${head}<p class="note">Ninguna. Una subida cuenta si gana al menos 30 m, mide 300 m y tiene 3 % de pendiente media.</p>`;
  }
  return head + climbs.map((c, i) => `<div class="climb-row">
      <span>${i + 1}. ${fmtDist(c.lenM)} al ${fmtNum(c.grade * 100)} %</span>
      <span>+${Math.round(c.gainM)} m · ${c.avgKmh ? `${fmtNum(c.avgKmh)} km/h` : '—'}</span>
    </div>`).join('');
}

// --- fotos del ride ---------------------------------------------------------
let photoUrls = [];
const SOURCE_LABEL = { gps: 'En ruta', hora: 'Por hora' };

async function renderPhotos(rideId) {
  photoUrls.forEach((u) => URL.revokeObjectURL(u));
  photoUrls = [];
  const rows = await listPhotos(rideId);
  if (rideId !== openId) return;
  els.detailPhotos.innerHTML = '';
  if (!rows.length) {
    els.detailPhotos.innerHTML = '<p class="note" style="grid-column:1/-1">Agrega fotos del recorrido. Si tienen ubicación u hora, aparecen en el punto donde las tomaste.</p>';
    return;
  }
  for (const r of rows) {
    const url = URL.createObjectURL(r.blob);
    photoUrls.push(url);
    const fig = document.createElement('figure');
    fig.className = 'ph';
    fig.innerHTML = `<img alt="Foto del ride" src="${url}"><span>${SOURCE_LABEL[r.source] ?? 'Sin ubicar'}</span><button type="button" aria-label="Quitar foto"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    fig.querySelector('button').addEventListener('click', async () => {
      if (!confirm('¿Quitar esta foto del ride?')) return;
      await deletePhoto(r.id);
      renderPhotos(rideId);
    });
    els.detailPhotos.appendChild(fig);
  }
  if (rows.some((r) => r.source == null)) {
    const note = document.createElement('p');
    note.className = 'note';
    note.style.gridColumn = '1 / -1';
    note.textContent = 'Las fotos "Sin ubicar" no aparecen en el recorrido 3D.';
    els.detailPhotos.appendChild(note);
  }
}

// velocidad instantánea por punto (km/h), suavizada en 5 puntos
function pointSpeeds(points) {
  const raw = new Array(points.length).fill(0);
  for (let i = 1; i < points.length; i++) {
    const dt = (points[i].t - points[i - 1].t) / 3600000;
    if (dt > 0) raw[i] = Math.min(60, haversine(points[i - 1], points[i]) / 1000 / dt);
  }
  return raw.map((_, i) => {
    const from = Math.max(0, i - 2), to = Math.min(raw.length, i + 3);
    let sum = 0;
    for (let j = from; j < to; j++) sum += raw[j];
    return sum / (to - from);
  });
}

// --- recorrido 3D -----------------------------------------------------------
let fly = null;
const clock = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

function setPlaying(on) {
  if (!fly) return;
  fly.playing = on;
  fly.last = 0;
  els.flyIcoPlay.toggleAttribute('hidden', on);
  els.flyIcoPause.toggleAttribute('hidden', !on);
  els.flyPlay.setAttribute('aria-label', on ? 'Pausar' : 'Reproducir');
  if (on && fly.p >= 1) fly.p = 0;
}

function renderFly() {
  if (!fly) return;
  const c = cameraAt(fly.points, fly.cum, fly.p);
  mapView.camera(c);
  els.flyScrub.value = Math.round(fly.p * 1000);
  els.flyKm.textContent = fmtNum(c.km, 2);
  els.flyTime.textContent = clock(fly.points[c.index].t - fly.points[0].t);
  els.flySpeed.textContent = Math.round(fly.speeds[Math.min(c.index, fly.speeds.length - 1)] ?? 0);
  els.flyEle.textContent = c.ele != null ? Math.round(c.ele).toLocaleString('es-CL') : '—';
  // Foto activa: la que está en el punto de la cámara (ventana de 6 % del recorrido)
  const ph = fly.photos.find((x) => fly.p >= x.p && fly.p < x.p + 0.06);
  if (ph && fly.shownId !== ph.id) {
    fly.shownId = ph.id;
    els.flyPhotoImg.src = ph.url;
    els.flyPhotoCap.textContent = SOURCE_LABEL[ph.source] ?? '';
    els.flyPhoto.hidden = false;
  } else if (!ph && fly.shownId) {
    fly.shownId = null;
    els.flyPhoto.hidden = true;
  }
}

function flyTick(now) {
  if (!fly) return;
  if (fly.playing && fly.last) {
    fly.p = Math.min(1, fly.p + (now - fly.last) / fly.duration);
    if (fly.p >= 1) setPlaying(false);
  }
  fly.last = now;
  renderFly();
  fly.raf = requestAnimationFrame(flyTick);
}

async function openFlyover() {
  const ride = getRide(openId);
  if (!ride || ride.points.length < 2) {
    toast('Este ride no tiene recorrido suficiente para verlo en 3D');
    return;
  }
  const cum = cumulativeM(ride.points);
  const total = cum[cum.length - 1] || 1;
  const photos = (await listPhotos(ride.id))
    .filter((r) => r.idx != null)
    .map((r) => ({ ...r, p: cum[r.idx] / total, url: URL.createObjectURL(r.blob) }));
  fly = {
    ride,
    points: ride.points,
    cum,
    speeds: pointSpeeds(ride.points),
    duration: durationForKm(total / 1000) * 1000,
    p: 0,
    playing: false,
    last: 0,
    raf: 0,
    photos,
    shownId: null,
  };
  els.flyName.textContent = ride.name;
  els.flyPhoto.hidden = true;
  document.body.dataset.mode = 'flyover';
  els.fly.hidden = false;
  els.detail.hidden = true;
  mapView.setTerrain(true);
  setPlaying(true);
  fly.raf = requestAnimationFrame(flyTick);
}

function closeFlyover() {
  if (!fly) return;
  cancelAnimationFrame(fly.raf);
  fly.photos.forEach((ph) => URL.revokeObjectURL(ph.url));
  fly = null;
  document.body.dataset.mode = '';
  els.fly.hidden = true;
  mapView.setTerrain(false);
  if (openId) openRide(openId);
}

// --- estudio de video ---------------------------------------------------------
let studio = null;

function showStudioStep(step) {
  for (const s of ['pick', 'run', 'done']) $(`#studio-${s}`).hidden = s !== step;
  $('#studio-err').hidden = true;
}

async function updateStudioEstimate() {
  if (!studio) return;
  try {
    const photos = (await listPhotos(studio.ride.id)).filter((p) => p.idx != null);
    const tl = buildTimeline(studio.ride.points, { photos });
    const n = photos.length;
    $('#studio-est').textContent = `Video de ${Math.round(tl.duration)} s en 1080p, con mapa satelital en 3D${n ? ` y ${n} foto${n === 1 ? '' : 's'} del recorrido` : ''}. Necesita conexión para cargar el mapa.`;
  } catch {
    $('#studio-est').textContent = '';
  }
}

function openStudio() {
  const ride = getRide(openId);
  if (!ride || ride.points.length < 2) {
    toast('Este ride no tiene recorrido suficiente para un video');
    return;
  }
  studio = { ride };
  $('#studio-title').textContent = ride.name;
  showStudioStep('pick');
  $('#studio').hidden = false;
  updateStudioEstimate();
}

function closeStudio() {
  if (!studio) return;
  studio.abort?.abort();
  if (studio.url) URL.revokeObjectURL(studio.url);
  $('#studio-video').removeAttribute('src');
  studio = null;
  $('#studio').hidden = true;
}

async function startVideo() {
  if (!studio) return;
  const format = document.querySelector('input[name="studio-format"]:checked')?.value || 'vertical';
  const spec = FORMATS[format];
  const prev = $('#studio-preview');
  const scale = 384 / Math.max(spec.w, spec.h);
  prev.width = Math.round(spec.w * scale);
  prev.height = Math.round(spec.h * scale);
  const pctx = prev.getContext('2d');
  pctx.fillStyle = '#000';
  pctx.fillRect(0, 0, prev.width, prev.height);
  $('#studio-bar').style.width = '0%';
  $('#studio-pct').textContent = 'Preparando mapa…';
  showStudioStep('run');
  const abort = new AbortController();
  studio.abort = abort;
  let lock = null;
  try {
    lock = await navigator.wakeLock?.request('screen');
  } catch {
    /* sin bloqueo de pantalla: sigue igual */
  }
  let last = 0;
  try {
    const photos = await listPhotos(studio.ride.id);
    const result = await renderRideVideo({
      ride: studio.ride,
      metrics: computeMetrics(studio.ride.points, { weightKg }),
      weightKg,
      photos,
      format,
      signal: abort.signal,
      onProgress: (p, canvas) => {
        const pct = Math.floor(p * 100);
        $('#studio-bar').style.width = `${pct}%`;
        $('#studio-pct').textContent = `${pct} %`;
        const now = performance.now();
        if (now - last > 150) {
          pctx.drawImage(canvas, 0, 0, prev.width, prev.height);
          last = now;
        }
      },
    });
    if (!studio) return;
    studio.result = result;
    studio.url = URL.createObjectURL(result.blob);
    $('#studio-video').src = studio.url;
    showStudioStep('done');
  } catch (err) {
    if (!studio) return;
    showStudioStep('pick');
    if (err?.name !== 'AbortError') {
      $('#studio-err').textContent = err?.message || 'No se pudo crear el video';
      $('#studio-err').hidden = false;
    }
  } finally {
    lock?.release?.().catch(() => {});
    if (studio) studio.abort = null;
  }
}

async function shareVideo() {
  const r = studio?.result;
  if (!r) return;
  const file = new File([r.blob], r.fileName, { type: 'video/mp4' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: studio.ride.name });
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  downloadBlob(r.blob, r.fileName);
}

let openId = null;
function openRide(id) {
  const ride = getRide(id);
  if (!ride) return;
  openId = id;
  const m = computeMetrics(ride.points, { weightKg });
  const hora = (t) => new Date(t).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  const dia = new Date(ride.startedAt).toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short' });
  els.detailMeta.textContent = `${hora(ride.startedAt)}–${hora(ride.endedAt || ride.startedAt)} · ${dia} · ${weightKg} kg`;
  const rows = [
    [fmtKm(m.distanceM), 'km'],
    [formatDuration(Math.min(ride.activeMs || Infinity, m.movingMs) || ride.activeMs || m.movingMs), 'tiempo de entrenamiento'],
    [fmtNum(m.avgKmh), 'km/h promedio'],
    [Math.round(m.kcal).toLocaleString('es-CL'), 'kcal activas'],
    [Math.round(m.kcalTotal).toLocaleString('es-CL'), 'kcal totales'],
    [m.minEle != null ? `${Math.round(m.minEle)}–${Math.round(m.maxEle)} m` : '—', 'altitud'],
    [fmtNum(m.maxKmh), 'km/h máxima'],
    [fmtPace(m.paceMinPerKm), 'min/km'],
    m.measuredPowerW != null
      ? [`${Math.round(m.measuredPowerW)} W`, 'potencia medida']
      : [m.avgPowerW != null ? `${Math.round(m.avgPowerW)} W` : '—', 'potencia estimada'],
    ...(m.avgHr != null ? [[`${Math.round(m.avgHr)}`, 'pulso prom. lpm'], [`${Math.round(m.maxHr)}`, 'pulso máx. lpm']] : []),
    ...(m.avgCad != null ? [[`${Math.round(m.avgCad)}`, 'cadencia rpm']] : []),
    ...(m.maxPowerW != null ? [[`${Math.round(m.maxPowerW)} W`, 'potencia máx.']] : []),
    [`+${Math.round(m.climbM)} m`, 'subida'],
    [`${m.descentM >= 0.5 ? '−' : ''}${Math.round(m.descentM)} m`, 'bajada'],
    [m.avgAccuracyM != null ? `±${Math.round(m.avgAccuracyM)} m` : '—', 'precisión GPS'],
    [formatDuration(m.elapsedMs), 'total con pausas'],
    [ride.points.length.toLocaleString('es-CL'), 'puntos GPS'],
  ];
  els.detailName.textContent = ride.name;
  els.detailStats.innerHTML = rows.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('');
  const prof = elevationPath(ride.points, 400, 90);
  const profHtml = prof
    ? `<div class="pf-head"><span>Altitud</span><span>${Math.round(prof.minE)} a ${Math.round(prof.maxE)} m</span></div>
       <svg class="profile" viewBox="0 0 400 90" preserveAspectRatio="none" role="img" aria-label="Perfil de altitud del recorrido">
         <defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d4ff3c" stop-opacity=".45"/><stop offset="1" stop-color="#d4ff3c" stop-opacity="0"/></linearGradient></defs>
         <path d="${prof.area}" fill="url(#pg)"/>
         <path d="${prof.line}" fill="none" stroke="#d4ff3c" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
       </svg>`
    : '';
  const legendHtml = '<div class="sec-h">Ruta por velocidad</div><div class="legend"><span>5 km/h</span><i></i><span>35+ km/h</span></div>';
  els.detailProfile.innerHTML = legendHtml + profHtml + fiveKmHtml(ride, m) + splitsHtml(ride.points) + climbsHtml(ride.points);
  els.detail.hidden = false;
  renderPhotos(ride.id);
  mapView.setTrack(ride.points);
  mapView.setEnds(ride.points);
  mapView.fitTrack(ride.points);
}

function closeDetail() {
  openId = null;
  els.detail.hidden = true;
}

// Descarga un archivo desde el navegador.
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportOpen() {
  const ride = getRide(openId);
  if (!ride) return;
  const gpx = toGpx(ride.points, { name: ride.name });
  downloadBlob(new Blob([gpx], { type: 'application/gpx+xml' }), `${ride.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'ride'}.gpx`);
  toast('GPX exportado');
}

// Tarjeta PNG: en el teléfono abre el menú para compartir; en el escritorio la descarga.
async function shareOpen() {
  const ride = getRide(openId);
  if (!ride) return;
  try {
    const m = computeMetrics(ride.points, { weightKg });
    const blob = await shareCardBlob(ride, m, { weightKg });
    const file = new File([blob], shareFileName(ride.name), { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: ride.name });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }
    downloadBlob(blob, file.name);
    toast('Tarjeta guardada');
  } catch {
    toast('No se pudo crear la tarjeta', 4000);
  }
}

function removeOpen() {
  if (!openId) return;
  if (!confirm('¿Eliminar este ride? No se puede deshacer.')) return;
  deleteRidePhotos(openId).catch(() => {});
  deleteRide(openId);
  closeDetail();
  renderRides();
  toast('Ride eliminado');
}

// Lee GPX, TCX o FIT según el contenido (no según la extensión, que a veces viene mal).
async function readRideFile(file) {
  const buf = await file.arrayBuffer();
  if (isFit(buf)) return parseFit(buf);
  const text = new TextDecoder().decode(buf);
  if (isTcx(text)) return parseTcx(text);
  return parseGpx(text);
}

// Los relojes graban un punto por segundo: se guarda uno cada 2 s para no llenar el almacenamiento.
function thinPoints(points, minGapMs = 2000) {
  if (points.length <= 5000) return points;
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    if (points[i].t - out[out.length - 1].t >= minGapMs) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

async function importFile(file) {
  try {
    const all = await readRideFile(file);
    if (all.length < 2) throw new Error('sin puntos');
    const points = thinPoints(all);
    const metrics = computeMetrics(points);
    const t0 = points.find((p) => p.t)?.t ?? Date.now();
    const ride = {
      id: newRideId(),
      name: file.name.replace(/\.(gpx|tcx|fit)$/i, '') || 'Ride importado',
      startedAt: t0,
      endedAt: points.at(-1).t ?? t0,
      activeMs: metrics.movingMs,
      metrics,
      points,
      source: 'imported',
    };
    if (!saveRide(ride)) throw new Error('almacenamiento lleno');
    renderRides();
    openRide(ride.id);
    toast('Ride importado');
  } catch {
    toast('Ese archivo no tiene un recorrido válido (GPX, TCX o FIT con GPS)', 4500);
  }
}

// --- eventos ----------------------------------------------------------------
els.start.addEventListener('click', startRide);
els.pause.addEventListener('click', pauseRide);
els.stop.addEventListener('click', openFinish);
$('#finish-save').addEventListener('click', () => {
  closeFinish();
  stopRide();
});
$('#finish-resume').addEventListener('click', () => {
  closeFinish();
  startRide();
});
$('#finish-discard').addEventListener('click', (e) => {
  const b = e.currentTarget;
  if (!b.dataset.armed) {
    b.dataset.armed = '1';
    b.textContent = 'Toca otra vez para descartar (no se puede deshacer)';
    return;
  }
  closeFinish();
  discardRide();
});
els.recoverYes.addEventListener('click', recoverDraft);
els.recoverNo.addEventListener('click', discardDraft);
els.detailClose.addEventListener('click', closeDetail);
els.detailShare.addEventListener('click', shareOpen);
els.detailFly.addEventListener('click', openFlyover);
$('#detail-video').addEventListener('click', openStudio);
$('#studio-close').addEventListener('click', closeStudio);
$('#studio-go').addEventListener('click', startVideo);
$('#studio-cancel').addEventListener('click', () => studio?.abort?.abort());
$('#studio-again').addEventListener('click', () => showStudioStep('pick'));
$('#studio-save').addEventListener('click', () => studio?.result && downloadBlob(studio.result.blob, studio.result.fileName));
$('#studio-share').addEventListener('click', shareVideo);
document.querySelectorAll('input[name="studio-format"]').forEach((r) => r.addEventListener('change', updateStudioEstimate));
els.flyClose.addEventListener('click', closeFlyover);
els.flyPlay.addEventListener('click', () => setPlaying(!fly.playing));
els.flyScrub.addEventListener('input', () => {
  if (!fly) return;
  fly.p = Number(els.flyScrub.value) / 1000;
  fly.last = 0;
  renderFly();
});
els.photoInput.addEventListener('change', async (e) => {
  const files = [...(e.target.files || [])];
  e.target.value = '';
  if (!files.length || !openId) return;
  const ride = getRide(openId);
  if (!ride) return;
  toast('Agregando fotos…', 2500);
  const res = await addPhotos({ id: ride.id, startedAt: ride.startedAt, endedAt: ride.endedAt }, ride.points, files);
  const ok = res.filter((r) => r.ok).length;
  const bad = res.length - ok;
  toast(bad ? `${ok} agregadas, ${bad} no se pudieron leer (${res.find((r) => !r.ok).reason})` : `${ok} foto${ok === 1 ? '' : 's'} agregada${ok === 1 ? '' : 's'}`, 4500);
  renderPhotos(ride.id);
});
els.detailExport.addEventListener('click', exportOpen);
els.detailDelete.addEventListener('click', removeOpen);
els.importInput.addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (f) importFile(f);
  e.target.value = '';
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && fly) closeFlyover();
  else if (e.key === 'Escape' && !els.detail.hidden) closeDetail();
});

els.locate.addEventListener('click', () => locateMe());
locateMe({ quiet: true });

els.grip.addEventListener('click', () => {
  const collapsed = els.sheet.classList.toggle('collapsed');
  els.grip.setAttribute('aria-expanded', String(!collapsed));
});

setControls('idle');
setStatus('idle', 'Listo');
renderRides();
showRecover();

window.addEventListener('offline', () => toast('Sin conexión: el mapa usa las zonas que ya viste', 4000));
window.addEventListener('online', () => toast('Conexión restablecida'));

// --- taller: guías, averías en ruta, seguridad y cursos ----------------------
function renderWorkshop() {
  const root = document.getElementById('workshop');
  if (!root) return;
  const body = (lv) => {
    if (lv.items) {
      return lv.items.map((it) => `<div class="ws-item"><h4>${it.title}</h4><ol>${it.steps.map((s) => `<li>${s}</li>`).join('')}</ol>${it.tip ? `<p class="ws-tip">${it.tip}</p>` : ''}${it.videos ? `<ul class="ws-links">${it.videos.map((v) => `<li><a href="${v.url}" target="_blank" rel="noopener">${v.label}</a></li>`).join('')}</ul>` : ''}</div>`).join('');
    }
    if (lv.checklist) {
      return `<ul class="ws-check">${lv.checklist.map((c) => `<li>${c}</li>`).join('')}</ul>`;
    }
    return `<ul class="ws-links">${lv.courses.map((c) => `<li><a href="${c.url}" target="_blank" rel="noopener">${c.title}</a><span>${c.provider}</span></li>`).join('')}</ul>`;
  };
  root.innerHTML = '<div class="photo-head"><span class="sec-h">Taller</span></div>'
    + LEVELS.map((lv) => `<details class="ws-level"><summary>${lv.label}</summary>${body(lv)}</details>`).join('');
}
renderWorkshop();
