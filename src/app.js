// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Punto de entrada: conecta la interfaz con grabación, métricas, mapa y almacenamiento.
window.__rodadaReady = true; // el diagnóstico de index.html avisa si esto nunca llega
import { computeMetrics, formatDuration, fmtPace, haversine, DEFAULT_WEIGHT_KG, GAP_RIDE_KMH, MAX_GAP_ACCURACY_M } from './metrics.js';
import { elevationPath } from './profile.js';
import { splitsFor, detectClimbs } from './analysis.js';
import { LEVELS } from './workshop.js';
import { renderRideVideo, FORMATS } from './studio.js';
import { buildTimeline } from './cinema.js';
import { rideMetrics, suggestCompletion, buildExtra, suggestStart, buildExtraStart, extraTotals } from './complete.js';
import { rideEffort, hrSeries, hrMaxFor, zoneOf, ZONES, rpeFromScore, rpeLevel, RPE_TEXT, clampRpe } from './effort.js';
import { AWARDS, awardById, earnedAwards, newAwards, nextAwards } from './awards.js';
import { connectHrm, hasBluetooth } from './hrm.js';
import { weekStart, weeklyTotals, streakWeeks, weekInsight, fastestWindow, personalRecords, newRecords, RECORDS, loadSeries, loadStatus, sessionLoad, formSeries, formStatus } from './progress.js';
import { monthKey, monthRange, monthName, suggestTargets, challengeProgress, paceFor } from './challenges.js';
import { newBike, partsStatus, newAlerts } from './bike.js';
import { buildSegments, matchEffort, segmentBoard, segmentName, LiveSegments } from './segments.js';
import { PLAN_GOALS, goalById, baseFrom, planStatus, weekMonday } from './plan.js';
import { FallDetector, locationMessage, smsLink } from './safety.js';
import { forecastUrl, parseForecast, rideAdvice, cardinal, bearing, relativeWind } from './weather.js';
import { pickVoice, spanishVoices, voiceLabel } from './voice.js';
import { mergeRides, mergeCandidates } from './merge.js';
import { Radio, radioIds, RADIO_VOICES } from './radio.js';
import { RadioPlayer } from './radioplayer.js';
import { GOALS, SPLIT_M, splitReport, recommend, splitVoice, nextTraining, clockText, spokenDuration } from './training.js';
import { cameraAt, cumulativeM, durationForKm, nearestIndex } from './flyover.js';
import { addPhotos, addClip, listPhotos, deletePhoto, deleteRidePhotos, movePhotos, liveRideKey, photoRideIds } from './photos.js';
import { saveVideo, listVideos, deleteVideo, deleteRideVideos } from './videos.js';
import { toGpx, parseGpx } from './gpx.js';
import { parseFit, isFit } from './fit.js';
import { parseTcx, isTcx } from './tcx.js';
import { Recorder } from './recorder.js';
import { isMoving, shouldAutoPause } from './motion.js';
import { rideReport, mmss } from './report.js';
import { turnPoint } from './routeline.js';
import { snapRide, displayPoints, displayRide, remapIndex, checkToken } from './snap.js';
import { trashRide, listTrash, getTrashed, removeTrashed, purgeTrash } from './trash.js';
import {
  listRides, getRide, saveRide, deleteRide, newRideId,
  saveDraft, loadDraft, loadDraftMirror, clearDraft, getWeight, setWeight, getGoal, setGoal, getVoice, setVoice, getAutoPause, setAutoPause,
  initStore, onStoreError, syncMirror, stashRide, rideSaved, storeUnavailable, backupData, restoreBackup, getHrMax, setHrMax,
} from './store.js';
import { createMap } from './map.js';
import { backupDue, backupAgeText } from './backup.js';
import { shareCardBlob, achievementsCardBlob, medalBoardBlob, shareFileName } from './share.js';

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
  detailVideos: $('#detail-videos'),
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
let autoPauseOn = getAutoPause();
let autoPaused = false;
let lastMoveAt = 0;   // performance.now() del último avance real
let lastPointAt = 0;  // performance.now() del último punto que entregó el GPS
let startedAt = 0;
let tickTimer = 0;
let lastRender = 0;
let wakeLock = null;

// Si el mapa no puede iniciarse (la librería no cargó o el teléfono no tiene WebGL),
// la app sigue funcionando sin él: se puede grabar igual.
const noMap = () => new Proxy(function () {}, { get: (_, k) => (k === 'map' ? noMap() : () => undefined), apply: () => undefined });
let mapView;
try {
  mapView = createMap($('#map'), { maplibregl: window.maplibregl });
} catch (err) {
  console.warn('Mapa no disponible:', err);
  mapView = noMap();
  document.body.dataset.nomap = '1';
}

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
if (!GOALS[goal.type]) goal = { type: 'none' }; // una meta desconocida no puede impedir finalizar
let voiceOn = getVoice();
const RADIO_KEY = 'ciclo:cheer'; // el nombre viene de la antigua voz de ánimo: así se respeta lo que eligió el rider
let radioOn = (() => { try { return localStorage.getItem(RADIO_KEY) !== 'off'; } catch { return true; } })();
const RADIO_VOICE_KEY = 'ciclo:radio-voz';
let radioVoice = (() => { try { const v = localStorage.getItem(RADIO_VOICE_KEY); return Object.hasOwn(RADIO_VOICES, v) ? v : 'el'; } catch { return 'el'; } })();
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
  $('#cheer-toggle').setAttribute('aria-pressed', String(radioOn));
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

// Voz de los avisos: la que eligió el rider o, si no, la mejor en español latinoamericano.
const VOICE_KEY = 'ciclo:voice-name';
function currentVoice() {
  if (!('speechSynthesis' in window)) return null;
  return pickVoice(speechSynthesis.getVoices(), localStorage.getItem(VOICE_KEY));
}

// iPhone solo deja hablar después de un toque en la pantalla. Tras una recuperación automática
// (sin toque) se habilita la voz con el primer toque, sea cual sea.
function unlockVoice() {
  try { speechSynthesis.speak(new SpeechSynthesisUtterance(' ')); } catch { /* sin voz */ }
}
function unlockVoiceOnTouch() {
  if (!('speechSynthesis' in window)) return;
  const unlock = () => {
    unlockVoice();
    document.removeEventListener('pointerdown', unlock, true);
  };
  document.addEventListener('pointerdown', unlock, true);
}

let saying = null; // se conserva hasta la próxima frase: Safari puede cortar la que nadie retiene
let spokeAt = -Infinity;
function speak(text, { force = false } = {}) {
  if ((!voiceOn && !force) || !('speechSynthesis' in window)) return;
  radioPlayer.hush(); // los avisos mandan: la radio se calla
  spokeAt = performance.now();
  try {
    const v = currentVoice();
    saying = new SpeechSynthesisUtterance(text);
    saying.lang = v ? v.lang.replace('_', '-') : 'es-419';
    if (v) saying.voice = v;
    saying.rate = 1.02;
    speechSynthesis.cancel();
    speechSynthesis.speak(saying);
  } catch { /* sin voz disponible */ }
}
// recién pedido, el aviso puede tardar un instante en figurar como "hablando"
const voiceBusy = () => 'speechSynthesis' in window && (performance.now() - spokeAt < 600 || speechSynthesis.speaking || speechSynthesis.pending);
const radioPlayer = new RadioPlayer({ ids: radioIds, voice: radioVoice, speaking: voiceBusy });

function renderVoicePick() {
  const sel = $('#voice-pick');
  if (!sel || !('speechSynthesis' in window)) return;
  const list = spanishVoices(speechSynthesis.getVoices());
  $('#voice-row').hidden = list.length < 1;
  const saved = localStorage.getItem(VOICE_KEY);
  const auto = pickVoice(list, null);
  sel.innerHTML = `<option value="">Automática${auto ? ` (${voiceLabel(auto)})` : ''}</option>`
    + list.map((v) => `<option value="${v.name.replace(/"/g, '&quot;')}">${voiceLabel(v)}</option>`).join('');
  sel.value = saved && list.some((v) => v.name === saved) ? saved : '';
}
if ('speechSynthesis' in window) {
  renderVoicePick();
  speechSynthesis.addEventListener?.('voiceschanged', renderVoicePick);
  $('#voice-pick').addEventListener('change', (e) => {
    if (e.target.value) localStorage.setItem(VOICE_KEY, e.target.value);
    else localStorage.removeItem(VOICE_KEY);
    speak('Kilómetro cinco. Vas a veinticinco kilómetros por hora.', { force: true });
  });
  $('#voice-test').addEventListener('click', () => speak('Kilómetro cinco. Vas a veinticinco kilómetros por hora.', { force: true }));
}

// ---------- Radio de equipo: frases grabadas según lo que pasa en el ride ----------
const LAST_KM_KEY = 'ciclo:radio-km'; // qué frase de último km sonó en el ride anterior: se turnan
const newRadio = () => new Radio({ lastKm: (() => { try { return localStorage.getItem(LAST_KM_KEY); } catch { return null; } })() });
let radio = newRadio();
$('#cheer-toggle').addEventListener('click', () => {
  radioOn = !radioOn;
  try { localStorage.setItem(RADIO_KEY, radioOn ? 'on' : 'off'); } catch { /* sin almacenamiento */ }
  renderGoalForm();
  if (radioOn) {
    radioPlayer.unlock();
    sayRadio(radio.start(Date.now()));
    saveRadioVoice();
    toast('Radio activada. ¿No la escuchas? Sube el volumen y quita el modo silencio.', 4500);
  } else {
    if (recorder.state === 'recording') radioPlayer.stop();
    else radioPlayer.rest();
    toast('Radio desactivada');
  }
});

$('#radio-voz').value = radioVoice;
$('#radio-voz').addEventListener('click', () => radioPlayer.unlock()); // en iPhone habilita el toque, no el cambio
$('#radio-voz').addEventListener('change', (e) => {
  radioVoice = Object.hasOwn(RADIO_VOICES, e.target.value) ? e.target.value : 'el';
  try { localStorage.setItem(RADIO_VOICE_KEY, radioVoice); } catch { /* sin almacenamiento */ }
  radioPlayer.setVoice(radioVoice);
  radioPlayer.unlock();
  // muestra, aunque la radio esté apagada
  radioPlayer.play('salida-0').then((ok) => { if (!ok) toast('Todavía no puedo tocar esa voz: revisa tu conexión.', 4000); });
  saveRadioVoice();
});

// Guarda en el teléfono las frases de la voz elegida, para que suenen sin señal.
function saveRadioVoice() {
  if (!radioOn || !('serviceWorker' in navigator)) return;
  const urls = radioIds(radioVoice).map((id) => new URL(radioPlayer.url(id, radioVoice), location.href).href);
  navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: 'radio', urls })).catch(() => {});
}
// después de abrir, sin competir con el mapa; el saludo queda decodificado para sonar apenas se toque Iniciar
setTimeout(() => part('radio', () => {
  if (!radioOn) return;
  saveRadioVoice();
  radioPlayer.has('salida-0');
}), 2500);

const radioOk = () => radioOn && !autoPaused && $('#fall').hidden;
function sayRadio(id) {
  const from = radio;
  radioPlayer.play(id, { ok: radioOk }).then((played) => {
    if (!played) from.undo();
    else if (id === 'real-1' || id === 'faltan-2') try { localStorage.setItem(LAST_KM_KEY, id); } catch { /* sin almacenamiento */ }
  });
}

// Partida: saluda la radio en vez de la voz sintética, si de verdad puede sonar ya. Si no, va el aviso de siempre.
const HELLO_MS = 1200;
function greet(text) {
  let answered = false;
  const spoken = () => { if (!answered) { answered = true; if (recorder.state === 'recording') speak(text); } };
  try {
    // el aviso puede salir recién en un segundo, ya fuera del toque: la voz se habilita ahora o iPhone la calla todo el ride
    if (voiceOn && 'speechSynthesis' in window) { unlockVoice(); speechSynthesis.cancel(); }
    const from = radio;
    const id = from.start(Date.now());
    radioPlayer.stop();
    radioPlayer.unlock();
    radioPlayer.play(id, { ok: radioOk, waitMs: HELLO_MS }).then((played) => { if (!played) { from.undo(); spoken(); } });
  } catch { spoken(); }
}

function radioTick(points, m) {
  if (recorder.state !== 'recording' || autoPaused || !$('#fall').hidden) return;
  const id = radio.next({
    points, m, goal, pct: goalProgress(goal, m), splits: liveSplits, hrMax: hrMaxFor({ hrMax }), now: Date.now(),
    // apagada también lleva la cuenta: al encenderla no dice lo que ya pasó
    busy: !radioOn || radioPlayer.busy || voiceBusy() || !radioPlayer.ready(),
    can: (c) => radioPlayer.has(c),
  });
  if (id) sayRadio(id);
}

function resetCoach(points = []) {
  liveSplits = splitReport(points, { weightKg, hrMax: hrMaxFor({ hrMax }) }).filter((s) => !s.partial);
  announced = liveSplits.length;
  radio = newRadio();
  if (points.length) part('radio', () => {
    const m = computeMetrics(points, { weightKg });
    radio.resume({ points, m, goal, pct: goalProgress(goal, m), splits: liveSplits, now: Date.now() });
  });
}

// Tarjeta del entrenador: último tramo de 5 km, avance del objetivo y recomendación.
function renderCoach(m, points) {
  if (!startedAt) {
    els.coach.hidden = true;
    return;
  }
  // los tramos se recalculan solo al cruzar cada 5 km
  if (Math.floor(m.distanceM / SPLIT_M) > liveSplits.length) {
    liveSplits = splitReport(points, { weightKg, hrMax: hrMaxFor({ hrMax }) }).filter((s) => !s.partial);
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
  $('#sp-text').textContent = `${s.intensityLabel ? `Esfuerzo del tramo: ${s.intensityLabel.toLowerCase()}. ` : ''}${rec.text}`;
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

function checkAutoPause() {
  // con la pantalla apagada no se decide nada: al volver, resolveHidden ve qué pasó en el hueco
  if (!autoPauseOn || autoPaused || recorder.state !== 'recording' || !lastMoveAt || hidden || document.hidden) return;
  // solo con evidencia: puntos que siguen llegando sin avance. Si el GPS se calla (Safari lo hace
  // a menudo mientras pedaleas), no se pausa: el silencio no prueba que estés detenido.
  if (!shouldAutoPause({ lastMoveAt, lastPointAt, pauseMs: AUTO_PAUSE_MS })) return;
  const now = performance.now();
  // el tiempo detenido no cuenta: se suma solo hasta el último avance
  activeMs += Math.max(0, lastMoveAt - activeSince);
  activeSince = now;
  setAutoPaused(true);
  setStatus('idle', 'Pausa automática');
  updateClock();
  speak('Pausa automática.');
}

// Guarda el ride en curso para no perderlo si la página se cierra o se recarga.
let draftWarned = false;
function persistDraft() {
  if (!startedAt || !recorder.points.length) return;
  const ok = saveDraft({ startedAt, activeMs: Math.round(currentActiveMs()), points: recorder.points, goal, state: recorder.state, diag });
  // si no se puede guardar el borrador, el ride se pierde al cerrar la página: avisar una vez
  if (!ok && !draftWarned) {
    draftWarned = true;
    toast('No puedo guardar el ride en curso: revisa el espacio del teléfono y guarda el ride pronto.', 7000);
  }
}

// Caja negra: qué pasó con el GPS y con la pantalla durante el ride (sin ubicaciones). Se guarda con el ride
// para saber la causa exacta si algo falla en la calle.
let diag = [];
function note(what) {
  const last = diag[diag.length - 1];
  if (last && last.what === what) { last.n += 1; last.to = Date.now(); return; }
  diag.push({ at: Date.now(), what: String(what).slice(0, 160), n: 1 });
  if (diag.length > 80) diag.splice(1, 1);
}
// Cada parte de la pantalla va por separado: si una falla, las demás (y la grabación) siguen.
function part(name, fn) {
  try { return fn(); } catch (err) {
    console.warn(`Falló ${name}:`, err);
    note(`falla ${name}: ${err?.message || err}`);
    return undefined;
  }
}

const recorder = new Recorder({
  onPoint(point, all) {
    if (gpsLost) gpsBack();
    part('detención', () => noticeStop(true));
    // pulso del pulsómetro Bluetooth, si hay una lectura reciente
    if (liveHr && performance.now() - liveHr.at < 5000) point.hr = liveHr.bpm;
    part('hueco', () => resolveHidden(point));
    lastPointAt = performance.now();
    if (startedAt) {
      part('segmentos', () => liveSegmentsFeed(point));
      part('caídas', () => feedFallSpeed(all));
    }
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
    if (!restOn && !document.hidden) part('mapa', () => {
      mapView.setHere(point);
      if (all.length === 1) mapView.followHere(point);
    });
    const now = performance.now();
    if (now - lastRender > 1000) {
      lastRender = now;
      renderLive(all);
    }
    els.accuracy.textContent = point.acc != null ? `±${Math.round(point.acc)} m` : '—';
    // con mala precisión los km esperan un punto mejor (y entonces suman lo recorrido): que se sepa
    if (!autoPaused) setStatus(point.acc > 30 ? 'wait' : 'ok', point.acc > 30 ? `Señal débil ±${Math.round(point.acc)} m` : 'GPS activo');
  },
  onError(msg, code) {
    note(`error GPS ${code ?? ''}`);
    setStatus('error', 'Sin GPS');
    if (!gpsLost) toast(msg, 4500);
  },
  onDraft: persistDraft,
  onFault: (err) => note(`falla: ${err?.message || err}`),
});

// ---------- Vigilante del GPS ----------
// Si el iPhone deja de enviar la ubicación, se vuelve a pedir sola y el rider se entera: nunca más
// "GPS activo" con los km pegados. Al volver la señal, el tramo sin datos se suma en línea recta.
const GPS_LOST_MS = 15000;
let gpsLost = false;
function gpsBack() {
  gpsLost = false;
  note('GPS volvió');
  if (autoPaused) setStatus('idle', 'Pausa automática'); // seguía diciendo "Sin GPS" hasta volver a moverte
  document.body.classList.remove('gpslost');
  if (restOn) updateRestClock();
  if (voiceOn) speak('GPS recuperado. Sigo grabando.');
}
function watchGps() {
  if (recorder.state !== 'recording' || document.hidden) return;
  const again = recorder.watchdog({ steady: autoPaused });
  if (again) note('GPS en silencio: se pidió de nuevo');
  const s = Math.floor(recorder.silentMs() / 1000);
  // recién de vuelta en la app: se le da un momento al GPS, sin tapar el aviso de que estuvo detenida
  if (hidden?.back && Date.now() - hidden.back < GPS_LOST_MS) {
    if (!gpsLost) setStatus('wait', 'Buscando señal GPS…');
    return;
  }
  // Detenido en un semáforo, el iPhone puede cortar el GPS porque te cree quieto. Se pide de nuevo en
  // silencio cada 12 s, para que al pedalear el ride se reanude solo; no se alarma al rider.
  if (s * 1000 < GPS_LOST_MS || (autoPaused && s < 90)) return;
  if (!gpsLost) {
    gpsLost = true;
    document.body.classList.add('gpslost');
    if (recorder.points.length) {
      navigator.vibrate?.([200, 100, 200]);
      speak('Se cortó el GPS. Lo estoy recuperando.');
    }
    persistDraft();
  }
  setStatus('error', `Sin GPS ${s} s`);
  if (restOn) $('#rest-state').textContent = `Sin GPS hace ${s} s · recuperando`;
}
// Si la pantalla se congela, este pulso llega tarde: queda anotado cuánto duró y si la app estaba a la vista.
let beatAt = Date.now();
let beatShown = !document.hidden;
let beatActive = 0;
// El teléfono detuvo la app sin avisar (no hubo "pantalla apagada"): se trata igual que una salida.
// Lo nota el pulso o el primer punto que llegue, lo que ocurra antes. `fresh`: ya hay un punto nuevo en la lista.
function noticeStop(fresh = false) {
  if (recorder.state !== 'recording' || hidden || Date.now() - beatAt < 21000) return false;
  hidden = { at: beatAt, activeMs: beatActive, last: recorder.points[recorder.points.length - (fresh ? 2 : 1)] || null };
  lastMoveAt = performance.now();
  returnFromStop();
  keepAwake(true);
  return true;
}
setInterval(() => {
  const now = Date.now();
  const late = now - beatAt - 1000;
  if (noticeStop()) recorder.rearm();
  if (late > 4000 && recorder.state !== 'idle') note(`pantalla sin responder ${Math.round(late / 1000)} s (${beatShown && !document.hidden ? 'a la vista' : 'oculta'}, ${recorder.points.length} puntos)`);
  beatAt = now;
  beatShown = !document.hidden;
  beatActive = currentActiveMs();
  part('vigilante', watchGps);
}, 1000);
// al volver a la app se pide el GPS de nuevo, sin esperar a notar que está mudo
window.addEventListener('pageshow', (e) => { if (e.persisted) recorder.rearm(); });

// Antes de iOS 18.4, en una app abierta desde el ícono, el iPhone acepta el pedido de "pantalla encendida"
// pero la apaga igual (WebKit 254545). Ahí no se promete nada: se pide el Bloqueo automático en "Nunca".
const wakeUnreliable = (() => {
  const m = /(?:iPhone|iPad).*? OS (\d+)_(\d+)/.exec(navigator.userAgent);
  const icon = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  return !!m && icon && (Number(m[1]) < 18 || (Number(m[1]) === 18 && Number(m[2]) < 4));
})();

// La pantalla se mantiene encendida mientras se graba; el navegador la suelta sola al bloquearse.
async function keepAwake(on) {
  try {
    if (on && waking) return; // ya hay un pedido en camino: dos a la vez dejaban uno sin soltar
    if (on && !wakeLock && 'wakeLock' in navigator) {
      waking = true;
      try { wakeLock = await navigator.wakeLock.request('screen'); } finally { waking = false; }
      note(`pantalla encendida: concedida${wakeUnreliable ? ' (iOS antiguo, no es confiable)' : ''}`);
      wakeLock.addEventListener('release', () => { note('pantalla encendida: soltada'); wakeLock = null; if (restOn) updateRestHint(); });
      if (restOn) updateRestHint();
      if (recorder.state !== 'recording') await wakeLock?.release(); // se pausó mientras se pedía
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    note('pantalla encendida: negada');
    wakeLock = null; // sin soporte o sin permiso: la grabación sigue igual
  }
  if (on && (!wakeLock || wakeUnreliable) && !awakeWarned) {
    awakeWarned = true;
    // después de los avisos de inicio, para no taparlos
    setTimeout(() => toast('Tu teléfono puede apagar la pantalla solo. Para no cortar el GPS, pon el bloqueo automático en "Nunca" durante el ride y usa Bloquear para el bolsillo.', 7000), 5000);
  }
}
let awakeWarned = false;
let waking = false;

// ---------- Modo descanso: pantalla negra de bajo consumo con la grabación activa ----------
// La pantalla no se apaga (el navegador seguiría sin GPS), pero casi todos los píxeles quedan negros.
const REST_AFTER_MS = 20000; // sin tocar la pantalla este tiempo, se bloquea sola
let restOn = false;
let restTimer = 0;
let restDrift = 0;
let lastTouch = performance.now();

function enterRest() {
  if (recorder.state === 'idle' || restOn) return;
  restOn = true;
  $('#rest').hidden = false;
  $('#rest-state').textContent = document.body.classList.contains('autopaused') ? 'Pausa automática' : recorder.state === 'paused' ? 'En pausa' : 'Entrenando';
  resetKnob();
  updateRestHint();
  renderLive(recorder.points);
  updateClock();
  updateRestClock();
  clearInterval(restTimer);
  // la hora y un leve desplazamiento cada 30 s, para no marcar la pantalla
  restTimer = setInterval(() => {
    updateRestClock();
    restDrift = (restDrift + 1) % 6;
    const dx = [0, 12, -10, 6, -14, 8][restDrift];
    const dy = [0, -18, 14, 22, -8, -24][restDrift];
    $('#rest-inner').style.transform = `translate(${dx}px, ${dy}px)`;
  }, 30000);
}

function exitRest() {
  if (!restOn) return;
  restOn = false;
  $('#rest').hidden = true;
  part('mapa', () => {
    mapView.setHere(recorder.points[recorder.points.length - 1]);
    drawLiveTrack(recorder.points, { force: true });
  });
  clearInterval(restTimer);
  lastTouch = performance.now();
}

function updateRestClock() {
  $('#rest-clock').textContent = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  if (gpsLost && recorder.state === 'recording') return; // manda el aviso de "Sin GPS"
  $('#rest-state').textContent = document.body.classList.contains('autopaused') ? 'Pausa automática' : recorder.state === 'paused' ? 'En pausa' : 'Entrenando';
}

$('#btn-rest').addEventListener('click', enterRest);
// Desbloquear: arrastrar la perilla hasta el final de la barra. Un roce corto no alcanza.
function resetKnob(animate = false) {
  const k = $('#rest-knob');
  k.classList.toggle('back', animate);
  k.style.transform = 'translateX(0)';
}
function updateRestHint() {
  const hint = $('#rest-hint');
  const off = !wakeLock || wakeUnreliable;
  hint.classList.toggle('warn', off);
  hint.textContent = off
    ? 'Tu teléfono podría apagar la pantalla: pon Bloqueo automático en "Nunca" (Ajustes → Pantalla y brillo)'
    : 'Bloqueada para el bolsillo · pantalla fija · GPS grabando';
}
{
  const knob = $('#rest-knob');
  const track = $('#rest-slide');
  let drag = null;
  knob.addEventListener('pointerdown', (e) => {
    drag = { id: e.pointerId, x0: e.clientX, max: track.clientWidth - knob.offsetWidth - 10 };
    knob.classList.remove('back');
    try { knob.setPointerCapture(e.pointerId); } catch { /* algunos navegadores no la permiten */ }
  });
  knob.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = Math.max(0, Math.min(drag.max, e.clientX - drag.x0));
    knob.style.transform = `translateX(${dx}px)`;
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const done = e.clientX - drag.x0 >= drag.max * 0.9;
    drag = null;
    if (done) exitRest();
    else resetKnob(true);
  };
  knob.addEventListener('pointerup', end);
  knob.addEventListener('pointercancel', () => { drag = null; resetKnob(true); });
  // teclado (no hay teclado en un bolsillo): Enter desbloquea
  knob.addEventListener('click', (e) => { if (e.detail === 0) exitRest(); });
  // el resto de la pantalla bloqueada no responde a toques
  $('#rest').addEventListener('click', (e) => e.stopPropagation());
}
for (const ev of ['pointerdown', 'keydown', 'wheel']) {
  document.addEventListener(ev, () => { if (!restOn) lastTouch = performance.now(); }, { passive: true, capture: true });
}
setInterval(() => {
  const busy = !$('#finish').hidden || !$('#studio').hidden;
  if (recorder.state === 'recording' && !restOn && !busy && performance.now() - lastTouch > REST_AFTER_MS) enterRest();
  // algunos teléfonos sueltan el bloqueo de pantalla sin avisar: se vuelve a pedir
  if (recorder.state === 'recording' && !wakeLock && !document.hidden) keepAwake(true);
  if (restOn) updateRestClock();
}, 5000);

// ---------- Pantalla apagada o app en segundo plano ----------
// El navegador deja de entregar el GPS. Al volver, el primer punto decide qué pasó en el hueco:
// si avanzaste a ritmo de pedaleo, se suma en línea recta como entrenamiento; si no, cuenta como pausa.
// Se mide con la hora del teléfono (Date.now): el otro reloj puede detenerse mientras el iPhone duerme,
// y un corte de horas parecía de segundos.
let hidden = null;   // { at: Date.now(), activeMs, last: último punto, back }
const SLOW_GAP_KMH = 4;
let stoppedMs = 0;   // total que Rodada estuvo detenida por el teléfono en este ride

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    if (recorder.state === 'recording' && !hidden) {
      hidden = { at: Date.now(), activeMs: currentActiveMs(), last: recorder.points[recorder.points.length - 1] || null };
      note('salió de la app');
      persistDraft();
    }
    return;
  }
  if (recorder.state === 'recording') {
    recorder.rearm(); // iPhone suele dejar mudo el pedido anterior al salir de la app
    note('volvió a la app');
    keepAwake(true);
    if (capturing) capturing = false; // vuelve de la cámara de Rodada: sin bloquear
    else enterRest();
    lastMoveAt = performance.now(); // la pausa automática espera al primer punto nuevo
    if (hidden && Date.now() - hidden.at > 20000) returnFromStop();
    else hidden = null;
  }
});

// La app estuvo detenida: el reloj y los km quedan donde estaban y el primer punto preciso decide el hueco.
function returnFromStop() {
  hidden.back = Date.now();
  beatAt = hidden.back; // este corte ya está contado
  const ms = hidden.back - hidden.at;
  stoppedMs += ms - (hidden.counted || 0); // dos salidas sin un punto entre medio son un solo corte
  hidden.counted = ms;
  note(`detenida ${Math.round(ms / 1000)} s`);
  if (ms >= 60000) speak(`Atención: el teléfono detuvo Rodada ${spokenDuration(ms)}. Ya estoy grabando de nuevo.`);
}

// Llamada con cada punto nuevo: resuelve el hueco de la pantalla apagada.
function resolveHidden(point, { force = false } = {}) {
  if (!hidden || !hidden.back) return;
  if (!force && point.acc != null && point.acc > 30) return; // espera un punto preciso para decidir
  // al volver, el iPhone puede entregar primero una ubicación guardada de antes: se espera una actual
  if (!force && point.t < hidden.back - 5000 && Date.now() - hidden.back < 20000) return;
  const gap = hidden;
  hidden = null;
  const offMin = Math.round((gap.back - gap.at) / 60000);
  const what = gap.closed ? 'Rodada estuvo cerrada' : 'La pantalla estuvo apagada';
  if (!gap.last || !(point.t > gap.last.t) || point.acc > MAX_GAP_ACCURACY_M) {
    activeMs = gap.activeMs; // sin un punto nuevo no hay cómo saber si avanzaste: no se suma
    activeSince = performance.now();
    return;
  }
  const gapM = haversine(gap.last, point);
  const gapMs = point.t - gap.last.t;
  const kmh = (gapM / (gapMs / 1000)) * 3.6;
  // en una subida fuerte se pedalea a 5 o 6 km/h: un corte corto con avance real también es entrenamiento
  const minKmh = gapMs <= 300000 && gapM >= 30 ? SLOW_GAP_KMH : GAP_RIDE_KMH;
  // mismo criterio que los km (metrics): solo a ritmo de pedaleo el hueco cuenta como entrenamiento
  if (kmh >= minKmh) {
    delete point.seg; // al reanudar, el recorder marca corte de tramo: aquí el hueco sí cuenta
    point.gap = true; // seguiste pedaleando: distancia en línea recta y tiempo cuentan
    activeMs = gap.activeMs + Math.max(0, Date.now() - gap.at);
    activeSince = performance.now();
    setAutoPaused(false);
    toast(`${what} ${offMin || 1} min. Se sumó ese tramo en línea recta; con la pantalla encendida y Bloquear se graba la ruta exacta.`, 6000);
  } else {
    point.seg = true; // estuviste detenido: el hueco no cuenta como entrenamiento
    activeMs = gap.activeMs;
    activeSince = performance.now();
    setAutoPaused(false);
    toast(offMin >= 3
      ? `${what} ${offMin} min y no pude ver por dónde fuiste. Al guardar puedes completar lo que falte.`
      : `${what} ${offMin || 1} min y no avanzaste: ese tiempo no cuenta.`, 7000);
  }
}

// Si la página se cierra mientras se graba, se guarda el último tramo.
window.addEventListener('pagehide', () => {
  if (recorder.state !== 'idle') persistDraft();
});

// El trazado completo se rehace en el mapa con cada llamada, y crece con el ride. Con la pantalla bloqueada
// nadie lo ve, así que no se dibuja; a la vista se rehace cada pocos segundos, no con cada punto.
let trackAt = -Infinity;
function drawLiveTrack(points, { force = false } = {}) {
  const live = recorder.state === 'recording' && points.length > 2;
  const now = performance.now();
  if (live && !force) {
    if (restOn || document.hidden) return;
    if (now - trackAt < Math.min(10000, 2000 + points.length)) return;
  }
  trackAt = now;
  mapView.setTrack(points);
}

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
  if (hrm) renderLiveHr();
  if (restOn) {
    $('#rest-km').textContent = fmtKm(m.distanceM);
    $('#rest-speed').textContent = fmtNum(m.currentKmh);
    $('#rest-avg').textContent = fmtNum(m.avgKmh);
    const next = SPLIT_M - (m.distanceM % SPLIT_M);
    $('#rest-next').textContent = startedAt ? `Próximo reporte en ${fmtNum(next / 1000)} km` : '';
  }
  // primero los números; después lo demás, cada parte por separado
  part('trazado', () => drawLiveTrack(points));
  part('entrenador', () => renderCoach(m, points));
  part('radio', () => { if (startedAt && points.length) radioTick(points, m); });
  part('viento', () => renderWindChip(points));
}

function updateClock() {
  checkAutoPause();
  const s = Math.floor(currentActiveMs() / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  els.timer.textContent = h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  if (restOn) $('#rest-time').textContent = els.timer.textContent;
}

function setControls(state) {
  if (state !== 'recording' && gpsLost) { gpsLost = false; document.body.classList.remove('gpslost'); }
  // Iniciar se ve en reposo y en pausa (ahí dice Continuar)
  els.start.hidden = state === 'recording';
  els.pause.hidden = state !== 'recording';
  els.stop.hidden = state === 'idle';
  els.startLabel.textContent = state === 'paused' ? 'Reanudar' : 'Iniciar';
  els.start.setAttribute('aria-label', state === 'paused' ? 'Reanudar entrenamiento' : 'Iniciar entrenamiento');
  els.stop.disabled = state === 'idle';
  $('#btn-rest').hidden = state === 'idle';
  if (state === 'idle') exitRest();
  document.body.dataset.state = state;
  if (state === 'idle') els.coach.hidden = true;
}

function startRide() {
  if (recorder.state === 'idle' && pendingDraft) {
    // había un ride sin terminar y se pulsó Iniciar: se guarda antes de empezar el nuevo
    const old = pendingDraft;
    pendingDraft = null;
    hideRecover();
    // el ride anterior queda a salvo (copia inmediata + base + copia espejo) antes de empezar;
    // el borrador lo reemplaza el del ride nuevo
    const archived = archiveDraft(old);
    const saved = archived?.ride;
    // si no cupo en la copia inmediata, se reintenta hasta que la base confirme (sin tocar el borrador nuevo)
    if (saved && !archived.stashed) rideSaved(saved.id).then((ok) => { if (!ok) retrySave(saved, 1, { keepDraft: true }); });
    if (saved) {
      renderRides();
      toast(`Guardé tu ride anterior sin terminar (${fmtKm(saved.metrics.distanceM)} km). Puedes completarlo desde el historial.`, 5000);
    }
  }
  if (recorder.state === 'idle') {
    hidden = null;
    stoppedMs = 0;
    startedAt = Date.now();
    activeMs = 0;
    diag = [];
    resetCoach();
    snapshotWeather();
    renderLive([]);
    if (voiceOn && 'speechSynthesis' in window) speechSynthesis.getVoices();
  }
  const resuming = recorder.state === 'paused';
  if (!recorder.start()) return;
  activeSince = performance.now();
  lastMoveAt = performance.now();
  lastPointAt = 0; // la pausa automática espera puntos nuevos de este tramo
  setAutoPaused(false);
  clearInterval(tickTimer);
  tickTimer = setInterval(updateClock, 250);
  setControls('recording');
  setStatus('wait', 'Buscando señal GPS…');
  keepAwake(true);
  hideRecover();
  if (getSafety().fall) askMotionPermission().then(startFallDetection);
  toast(resuming ? 'Entrenamiento reanudado' : 'Entrenamiento iniciado');
  const hello = resuming ? 'Entrenamiento reanudado.' : `Entrenamiento iniciado.${goal.type !== 'none' && goal.value > 0 ? ` ${fmtGoal(goal).replace('Meta:', 'Tu meta:').replace('km/h', 'kilómetros por hora').replace(/ km\b/, ' kilómetros')}.` : ''}`;
  // con el GPS ya pedido, y dentro del toque en Iniciar: iPhone solo deja sonar si el audio se abre aquí
  if (radioOn && !resuming) greet(hello);
  else {
    speak(hello);
    if (radioOn) part('radio', () => radioPlayer.unlock());
  }
}

function pauseRide({ silent = false } = {}) {
  if (recorder.state !== 'recording') return;
  // volvió de pantalla apagada y aún no llegaba un punto preciso: se decide con el último que haya
  if (hidden?.back) {
    const lp = recorder.points[recorder.points.length - 1];
    if (lp) resolveHidden(lp, { force: true });
    hidden = null;
  }
  commitActive();
  setAutoPaused(false);
  recorder.pause();
  radioPlayer.stop();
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
  renderFinishRpe(recorder.points);
  $('#finish-goal').textContent = r ? `${fmtGoal(goal)}. ${r.text.split('. ').slice(0, 2).join('. ')}` : '';
  const dead = Math.max(0, Date.now() - startedAt - trainMs);
  $('#finish-note').textContent = stoppedMs >= 180000 ? `El teléfono detuvo Rodada ${clockText(stoppedMs)}: puede faltar recorrido. Guarda el ride y usa "Completar recorrido" en su ficha.` : dead >= 60000 ? `Pausas y detenciones (${clockText(dead)}) no cuentan en tu tiempo ni en tu promedio.` : '';
  const discard = $('#finish-discard');
  delete discard.dataset.armed;
  discard.textContent = 'Descartar entrenamiento';
  $('#finish').hidden = false;
  $('#finish-save').focus();
}

function closeFinish() {
  $('#finish').hidden = true;
}

// Descartar no borra: lo grabado pasa a Descartados (30 días). Si no se puede guardar ahí, no se descarta nada.
async function discardRide() {
  const s0 = startedAt;
  const pts = recorder.points.slice();
  const keep = pts.length >= 2;
  if (keep) {
    const ride = draftToRide({ startedAt: s0, activeMs: currentActiveMs(), points: pts, goal });
    try {
      await trashRide(ride);
    } catch {
      toast('No pude mover el ride a Descartados, así que no lo descarté. Guárdalo con Finalizar.', 6000);
      return;
    }
    movePhotos(liveRideKey(s0), ride.id).catch(() => {});
    renderTrash();
  } else if (s0) {
    deleteRidePhotos(liveRideKey(s0)).catch(() => {});
  }
  mapView.setPhotos([]);
  stopFallDetection();
  liveSegs = null;
  recorder.stop();
  radioPlayer.rest();
  clearInterval(tickTimer);
  clearDraft();
  startedAt = 0;
  hidden = null;
  activeMs = 0;
  setAutoPaused(false);
  setControls('idle');
  setStatus('idle', 'Listo');
  keepAwake(false);
  renderLive([]);
  updateClock();
  toast(keep ? 'Entrenamiento movido a Descartados: puedes recuperarlo en Respaldo durante 30 días.' : 'Entrenamiento descartado', keep ? 5000 : 2800);
}

function defaultName(date) {
  const d = date.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'short' });
  const hh = date.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  return `Ride ${d}, ${hh}`;
}

// Tiempo de entrenamiento: el grabado (sin pausas) más los tramos completados a mano.
function trainTime(r) {
  const m = r.metrics || {};
  const xMoving = extraTotals(r)?.movingMs || 0;
  return (Math.min(r.activeMs || Infinity, (m.movingMs || 0) - xMoving) || (m.movingMs || 0) - xMoving) + xMoving;
}

function retrySave(ride, n, opts = {}) {
  setTimeout(() => {
    if (!getRide(ride.id)) return; // el rider lo descartó
    saveRide(getRide(ride.id));
    rideSaved(ride.id).then((ok) => {
      if (ok) { if (!opts.keepDraft) clearDraft(); toast('✓ Ride guardado en tu teléfono', 3500); }
      else if (n < 6) retrySave(ride, n + 1, opts);
      else if (opts.keepDraft) toast('Tu ride anterior quedó en la copia del teléfono, pero la base no lo confirma. Descarga un respaldo apenas termines.', 8000);
      else toast('Tu ride sigue a salvo como ride sin terminar: al volver a abrir Rodada podrás guardarlo.', 7000);
    });
  }, 3000 * n);
}

function stopRide() {
  $('#sp-close').click(); // el reporte del último tramo no queda encima de la ficha
  hidden = null; // el estado de pantalla apagada nunca pasa al ride siguiente
  stopFallDetection();
  liveSegs = null;
  commitActive();
  setAutoPaused(false);
  const points = recorder.stop();
  radioPlayer.rest();
  clearInterval(tickTimer);
  updateClock();
  setControls('idle');
  setStatus('idle', 'Listo');
  keepAwake(false);

  if (points.length < 2) {
    clearDraft();
    toast('Ride muy corto para guardar');
    startedAt = 0;
    activeMs = 0;
    renderLive([]);
    updateClock();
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
    metricsV: 2,
    points,
    source: 'recorded',
    goal,
    ...(diag.length ? { diag: diag.slice() } : {}),
    ...(rideWeather ? { weather: rideWeather } : {}),
    ...(finishRpe?.touched ? { rpe: finishRpe.value, rpeBy: 'rider' } : {}),
  };
  finishRpe = null;
  const liveKey = liveRideKey(startedAt);
  startedAt = 0;
  els.coach.hidden = true;
  // marcador a cero: el ride ya está en su ficha; la pantalla queda lista para el siguiente
  activeMs = 0;
  renderLive([]);
  updateClock();
  // El borrador se borra solo cuando el ride está a salvo: copia inmediata aparte o, si no
  // cabe, cuando la base del teléfono confirma. Así un corte en el guardado nunca lo pierde.
  const stashed = stashRide(ride);
  let recs = [];
  if (saveRide(ride)) {
    if (stashed) clearDraft();
    rideSaved(ride.id).then((ok) => {
      if (ok) {
        clearDraft();
        if (!recs.length) toast('✓ Ride guardado en tu teléfono', 3500);
      }
      else if (stashed) toast('Tu ride quedó a salvo y se terminará de guardar al volver a abrir Rodada.', 6000);
      else {
        // el borrador sigue intacto; se reintenta hasta que la base lo confirme
        toast('No pude guardar el ride todavía: no cierres Rodada, lo reintento.', 6000);
        retrySave(ride, 1);
      }
    });
    movePhotos(liveKey, ride.id).then((n) => { if (n && openId === ride.id) renderPhotos(ride.id); }).catch(() => {});
    try { recs = celebrateRecords(ride); } catch { recs = []; }
    if (!recs.length) toast('Guardando tu ride…');
    renderRides();
    openRide(ride.id);
    celebrateAfterRpe(ride);
    bikeAlerts(ride);
    if (streetsAuto() && mapboxToken()) setTimeout(() => snapRideById(ride.id, { quiet: true }), 2500);
    setTimeout(maybeRemindBackup, 7000); // después de las celebraciones y el aviso de "Ride guardado"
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
  const pts = pendingDraft.points;
  const km = pts.length > 1 ? fmtKm(computeMetrics(pts, { weightKg }).distanceM) : '0,00';
  const at = new Date(pts[pts.length - 1].t).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  els.recoverText.innerHTML = `<b>Quedó un ride sin terminar:</b> ${km} km, el GPS se cortó a las ${at}. Si se apagó el teléfono o el reloj, guárdalo y completa lo que faltó para no perder el entrenamiento.`;
  els.recover.hidden = false;
}

function hideRecover() {
  els.recover.hidden = true;
}

// Ventana para retomar solo: si la app se cerró hace menos de esto, el ride sigue sin preguntar.
const AUTO_RESUME_MS = 3 * 3600000;

function recoverDraft({ auto = false } = {}) {
  const d = pendingDraft;
  pendingDraft = null;
  if (!d) return;
  setTimeout(refreshLivePhotos, 0);
  startedAt = d.startedAt;
  activeMs = d.activeMs || 0;
  diag = Array.isArray(d.diag) ? d.diag : [];
  note('ride retomado');
  recorder.restore(d.points);
  if (d.goal) goal = d.goal;
  resetCoach(d.points);
  renderLive(recorder.points);
  mapView.fitTrack(recorder.points);
  hideRecover();
  if (d.state !== 'paused') {
    // estabas grabando cuando se cerró: se retoma de inmediato
    startRide();
    const awayMs = Math.max(0, Date.now() - (d.savedAt || Date.now()));
    hidden = { at: Date.now() - awayMs, activeMs: d.activeMs || 0, last: d.points[d.points.length - 1], back: Date.now(), closed: true };
    stoppedMs += awayMs;
    toast(auto ? 'Recuperé tu ride y sigo grabando.' : 'Ride recuperado: sigo grabando.', 4500);
    if (auto) unlockVoiceOnTouch();
    enterRest();
    speak('Ride recuperado. Sigo grabando.');
    return;
  }
  setControls('paused');
  setStatus('idle', 'En pausa');
  updateClock();
  toast('Ride recuperado en pausa. Pulsa Reanudar para seguir.', 4000);
}

// Convierte el borrador en un ride guardado (interrumpido). Devuelve el ride o null.
// El borrador (o lo grabado hasta ahora) como ride, sin guardarlo todavía.
function draftToRide(d) {
  const last = d.points[d.points.length - 1];
  return {
    id: newRideId(),
    name: defaultName(new Date(d.startedAt)),
    startedAt: d.startedAt,
    endedAt: last.t,
    activeMs: Math.round(d.activeMs || 0),
    metrics: computeMetrics(d.points, { weightKg }),
    points: d.points,
    source: 'recorded',
    goal: d.goal || { type: 'none' },
    ...(d.diag?.length ? { diag: d.diag } : {}),
    interrupted: true,
  };
}

// Devuelve { ride, stashed } o null si no se pudo guardar de ninguna forma.
function archiveDraft(d) {
  if (!d || d.points.length < 2) return null;
  const ride = draftToRide(d);
  const stashed = stashRide(ride);
  if (!saveRide(ride) && !stashed) return null;
  movePhotos(liveRideKey(d.startedAt), ride.id).catch(() => {});
  return { ride, stashed };
}

// Guarda el borrador tal cual (hasta donde llegó el GPS) y abre el formulario para completar el resto.
function saveDraftAndComplete() {
  const d = pendingDraft;
  pendingDraft = null;
  hideRecover();
  if (!d || d.points.length < 2) {
    clearDraft();
    toast('El ride tenía muy pocos puntos para guardarlo');
    return;
  }
  const res = archiveDraft(d);
  if (!res) {
    pendingDraft = d; // el borrador sigue: no se pierde nada
    toast('No se pudo guardar: el almacenamiento está lleno', 4500);
    return;
  }
  const { ride } = res;
  if (res.stashed) clearDraft();
  else rideSaved(ride.id).then((ok) => { if (ok) clearDraft(); });
  renderRides();
  openRide(ride.id);
  openComplete('end');
}

// ---------- Completar recorrido (batería agotada): el rider indica cómo terminó ----------
let completeState = null; // { rideId, end }
let pickHandler = null;

const hhmm = (t) => new Date(t).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });

// Dos tramos posibles: el inicio que no se grabó (la app partió tarde o se cayó al comienzo)
// y el final (batería agotada). Cada uno se guarda aparte: ride.extraStart y ride.extra.
const PART_TEXT = {
  start: {
    title: '¿Cómo empezó tu ride?',
    pick: 'Marcar en el mapa desde dónde saliste',
    picked: 'Salida marcada',
    time: 'Hora de salida',
    bar: 'Toca el mapa desde donde saliste',
  },
  end: {
    title: '¿Cómo terminó tu ride?',
    pick: 'Marcar en el mapa dónde terminaste',
    picked: 'Fin marcado',
    time: 'Hora de llegada',
    bar: 'Toca el mapa donde terminaste tu ride',
  },
};

// Líneas punteadas de los tramos agregados (y del que se está editando).
function showExtras(ride, draft = null) {
  const list = [];
  const xs = draft?.part === 'start' ? (draft.place ? { start: draft.place } : null) : ride.extraStart;
  const xe = draft?.part === 'end' ? (draft.place ? { end: draft.place } : null) : ride.extra;
  const first = ride.points[0];
  const last = ride.points[ride.points.length - 1];
  if (xs?.start) list.push({ from: xs.start, to: first, dot: xs.start });
  if (xe?.end) list.push({ from: last, to: xe.end, dot: xe.end });
  mapView.setExtras(list);
  return list;
}

function openComplete(part) {
  const ride = getRide(openId);
  if (!ride || ride.points.length < 2) return;
  const p = part || (ride.extraStart && !ride.extra ? 'start' : 'end');
  completeState = { rideId: ride.id, part: p, place: p === 'start' ? ride.extraStart?.start || null : ride.extra?.end || null };
  fillComplete(ride);
  $('#complete').hidden = false;
}

function fillComplete(ride) {
  const part = completeState.part;
  const t = PART_TEXT[part];
  for (const b of document.querySelectorAll('#complete-part button')) b.setAttribute('aria-checked', String(b.dataset.part === part));
  $('#complete-title').textContent = t.title;
  $('#complete-time-label').textContent = t.time;
  const first = ride.points[0];
  const last = ride.points[ride.points.length - 1];
  const base = computeMetrics(ride.points, { weightKg });
  $('#complete-lead').textContent = part === 'start'
    ? `Tu GPS empezó a grabar a las ${hhmm(first.t)}. Indica desde dónde y a qué hora saliste, y sumamos el tramo que no se grabó.`
    : `Tu GPS registró hasta las ${hhmm(last.t)}, en el km ${fmtKm(base.distanceM)}. Indica cómo siguió y sumamos ese tramo a tu entrenamiento del día.`;
  const x = part === 'start' ? ride.extraStart : ride.extra;
  $('#complete-km').value = x ? (x.distanceM / 1000).toFixed(1) : '';
  $('#complete-end').value = x ? hhmm(part === 'start' ? x.startedAt : x.endedAt) : '';
  $('#complete-pause').value = x ? Math.round((x.pauseMs || 0) / 60000) : 0;
  $('#complete-climb').value = x?.climbM ? Math.round(x.climbM) : '';
  $('#complete-remove').hidden = !x;
  $('#complete-err').hidden = true;
  updatePickLabel(ride);
  updateCompletePreview();
  showExtras(ride, completeState);
}

function closeComplete() {
  $('#complete').hidden = true;
  completeState = null;
  const ride = getRide(openId);
  if (ride) showExtras(ride);
}

function suggestFor(ride) {
  const { part, place } = completeState;
  return part === 'start' ? suggestStart(ride.points, place, { weightKg }) : suggestCompletion(ride.points, place, { weightKg });
}

function updatePickLabel(ride) {
  const { part, place } = completeState || {};
  const b = $('#complete-pick');
  b.classList.toggle('set', !!place);
  const t = PART_TEXT[part || 'end'];
  if (!place) {
    $('#complete-pick-label').textContent = t.pick;
    return;
  }
  $('#complete-pick-label').textContent = `${t.picked} · ${fmtKm(suggestFor(ride).straightM)} km en línea recta (tocar para cambiar)`;
}

// Hora (hh:mm) → instante, el mismo día del corte. Llegada que cruza la medianoche: día siguiente;
// salida antes de la medianoche: día anterior.
function timeFromInput(refT, part) {
  const v = $('#complete-end').value;
  if (!/^\d{2}:\d{2}$/.test(v)) return null;
  const [h, mi] = v.split(':').map(Number);
  const d = new Date(refT);
  d.setHours(h, mi, 0, 0);
  let t = d.getTime();
  if (part === 'end' && t < refT - 3 * 3600000) t += 24 * 3600000;
  if (part === 'start' && t > refT + 3 * 3600000) t -= 24 * 3600000;
  return t;
}

function readCompleteInput(ride) {
  const { part, place } = completeState;
  const ref = part === 'start' ? ride.points[0].t : ride.points[ride.points.length - 1].t;
  const at = timeFromInput(ref, part);
  return {
    distanceKm: parseFloat(String($('#complete-km').value).replace(',', '.')),
    ...(part === 'start' ? { startedAt: at, start: place } : { endedAt: at, end: place }),
    pauseMin: Number($('#complete-pause').value) || 0,
    climbM: Number($('#complete-climb').value) || 0,
  };
}

function buildPart(ride, input) {
  return completeState.part === 'start' ? buildExtraStart(ride.points, input) : buildExtra(ride.points, input);
}

function updateCompletePreview() {
  const ride = getRide(openId);
  if (!ride || !completeState) return;
  const p = $('#complete-preview');
  const input = readCompleteInput(ride);
  if (!(input.distanceKm > 0) || !(input.startedAt || input.endedAt)) {
    p.textContent = '';
    return;
  }
  try {
    const x = buildPart(ride, input);
    const key = completeState.part === 'start' ? 'extraStart' : 'extra';
    const m = rideMetrics({ ...ride, [key]: x }, { weightKg });
    const kmh = (x.distanceM / 1000) / (x.movingMs / 3600000);
    p.textContent = `Se suman ${fmtKm(x.distanceM)} km en ${clockText(x.movingMs)} a ${fmtNum(kmh)} km/h. Tu día queda en ${fmtKm(m.distanceM)} km y ${Math.round(m.kcal).toLocaleString('es-CL')} kcal.`;
    $('#complete-err').hidden = true;
  } catch (e) {
    p.textContent = '';
    $('#complete-err').textContent = e.message;
    $('#complete-err').hidden = false;
  }
}

function startPick() {
  const ride = getRide(openId);
  if (!ride) return;
  const part = completeState.part;
  $('#complete').hidden = true;
  document.body.classList.add('picking');
  $('#pick-bar-text').textContent = PART_TEXT[part].bar;
  $('#pick-bar').hidden = false;
  const anchor = part === 'start' ? ride.points[0] : ride.points[ride.points.length - 1];
  mapView.map.easeTo({ center: [anchor.lon, anchor.lat], zoom: Math.min(mapView.map.getZoom(), 13), duration: 500 });
  pickHandler = (e) => {
    completeState.place = { lat: e.lngLat.lat, lon: e.lngLat.lng };
    stopPick();
    const s = suggestFor(ride);
    if (!$('#complete-km').value && s.distanceM) $('#complete-km').value = (s.distanceM / 1000).toFixed(1);
    const at = part === 'start' ? s.startedAt : s.endedAt;
    if (!$('#complete-end').value && at) $('#complete-end').value = hhmm(at);
    showExtras(ride, completeState);
    mapView.fitTrack([...ride.points, completeState.place]);
    updatePickLabel(ride);
    updateCompletePreview();
  };
  mapView.map.once('click', pickHandler);
}

function stopPick() {
  if (pickHandler) mapView.map.off('click', pickHandler);
  pickHandler = null;
  document.body.classList.remove('picking');
  $('#pick-bar').hidden = true;
  if (completeState) $('#complete').hidden = false;
}

function saveCompletion() {
  const ride = getRide(openId);
  if (!ride) return;
  try {
    const x = buildPart(ride, readCompleteInput(ride));
    if (completeState.part === 'start') {
      ride.extraStart = x;
      ride.startedAt = x.startedAt;
    } else {
      ride.extra = x;
      ride.endedAt = x.endedAt;
    }
    ride.metrics = rideMetrics(ride, { weightKg });
    if (!saveRide(ride)) throw new Error('No se pudo guardar: el almacenamiento está lleno.');
    $('#complete').hidden = true;
    completeState = null;
    renderRides();
    openRide(ride.id);
    toast('Tramo agregado: tu entrenamiento del día quedó completo', 4000);
  } catch (e) {
    $('#complete-err').textContent = e.message;
    $('#complete-err').hidden = false;
  }
}

function removeCompletion() {
  const ride = getRide(openId);
  if (!ride || !completeState) return;
  if (completeState.part === 'start') {
    if (!ride.extraStart) return;
    delete ride.extraStart;
    ride.startedAt = ride.points[0].t;
  } else {
    if (!ride.extra) return;
    delete ride.extra;
    ride.endedAt = ride.points[ride.points.length - 1].t;
  }
  ride.metrics = rideMetrics(ride, { weightKg });
  saveRide(ride);
  $('#complete').hidden = true;
  completeState = null;
  renderRides();
  openRide(ride.id);
  toast('Tramo agregado quitado');
}

for (const b of document.querySelectorAll('#complete-part button')) {
  b.addEventListener('click', () => {
    const ride = getRide(openId);
    if (!ride || !completeState || completeState.part === b.dataset.part) return;
    completeState.part = b.dataset.part;
    completeState.place = b.dataset.part === 'start' ? ride.extraStart?.start || null : ride.extra?.end || null;
    fillComplete(ride);
  });
}

$('#detail-complete').addEventListener('click', () => openComplete());

// ---- Unir rides: cuando una salida quedó partida en dos (la app se cerró, se reinició, etc.) ----
function renderMerge(ride) {
  const cands = mergeCandidates(ride, listRides());
  const btn = $('#detail-merge');
  btn.hidden = !cands.length;
  btn.setAttribute('aria-expanded', 'false');
  const box = $('#merge-box');
  box.hidden = true;
  if (!cands.length) return;
  const hora = (t) => new Date(t).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  const own = rideMetrics(ride, { weightKg }).distanceM;
  $('#merge-mid').value = '';
  box.querySelector('ul').innerHTML = cands.map((c) => {
    let total = own + rideMetrics(c, { weightKg }).distanceM;
    try { const { ride: m } = mergeRides(ride, c); total = rideMetrics(m, { weightKg }).distanceM; } catch { /* se muestra la suma */ }
    return `<li><button class="merge-opt" type="button" data-id="${c.id}">
      <b>${hora(c.startedAt)} · ${fmtKm(rideMetrics(c, { weightKg }).distanceM)} km</b>
      <span>Juntos: ${fmtKm(total)} km, más los que no se grabaron</span></button></li>`;
  }).join('');
}
$('#detail-merge').addEventListener('click', (e) => {
  const box = $('#merge-box');
  box.hidden = !box.hidden;
  e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
  if (!box.hidden) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
$('#merge-box').addEventListener('click', async (e) => {
  const opt = e.target.closest('.merge-opt');
  if (!opt) return;
  const a = getRide(openId), b = getRide(opt.dataset.id);
  if (!a || !b) return;
  const midKm = parseFloat(String($('#merge-mid').value || '').replace(',', '.')) || 0;
  let res;
  try { res = mergeRides(a, b, { midKm }); } catch (err) { toast(err.message, 4000); return; }
  const { ride, removedId, droppedExtraM } = res;
  ride.metrics = rideMetrics(ride, { weightKg });
  ride.metricsV = 2;
  const lost = droppedExtraM > 0 ? ` Se quitarán ${fmtKm(droppedExtraM)} km completados a mano que quedaban entre los dos.` : '';
  if (!confirm(`¿Unir los dos rides en uno de ${fmtKm(ride.metrics.distanceM)} km?${lost} No se puede deshacer.`)) return;
  if (!saveRide(ride) || !(await rideSaved(ride.id))) {
    saveRide(a); // vuelve a como estaba: nada se une ni se borra
    renderRides();
    toast('No se pudo unir los rides; quedaron como estaban', 4000);
    return;
  }
  const gone = removedId === a.id ? a : b;
  await movePhotos(removedId, ride.id, photoMover(gone.points, ride.points)).catch(() => 0);
  await trashRide(gone).catch(() => {}); renderTrash(); // copia de la segunda parte en Descartados, por si acaso
  deleteRide(removedId);
  deleteRideVideos(removedId).catch(() => {});
  renderRides();
  openRide(ride.id);
  renderPhotos(ride.id);
  toast(`Rides unidos: ${fmtKm(ride.metrics.distanceM)} km`);
});
$('#complete-close').addEventListener('click', closeComplete);
$('#complete-pick').addEventListener('click', startPick);
$('#pick-cancel').addEventListener('click', stopPick);
$('#complete-save').addEventListener('click', saveCompletion);
$('#complete-remove').addEventListener('click', removeCompletion);
for (const id of ['#complete-km', '#complete-end', '#complete-pause', '#complete-climb']) {
  $(id).addEventListener('input', updateCompletePreview);
}
$('#recover-complete').addEventListener('click', saveDraftAndComplete);

// ---------- Batería baja: guarda y avisa para no perder el entrenamiento ----------
const batteryWarned = new Set();
navigator.getBattery?.().then((b) => {
  const check = () => {
    if (recorder.state === 'idle' || b.charging) return;
    for (const lvl of [0.15, 0.05]) {
      if (b.level <= lvl && !batteryWarned.has(lvl)) {
        batteryWarned.add(lvl);
        persistDraft();
        const pct = Math.round(b.level * 100);
        toast(`Batería al ${pct} %. Tu ride se va guardando: si el teléfono se apaga, al volver podrás completarlo.`, 7000);
        speak(`Batería al ${pct} por ciento. Tu entrenamiento se está guardando.`);
      }
    }
  };
  b.addEventListener('levelchange', check);
  b.addEventListener('chargingchange', check);
  window.__batteryCheck = check;
}).catch(() => {});

// Antes se borraba con un solo toque. Ahora pide confirmación y el ride pasa a Descartados (30 días).
async function discardDraft() {
  const d = pendingDraft;
  const keep = d?.points?.length >= 2;
  if (keep) {
    if (!confirm('¿Descartar este ride sin terminar? Quedará 30 días en Descartados (en Respaldo) por si te equivocas.')) return;
    const ride = draftToRide(d);
    try {
      await trashRide(ride);
    } catch {
      toast('No pude mover el ride a Descartados, así que no lo descarté.', 5000);
      return;
    }
    movePhotos(liveRideKey(d.startedAt), ride.id).catch(() => {});
  }
  pendingDraft = null;
  clearDraft();
  hideRecover();
  renderTrash();
  toast(keep ? 'Ride movido a Descartados: puedes recuperarlo en Respaldo durante 30 días.' : 'Borrador descartado', keep ? 5000 : 2800);
}

// --- historial ---------------------------------------------------------------
function renderRides() {
  const rides = listRides();
  renderProgress(rides);
  renderCoachSections(rides);
  renderBackupInfo(rides);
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
          <span class="ride-meta">${fmtKm(r.metrics.distanceM)} km · ${formatDuration(trainTime(r))} · ${Math.round(r.metrics.climbM)} m subida</span>
        </span>
        <svg class="chev ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
      </button>`;
    li.querySelector('.ride-name').textContent = r.name;
    li.querySelector('.ride-btn').addEventListener('click', () => openRide(r.id));
    els.rides.appendChild(li);
  }
}

const fmtDist = (m) => (m >= 1000 ? `${fmtKm(m)} km` : `${Math.round(m)} m`);

// ---------- Progreso: semana, racha, gráfico de 12 semanas y récords ----------
const TROPHY = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M9 20h6"/></svg>';
const FLAME = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21c-4 0-6.5-2.6-6.5-6 0-3.5 2.6-5.2 3.6-8.5 2.2 1.6 3 3.6 3 5.3 1-.8 1.6-2 1.8-3.4 2.4 1.8 4.6 4.1 4.6 6.9 0 3.3-2.5 5.7-6.5 5.7z"/></svg>';

// Los 5 km más rápidos de cada ride, calculados una vez por ride.
const best5kMemo = new Map();
function best5k(r) {
  const key = `${r.id}:${r.points.length}`;
  if (!best5kMemo.has(key)) best5kMemo.set(key, fastestWindow(r.points));
  return best5kMemo.get(key);
}

const fmtDate = (t) => new Date(t).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }).replace('.', '');

function fmtRecord(type, v) {
  if (type === 'distance') return `${fmtKm(v * 1000)} km`;
  if (type === 'time') return formatDuration(v);
  if (type === 'climb') return `+${Math.round(v).toLocaleString('es-CL')} m`;
  if (type === 'speed') return `${fmtNum(v)} km/h`;
  if (type === 'best5k') return clockText(v);
  return String(v);
}

// Al guardar un ride: récords nuevos con aviso, voz y vibración. Se guardan en el ride.
function celebrateRecords(ride) {
  const recs = newRecords(ride, listRides(), { best5k });
  if (!recs.length) return [];
  ride.records = recs.map((r) => r.type);
  saveRide(ride);
  const first = recs[0];
  toast(`¡Récord personal! ${recs.map((r) => `${r.label}: ${fmtRecord(r.type, r.value)}`).join(' · ')}`, 7000);
  speak(`Nuevo récord personal: ${first.label.toLowerCase()}, ${fmtRecord(first.type, first.value).replace('km/h', 'kilómetros por hora').replace(/ km$/, ' kilómetros')}.`);
  navigator.vibrate?.([80, 60, 80, 60, 200]);
  return recs;
}

function renderProgress(rides) {
  const root = $('#progress');
  if (!rides.length) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  const weeks = weeklyTotals(rides, { weeks: 12 });
  const streak = streakWeeks(rides);
  // "¿Cómo voy esta semana?": 3 cifras claras, avance frente a tu promedio y qué te conviene hacer
  const ins = weekInsight(rides);
  const dShort = (t) => new Date(t).toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric' }).replace(/\./g, '');
  const range = `${dShort(ins.start)} – ${dShort(ins.end)} ${new Date(ins.end).toLocaleDateString('es-CL', { month: 'short' }).replace('.', '')}`;
  const hhmm = (ms) => `${Math.floor(ms / 3600000)}:${String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0')}`;
  let goalHtml = '';
  if (ins.avgKm > 0) {
    const scale = Math.max(ins.avgKm * 1.25, ins.km * 1.04);
    const fill = (ins.km / scale) * 100;
    const mark = (ins.avgKm / scale) * 100;
    const pctTxt = `${Math.round(ins.pct * 100)} % de tu promedio`;
    goalHtml = `
      <div class="pg-goal${ins.pct >= 1 ? ' done' : ''}" role="img" aria-label="${pctTxt} semanal de ${fmtNum(ins.avgKm)} kilómetros">
        <div class="pg-goal-bar"><i style="width:${fill.toFixed(1)}%"></i><b style="left:${mark.toFixed(1)}%"></b></div>
        <div class="pg-goal-l"><span>${pctTxt}</span><span>promedio ${fmtNum(ins.avgKm)} km/semana</span></div>
      </div>`;
  }
  const nowHtml = `
    <div class="pg-now" data-tone="${ins.tone}">
      <div class="pg-now-h"><b>Esta semana</b><span>${range}</span></div>
      <div class="pg-now-stats">
        <div><b>${fmtNum(ins.km)}</b><span>km recorridos</span></div>
        <div><b>${ins.rides}</b><span>${ins.rides === 1 ? 'ride' : 'rides'}</span></div>
        <div><b>${hhmm(ins.movingMs)}</b><span>horas en movimiento</span></div>
      </div>
      ${goalHtml}
      <p class="pg-advice">${ins.message}</p>
    </div>`;

  // Gráfico de barras: una serie y un color; la semana actual en color pleno, el resto atenuado.
  const W = 320, H = 118, top = 16, bottom = 18, gap = 2;
  const max = Math.max(...weeks.map((w) => w.km), 1);
  const nice = max <= 20 ? Math.ceil(max / 5) * 5 : max <= 100 ? Math.ceil(max / 20) * 20 : Math.ceil(max / 50) * 50;
  const bw = (W - gap * (weeks.length - 1)) / weeks.length;
  const y = (km) => top + (H - top - bottom) * (1 - km / nice);
  const base = H - bottom;
  const maxI = weeks.reduce((bi, w, i) => (w.km > weeks[bi].km ? i : bi), 0);
  const bars = weeks.map((w, i) => {
    const x = i * (bw + gap);
    const h = Math.max(0, base - y(w.km));
    const r = Math.min(4, h / 2, bw / 2);
    // extremo redondeado arriba, base recta sobre el eje
    const d = h > 0
      ? `M${x},${base}V${base - h + r}Q${x},${base - h} ${x + r},${base - h}H${x + bw - r}Q${x + bw},${base - h} ${x + bw},${base - h + r}V${base}Z`
      : '';
    const isCur = i === weeks.length - 1;
    const label = (isCur || i === maxI) && w.km > 0
      ? `<text class="val" x="${x + bw / 2}" y="${base - h - 4}" text-anchor="middle">${fmtNum(w.km)}</text>` : '';
    const d0 = new Date(w.start);
    const tick = i === 0 || d0.getDate() <= 7
      ? `<text x="${x + bw / 2}" y="${H - 4}" text-anchor="middle">${d0.toLocaleDateString('es-CL', { month: 'short' }).replace('.', '')}</text>` : '';
    return `<path class="bar${isCur ? ' cur' : ''}" data-i="${i}" d="${d}"/>${label}${tick}`;
  }).join('');
  const grid = `<line class="grid" x1="0" x2="${W}" y1="${y(nice)}" y2="${y(nice)}"/><text x="${W}" y="${y(nice) - 3}" text-anchor="end">${nice} km</text>`;
  const table = `<table class="sr-only"><caption>Kilómetros por semana</caption><tr><th>Semana del</th><th>km</th><th>rides</th></tr>${weeks.map((w) => `<tr><td>${fmtDate(w.start)}</td><td>${fmtNum(w.km)}</td><td>${w.rides}</td></tr>`).join('')}</table>`;

  const rec = personalRecords(rides, { best5k });
  const recHtml = Object.keys(RECORDS).filter((k) => rec[k]).map((k) => `
    <button class="pg-rec" type="button" data-ride="${rec[k].rideId}">
      <small>${TROPHY}${RECORDS[k].label}</small>
      <b>${fmtRecord(k, rec[k].value)}</b>
      <span>${fmtDate(rec[k].startedAt)}</span>
    </button>`).join('');

  root.innerHTML = `
    <div class="pg-head"><h2 id="progress-h">Tu progreso</h2>${streak ? `<span class="pg-streak">${FLAME}${streak} ${streak === 1 ? 'semana seguida' : 'semanas seguidas'}</span>` : ''}</div>
    ${nowHtml}
    <div class="pg-chart">
      <div class="pg-chart-h"><b>Km por semana</b><span>últimas 12 · ${fmtNum(weeks.reduce((a, w) => a + w.km, 0))} km</span></div>
      <p class="pg-hint">Toca una barra para ver los rides de esa semana.</p>
      <svg viewBox="0 0 ${W} ${H}" role="slider" tabindex="0" aria-label="Semana elegida en el gráfico de km por semana; usa las flechas para cambiarla" aria-valuemin="1" aria-valuemax="${weeks.length}"><rect class="selcol" id="pg-selcol" x="-100" y="0" width="${bw + gap}" height="${base}" rx="5"/>${grid}${bars}<line class="base" x1="0" x2="${W}" y1="${base}" y2="${base}"/><circle class="seldot" id="pg-seldot" cx="-100" cy="${base + 4}" r="2"/></svg>
      <div class="pg-tip" id="pg-tip" hidden></div>
      ${table}
      <div class="pg-wk" id="pg-wk" aria-live="polite"></div>
    </div>
    ${recHtml ? `<div class="sec-h">Récords personales</div><p class="pg-hint pg-rec-hint">Tus mejores marcas. Toca una para abrir ese ride.</p><div class="pg-recs">${recHtml}</div>` : ''}`;

  root.insertAdjacentHTML('afterbegin', todayHtml(rides));
  root.insertAdjacentHTML('beforeend', loadHtml(rides) + challengesHtml(rides) + awardsHtml(rides));
  bindLoad(root);
  bindAwards(root);

  // Tooltip por barra, con hover o toque. El área sensible es la columna entera, no solo la barra.
  const svg = root.querySelector('.pg-chart svg');
  const tip = root.querySelector('#pg-tip');
  const chart = root.querySelector('.pg-chart');
  const show = (i) => {
    const w = weeks[i];
    root.querySelectorAll('.bar').forEach((b) => b.classList.toggle('on', b.dataset.i === String(i)));
    const r = svg.getBoundingClientRect();
    const c = chart.getBoundingClientRect();
    const x = r.left - c.left + ((i * (bw + gap) + bw / 2) / W) * r.width;
    const yy = r.top - c.top + (y(w.km) / H) * r.height - 6;
    tip.innerHTML = `<b>${fmtNum(w.km)} km</b> <span>· semana del ${fmtDate(w.start)}</span><br><span>${w.rides} ${w.rides === 1 ? 'ride' : 'rides'} · ${formatDuration(w.movingMs)} · +${Math.round(w.climbM)} m</span>`;
    tip.hidden = false;
    // el globo nunca se sale del recuadro, ni a la izquierda ni a la derecha
    const half = tip.offsetWidth / 2 + 6;
    tip.style.left = `${Math.min(Math.max(x, half), c.width - half)}px`;
    tip.style.top = `${Math.max(yy, 46)}px`;
  };
  // Rides de la semana elegida, bajo el gráfico: cada uno abre su detalle.
  const wkBox = root.querySelector('#pg-wk');
  let picked = -1;
  const selCol = root.querySelector('#pg-selcol');
  const selDot = root.querySelector('#pg-seldot');
  const day = (t) => new Date(t).toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
  const rideItems = (list) => `<ul>${list.map((r) => {
    const m = r.metrics || {};
    return `<li><button type="button" data-ride="${r.id}"><span class="d">${day(r.startedAt)}</span><b>${esc(r.name || 'Ride')}</b><span class="v">${fmtKm(m.distanceM || 0)} km · ${formatDuration(m.movingMs || 0)}${m.avgKmh ? ` · ${fmtNum(m.avgKmh)} km/h` : ''}</span><i aria-hidden="true">›</i></button></li>`;
  }).join('')}</ul>`;
  // Sin semana elegida: tus últimos rides, para que la sección nunca se vea vacía.
  const showRecent = () => {
    picked = -1;
    chart.classList.remove('has-sel');
    root.querySelectorAll('.bar.sel').forEach((b) => b.classList.remove('sel'));
    selCol.setAttribute('x', -100);
    selDot.setAttribute('cx', -100);
    svg.removeAttribute('aria-valuenow');
    svg.setAttribute('aria-valuetext', 'Ninguna semana elegida');
    const recent = [...rides].sort((a, b) => b.startedAt - a.startedAt).slice(0, 5);
    wkBox.innerHTML = `<div class="pg-wk-h"><span>Últimos rides</span></div>${rideItems(recent)}`;
  };
  const pick = (i, { user = false } = {}) => {
    if (user && i === picked) return;
    picked = i;
    const w = weeks[i];
    chart.classList.add('has-sel');
    selCol.setAttribute('x', i * (bw + gap) - gap / 2);
    selDot.setAttribute('cx', i * (bw + gap) + bw / 2);
    svg.setAttribute('aria-valuenow', i + 1);
    svg.setAttribute('aria-valuetext', `Semana del ${fmtDate(w.start)}: ${fmtNum(w.km)} km, ${w.rides} ${w.rides === 1 ? 'ride' : 'rides'}`);
    if (user) navigator.vibrate?.(8);
    const list = rides
      .filter((r) => weekStart(r.startedAt) === w.start)
      .sort((a, b) => b.startedAt - a.startedAt);
    root.querySelectorAll('.bar').forEach((b) => b.classList.toggle('sel', b.dataset.i === String(i)));
    const head = `<div class="pg-wk-h"><span>Semana del ${fmtDate(w.start)} · ${list.length ? `${list.length} ${list.length === 1 ? 'ride' : 'rides'} · ${fmtNum(w.km)} km` : 'sin rides'}</span><button type="button" class="pg-wk-x" data-recent>Ver últimos <span aria-hidden="true">×</span></button></div>`;
    wkBox.innerHTML = head + (list.length ? rideItems(list) : '<p>Esta semana no saliste. Toca otra barra o vuelve a tus últimos rides.</p>');
  };
  wkBox.addEventListener('click', (e) => {
    if (e.target.closest('[data-recent]')) {
      hide();
      showRecent();
      return;
    }
    const b = e.target.closest('button[data-ride]');
    if (b) openRide(b.dataset.ride);
  });
  const hide = () => {
    tip.hidden = true;
    root.querySelectorAll('.bar.on').forEach((b) => b.classList.remove('on'));
  };
  // Toda la columna de cada semana responde: la barra, su número y el espacio vacío encima.
  const weekAt = (clientX) => {
    const r = svg.getBoundingClientRect();
    const xv = ((clientX - r.left) / r.width) * W;
    return Math.min(weeks.length - 1, Math.max(0, Math.floor((xv + gap / 2) / (bw + gap))));
  };
  let tipTimer = 0;
  const choose = (i) => {
    show(i);
    pick(i, { user: true });
    clearTimeout(tipTimer);
    tipTimer = setTimeout(hide, 2600); // con el dedo no hay "salir": el globo se va solo
  };
  svg.addEventListener('click', (e) => choose(weekAt(e.clientX)));
  svg.addEventListener('pointerdown', () => chart.classList.remove('kbd'));
  // con mouse, pasar por encima muestra el globo; con el dedo manda el toque
  svg.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') show(weekAt(e.clientX)); });
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
  svg.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -weeks.length, End: weeks.length }[e.key];
    if (step == null) return;
    e.preventDefault();
    chart.classList.add('kbd');
    choose(Math.min(weeks.length - 1, Math.max(0, picked + step)));
  });
  // al abrir: tus últimos rides
  showRecent();
  root.querySelectorAll('.pg-rec').forEach((b) => b.addEventListener('click', () => openRide(b.dataset.ride)));
}

// ---------- Respaldo: descargar y restaurar ----------
const BACKUP_KEY = 'ciclo:last-backup';     // cuándo se descargó el último respaldo
const REMINDED_KEY = 'ciclo:backup-reminded'; // cuándo se avisó por última vez
let storageProtected = false;              // el navegador aceptó no borrar los datos

const storedNumber = (key) => { try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; } };
const storeNumber = (key, value) => { try { localStorage.setItem(key, String(value)); } catch { /* sin espacio: sólo se pierde el recordatorio */ } };

function renderBackupInfo(rides) {
  const bytes = new Blob([JSON.stringify(rides)]).size;
  const mb = bytes / 1048576;
  $('#backup-info').textContent = rides.length
    ? `${rides.length} ${rides.length === 1 ? 'ride' : 'rides'} · ${mb < 0.1 ? 'menos de 0,1' : fmtNum(mb)} MB en este teléfono. Descarga un respaldo y guárdalo en Drive o iCloud. ${backupAgeText(storedNumber(BACKUP_KEY))}${storageProtected ? ' El navegador aceptó guardarlos sin borrado automático.' : ''}`
    : 'Tus rides se guardan en este teléfono. Restaura un respaldo si cambiaste de equipo.';
}

function markBackupDone() {
  storeNumber(BACKUP_KEY, Date.now());
  renderBackupInfo(listRides());
}

// Aviso suave: si hay rides y hace más de una semana del último respaldo, se recuerda (como mucho una vez al día).
function maybeRemindBackup() {
  const due = backupDue({
    ridesCount: listRides().length,
    lastBackupAt: storedNumber(BACKUP_KEY),
    lastRemindedAt: storedNumber(REMINDED_KEY),
  });
  if (!due) return;
  storeNumber(REMINDED_KEY, Date.now());
  toast('Descarga un respaldo de tus rides: Historial → Respaldo → Descargar', 6000);
}

// Descartados: lista con Recuperar. Se guarda primero en el historial y solo después se quita de Descartados.
async function renderTrash() {
  let rows = [];
  try { rows = await listTrash(); } catch { /* sin IndexedDB: no hay Descartados */ }
  const box = $('#trash');
  const ul = $('#trash-list');
  box.hidden = !rows.length;
  ul.textContent = '';
  for (const r of rows) {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = `${r.name || 'Ride'} · ${fmtKm(r.metrics?.distanceM || 0)} km`;
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.type = 'button';
    btn.textContent = 'Recuperar';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const ride = await getTrashed(r.id).catch(() => null);
      if (ride && getRide(ride.id)) {
        // ya estaba en el historial (p. ej. doble toque): no se pisa la versión actual
        await removeTrashed(r.id).catch(() => {});
        renderTrash();
        openRide(ride.id);
        return;
      }
      if (!ride || !saveRide(ride) || !(await rideSaved(ride.id))) {
        btn.disabled = false;
        toast('No se pudo recuperar el ride', 4000);
        return;
      }
      await removeTrashed(r.id).catch(() => {});
      renderRides();
      renderTrash();
      openRide(ride.id);
      toast('Ride recuperado');
    });
    li.append(label, btn);
    ul.append(li);
  }
}

async function downloadBackup() {
  const data = backupData({ weightKg, goal });
  const name = `rodada-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Respaldo de Rodada' });
      markBackupDone();
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  downloadBlob(blob, name);
  markBackupDone();
  toast(`Respaldo descargado: ${data.rides.length} rides`);
}

async function restoreFromFile(file) {
  try {
    const data = JSON.parse(await file.text());
    const res = restoreBackup(data);
    markAwardsSeen();
    renderRides();
    const parts = [`${res.added} ${res.added === 1 ? 'ride restaurado' : 'rides restaurados'}`];
    if (res.skipped) parts.push(`${res.skipped} ya estaban`);
    if (res.invalid) parts.push(`${res.invalid} no válidos`);
    toast(parts.join(' · '), 5000);
  } catch (e) {
    toast(e.message === 'No es un respaldo de Rodada.' ? e.message : 'No se pudo leer el respaldo', 4500);
  }
}

$('#backup-save').addEventListener('click', downloadBackup);
$('#backup-input').addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) restoreFromFile(f);
});

// ---------- Calles exactas (ajuste del recorrido a las calles con Mapbox) ----------
// El dibujo del ride se pega a las calles reales. Solo cambia la línea del mapa, del 3D y de
// los videos: km, tiempos, récords e informes siguen saliendo del GPS original, que se guarda.
const TOKEN_KEY = 'ciclo:mapbox-token';
const AUTO_KEY = 'ciclo:snap-auto';
const mapboxToken = () => localStorage.getItem(TOKEN_KEY) || '';
const streetsAuto = () => localStorage.getItem(AUTO_KEY) !== '0';
const snapJobs = new Map(); // id del ride → avance 0..1

async function snapRideById(id, { quiet = false } = {}) {
  const token = mapboxToken();
  const ride = getRide(id);
  if (!token || !ride || snapJobs.has(id)) return { ok: false };
  if (ride.points.length < 10) return { ok: false, error: 'Este ride es muy corto para ajustarlo' };
  snapJobs.set(id, 0);
  updateStreetChip();
  try {
    const snapped = await snapRide(ride.points, token, {
      onProgress: (p) => {
        snapJobs.set(id, p);
        updateStreetChip();
      },
    });
    const fresh = getRide(id);
    if (!fresh) return { ok: false };
    fresh.snapped = snapped;
    saveRide(fresh);
    if (openId === id) {
      const dp = displayPoints(fresh);
      mapView.setTrack(dp);
      mapView.setEnds(dp);
      renderPhotos(id);
    }
    if (!quiet || openId === id) toast('Recorrido ajustado a las calles', 2600);
    return { ok: true };
  } catch (e) {
    if (!quiet) toast(e.message || 'No se pudo ajustar el recorrido', 4500);
    return { ok: false, error: e.message };
  } finally {
    snapJobs.delete(id);
    updateStreetChip();
    renderStreetsInfo();
  }
}

// El botón bajo el nombre del ride: ajustar, ver sobre calles o ver el GPS original.
function updateStreetChip() {
  const chip = $('#detail-street');
  const ride = openId ? getRide(openId) : null;
  if (!chip || !ride) return;
  const job = snapJobs.get(ride.id);
  const s = ride.snapped;
  chip.hidden = !(s || mapboxToken()) || ride.points.length < 10;
  chip.disabled = job != null;
  chip.classList.toggle('on', !!(s && !s.off) && job == null);
  chip.classList.toggle('busy', job != null);
  const label = chip.querySelector('span');
  if (job != null) label.textContent = `Ajustando a las calles… ${Math.round(job * 100)} %`;
  else if (s && !s.off) label.textContent = 'Sobre calles exactas · ver GPS';
  else if (s) label.textContent = 'GPS original · ver sobre calles';
  else label.textContent = 'Ajustar a calles exactas';
}

$('#detail-street').addEventListener('click', () => {
  const ride = getRide(openId);
  if (!ride) return;
  if (!ride.snapped) {
    snapRideById(ride.id);
    return;
  }
  ride.snapped.off = !ride.snapped.off;
  saveRide(ride);
  const dp = displayPoints(ride);
  mapView.setTrack(dp);
  mapView.setEnds(dp);
  renderPhotos(ride.id);
  updateStreetChip();
});

function renderStreetsInfo() {
  const info = $('#streets-info');
  if (!info) return;
  const rides = listRides().filter((r) => r.points?.length >= 10);
  const done = rides.filter((r) => r.snapped).length;
  info.textContent = mapboxToken()
    ? `Activo · ${done} de ${rides.length} rides sobre calles`
    : 'Pega tu ruta a las calles reales, como las apps profesionales.';
  $('#streets-card').classList.toggle('on', !!mapboxToken());
  const pending = rides.length - done;
  const all = $('#streets-all');
  all.hidden = !mapboxToken() || pending === 0;
  all.textContent = `Ajustar mis rides anteriores (${pending})`;
  $('#streets-remove').hidden = !mapboxToken();
}

function openStreets() {
  $('#streets-token').value = mapboxToken();
  $('#streets-auto').checked = streetsAuto();
  $('#streets-msg').textContent = '';
  renderStreetsInfo();
  $('#streets').hidden = false;
}
const closeStreets = () => { $('#streets').hidden = true; };

$('#streets-setup').addEventListener('click', openStreets);
$('#streets-close').addEventListener('click', closeStreets);
$('#streets').addEventListener('click', (e) => { if (e.target.id === 'streets') closeStreets(); });
$('#streets-auto').addEventListener('change', (e) => localStorage.setItem(AUTO_KEY, e.target.checked ? '1' : '0'));
$('#streets-save').addEventListener('click', async () => {
  const msg = $('#streets-msg');
  const c = checkToken($('#streets-token').value);
  if (!c.ok) {
    msg.textContent = c.error;
    msg.className = 'streets-msg bad';
    return;
  }
  // se prueba la clave con una consulta mínima, sin datos tuyos: dos puntos fijos en el centro de Santiago
  msg.textContent = 'Probando la clave…';
  msg.className = 'streets-msg';
  try {
    const res = await fetch(`https://api.mapbox.com/matching/v5/mapbox/cycling/-70.6506,-33.4372;-70.6496,-33.4372?access_token=${encodeURIComponent(c.token)}`);
    if (res.status === 401 || res.status === 403) throw new Error('Mapbox no aceptó la clave. Revisa que esté completa y que permita este sitio.');
    if (!res.ok && res.status !== 422) throw new Error(`Mapbox respondió ${res.status}. Intenta de nuevo en un momento.`);
  } catch (e) {
    msg.textContent = e.message.startsWith('Mapbox') ? e.message : 'Sin conexión: conéctate y vuelve a intentarlo.';
    msg.className = 'streets-msg bad';
    return;
  }
  localStorage.setItem(TOKEN_KEY, c.token);
  msg.textContent = '✓ Clave guardada. Tus próximos rides se ajustarán solos a las calles.';
  msg.className = 'streets-msg ok';
  renderStreetsInfo();
  updateStreetChip();
});
$('#streets-remove').addEventListener('click', () => {
  localStorage.removeItem(TOKEN_KEY);
  $('#streets-token').value = '';
  $('#streets-msg').textContent = 'Clave quitada. Los rides ya ajustados se mantienen.';
  $('#streets-msg').className = 'streets-msg';
  renderStreetsInfo();
  updateStreetChip();
});
$('#streets-all').addEventListener('click', async () => {
  const btn = $('#streets-all');
  const msg = $('#streets-msg');
  const todo = listRides().filter((r) => r.points?.length >= 10 && !r.snapped).map((r) => r.id);
  btn.disabled = true;
  let ok = 0;
  let fail = 0;
  for (let i = 0; i < todo.length; i++) {
    msg.className = 'streets-msg';
    msg.textContent = `Ajustando ride ${i + 1} de ${todo.length}…`;
    const r = await snapRideById(todo[i], { quiet: true });
    if (r.ok) ok++;
    else {
      fail++;
      if (/clave|esperar/i.test(r.error || '')) {
        msg.textContent = r.error;
        msg.className = 'streets-msg bad';
        btn.disabled = false;
        return;
      }
    }
  }
  btn.disabled = false;
  msg.className = 'streets-msg ok';
  msg.textContent = `✓ ${ok} ${ok === 1 ? 'ride ajustado' : 'rides ajustados'}${fail ? ` · ${fail} no se pudieron ubicar en calles (quedan con su GPS)` : ''}`;
});
renderStreetsInfo();

// ---------- Nivel de esfuerzo y frecuencia cardíaca ----------
// Una sola tonalidad (rojo pulso), de tenue a intensa según la zona. Siempre con su etiqueta Z1–Z5.
const ZONE_COLORS = ['#7a3b32', '#a8473a', '#d65640', '#ff6a4a', '#ff9a7a'];
const HR_LINE = '#ff7a5c';

const levelMeter = (level, cls = 'lv') =>
  `<i class="${cls}" aria-hidden="true">${[1, 2, 3, 4, 5].map((n) => `<b class="${n <= level ? 'on' : ''}"></b>`).join('')}</i>`;

function effortFor(ride, m) {
  return rideEffort(ride.points, { hrMax: hrMaxFor({ hrMax }), extra: m.extra ? { movingMs: m.extra.movingMs, kmh: m.extra.kmh } : null });
}

// Gráfico de pulso a lo largo del recorrido, con las bandas de zona de fondo.
function hrChartHtml(ride, e) {
  const s = hrSeries(ride.points);
  if (!s) return '';
  const W = 400, H = 150, left = 26, right = 8, top = 10, bottom = 20;
  const lo = Math.max(40, Math.floor((s.minHr - 8) / 10) * 10);
  const hi = Math.ceil((s.maxHr + 6) / 10) * 10;
  const xMax = Math.max(s.totalKm, 0.1);
  const x = (km) => left + ((W - left - right) * km) / xMax;
  const y = (hr) => top + (H - top - bottom) * (1 - (hr - lo) / (hi - lo));
  const bands = ZONES.map((z, i) => {
    const from = Math.max(lo, z.from * e.hrMax);
    const to = Math.min(hi, (ZONES[i + 1]?.from ?? 1.2) * e.hrMax);
    if (to <= lo || from >= hi) return '';
    const y1 = y(to), y2 = y(from);
    return `<rect x="${left}" y="${y1}" width="${W - left - right}" height="${y2 - y1}" fill="${ZONE_COLORS[i]}" opacity=".14"/>
      ${y2 - y1 > 11 ? `<text x="${W - right - 3}" y="${(y1 + y2) / 2 + 3.5}" text-anchor="end" class="zl">Z${z.n}</text>` : ''}`;
  }).join('');
  const line = s.pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.km).toFixed(1)},${y(p.hr).toFixed(1)}`).join('');
  const area = `${line}L${x(s.pts[s.pts.length - 1].km).toFixed(1)},${H - bottom}L${x(s.pts[0].km).toFixed(1)},${H - bottom}Z`;
  const ticksY = [];
  for (let v = lo; v <= hi; v += hi - lo > 60 ? 20 : 10) ticksY.push(v);
  const stepKm = xMax > 60 ? 20 : xMax > 25 ? 10 : xMax > 10 ? 5 : xMax > 4 ? 2 : 1;
  const ticksX = [];
  for (let k = stepKm; k < xMax - stepKm * 0.3; k += stepKm) ticksX.push(k);
  const peak = s.pts.reduce((b, p) => (p.hr > b.hr ? p : b), s.pts[0]);
  const ya = y(e.avgHr);
  return `
    <div class="hr-card">
      <div class="pf-head"><span>Frecuencia cardíaca</span><span>prom. ${Math.round(e.avgHr)} · máx. ${Math.round(s.maxHr)} lpm</span></div>
      <div class="hr-plot">
        <svg class="hr-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pulso a lo largo del recorrido: promedio ${Math.round(e.avgHr)}, máximo ${Math.round(s.maxHr)} latidos por minuto">
          <defs><linearGradient id="hrg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${HR_LINE}" stop-opacity=".32"/><stop offset="1" stop-color="${HR_LINE}" stop-opacity="0"/></linearGradient></defs>
          ${bands}
          ${ticksY.map((v) => `<text x="${left - 5}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`).join('')}
          ${ticksX.map((k) => `<text x="${x(k)}" y="${H - 5}" text-anchor="middle">${k} km</text>`).join('')}
          <path d="${area}" fill="url(#hrg)"/>
          <line class="avg" x1="${left}" x2="${W - right}" y1="${ya}" y2="${ya}"/>
          <path d="${line}" fill="none" stroke="${HR_LINE}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
          <circle cx="${x(peak.km)}" cy="${y(peak.hr)}" r="4" fill="${HR_LINE}" stroke="#14181b" stroke-width="2"/>
          <line class="cross" x1="0" x2="0" y1="${top}" y2="${H - bottom}" visibility="hidden"/>
          <circle class="cross-dot" r="4" fill="${HR_LINE}" stroke="#14181b" stroke-width="2" visibility="hidden"/>
          <rect class="hr-hit" x="${left}" y="0" width="${W - left - right}" height="${H}" fill="transparent"/>
        </svg>
        <div class="pg-tip hr-tip" hidden></div>
      </div>
    </div>`;
}

// Minutos en cada zona: barras horizontales con extremo redondeado, de Z5 a Z1.
function zonesHtml(e) {
  const total = e.zonesMs.reduce((a, b) => a + b, 0) + e.belowMs;
  if (!(total > 0)) return '';
  const maxMs = Math.max(...e.zonesMs, 1);
  const rows = ZONES.map((z, i) => ({ z, ms: e.zonesMs[i], color: ZONE_COLORS[i] })).reverse().map(({ z, ms, color }) => {
    const pct = Math.round((ms / total) * 100);
    const lo = Math.round(z.from * e.hrMax);
    const hi = z.n < 5 ? Math.round(ZONES[z.n].from * e.hrMax) - 1 : null;
    return `<div class="zone-row">
      <span class="zn"><b>Z${z.n}</b> ${z.label.slice(3)}<small>${hi ? `${lo}–${hi}` : `${lo}+`} lpm</small></span>
      <span class="zbar"><i style="width:${ms > 0 ? Math.max(2, (ms / maxMs) * 100).toFixed(1) : 0}%;background:${color}"></i></span>
      <span class="zv">${clockText(ms)}<small>${pct} %</small></span>
    </div>`;
  }).join('');
  return `<div class="zones">${rows}${e.belowMs >= 60000 ? `<p class="zone-note">${clockText(e.belowMs)} bajo Z1 (rodando muy suave o en bajadas)</p>` : ''}</div>`;
}

// Tooltip con línea guía en el gráfico de pulso.
function bindHrChart(root, ride) {
  const svg = root.querySelector('.hr-chart');
  if (!svg) return;
  const s = hrSeries(ride.points);
  const e = effortFor(ride, rideMetrics(ride, { weightKg }));
  const W = 400, H = 150, left = 26, right = 8, top = 10, bottom = 20;
  const lo = Math.max(40, Math.floor((s.minHr - 8) / 10) * 10);
  const hi = Math.ceil((s.maxHr + 6) / 10) * 10;
  const xMax = Math.max(s.totalKm, 0.1);
  const tip = root.querySelector('.hr-tip');
  const cross = svg.querySelector('.cross');
  const dot = svg.querySelector('.cross-dot');
  const plot = root.querySelector('.hr-plot');
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const vx = ((ev.clientX - r.left) / r.width) * W;
    const km = Math.max(0, Math.min(xMax, ((vx - left) / (W - left - right)) * xMax));
    let best = s.pts[0];
    for (const p of s.pts) if (Math.abs(p.km - km) < Math.abs(best.km - km)) best = p;
    const px = left + ((W - left - right) * best.km) / xMax;
    const py = top + (H - top - bottom) * (1 - (best.hr - lo) / (hi - lo));
    cross.setAttribute('x1', px);
    cross.setAttribute('x2', px);
    cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', px);
    dot.setAttribute('cy', py);
    dot.setAttribute('visibility', 'visible');
    const z = zoneOf(best.hr, e.hrMax);
    tip.innerHTML = `<b>${Math.round(best.hr)} lpm</b> <span>· km ${fmtNum(best.km)}</span><br><span>${z ? ZONES[z - 1].label : 'Bajo Z1'}</span>`;
    const pr = plot.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max((px / W) * r.width + r.left - pr.left, 80), pr.width - 80)}px`;
    tip.style.top = `${Math.max((py / H) * r.height + r.top - pr.top - 8, 40)}px`;
    tip.hidden = false;
  };
  const hide = () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
  };
  const hit = svg.querySelector('.hr-hit');
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', hide);
}

// FC máxima: la ingresa el rider; si no, se usa 190 (o la estimación por edad si algún día se pide).
let hrMax = getHrMax();
const hrMaxInput = $('#hrmax');
hrMaxInput.value = hrMax || '';
hrMaxInput.addEventListener('change', () => {
  const v = Math.round(Number(hrMaxInput.value));
  if (!hrMaxInput.value) {
    hrMax = null;
    setHrMax(null);
    toast('FC máxima: se usará 190 lpm');
  } else if (v >= 120 && v <= 230) {
    hrMax = v;
    setHrMax(v);
    toast(`FC máxima: ${v} lpm`);
  } else {
    hrMaxInput.value = hrMax || '';
    toast('Ingresa una FC máxima entre 120 y 230 lpm');
    return;
  }
  if (openId) openRide(openId);
});

// Pulsómetro Bluetooth en vivo: el pulso se guarda en cada punto GPS y se ve en pantalla.
let hrm = null;
let liveHr = null; // {bpm, at}
const hrmBtn = $('#hrm-btn');
if (!hasBluetooth()) {
  hrmBtn.hidden = true;
}
function renderLiveHr() {
  const tile = $('#tile-alt');
  const fresh = liveHr && performance.now() - liveHr.at < 8000;
  tile.classList.toggle('hr-live', !!fresh);
  if (fresh) {
    const z = zoneOf(liveHr.bpm, hrMaxFor({ hrMax }));
    $('#m-alt').textContent = liveHr.bpm;
    $('#m-alt-label').textContent = z ? `lpm · Z${z}` : 'lpm';
    tile.dataset.zone = z;
  } else {
    $('#m-alt-label').textContent = 'altitud m';
    delete tile.dataset.zone;
  }
}
hrmBtn.addEventListener('click', async () => {
  if (hrm) {
    hrm.disconnect();
    hrm = null;
    liveHr = null;
    hrmBtn.classList.remove('on');
    $('#hrm-label').textContent = 'Pulsómetro';
    renderLiveHr();
    return;
  }
  try {
    hrm = await connectHrm({
      onBpm(bpm) {
        liveHr = { bpm, at: performance.now() };
        renderLiveHr();
      },
      onLost() {
        hrm = null;
        liveHr = null;
        hrmBtn.classList.remove('on');
        $('#hrm-label').textContent = 'Pulsómetro';
        renderLiveHr();
        toast('Se desconectó el pulsómetro', 4000);
      },
    });
    hrmBtn.classList.add('on');
    $('#hrm-label').textContent = hrm.name;
    toast(`Conectado: ${hrm.name}`);
  } catch (err) {
    hrm = null;
    if (err.name !== 'NotFoundError') toast('No se pudo conectar el pulsómetro. Revisa que esté encendido y con Bluetooth.', 5000);
  }
});

// ---------- Escala de esfuerzo 1–10: la estima la app y el rider la puede ajustar ----------
const autoRpeMemo = new Map();
function autoRpe(r) {
  const x = extraTotals(r);
  const key = `${r.id}:${r.points.length}:${hrMax || 0}:${x?.movingMs || 0}`;
  if (!autoRpeMemo.has(key)) {
    const extra = x?.movingMs > 0 ? { movingMs: x.movingMs, kmh: x.distanceM / 1000 / (x.movingMs / 3600000) } : null;
    autoRpeMemo.set(key, rpeFromScore(rideEffort(r.points, { hrMax: hrMaxFor({ hrMax }), extra }).score));
  }
  return autoRpeMemo.get(key);
}
const rideRpe = (r) => r.rpe ?? autoRpe(r);
// Sin pulso del reloj o del pulsómetro la app no puede medir bien el esfuerzo: se lo pregunta al rider.
const hasHr = (points) => {
  let n = 0;
  for (const p of points) if (p.hr > 0) n += 1;
  return n >= Math.max(10, points.length * 0.3);
};
const needsRpe = (r) => r.rpe == null && !hasHr(r.points);
const rideLoad = (r) => sessionLoad(r.metrics?.movingMs || 0, rideRpe(r)); // metrics ya incluye los tramos completados

const rpeMeter = (n) => `<i class="rpe-meter" aria-hidden="true">${Array.from({ length: 10 }, (_, i) => `<b class="${i < n ? 'on' : ''}"></b>`).join('')}</i>`;

// Escala táctil: 10 columnas que crecen; se toca o se desliza. Accesible como grupo de opciones.
function rpeScaleHtml(value, suggested) {
  const cols = Array.from({ length: 10 }, (_, i) => {
    const n = i + 1;
    return `<button type="button" class="rpe-b${value && n <= value ? ' on' : ''}${n === value ? ' sel' : ''}" role="radio" aria-checked="${n === value}" aria-label="${n}: ${rpeLevel(n).label}" data-n="${n}" style="--h:${28 + i * 8}%;--o:${0.35 + i * 0.065}">
      ${n === suggested ? `<em class="rpe-app" title="Referencia de la app">${value ? 'app' : 'ref.'}</em>` : ''}<span>${n}</span></button>`;
  }).join('');
  return `<div class="rpe-scale" role="radiogroup" aria-label="Esfuerzo de 1 a 10">${cols}</div>
    <div class="rpe-groups" aria-hidden="true"><span>Suave</span><span>Moderado</span><span>Exigente</span><span>Muy exigente</span><span>Máximo</span></div>
    <div class="rpe-read"><b class="rpe-n">${value || '?'}</b><div><strong>${value ? rpeLevel(value).label : 'Toca un número'}</strong><span>${value ? RPE_TEXT[value] : '1 es un paseo; 10, todo lo que tenías'}</span></div></div>`;
}

function bindRpeScale(root, value, suggested, onChange) {
  const scale = root.querySelector('.rpe-scale');
  let cur = value;
  const set = (n) => {
    n = clampRpe(n);
    root.querySelector('.rpe-scale').classList.add('picked');
    if (n === cur) return;
    cur = n;
    scale.querySelectorAll('.rpe-b').forEach((b) => {
      const k = Number(b.dataset.n);
      b.classList.toggle('on', k <= n);
      b.classList.toggle('sel', k === n);
      b.setAttribute('aria-checked', String(k === n));
    });
    root.querySelector('.rpe-n').textContent = n;
    root.querySelector('.rpe-read strong').textContent = rpeLevel(n).label;
    root.querySelector('.rpe-read span').textContent = RPE_TEXT[n];
    navigator.vibrate?.(8);
    onChange(n);
  };
  const fromX = (x) => {
    const r = scale.getBoundingClientRect();
    return Math.floor(((x - r.left) / r.width) * 10) + 1;
  };
  let dragging = false;
  scale.addEventListener('pointerdown', (e) => {
    dragging = true;
    try { scale.setPointerCapture(e.pointerId); } catch { /* sin captura: igual funciona con toques */ }
    set(fromX(e.clientX));
  });
  scale.addEventListener('pointermove', (e) => { if (dragging) set(fromX(e.clientX)); });
  scale.addEventListener('pointerup', () => { dragging = false; });
  scale.addEventListener('pointercancel', () => { dragging = false; });
  scale.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); set(cur + 1); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); set(cur - 1); }
  });
}

// Calificación elegida en el diálogo de finalizar (se guarda solo si el rider la tocó).
let finishRpe = null;
function renderFinishRpe(points) {
  const suggested = rpeFromScore(rideEffort(points, { hrMax: hrMaxFor({ hrMax }) }).score);
  const withHr = hasHr(points);
  finishRpe = { value: withHr ? suggested : null, touched: false };
  const box = $('#finish-rpe');
  box.dataset.ask = withHr ? '' : '1';
  box.innerHTML = withHr
    ? `<div class="rpe-h"><b>¿Cómo lo sentiste?</b><span>Con tu pulso, la app estima <b>${suggested}</b>. Toca o desliza si fue distinto.</span></div>${rpeScaleHtml(suggested, suggested)}`
    : `<div class="rpe-h"><b>¿Qué tan duro fue?</b><span>Sin pulso del reloj la app no puede medir tu esfuerzo: califícalo tú. Según tu velocidad y la pendiente, la referencia es <b>${suggested}</b>.</span></div>${rpeScaleHtml(null, suggested)}`;
  bindRpeScale(box, finishRpe.value, suggested, (n) => {
    finishRpe = { value: n, touched: true };
    box.dataset.ask = '';
  });
}

// Diálogo para calificar (o cambiar) el esfuerzo de un ride guardado.
let rpeEditing = null;
function openRpeDialog(rideId) {
  const ride = getRide(rideId);
  if (!ride) return;
  const suggested = autoRpe(ride);
  const withHr = hasHr(ride.points);
  rpeEditing = { id: rideId, value: ride.rpe ?? (withHr ? suggested : null) };
  $('#rpe-body').innerHTML = `<p class="rpe-sub">${withHr
    ? `Con tu pulso, la app estimó <b>${suggested}</b>. Tu sensación manda: ajústalo si fue distinto.`
    : `Este ride no tiene pulso, así que la app no puede medir tu esfuerzo. Según velocidad y pendiente la referencia es <b>${suggested}</b>, pero tú sabes cómo lo sentiste.`}</p>${rpeScaleHtml(rpeEditing.value, suggested)}`;
  bindRpeScale($('#rpe-body'), rpeEditing.value, suggested, (n) => { rpeEditing.value = n; });
  $('#rpe-clear').hidden = ride.rpe == null;
  $('#rpe-dialog').hidden = false;
  $('#rpe-body .rpe-b.sel')?.focus();
}
function closeRpeDialog() {
  $('#rpe-dialog').hidden = true;
  rpeEditing = null;
  // las medallas que esperaban a la calificación se muestran ahora, una sola vez
  const id = rpePendingCelebration;
  rpePendingCelebration = null;
  const ride = id && getRide(id);
  if (ride) { celebrateAwards(ride); celebrateChallenges(ride); }
}
let rpePendingCelebration = null;
// Tras guardar o importar: primero la calificación de esfuerzo (si falta) y después las medallas.
function celebrateAfterRpe(ride) {
  if (needsRpe(ride)) {
    rpePendingCelebration = ride.id;
    openRpeDialog(ride.id);
    return;
  }
  celebrateAwards(ride);
  celebrateChallenges(ride);
}
function saveRpe(value) {
  const ride = getRide(rpeEditing.id);
  closeRpeDialog();
  if (!ride) return;
  if (value == null) {
    delete ride.rpe;
    delete ride.rpeBy;
  } else {
    ride.rpe = value;
    ride.rpeBy = 'rider';
  }
  saveRide(ride);
  toast(value == null ? 'Se usará el esfuerzo estimado por la app' : `Esfuerzo guardado: ${value} · ${rpeLevel(value).label}`);
  celebrateAwards(ride);
  renderRides();
  openRide(ride.id);
}
$('#rpe-save').addEventListener('click', () => {
  if (rpeEditing?.value == null) {
    toast('Toca un número del 1 al 10');
    return;
  }
  saveRpe(rpeEditing.value);
});
$('#rpe-clear').addEventListener('click', () => saveRpe(null));
$('#rpe-close').addEventListener('click', closeRpeDialog);

// Tarjeta de esfuerzo del detalle: número 1–10, nivel, quién lo determinó, carga y recuperación.
function effortHtml(ride, m) {
  const e = effortFor(ride, m);
  const suggested = autoRpe(ride);
  const rpe = ride.rpe ?? suggested;
  const lv = rpeLevel(rpe);
  const byRider = ride.rpe != null;
  const load = rideLoad(ride);
  if (needsRpe(ride)) {
    return `
    <div class="sec-h">Nivel de esfuerzo</div>
    <div class="effort ask">
      <div class="effort-top">
        <div class="effort-lv"><b>?</b><span>/10</span></div>
        <div class="effort-main">
          <strong>Califica tu esfuerzo</strong>
          <small>Este ride no tiene pulso: la app no puede medirlo sola. Referencia según velocidad y pendiente: ${suggested}.</small>
        </div>
        <button class="btn primary rpe-edit" type="button" data-ride="${ride.id}">Calificar</button>
      </div>
      <p class="effort-src">Tu calificación se usa para la carga de entrenamiento, la recuperación y los premios.</p>
    </div>`;
  }
  const srcFull = byRider
    ? `Calificado por ti · la app estimó ${suggested}${suggested !== rpe ? ` (${rpe > suggested ? 'lo sentiste más duro' : 'lo sentiste más fácil'} de lo que indican tus datos)` : ''}`
    : e.source === 'pulso'
      ? `Estimado por la app con tu pulso (FC máx. ${e.hrMax} lpm${hrMax ? '' : ', estimada'})`
      : 'Estimado por la app con velocidad, calorías y pendiente';
  return `
    <div class="sec-h">Nivel de esfuerzo</div>
    <div class="effort" data-level="${lv.level}">
      <div class="effort-top">
        <div class="effort-lv"><b>${rpe}</b><span>/10</span></div>
        <div class="effort-main">
          <strong>${lv.label}</strong>
          ${rpeMeter(rpe)}
          <small>Carga ${Math.round(load).toLocaleString('es-CL')} · recuperación ~${lv.recoveryH} h</small>
        </div>
        <button class="btn rpe-edit" type="button" data-ride="${ride.id}">${byRider ? 'Cambiar' : 'Calificar'}</button>
      </div>
      <p class="effort-tip">${lv.tip}</p>
      <p class="effort-src">${srcFull}</p>
    </div>
    ${e.source === 'pulso' ? hrChartHtml(ride, e) + zonesHtml(e) : ''}`;
}

// ---------- Carga de entrenamiento: 7 días frente a 28 días ----------
function loadHtml(rides) {
  const series = loadSeries(rides, { days: 42, loadOf: rideLoad });
  const last = series[series.length - 1];
  const st = loadStatus(last.acute, last.chronic);
  if (!st) return '';
  const lastRide = rides.reduce((a, r) => (r.startedAt > a ? r.startedAt : a), 0);
  const daysAgo = Math.floor((Date.now() - lastRide) / 86400000);
  const ago = daysAgo <= 0 ? 'hoy' : daysAgo === 1 ? 'ayer' : `hace ${daysAgo} días`;
  const W = 320, H = 110, top = 8, bottom = 16, right = 42;
  const max = Math.max(...series.map((d) => Math.max(d.acute, d.chronic)), 1) * 1.15;
  const maxBar = Math.max(...series.map((d) => d.load), 1);
  const step = (W - right) / series.length;
  const xc = (i) => i * step + step / 2;
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const base = H - bottom;
  const bars = series.map((d, i) => d.load > 0
    ? `<rect class="ld-bar" x="${(xc(i) - step * 0.32).toFixed(1)}" width="${(step * 0.64).toFixed(1)}" y="${(base - (d.load / maxBar) * (H - top - bottom) * 0.55).toFixed(1)}" height="${((d.load / maxBar) * (H - top - bottom) * 0.55).toFixed(1)}" rx="1.5"/>` : '').join('');
  const path = (k) => series.map((d, i) => `${i ? 'L' : 'M'}${xc(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join('');
  const ticks = series.map((d, i) => {
    const dt = new Date(d.t);
    return dt.getDay() === 1 && i < series.length - 3 ? `<text x="${xc(i)}" y="${H - 3}" text-anchor="middle">${fmtDate(d.t)}</text>` : '';
  }).join('');
  const lastI = series.length - 1;
  let ya = y(last.acute) + 3.5;
  let yc = y(last.chronic) + 3.5;
  if (Math.abs(ya - yc) < 11) { if (ya < yc) { ya -= 5; yc += 5; } else { ya += 5; yc -= 5; } }
  const pct = st.pct == null ? '' : `${st.pct > 0 ? '+' : '−'}${Math.abs(Math.round(st.pct * 100))} %`;
  const arrow = { 'muy-bajo': '▼▼', bajo: '▼', estable: '●', alto: '▲', 'muy-alto': '▲▲', inicio: '●' }[st.key];
  return `
    <div class="sec-h">Carga de entrenamiento</div>
    <div class="load" data-status="${st.key}">
      <div class="load-h"><strong><i>${arrow}</i>${st.label}</strong><span>${pct ? `${pct} · ` : ''}carga de 7 días vs. 28 días</span></div>
      <p class="load-text">Tu último ride fue ${ago}. ${st.text}</p>
      <div class="ld-plot">
        <svg class="ld-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Carga diaria de las últimas 6 semanas con promedios de 7 y 28 días">
          ${bars}
          <line class="ld-base" x1="0" x2="${W - right}" y1="${base}" y2="${base}"/>
          <path class="ld-28" d="${path('chronic')}"/>
          <path class="ld-7" d="${path('acute')}"/>
          <circle cx="${xc(lastI)}" cy="${y(last.acute)}" r="3.5" class="ld-dot"/>
          <text class="ld-lab a" x="${xc(lastI) + 7}" y="${ya}">7 días</text>
          <text class="ld-lab" x="${xc(lastI) + 7}" y="${yc}">28 días</text>
          ${ticks}
          <line class="cross" x1="0" x2="0" y1="${top}" y2="${base}" visibility="hidden"/>
          <rect class="ld-hit" x="0" y="0" width="${W - right}" height="${H}" fill="transparent"/>
        </svg>
        <div class="pg-tip ld-tip" hidden></div>
      </div>
      <p class="load-foot">Carga = minutos de entrenamiento × esfuerzo (1–10). Las barras son la carga de cada día.</p>
    </div>`;
}

function bindLoad(root) {
  const svg = root.querySelector('.ld-chart');
  if (!svg) return;
  const rides = listRides();
  const series = loadSeries(rides, { days: 42, loadOf: rideLoad });
  const W = 320, right = 42;
  const step = (W - right) / series.length;
  const tip = root.querySelector('.ld-tip');
  const cross = svg.querySelector('.cross');
  const plot = root.querySelector('.ld-plot');
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const vx = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(series.length - 1, Math.floor(vx / step)));
    const d = series[i];
    const x = i * step + step / 2;
    cross.setAttribute('x1', x);
    cross.setAttribute('x2', x);
    cross.setAttribute('visibility', 'visible');
    const dayRides = rides.filter((rr) => new Date(rr.startedAt).toDateString() === new Date(d.t).toDateString());
    tip.innerHTML = `<b>${new Date(d.t).toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short' })}</b><br><span>${d.load > 0 ? `Carga del día ${Math.round(d.load)} · ${dayRides.length} ${dayRides.length === 1 ? 'ride' : 'rides'}` : 'Sin rides'}</span><br><span>Prom. 7 días ${Math.round(d.acute)} · 28 días ${Math.round(d.chronic)}</span>`;
    const pr = plot.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max((x / W) * r.width + r.left - pr.left, 100), pr.width - 100)}px`;
    tip.style.top = `${Math.max(58, r.top - pr.top + 52)}px`;
    tip.hidden = false;
  };
  const hit = svg.querySelector('.ld-hit');
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
  });
}

// ---------- Premios por logros: medallas hexagonales propias ----------
const TIER_COLORS = {
  bronce: ['#f6caa4', '#a8673a', '#5a3218'],
  plata: ['#f5f8fa', '#97a3ad', '#46505a'],
  oro: ['#fff0b3', '#d9a21b', '#6b4b00'],
  volt: ['#f4ffc2', '#a6d400', '#3d5200'],
};
const AWARD_ICONS = {
  bike: '<circle cx="6" cy="16" r="3.2"/><circle cx="18" cy="16" r="3.2"/><path d="M6 16l4-7h5l3 7M10 9l3 7h-3M14 6h2"/>',
  road: '<path d="M8 21l3-18M16 21l-3-18M12 7v2M12 12v2M12 17v2"/>',
  mountain: '<path d="M3 19l6-10 4 6 3-4 5 8z"/>',
  globe: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c3 3 3 13 0 16M12 4c-3 3-3 13 0 16"/>',
  flame: '<path d="M12 21c-4 0-6.5-2.6-6.5-6 0-3.5 2.6-5.2 3.6-8.5 2.2 1.6 3 3.6 3 5.3 1-.8 1.6-2 1.8-3.4 2.4 1.8 4.6 4.1 4.6 6.9 0 3.3-2.5 5.7-6.5 5.7z"/>',
  stack: '<path d="M4 8l8-4 8 4-8 4zM4 12l8 4 8-4M4 16l8 4 8-4"/>',
  bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M9 20h6"/>',
};
const awardValueText = (a) => {
  if (a.id === 'record') return ['PR', 'récord'];
  if (a.id === 'first') return ['1', 'ride'];
  if (a.id === 'limit') return ['10', 'de 10'];
  if (a.id === 'early') return ['7', 'am'];
  return [a.value.toLocaleString('es-CL'), a.unit];
};
let medalSeq = 0;
function medalSvg(a, { locked = false, size = 96 } = {}) {
  const id = `md${++medalSeq}`;
  const [hi, mid, lo] = TIER_COLORS[a.tier];
  const [val, unit] = awardValueText(a);
  const hex = (r) => Array.from({ length: 6 }, (_, i) => {
    const ang = (Math.PI / 3) * i - Math.PI / 2;
    return `${(50 + r * Math.cos(ang)).toFixed(2)},${(50 + r * Math.sin(ang)).toFixed(2)}`;
  }).join(' ');
  const fs = val.length > 4 ? 17 : val.length > 2 ? 21 : 26;
  return `<svg class="medal${locked ? ' locked' : ''}" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">
    <defs>
      <linearGradient id="${id}a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hi}"/><stop offset=".55" stop-color="${mid}"/><stop offset="1" stop-color="${lo}"/></linearGradient>
      <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#20262b"/><stop offset="1" stop-color="#0c0f11"/></linearGradient>
    </defs>
    <polygon points="${hex(47)}" fill="url(#${id}a)"/>
    <polygon points="${hex(39)}" fill="url(#${id}b)" stroke="${lo}" stroke-width="1"/>
    <polygon points="${hex(35)}" fill="none" stroke="url(#${id}a)" stroke-width=".8" opacity=".55"/>
    <g transform="translate(40 21) scale(.84)" fill="none" stroke="url(#${id}a)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${AWARD_ICONS[a.icon]}</g>
    <text x="50" y="${61 + (26 - fs) / 3}" text-anchor="middle" font-family="Barlow Condensed, system-ui, sans-serif" font-weight="700" font-size="${fs}" fill="url(#${id}a)">${val}</text>
    <text x="50" y="74" text-anchor="middle" font-family="Barlow, system-ui, sans-serif" font-weight="600" font-size="7.5" letter-spacing="1.2" fill="${hi}" opacity=".8">${unit.toUpperCase()}</text>
  </svg>`;
}

function awardsHtml(rides) {
  const earned = earnedAwards(rides, { best5k });
  const next = nextAwards(rides, earned).slice(0, 3);
  const recent = [...earned].reverse();
  const shown = recent.slice(0, 8);
  const medals = shown.map((e) => {
    const a = awardById(e.id);
    return `<button class="aw" type="button" data-award="${a.id}" data-ride="${e.rideId}" data-at="${e.at}">${medalSvg(a, { size: 72 })}<span>${a.title}</span></button>`;
  }).join('');
  const nextHtml = next.map(({ award: a, current, progress }) => `
    <div class="aw-next">
      ${medalSvg(a, { locked: true, size: 44 })}
      <div><b>${a.title}</b><span class="aw-bar"><i style="width:${(progress * 100).toFixed(1)}%"></i></span>
      <small>${a.kind === 'rides' ? `${current} de ${a.value}` : `${fmtNum(current)} de ${a.value.toLocaleString('es-CL')} ${a.unit}`}</small></div>
    </div>`).join('');
  return `
    <div class="sec-h">Premios · ${earned.length} de ${AWARDS.length}</div>
    ${earned.length ? `<div class="aw-grid">${medals}</div>` : '<p class="empty">Tu primer premio llega con tu primer ride.</p>'}
    ${earned.length ? `<div class="aw-btns">${earned.length > 8 ? '<button class="btn aw-all" type="button">Ver todos</button>' : ''}<button class="btn aw-board" type="button">Compartir medallero</button></div>` : ''}
    ${nextHtml ? `<div class="aw-nexts"><span class="aw-nh">Próximos premios</span>${nextHtml}</div>` : ''}`;
}

function bindAwards(root) {
  root.querySelectorAll('.aw').forEach((b) => b.addEventListener('click', () => showAward(awardById(b.dataset.award), { rideId: b.dataset.ride, at: Number(b.dataset.at) })));
  root.querySelector('.aw-all')?.addEventListener('click', showAllAwards);
  root.querySelector('.aw-board')?.addEventListener('click', (e) => shareMedalBoard(e.currentTarget));
}

// Vitrina completa: ganados y por ganar.
function showAllAwards() {
  const earned = new Map(earnedAwards(listRides(), { best5k }).map((e) => [e.id, e]));
  $('#award-body').innerHTML = `<span class="eyebrow">Tus premios</span><h2>${earned.size} de ${AWARDS.length}</h2>
    <div class="aw-grid all">${AWARDS.map((a) => {
      const e = earned.get(a.id);
      return `<div class="aw${e ? '' : ' off'}">${medalSvg(a, { locked: !e, size: 64 })}<span>${a.title}</span><small>${e ? fmtDate(e.at) : a.desc}</small></div>`;
    }).join('')}</div>`;
  $('#award-actions').innerHTML = '<button class="btn primary" id="award-ok" type="button">Cerrar</button>';
  $('#award-ok').addEventListener('click', closeAward);
  $('#award').dataset.mode = 'all';
  $('#award').hidden = false;
}

// Una medalla en grande: al ganarla (celebración) o al tocarla en la vitrina.
let awardQueue = [];
function showAward(a, { rideId, at, fresh = false, idx = 0, total = 1 } = {}) {
  const box = $('#award');
  box.dataset.mode = fresh ? 'new' : 'view';
  $('#award-body').innerHTML = `
    <span class="eyebrow">${fresh ? (total > 1 ? `¡Nuevo premio! · ${idx + 1} de ${total}` : '¡Nuevo premio!') : 'Premio'}</span>
    <div class="aw-big">${medalSvg(a, { size: 190 })}</div>
    <h2>${a.title}</h2>
    <p class="aw-desc">${a.desc}${at ? ` Lo ganaste el ${new Date(at).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' })}.` : ''}</p>`;
  $('#award-actions').innerHTML = `
    ${!fresh && rideId && rideId !== openId ? '<button class="btn" id="award-ride" type="button">Ver el ride</button>' : ''}
    <button class="btn" id="award-share" type="button">Compartir</button>
    <button class="btn primary" id="award-ok" type="button">${fresh && idx + 1 < total ? 'Siguiente' : fresh ? '¡Genial!' : 'Cerrar'}</button>`;
  $('#award-ok').addEventListener('click', () => {
    if (fresh && awardQueue.length) {
      const nx = awardQueue.shift();
      showAward(nx.award, nx.opts);
    } else closeAward();
  });
  $('#award-ride')?.addEventListener('click', () => {
    closeAward();
    openRide(rideId);
  });
  $('#award-share').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const ride = rideId ? getRide(rideId) : null;
      await shareImage(await achievementsBlob([a], ride), shareFileName(`premio-${a.title}`), a.title);
    } catch {
      toast('No se pudo crear la imagen', 4000);
    } finally {
      btn.disabled = false;
    }
  });
  box.hidden = false;
  $('#award-ok').focus();
}
function closeAward() {
  $('#award').hidden = true;
  awardQueue = [];
}

// Al guardar o calificar un ride: muestra los premios nuevos, uno tras otro, con voz y vibración.
function celebrateAwards(ride) {
  const rides = listRides();
  const fresh = newAwards(ride, rides, { best5k });
  if (!fresh.length) return [];
  const known = new Set(ride.awards || []);
  for (const r of rides) if (r.id !== ride.id) for (const id of r.awards || []) known.add(id);
  const unseen = fresh.filter((a) => !known.has(a.id));
  ride.awards = fresh.map((a) => a.id);
  saveRide(ride);
  if (!unseen.length) return [];
  const items = unseen.map((a, i) => ({ award: a, opts: { rideId: ride.id, at: ride.startedAt, fresh: true, idx: i, total: unseen.length } }));
  const first = items.shift();
  awardQueue = items;
  showAward(first.award, first.opts);
  navigator.vibrate?.([60, 40, 60, 40, 60, 40, 260]);
  speak(unseen.length === 1 ? `Ganaste un premio: ${unseen[0].title}.` : `Ganaste ${unseen.length} premios. ${unseen.map((a) => a.title).join(', ')}.`);
  return unseen;
}
$('#award').addEventListener('click', (e) => { if (e.target.id === 'award') closeAward(); });

// Premios ya ganados en rides anteriores (o restaurados) se marcan como vistos: no se celebran de nuevo.
function markAwardsSeen() {
  const rides = listRides();
  const byRide = new Map();
  for (const e of earnedAwards(rides, { best5k })) {
    if (!byRide.has(e.rideId)) byRide.set(e.rideId, []);
    byRide.get(e.rideId).push(e.id);
  }
  for (const r of rides) {
    const ids = byRide.get(r.id) || [];
    const have = new Set(r.awards || []);
    if (ids.some((id) => !have.has(id))) {
      r.awards = [...new Set([...have, ...ids])];
      saveRide(r);
    }
  }
}

// Medallas ganadas en un ride, en su detalle.
function rideAwardsHtml(ride) {
  const mine = earnedAwards(listRides(), { best5k }).filter((e) => e.rideId === ride.id);
  if (!mine.length) return '';
  return `<div class="sec-h">Premios de este ride</div><div class="aw-row">${mine.map((e) => {
    const a = awardById(e.id);
    return `<button class="aw small" type="button" data-award="${a.id}" data-ride="${e.rideId}" data-at="${e.at}">${medalSvg(a, { size: 56 })}<span>${a.title}</span></button>`;
  }).join('')}</div>`;
}

// =====================================================================
// Entrenador: forma del día, retos del mes, plan, segmentos, bici y seguridad
// =====================================================================
const readJson = (k, def) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? def;
  } catch {
    return def;
  }
};
const writeJson = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch { /* sin espacio */ }
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const kmTxt = (v) => v.toLocaleString('es-CL', { maximumFractionDigits: v < 100 ? 1 : 0 });

// ---------- Hoy: forma y frescura + la sesión que toca ----------
const FORM_KEYS = ['fatiga', 'cargado', 'equilibrado', 'fresco', 'muy-fresco'];
function todayHtml(rides) {
  const series = formSeries(rides, { loadOf: rideLoad });
  const last = series[series.length - 1];
  const st = formStatus(last.fitness, last.fatigue);
  const plan = getPlan();
  const ps = plan ? planStatus(plan, rides) : null;
  const next = ps?.next;
  const tired = st.key === 'fatiga' || st.key === 'cargado';
  // posición en la escala de frescura: −40 % … +40 %
  const pos = st.r == null ? 50 : Math.max(3, Math.min(97, 50 + (st.r / 0.4) * 50));
  const idx = FORM_KEYS.indexOf(st.key);
  return `
    <div class="today" data-form="${st.key}">
      <div class="today-h"><span class="eyebrow">Hoy · ${new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
      <div class="today-main">
        <div>
          <strong>${st.label}</strong>
          <p>${st.text}</p>
        </div>
      </div>
      ${st.key === 'inicio' ? '' : `
      <div class="form-scale" role="img" aria-label="Frescura: ${st.label}">
        <div class="form-track">${FORM_KEYS.map((k, i) => `<i class="${i === idx ? 'on' : ''}"></i>`).join('')}</div>
        <b class="form-mark" style="left:${pos.toFixed(1)}%"></b>
        <div class="form-labels"><span>Fatiga</span><span>Equilibrio</span><span>Fresco</span></div>
      </div>
      <div class="form-nums">
        <span><b>${Math.round(last.fitness)}</b> condición</span>
        <span><b>${Math.round(last.fatigue)}</b> fatiga</span>
        <span><b>${last.form >= 0 ? '+' : '−'}${Math.abs(Math.round(last.form))}</b> frescura</span>
      </div>`}
      <div class="today-do">
        <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l4 4L19 6"/></svg>
        <div>${next
          ? `<b>Tu plan: ${next.title}${next.km ? ` de ${next.km} km` : ` · ${next.minutes} min`}</b><span>Esfuerzo ${next.rpe[0]}–${next.rpe[1]} · ${next.detail}</span>${tired && next.rpe[1] > 4 ? '<span class="today-warn">Hoy llegas cargado: muévela a mañana o hazla como rodaje suave.</span>' : ''}`
          : `<b>Sugerido: ${st.today}</b><span>Esfuerzo ${st.rpe[0]}–${st.rpe[1]} de 10</span>`}</div>
      </div>
    </div>`;
}

// ---------- Retos del mes ----------
function monthTargets(rides, key) {
  const all = readJson('ciclo:challenges', {});
  if (!all[key]) {
    all[key] = suggestTargets(rides, key);
    writeJson('ciclo:challenges', all);
  }
  return all[key];
}
const ring = (p, size = 58) => {
  const r = 24;
  const c = 2 * Math.PI * r;
  return `<svg class="ring" viewBox="0 0 58 58" width="${size}" height="${size}" aria-hidden="true">
    <circle cx="29" cy="29" r="${r}" class="ring-bg"/>
    <circle cx="29" cy="29" r="${r}" class="ring-fg" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 29 29)"/></svg>`;
};
const challengeAward = (c) => ({
  id: `ch-${c.key}-${c.id}`, tier: 'volt', icon: c.icon, value: c.target, unit: c.unit,
  title: `Reto de ${monthName(c.key)}: ${c.verb(c.target).toLowerCase()}`, desc: `Cumpliste el reto de ${c.label.toLowerCase()} de ${monthName(c.key)}.`,
});
function challengesHtml(rides) {
  const key = monthKey(Date.now());
  const list = challengeProgress(rides, key, monthTargets(rides, key));
  const { end } = monthRange(key);
  const daysLeft = Math.max(0, Math.ceil((end - Date.now()) / 86400000));
  const cards = list.map((c) => {
    const ahead = c.current - paceFor(c.target, key);
    const fmt = (v) => (c.id === 'km' ? kmTxt(v) : Math.round(v).toLocaleString('es-CL'));
    const unitFor = (v) => (c.id === 'days' && Math.round(v) === 1 ? 'día' : c.unit);
    const paceTxt = c.done ? '¡Cumplido!' : ahead >= 0 ? `${fmt(ahead)} ${unitFor(ahead)} sobre el ritmo` : `${fmt(-ahead)} ${unitFor(-ahead)} bajo el ritmo`;
    return `<div class="ch${c.done ? ' done' : ''}">
      <div class="ch-ring">${c.done ? medalSvg(challengeAward(c), { size: 58 }) : ring(c.progress)}${c.done ? '' : `<b>${Math.round(c.progress * 100)}%</b>`}</div>
      <div class="ch-t"><small>${c.label}</small><strong>${c.verb(c.target)}</strong><span>${fmt(c.current)} de ${fmt(c.target)} ${c.unit} · <em class="${c.done || ahead >= 0 ? 'up' : 'down'}">${paceTxt}</em></span></div>
    </div>`;
  }).join('');
  const past = pastChallengeMedals(rides);
  return `
    <div class="sec-h">Retos de ${monthName(key)} <span class="sec-note">quedan ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}</span></div>
    <div class="chs">${cards}</div>
    ${past.length ? `<div class="ch-past"><span class="aw-nh">Retos cumplidos</span><div class="aw-row">${past.map((a) => `<div class="aw small" title="${esc(a.title)}">${medalSvg(a, { size: 48 })}<span>${monthName(a.key).slice(0, 3)} ${a.key.slice(2, 4)}</span></div>`).join('')}</div></div>` : ''}`;
}
function pastChallengeMedals(rides) {
  const all = readJson('ciclo:challenges', {});
  const cur = monthKey(Date.now());
  const out = [];
  for (const key of Object.keys(all).sort().reverse()) {
    if (key === cur) continue;
    for (const c of challengeProgress(rides, key, all[key])) if (c.done) out.push({ ...challengeAward(c), key });
  }
  return out;
}
// Al guardar un ride: ¿completó algún reto del mes?
function celebrateChallenges(ride) {
  const rides = listRides();
  const key = monthKey(ride.startedAt);
  if (key !== monthKey(Date.now())) return;
  const t = monthTargets(rides, key);
  const before = challengeProgress(rides.filter((r) => r.id !== ride.id), key, t);
  const after = challengeProgress(rides, key, t);
  const fresh = after.filter((c, i) => c.done && !before[i].done);
  fresh.forEach((c) => {
    const a = challengeAward(c);
    awardQueue.push({ award: a, opts: { rideId: ride.id, at: ride.startedAt, fresh: true, idx: 0, total: 1 } });
  });
  if (fresh.length && $('#award').hidden) {
    const first = awardQueue.shift();
    showAward(first.award, first.opts);
  }
  if (fresh.length) speak(`¡Reto cumplido! ${fresh.map((c) => c.verb(c.target)).join('. ')}.`);
}

// ---------- Plan de entrenamiento ----------
const getPlan = () => readJson('ciclo:plan', null);
const SESSION_ICON = { suave: 'bike', fondo: 'road', tempo: 'flame', intervalos: 'bolt', cuestas: 'mountain', sprints: 'bolt', objetivo: 'trophy' };
function planHtml(rides) {
  const plan = getPlan();
  if (!plan) {
    return `
      <div class="sec-h">Plan de entrenamiento</div>
      <p class="sec-lead">Elige un objetivo y Rodada arma tus semanas según tu nivel actual, con progresión y descanso.</p>
      <div class="plan-goals">${PLAN_GOALS.map((g) => `
        <button class="plan-goal" type="button" data-goal="${g.id}">
          <b>${g.title}</b><span>${g.desc}</span><small>${g.weeks} semanas</small>
        </button>`).join('')}</div>`;
  }
  const g = goalById(plan.goalId);
  const st = planStatus(plan, rides);
  if (st.finished) {
    const done = st.weeks.reduce((a, w) => a + w.sessions.filter((s) => s.done).length, 0);
    const total = st.weeks.reduce((a, w) => a + w.sessions.length, 0);
    return `<div class="sec-h">Plan de entrenamiento</div>
      <div class="plan done"><strong>Terminaste "${g.title}"</strong><p>Cumpliste ${done} de ${total} sesiones. ¡Buen trabajo! Elige un nuevo objetivo para seguir progresando.</p>
      <button class="btn primary plan-new" type="button">Elegir nuevo objetivo</button></div>`;
  }
  const w = st.current;
  const wkDone = w.sessions.filter((s) => s.done).length;
  const totalDone = st.weeks.reduce((a, x) => a + x.sessions.filter((s) => s.done).length, 0);
  const total = st.weeks.reduce((a, x) => a + x.sessions.length, 0);
  return `
    <div class="sec-h">Plan de entrenamiento</div>
    <div class="plan">
      <div class="plan-h">
        <div><strong>${g.title}</strong><span>Semana ${w.n} de ${st.weeks.length} · ${w.focus}</span></div>
        ${ring(totalDone / total, 46)}
      </div>
      <div class="plan-weeks" aria-hidden="true">${st.weeks.map((x, i) => `<i class="${i < st.index ? (x.done ? 'ok' : 'past') : i === st.index ? 'cur' : ''}${x.recovery ? ' rec' : ''}"></i>`).join('')}</div>
      <ul class="plan-ses">${w.sessions.map((s) => `
        <li class="${s.done ? 'done' : ''}">
          <button type="button" class="ps-btn" aria-expanded="false">
            <span class="ps-check">${s.done ? '<svg class="ico" viewBox="0 0 24 24"><path d="M5 12l4 4L19 6"/></svg>' : ''}</span>
            <span class="ps-t"><b>${s.title}</b><small>${s.km ? `${s.km} km` : `${s.minutes} min`} · esfuerzo ${s.rpe[0]}–${s.rpe[1]}</small></span>
          </button>
          <p class="ps-d" hidden>${s.detail}${s.rideId ? ' <a href="#" class="ps-ride" data-ride="' + s.rideId + '">Ver ride</a>' : ''}</p>
        </li>`).join('')}</ul>
      <div class="plan-f"><span>${wkDone} de ${w.sessions.length} esta semana</span><button class="link plan-quit" type="button">Dejar el plan</button></div>
    </div>`;
}
function bindPlan(root) {
  root.querySelectorAll('.plan-goal').forEach((b) => b.addEventListener('click', () => {
    const rides = listRides();
    const plan = { goalId: b.dataset.goal, start: weekMonday(Date.now()), base: baseFrom(rides) };
    writeJson('ciclo:plan', plan);
    const g = goalById(plan.goalId);
    toast(`Plan iniciado: ${g.title}`);
    speak(`Plan iniciado: ${g.title}. ${g.weeks} semanas.`);
    renderRides();
  }));
  root.querySelectorAll('.ps-btn').forEach((b) => b.addEventListener('click', () => {
    const d = b.nextElementSibling;
    d.hidden = !d.hidden;
    b.setAttribute('aria-expanded', String(!d.hidden));
  }));
  root.querySelectorAll('.ps-ride').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    openRide(a.dataset.ride);
  }));
  const quit = root.querySelector('.plan-quit');
  quit?.addEventListener('click', () => {
    if (!quit.dataset.armed) {
      quit.dataset.armed = '1';
      quit.textContent = 'Toca otra vez para dejarlo';
      return;
    }
    localStorage.removeItem('ciclo:plan');
    toast('Plan terminado');
    renderRides();
  });
  root.querySelector('.plan-new')?.addEventListener('click', () => {
    localStorage.removeItem('ciclo:plan');
    renderRides();
  });
}

// ---------- Segmentos propios ----------
const segNames = () => readJson('ciclo:segnames', {});
const effortMemo = new Map();
let boardMemo = { key: '', board: [] };
function segBoard(rides = listRides()) {
  const key = rides.map((r) => `${r.id}:${r.points.length}`).join('|');
  if (boardMemo.key !== key) {
    const segs = buildSegments(rides);
    const board = segmentBoard(rides, segs, (r, s) => {
      const k = `${r.id}:${r.points.length}:${s.id}`;
      if (!effortMemo.has(k)) effortMemo.set(k, matchEffort(r.points, s));
      return effortMemo.get(k);
    });
    boardMemo = { key, board };
  }
  return boardMemo.board;
}
const segMeta = (s) => `${kmTxt(s.lenM / 1000)} km · ${Math.round(s.grade * 100)} % · +${Math.round(s.gainM)} m`;
function segmentsHtml(rides) {
  const board = segBoard(rides);
  if (!board.length) return '';
  const names = segNames();
  // primero las subidas repetidas (las que de verdad son "tus" segmentos); si aún no hay, las detectadas
  const repeated = board.filter((s) => s.efforts.length > 1);
  const shown = (repeated.length ? repeated : board).slice(0, 6);
  const more = board.length - shown.length;
  const rows = shown.map((s) => {
    const last = [...s.efforts].sort((a, b) => b.at - a.at)[0];
    const diff = last.ms - s.best.ms;
    return `<li class="seg" data-seg="${s.id}">
      <div class="seg-t">
        <b class="seg-name">${esc(segmentName(s, names))}</b>
        <button class="seg-rename" type="button" aria-label="Renombrar segmento"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg></button>
      </div>
      <small>${segMeta(s)} · ${s.efforts.length} ${s.efforts.length === 1 ? 'pasada' : 'pasadas'}</small>
      <div class="seg-times">
        <span><em>Mejor</em><b>${clockText(s.best.ms)}</b><i>${fmtNum(s.best.kmh)} km/h · ${fmtDate(s.best.at)}</i></span>
        ${s.efforts.length > 1 ? `<span><em>Última</em><b>${clockText(last.ms)}</b><i class="${diff <= 0 ? 'up' : 'down'}">${diff <= 0 ? 'Récord' : `+${clockText(diff)}`}</i></span>` : ''}
      </div>
    </li>`;
  }).join('');
  return `<div class="sec-h">Mis segmentos</div>
    <p class="sec-lead">Las subidas que haces se detectan solas. En cada pasada Rodada te cronometra y te avisa si vas mejor que tu marca.</p>
    <ul class="segs">${rows}</ul>${more > 0 ? `<p class="note">Y ${more} ${more === 1 ? 'subida detectada' : 'subidas detectadas'} más: aparecerán aquí cuando las repitas.</p>` : ''}`;
}
function bindSegments(root) {
  root.querySelectorAll('.seg-rename').forEach((b) => b.addEventListener('click', () => {
    const li = b.closest('.seg');
    const nameEl = li.querySelector('.seg-name');
    const input = document.createElement('input');
    input.className = 'seg-input';
    input.value = nameEl.textContent;
    input.maxLength = 40;
    input.setAttribute('aria-label', 'Nombre del segmento');
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    const save = () => {
      const names = segNames();
      const v = input.value.trim();
      if (v) names[li.dataset.seg] = v;
      else delete names[li.dataset.seg];
      writeJson('ciclo:segnames', names);
      renderRides();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') renderRides(); });
    input.addEventListener('blur', save);
  }));
}
// Segmentos dentro del detalle de un ride.
function rideSegmentsHtml(ride) {
  const board = segBoard();
  const names = segNames();
  const mine = board.map((s) => ({ s, e: s.efforts.find((x) => x.rideId === ride.id) })).filter((x) => x.e);
  if (!mine.length) return '';
  return `<div class="sec-h">Segmentos</div><ul class="segs in-ride">${mine.map(({ s, e }) => {
    const rank = s.efforts.indexOf(e) + 1;
    const diff = e.ms - s.best.ms;
    return `<li class="seg"><div class="seg-t"><b>${esc(segmentName(s, names))}</b>${rank === 1 && s.efforts.length > 1 ? '<span class="pr">Récord</span>' : ''}</div>
      <small>${segMeta(s)}</small>
      <div class="seg-times"><span><em>Tiempo</em><b>${clockText(e.ms)}</b><i>${fmtNum(e.kmh)} km/h</i></span>
      <span><em>Puesto</em><b>${rank}/${s.efforts.length}</b><i class="${diff <= 0 ? 'up' : 'down'}">${diff <= 0 ? 'Tu mejor' : `+${clockText(diff)} del mejor`}</i></span></div></li>`;
  }).join('')}</ul>`;
}

// Segmentos en vivo durante la grabación.
let liveSegs = null;
function liveSegmentsFeed(point) {
  if (!liveSegs) liveSegs = new LiveSegments(segBoard());
  const ev = liveSegs.feed(point);
  if (!ev) return;
  const name = segmentName(ev.seg, segNames());
  const secs = (ms) => spokenDuration(Math.abs(ms));
  if (ev.type === 'start') {
    toast(`Segmento: ${name} · tu mejor ${clockText(ev.seg.best.ms)}`, 5000);
    speak(`Empieza el segmento ${name}. Tu mejor tiempo es ${spokenDuration(ev.seg.best.ms)}.`);
  } else if (ev.type === 'half') {
    const ahead = ev.diffMs < 0;
    toast(`${name}: vas ${clockText(Math.abs(ev.diffMs))} ${ahead ? 'adelante' : 'atrás'} de tu mejor`, 4000);
    speak(`Mitad del segmento. Vas ${secs(ev.diffMs)} ${ahead ? 'adelante' : 'atrás'} de tu mejor marca.`);
  } else if (ev.type === 'finish') {
    toast(ev.pr ? `¡Récord en ${name}! ${clockText(ev.ms)} (−${clockText(-ev.diffMs)})` : `${name}: ${clockText(ev.ms)} (+${clockText(ev.diffMs)})`, 6000);
    speak(ev.pr ? `¡Nuevo récord en ${name}! ${spokenDuration(ev.ms)}, ${secs(ev.diffMs)} menos que tu mejor marca.` : `Segmento terminado en ${spokenDuration(ev.ms)}, ${secs(ev.diffMs)} sobre tu mejor marca.`);
    if (ev.pr) navigator.vibrate?.([80, 60, 80, 60, 200]);
  }
}

// ---------- Mi bici: mantenimiento ----------
const getBike = () => {
  let b = readJson('ciclo:bike', null);
  if (!b) {
    b = newBike();
    writeJson('ciclo:bike', b);
  }
  return b;
};
function bikeHtml(rides) {
  const bike = getBike();
  const st = partsStatus(bike.parts, rides);
  const urgent = st.filter((p) => p.state !== 'ok').length;
  return `
    <div class="sec-h">Mi bici ${urgent ? `<span class="sec-note warn">${urgent} ${urgent === 1 ? 'aviso' : 'avisos'}</span>` : ''}</div>
    <ul class="parts">${st.map((p) => `
      <li class="part ${p.state}" data-part="${p.id}">
        <div class="part-t"><b>${p.name}</b><span>${p.state === 'cambiar' ? 'Toca revisarlo' : p.state === 'pronto' ? `Faltan ${Math.round(p.left)} km` : `${Math.round(p.left).toLocaleString('es-CL')} km restantes`}</span></div>
        <span class="part-bar"><i style="width:${Math.min(100, p.pct * 100).toFixed(1)}%"></i></span>
        <div class="part-f"><small>${Math.round(p.km).toLocaleString('es-CL')} de ${p.everyKm.toLocaleString('es-CL')} km</small>
          <span><button class="link part-edit" type="button">Ajustar</button><button class="btn part-done" type="button">${p.id === 'lube' || p.id === 'service' ? 'Hecho' : 'Cambiado'}</button></span></div>
        <div class="part-form" hidden>
          <label>Cada <input type="number" class="pf-every" min="50" max="50000" step="50" value="${p.everyKm}" inputmode="numeric"> km</label>
          <label>Ya lleva <input type="number" class="pf-offset" min="0" max="50000" step="10" value="${Math.round(p.km)}" inputmode="numeric"> km</label>
          <button class="btn primary pf-save" type="button">Guardar</button>
        </div>
        ${p.state !== 'ok' ? `<p class="part-tip">${p.tip}</p>` : ''}
      </li>`).join('')}</ul>`;
}
function bindBike(root) {
  const update = (id, fn) => {
    const bike = getBike();
    bike.parts = bike.parts.map((p) => (p.id === id ? fn(p) : p));
    writeJson('ciclo:bike', bike);
    renderRides();
  };
  root.querySelectorAll('.part').forEach((li) => {
    const id = li.dataset.part;
    li.querySelector('.part-done').addEventListener('click', () => {
      update(id, (p) => ({ ...p, since: Date.now(), offsetKm: 0 }));
      toast('Listo: contador en cero');
    });
    li.querySelector('.part-edit').addEventListener('click', () => {
      const f = li.querySelector('.part-form');
      f.hidden = !f.hidden;
    });
    li.querySelector('.pf-save').addEventListener('click', () => {
      const every = Math.round(Number(li.querySelector('.pf-every').value));
      const has = Math.max(0, Number(li.querySelector('.pf-offset').value) || 0);
      if (!(every >= 50)) return toast('Indica cada cuántos km (mínimo 50)');
      // "ya lleva" fija el contador: desde ahora, más lo indicado
      update(id, (p) => ({ ...p, everyKm: every, since: Date.now(), offsetKm: has }));
      toast('Componente actualizado');
    });
  });
}
function bikeAlerts(ride) {
  const alerts = newAlerts(getBike().parts, listRides(), ride);
  if (!alerts.length) return;
  const msg = alerts.map((p) => (p.state === 'cambiar' ? `${p.name}: toca revisarlo` : `${p.name}: faltan ${Math.round(p.left)} km`)).join(' · ');
  setTimeout(() => toast(`Mantenimiento · ${msg}`, 7000), 2500);
}

// ---------- Seguridad: contacto, compartir ubicación y detección de caídas ----------
const getSafety = () => readJson('ciclo:safety', { name: '', phone: '', fall: false, me: '' });
function safetyHtml() {
  const s = getSafety();
  return `
    <div class="sec-h">Seguridad</div>
    <div class="safety">
      <label>Tu nombre <input id="sf-me" type="text" maxlength="30" value="${esc(s.me)}" placeholder="Para el mensaje" autocomplete="given-name"></label>
      <label>Contacto de emergencia <input id="sf-name" type="text" maxlength="30" value="${esc(s.name)}" placeholder="Nombre"></label>
      <label>Teléfono <input id="sf-phone" type="tel" maxlength="20" value="${esc(s.phone)}" placeholder="+56 9 …" autocomplete="tel"></label>
      <button class="goal-voice sf-fall" id="sf-fall" type="button" aria-pressed="${s.fall}">
        <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/><path d="M12 8v5M12 16h.01"/></svg>
        <span>Detección de caídas</span>
      </button>
      <p class="note">Si el teléfono detecta un golpe fuerte y luego no te mueves, suena una alarma por 30 s. Si no respondes, Rodada deja listo un SMS con tu ubicación para tu contacto. El navegador no puede enviarlo solo: hay que tocar Enviar. Tus datos quedan solo en este teléfono.</p>
    </div>`;
}
function bindSafety(root) {
  const save = () => {
    const s = getSafety();
    writeJson('ciclo:safety', { ...s, me: $('#sf-me').value.trim(), name: $('#sf-name').value.trim(), phone: $('#sf-phone').value.trim() });
  };
  ['#sf-me', '#sf-name', '#sf-phone'].forEach((sel) => root.querySelector(sel)?.addEventListener('change', save));
  root.querySelector('#sf-fall')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget; // después del await, currentTarget ya no existe
    const s = getSafety();
    const on = !s.fall;
    if (on && !s.phone) toast('Agrega el teléfono de tu contacto para poder avisarle', 4500);
    if (on) await askMotionPermission();
    writeJson('ciclo:safety', { ...s, fall: on });
    btn.setAttribute('aria-pressed', String(on));
    toast(on ? 'Detección de caídas activada durante tus rides' : 'Detección de caídas desactivada');
  });
}

async function askMotionPermission() {
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      return (await DeviceMotionEvent.requestPermission()) === 'granted';
    }
  } catch { /* sin permiso */ }
  return true;
}

// Compartir ubicación (desde el botón de la grabación).
async function shareLocation() {
  const p = recorder.points[recorder.points.length - 1];
  if (!p) return toast('Aún no hay ubicación GPS');
  const text = locationMessage(p, { name: getSafety().me });
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Mi ubicación', text });
      return;
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Ubicación copiada: pégala en tu chat');
  } catch {
    toast('No se pudo compartir la ubicación');
  }
}
$('#btn-share-loc').addEventListener('click', shareLocation);

let fallDetector = null;
let motionHandler = null;
let lastSpeedKmh = 0;
function startFallDetection() {
  if (!getSafety().fall || fallDetector) return;
  fallDetector = new FallDetector({ onFall: openFallAlarm });
  motionHandler = (e) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    fallDetector.feedMotion(Math.hypot(a.x, a.y, a.z), performance.now());
  };
  window.addEventListener('devicemotion', motionHandler);
}
function stopFallDetection() {
  if (motionHandler) window.removeEventListener('devicemotion', motionHandler);
  motionHandler = null;
  fallDetector = null;
}
function feedFallSpeed(points) {
  if (!fallDetector || points.length < 2) return;
  const a = points[points.length - 2];
  const b = points[points.length - 1];
  const dt = (b.t - a.t) / 1000;
  lastSpeedKmh = dt > 0 ? (haversine(a, b) / dt) * 3.6 : 0;
  fallDetector.feedSpeed(lastSpeedKmh, performance.now());
}

// Alarma: 30 s para responder; si no, queda listo el aviso al contacto.
let fallTimer = 0;
let audioCtx = null;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = 880;
    o.type = 'square';
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.4, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35);
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + 0.4);
  } catch { /* sin audio */ }
}
function openFallAlarm() {
  const box = $('#fall');
  let left = 30;
  const s = getSafety();
  const render = () => {
    $('#fall-count').textContent = left;
    $('#fall-ring').style.strokeDashoffset = String(301.6 * (1 - left / 30));
  };
  $('#fall-help').hidden = true;
  $('#fall-ask').hidden = false;
  box.hidden = false;
  if (restOn) exitRest();
  render();
  radioPlayer.stop();
  speak('¿Estás bien? Detectamos una posible caída. Toca Estoy bien para cancelar.');
  clearInterval(fallTimer);
  fallTimer = setInterval(() => {
    left -= 1;
    render();
    beep();
    navigator.vibrate?.(300);
    if (left <= 0) {
      clearInterval(fallTimer);
      showFallHelp(s);
    }
  }, 1000);
}
function showFallHelp(s = getSafety()) {
  clearInterval(fallTimer);
  const p = recorder.points[recorder.points.length - 1];
  const text = p ? locationMessage(p, { fall: true, name: s.me }) : 'Rodada detectó una posible caída.';
  $('#fall-ask').hidden = true;
  $('#fall-help').hidden = false;
  $('#fall-sms').href = s.phone ? smsLink(s.phone, text) : '#';
  $('#fall-sms').textContent = s.phone ? `Enviar SMS a ${s.name || s.phone}` : 'Sin contacto: compártelo';
  $('#fall-call').href = s.phone ? `tel:${s.phone.replace(/[^\d+]/g, '')}` : 'tel:133';
  $('#fall-call').textContent = s.phone ? `Llamar a ${s.name || 'tu contacto'}` : 'Llamar a emergencias (133)';
  $('#fall-sms').onclick = (e) => {
    if (!s.phone) {
      e.preventDefault();
      navigator.share?.({ text }).catch(() => {});
    }
  };
}
function closeFall() {
  clearInterval(fallTimer);
  $('#fall').hidden = true;
  fallDetector?.reset();
}
$('#fall-ok').addEventListener('click', () => {
  closeFall();
  toast('Qué bueno. Seguimos grabando');
});
$('#fall-now').addEventListener('click', () => showFallHelp());
$('#fall-close').addEventListener('click', closeFall);

// Secciones del panel que dependen de la lista de rides.
function renderCoachSections(rides) {
  const root = $('#coach-sections');
  root.innerHTML = planHtml(rides) + segmentsHtml(rides) + bikeHtml(rides) + safetyHtml();
  bindPlan(root);
  bindSegments(root);
  bindBike(root);
  bindSafety(root);
}

// ---------- Clima y viento (Open-Meteo) ----------
// Solo se consulta si el rider lo activa. Se envía la ubicación redondeada a ~1 km; el resultado se guarda 30 min.
const WX_ICONS = {
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>',
  partly: '<path d="M8 4.5v1.5M3.5 9H5M4.8 5.8l1 1M11.2 5.8l-1 1"/><path d="M5.6 11.3A3.2 3.2 0 1 1 11 8.4"/><path d="M8 19.5h9.5a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.2A2.9 2.9 0 0 0 8 19.5z"/>',
  cloud: '<path d="M7 19h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.4 1.6A3.2 3.2 0 0 0 7 19z"/>',
  rain: '<path d="M7 15h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.4 1.6A3.2 3.2 0 0 0 7 15z"/><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/>',
  snow: '<path d="M7 15h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.4 1.6A3.2 3.2 0 0 0 7 15z"/><path d="M8.5 19h.01M12 20.5h.01M15.5 19h.01"/>',
  storm: '<path d="M7 15h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.4 1.6A3.2 3.2 0 0 0 7 15z"/><path d="M12.5 15l-2 3.5h3l-2 3.5"/>',
  fog: '<path d="M4 10h16M6 14h12M4 18h16"/><path d="M7 7a5 5 0 0 1 9.5-1"/>',
};
const wxIcon = (k, cls = 'wx-ico') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${WX_ICONS[k] || WX_ICONS.cloud}</svg>`;
// Flecha que apunta hacia donde sopla el viento (el viento "viene del" rumbo indicado).
const windArrow = (fromDeg, cls = 'wind-arrow') =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${(fromDeg + 180) % 360}deg)"><path d="M12 3v16M6.5 13.5L12 19l5.5-5.5"/></svg>`;

const weatherOn = () => localStorage.getItem('ciclo:weather-on') === '1';
const cachedWeather = () => readJson('ciclo:weather', null);
let weatherLoading = false;
let weatherError = '';

function currentSpot() {
  const p = recorder.points[recorder.points.length - 1];
  if (p) return Promise.resolve(p);
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => {
        // sin permiso de ubicación: el inicio del último ride sirve como referencia
        const last = listRides()[0]?.points?.[0];
        resolve(last ? { lat: last.lat, lon: last.lon } : null);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 15 * 60000 },
    );
  });
}

async function loadWeather({ force = false } = {}) {
  if (!weatherOn()) return null;
  const c = cachedWeather();
  if (!force && c && Date.now() - c.at < 30 * 60000) return c;
  if (weatherLoading) return c;
  weatherLoading = true;
  weatherError = '';
  renderWeather();
  try {
    const spot = await currentSpot();
    if (!spot) throw new Error('sin ubicación');
    const res = await fetch(forecastUrl(spot.lat, spot.lon), { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const w = parseForecast(await res.json());
    writeJson('ciclo:weather', w);
    return w;
  } catch (e) {
    weatherError = e.message === 'sin ubicación' ? 'Activa la ubicación para ver el clima de tu zona.' : 'No se pudo cargar el clima. Revisa tu conexión.';
    return c;
  } finally {
    weatherLoading = false;
    renderWeather();
  }
}

function renderWeather() {
  const root = $('#weather');
  if (!weatherOn()) {
    root.innerHTML = `
      <div class="wx off">
        ${wxIcon('partly', 'wx-ico big')}
        <div><b>Clima y viento para tu ride</b><span>Temperatura, lluvia y viento de tu zona, con consejos de ropa y hacia dónde salir.</span></div>
        <button class="btn primary" id="wx-on" type="button">Activar</button>
      </div>`;
    $('#wx-on').addEventListener('click', () => {
      localStorage.setItem('ciclo:weather-on', '1');
      loadWeather({ force: true });
    });
    return;
  }
  const w = cachedWeather();
  if (!w) {
    root.innerHTML = `<div class="wx loading"><span class="wx-spin" aria-hidden="true"></span><span>${weatherError || 'Cargando el clima de tu zona…'}</span>${weatherError ? '<button class="btn" id="wx-retry" type="button">Reintentar</button>' : ''}</div>`;
    $('#wx-retry')?.addEventListener('click', () => loadWeather({ force: true }));
    return;
  }
  const age = Math.round((Date.now() - w.at) / 60000);
  const advice = rideAdvice(w);
  const hours = w.hours.slice(1, 7).map((h) => `
    <li><small>${new Date(h.t).getHours()}h</small>${wxIcon(h.icon, 'wx-ico sm')}<b>${Math.round(h.temp)}°</b>
      <span class="${h.rain >= 40 ? 'wet' : ''}">${h.rain != null ? `${Math.round(h.rain)} %` : ''}</span>
      <i>${windArrow(h.windDir, 'wind-arrow sm')}${Math.round(h.wind)}</i></li>`).join('');
  root.innerHTML = `
    <div class="wx" data-icon="${w.icon}">
      <div class="wx-top">
        ${wxIcon(w.icon, 'wx-ico big')}
        <div class="wx-now"><b>${Math.round(w.temp)}°</b><span>${w.text}<br>Sensación ${Math.round(w.feels)}° · humedad ${Math.round(w.humidity)} %</span></div>
        <div class="wx-wind">${windArrow(w.windDir)}<b>${Math.round(w.wind)}</b><span>km/h del ${cardinal(w.windDir)}${w.gusts >= w.wind + 10 ? `<br>ráfagas ${Math.round(w.gusts)}` : ''}</span></div>
      </div>
      <ul class="wx-hours">${hours}</ul>
      <ul class="wx-tips">${advice.slice(0, 3).map((a) => `<li data-k="${a.k}">${a.text}</li>`).join('')}</ul>
      <div class="wx-f">
        <span>${weatherLoading ? 'Actualizando…' : age < 1 ? 'Recién actualizado' : `Hace ${age} min`} · <a href="https://open-meteo.com/" target="_blank" rel="noopener">Datos: Open-Meteo</a></span>
        <span><button class="link" id="wx-refresh" type="button">Actualizar</button><button class="link" id="wx-off" type="button">Desactivar</button></span>
      </div>
    </div>`;
  $('#wx-refresh').addEventListener('click', () => loadWeather({ force: true }));
  $('#wx-off').addEventListener('click', () => {
    localStorage.removeItem('ciclo:weather-on');
    localStorage.removeItem('ciclo:weather');
    renderWeather();
  });
}

// Viento en vivo: rumbo de los últimos ~60 m frente a la dirección del viento.
function renderWindChip(points) {
  const chip = $('#wind-chip');
  const w = weatherOn() ? cachedWeather() : null;
  if (!w || !startedAt || Date.now() - w.at > 3 * 3600000 || w.wind < 6 || points.length < 3) {
    chip.hidden = true;
    return;
  }
  const b = points[points.length - 1];
  let a = null;
  for (let i = points.length - 2; i >= 0; i--) {
    if (points[i + 1].seg) break;
    if (haversine(points[i], b) >= 60) {
      a = points[i];
      break;
    }
  }
  if (!a) return;
  const heading = bearing(a, b);
  const rel = relativeWind(w.windDir, w.wind, heading);
  chip.hidden = false;
  chip.dataset.kind = rel.kind;
  // flecha respecto a tu marcha: arriba = hacia donde vas
  chip.innerHTML = `${windArrow((w.windDir - heading + 360) % 360, 'wind-arrow sm')}<span>${rel.kind === 'contra' ? 'En contra' : rel.kind === 'favor' ? 'A favor' : 'Lateral'} ${Math.round(Math.abs(rel.kind === 'lateral' ? w.wind : rel.head))} km/h</span>`;
}

// Clima al salir: se guarda con el ride.
let rideWeather = null;
function snapshotWeather() {
  rideWeather = null;
  if (!weatherOn()) return;
  loadWeather().then((w) => {
    if (w && Date.now() - w.at < 2 * 3600000) rideWeather = { temp: w.temp, feels: w.feels, text: w.text, icon: w.icon, wind: w.wind, windDir: w.windDir, humidity: w.humidity };
  });
}
function rideWeatherHtml(ride) {
  const w = ride.weather;
  if (!w) return '';
  return `<div class="ride-wx">${wxIcon(w.icon, 'wx-ico sm')}<span><b>${Math.round(w.temp)}°</b> ${w.text} · viento ${Math.round(w.wind)} km/h del ${cardinal(w.windDir)}</span></div>`;
}

// Reporte cada 5 km (tiempo, velocidad, calorías) y recomendaciones para el próximo entrenamiento.
function fiveKmHtml(ride, m) {
  const splits = splitReport(ride.points, { weightKg, hrMax: hrMaxFor({ hrMax }) });
  const tips = nextTraining(ride.goal, m, splits);
  if (!splits.length && !tips.length) return '';
  const fastest = Math.max(...splits.filter((s) => !s.partial).map((s) => s.avgKmh), 0);
  const hasHr = splits.some((s) => s.avgHr != null);
  const rows = splits.map((s) => {
    const km = (v) => v.toLocaleString('es-CL', { maximumFractionDigits: 1 });
    const best = !s.partial && s.avgKmh === fastest && splits.length > 1;
    return `<div class="five-row">
      <b>km ${km(s.fromKm)}–${km(s.toKm)}<small>+${Math.round(s.climbM)} m${hasHr && s.avgHr ? ` · ${Math.round(s.avgHr)} lpm` : ''}</small>${s.intensityLabel ? `<small class="five-eff">${levelMeter(Math.max(1, Math.min(5, Math.round(s.intensity))))}${s.intensityLabel}</small>` : ''}</b>
      <span>${clockText(s.movingMs || s.elapsedMs)}</span>
      <span class="${best ? 'best' : ''}">${fmtNum(s.avgKmh)}</span>
      <span>${Math.round(s.kcal).toLocaleString('es-CL')}</span>
    </div>`;
  }).join('');
  const x = m.extra;
  const manualRow = x
    ? `<div class="five-row manual">
      <b>Completado a mano<small>${fmtKm(x.distanceM)} km${x.climbM ? ` · +${Math.round(x.climbM)} m` : ''}</small></b>
      <span>${clockText(x.movingMs)}</span>
      <span>${fmtNum(x.kmh)}</span>
      <span>${Math.round(x.kcal).toLocaleString('es-CL')}</span>
    </div>`
    : '';
  const table = splits.length
    ? `<div class="sec-h">Cada 5 km${ride.goal && ride.goal.type !== 'none' ? ` · ${fmtGoal(ride.goal)}` : ''}</div>
       <div class="five"><div class="five-row head"><b>Tramo</b><span>Tiempo</span><span>km/h</span><span>kcal</span></div>${rows}${manualRow}</div>`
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
    return `<div class="split${s.estimated ? ' est' : ''}"${s.estimated ? ' title="Estimado: el GPS no tuvo señal en este km"' : ''}>
      <span>${s.partial ? fmtDist(s.distM) : `km ${s.km}`}</span>
      <div class="bar"><i style="width:${w.toFixed(0)}%"></i></div>
      <b>${s.estimated ? '≈' : ''}${fmtPace(s.paceMinPerKm)}</b>
      <em>+${Math.round(s.climbM)} m</em>
    </div>`;
  }).join('');
  const note = splits.some((s) => s.estimated) ? '<p class="splits-note">≈ Estimado: en esos km el GPS no tuvo señal (pantalla apagada) y el ritmo se repartió parejo.</p>' : '';
  return `<div class="sec-h">Parciales · ritmo y subida</div><div class="splits">${rows}</div>${note}`;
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

// ---------- Fotos durante el ride y visor ----------
// La cámara se abre desde Rodada: la foto queda en el punto del recorrido donde la tomaste,
// sin salir de la app. Al guardar el ride, las fotos pasan a ese ride (y a su video).
let capturing = false;   // la cámara está abierta: al volver no se bloquea la pantalla
let liveUrls = [];

function kmAt(points, idx) {
  return idx != null && idx > 0 ? computeMetrics(points.slice(0, idx + 1), { weightKg }).distanceM : 0;
}

async function refreshLivePhotos() {
  liveUrls.forEach((u) => URL.revokeObjectURL(u));
  liveUrls = [];
  if (!startedAt) {
    mapView.setPhotos([]);
    return;
  }
  const pts = recorder.points;
  const rows = (await listPhotos(liveRideKey(startedAt))).filter((r) => r.idx != null && pts[r.idx]);
  const items = rows.map((r) => {
    const url = URL.createObjectURL(r.blob);
    liveUrls.push(url);
    const video = r.video ? URL.createObjectURL(r.video) : null;
    if (video) liveUrls.push(video);
    return { id: r.id, url, video, lat: pts[r.idx].lat, lon: pts[r.idx].lon, cap: photoCaption(pts, r) };
  });
  mapView.setPhotos(items.map((it, i) => ({ ...it, onClick: () => openViewer(items, i, { onDelete: refreshLivePhotos }) })));
}

function photoCaption(points, r) {
  const hora = new Date(r.t).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  const kind = r.kind === 'video' ? `Video${r.durationS ? ` de ${Math.round(r.durationS)} s` : ''} · ` : '';
  return r.idx != null ? `${kind}Km ${fmtKm(kmAt(points, r.idx))} · ${hora}` : `${kind}Sin ubicar · ${hora}`;
}

// La cámara se abre deslizando el botón hasta el final, igual que el desbloqueo: un roce o un toque no basta.
// Si el teléfono no deja abrirla al soltar, el botón queda listo unos segundos y se abre con un toque.
const CAM_ARMED_MS = 6000;
for (const box of document.querySelectorAll('.cam-slide')) {
  const knob = box.querySelector('.cam-knob');
  const text = box.querySelector('.cam-text');
  const input = $(`#${box.dataset.input}`);
  const onMap = box.classList.contains('map-cam');
  const dir = onMap ? -1 : 1; // en el mapa el botón está a la derecha: se desliza hacia la izquierda
  let drag = null;
  let armedAt = 0;
  let timer = 0;
  const reset = () => {
    clearTimeout(timer);
    armedAt = 0;
    box.classList.remove('armed', 'open');
    box.classList.add('back');
    knob.style.transform = '';
    text.textContent = text.dataset.text;
  };
  const open = () => { capturing = true; input.click(); };
  const travel = () => (onMap ? 206 : box.clientWidth) - knob.offsetWidth - 6;
  knob.addEventListener('pointerdown', (e) => {
    if (armedAt || drag) return;
    clearTimeout(timer);
    drag = { id: e.pointerId, x0: e.clientX, max: travel() };
    box.classList.remove('back');
    box.classList.add('open');
    try { knob.setPointerCapture(e.pointerId); } catch { /* algunos navegadores no la permiten */ }
  });
  const dist = (e) => Math.max(0, Math.min(drag.max, (e.clientX - drag.x0) * dir));
  knob.addEventListener('pointermove', (e) => {
    if (drag && e.pointerId === drag.id) knob.style.transform = `translateX(${dist(e) * dir}px)`;
  });
  knob.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { max } = drag;
    const done = dist(e) >= max * 0.9;
    drag = null;
    clearTimeout(timer);
    if (!done) {
      // un toque corto: muestra cómo se usa y vuelve a su lugar
      box.classList.add('back');
      knob.style.transform = '';
      timer = setTimeout(reset, 1800);
      return;
    }
    armedAt = performance.now();
    knob.style.transform = `translateX(${max * dir}px)`;
    box.classList.add('armed');
    text.textContent = 'Toca para abrir';
    timer = setTimeout(reset, CAM_ARMED_MS);
    if (navigator.userActivation && !navigator.userActivation.isActive) return; // no deja al soltar: falta el toque
    open();
  });
  knob.addEventListener('pointercancel', () => { drag = null; if (!armedAt) reset(); });
  knob.addEventListener('click', (e) => {
    if (e.detail === 0) open(); // teclado o lector de pantalla
    else if (armedAt && performance.now() - armedAt > 400) open();
  });
  for (const ev of ['change', 'cancel']) input.addEventListener(ev, () => { capturing = false; reset(); });
  document.addEventListener('visibilitychange', reset);
}
$('#live-video-input').addEventListener('change', async (e) => {
  capturing = false;
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !startedAt) return;
  const pts = recorder.points;
  if (!pts.length) {
    toast('Espera la señal del GPS para ubicar el video en el recorrido');
    return;
  }
  toast('Guardando video…', 2000);
  const res = await addClip({ id: liveRideKey(startedAt) }, pts, file);
  if (!res.ok) {
    toast(`No se pudo guardar el video: ${res.reason}`, 4500);
    return;
  }
  toast(`Video guardado en el km ${fmtKm(computeMetrics(pts, { weightKg }).distanceM)}`);
  refreshLivePhotos();
});
$('#live-photo-input').addEventListener('change', async (e) => {
  capturing = false;
  const files = [...(e.target.files || [])];
  e.target.value = '';
  if (!files.length || !startedAt) return;
  const pts = recorder.points;
  if (!pts.length) {
    toast('Espera la señal del GPS para ubicar la foto en el recorrido');
    return;
  }
  const res = await addPhotos({ id: liveRideKey(startedAt), startedAt, endedAt: Date.now() }, pts, files);
  if (!res[0]?.ok) {
    toast(`No se pudo guardar la foto: ${res[0]?.reason || 'formato no compatible'}`, 4500);
    return;
  }
  toast(`Foto guardada en el km ${fmtKm(computeMetrics(pts, { weightKg }).distanceM)}`);
  refreshLivePhotos();
});

// Visor a pantalla completa: deslizar o flechas para cambiar, Escape para cerrar.
const viewer = { items: [], i: 0, onDelete: null };
function openViewer(items, i, { onDelete } = {}) {
  if (!items.length) return;
  viewer.items = items;
  viewer.i = i;
  viewer.onDelete = onDelete;
  showViewerPhoto();
  $('#viewer').hidden = false;
  $('#viewer-close').focus();
}
function showViewerPhoto() {
  const it = viewer.items[viewer.i];
  const vid = $('#viewer-video');
  vid.pause();
  if (it.video) {
    $('#viewer-img').hidden = true;
    $('#viewer-img').removeAttribute('src');
    vid.hidden = false;
    vid.src = it.video;
    vid.play().catch(() => {});
  } else {
    vid.hidden = true;
    vid.removeAttribute('src');
    $('#viewer-img').hidden = false;
    $('#viewer-img').src = it.url;
  }
  $('#viewer-del').textContent = it.video ? 'Quitar video' : 'Quitar foto';
  $('#viewer-cap').textContent = `${it.cap}${viewer.items.length > 1 ? ` · ${viewer.i + 1} de ${viewer.items.length}` : ''}`;
  $('#viewer-prev').hidden = viewer.i === 0;
  $('#viewer-next').hidden = viewer.i >= viewer.items.length - 1;
}
function stepViewer(d) {
  const j = viewer.i + d;
  if (j < 0 || j >= viewer.items.length) return;
  viewer.i = j;
  showViewerPhoto();
}
function closeViewer() {
  $('#viewer').hidden = true;
  $('#viewer-img').removeAttribute('src');
  $('#viewer-video').pause();
  $('#viewer-video').removeAttribute('src');
}
$('#viewer-close').addEventListener('click', closeViewer);
$('#viewer-prev').addEventListener('click', () => stepViewer(-1));
$('#viewer-next').addEventListener('click', () => stepViewer(1));
$('#viewer-del').addEventListener('click', async () => {
  const it = viewer.items[viewer.i];
  if (!it || !confirm(`¿Quitar ${it.video ? 'este video' : 'esta foto'} del ride?`)) return;
  await deletePhoto(it.id);
  closeViewer();
  viewer.onDelete?.();
});
$('#viewer').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeViewer();
  else if (e.key === 'ArrowLeft') stepViewer(-1);
  else if (e.key === 'ArrowRight') stepViewer(1);
});
{
  let x0 = null;
  const v = $('#viewer');
  v.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
  v.addEventListener('pointerup', (e) => {
    if (x0 == null) return;
    const dx = e.clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 50) stepViewer(dx < 0 ? 1 : -1);
  });
}

// --- fotos del ride ---------------------------------------------------------
let photoUrls = [];
const SOURCE_LABEL = { gps: 'En ruta', hora: 'Por hora' };

async function renderPhotos(rideId) {
  photoUrls.forEach((u) => URL.revokeObjectURL(u));
  photoUrls = [];
  const rows = await listPhotos(rideId).catch(() => []); // si la base de fotos falla, el ride igual se muestra
  if (rideId !== openId) return;
  els.detailPhotos.innerHTML = '';
  const ride = getRide(rideId);
  const items = [];
  const placed = [];
  if (!rows.length) {
    mapView.setPhotos([]);
    els.detailPhotos.innerHTML = '<p class="note" style="grid-column:1/-1">Agrega fotos del recorrido. Si tienen ubicación u hora, aparecen en el punto donde las tomaste.</p>';
    return;
  }
  for (const r of rows) {
    const url = URL.createObjectURL(r.blob);
    photoUrls.push(url);
    const video = r.video ? URL.createObjectURL(r.video) : null;
    if (video) photoUrls.push(video);
    const item = { id: r.id, url, video, cap: photoCaption(ride.points, r) };
    const at = items.push(item) - 1;
    const dp = displayPoints(ride);
    const pi = remapIndex(ride, r.idx);
    if (pi != null && dp[pi]) placed.push({ ...item, lat: dp[pi].lat, lon: dp[pi].lon, at });
    const fig = document.createElement('figure');
    fig.className = video ? 'ph is-video' : 'ph';
    fig.innerHTML = `<img alt="${video ? 'Video' : 'Foto'} del ride" src="${url}"><span>${video ? 'Video · ' : ''}${SOURCE_LABEL[r.source] ?? 'Sin ubicar'}</span><button type="button" aria-label="Quitar ${video ? 'video' : 'foto'}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
    fig.querySelector('img').addEventListener('click', () => openViewer(items, at, { onDelete: () => renderPhotos(rideId) }));
    fig.querySelector('button').addEventListener('click', async () => {
      if (!confirm(`¿Quitar ${video ? 'este video' : 'esta foto'} del ride?`)) return;
      await deletePhoto(r.id);
      renderPhotos(rideId);
    });
    els.detailPhotos.appendChild(fig);
  }
  mapView.setPhotos(placed.map((p) => ({ ...p, onClick: () => openViewer(items, p.at, { onDelete: () => renderPhotos(rideId) }) })));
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
  // se dibuja sobre las calles si el ride está ajustado (las fotos se reubican por su hora)
  const pts = displayPoints(ride);
  const cum = cumulativeM(pts);
  const total = cum[cum.length - 1] || 1;
  const photos = (await listPhotos(ride.id))
    .filter((r) => r.idx != null)
    .map((r) => ({ ...r, idx: remapIndex(ride, r.idx) }))
    .filter((r) => cum[r.idx] != null)
    .map((r) => ({ ...r, p: cum[r.idx] / total, url: URL.createObjectURL(r.blob) }));
  fly = {
    ride,
    points: pts,
    cum,
    speeds: pointSpeeds(pts),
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
  $('#fly-legend').hidden = !turnPoint(pts);
  document.body.dataset.mode = 'flyover';
  els.fly.hidden = false;
  els.detail.hidden = true;
  mapView.setTerrain(true);
  mapView.setFlyMode(true);
  fly.raf = requestAnimationFrame(flyTick);
  // no arranca a medias: espera las imágenes satelitales del primer tramo (como mucho 5 s)
  const opened = fly;
  toast('Cargando mapa satelital 3D…', 2500);
  await mapView.waitTiles(5000);
  if (fly === opened && !fly.playing && fly.p === 0) setPlaying(true);
}

function closeFlyover() {
  if (!fly) return;
  cancelAnimationFrame(fly.raf);
  fly.photos.forEach((ph) => URL.revokeObjectURL(ph.url));
  fly = null;
  document.body.dataset.mode = '';
  els.fly.hidden = true;
  mapView.setTerrain(false);
  mapView.setFlyMode(false);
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

// --- informe del ride ----------------------------------------------------------
const REPORT_ICONS = {
  route: '<path d="M4 17c3-1 4-6 8-6s5 5 8 4M4 17h0M20 15h0"/><circle cx="4" cy="17" r="2"/><circle cx="20" cy="15" r="2"/>',
  win: '<path d="M8 4h8v4a4 4 0 01-8 0zM12 12v4m-4 4h8M8 6H5a2 2 0 002 3M16 6h3a2 2 0 01-2 3"/>',
  accel: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  climb: '<path d="M3 19l6-9 4 5 3-4 5 8z"/>',
  pace: '<circle cx="12" cy="13" r="7"/><path d="M12 13V9m-3-6h6"/>',
  stops: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  next: '<path d="M5 12h12m-5-5l5 5-5 5"/>',
};
let reportFor = null;

function openReport() {
  const ride = getRide(openId);
  if (!ride || ride.points.length < 10) {
    toast('Este ride es muy corto para un informe');
    return;
  }
  const rep = rideReport(ride, listRides());
  const cum = cumulativeM(ride.points);
  const pointAt = (m) => ride.points[Math.min(ride.points.length - 1, Math.max(0, cum.findIndex((d) => d >= m)))];
  reportFor = { ride, pointAt };
  $('#report-title').textContent = ride.name;
  $('#report-head').textContent = rep.headline;
  const routeBox = $('#report-route');
  if (rep.route) {
    const r = rep.route;
    const max = Math.max(1, ...r.sections.map((x) => Math.abs(x.deltaS)));
    const bars = r.sections.map((x) => {
      const h = Math.max(6, Math.round((Math.abs(x.deltaS) / max) * 100));
      const color = Math.abs(x.deltaS) < 5 ? 'rgba(255,255,255,0.18)' : x.deltaS > 0 ? 'var(--amber)' : '#3ddcff';
      return `<span style="height:${h}%;background:${color}" title="km ${fmtNum(x.fromKm, 1)}–${fmtNum(x.toKm, 1)}: ${x.deltaS > 0 ? '+' : '−'}${mmss(Math.abs(x.deltaS))}"><i>${fmtNum(x.fromKm, 0)}</i></span>`;
    }).join('');
    routeBox.innerHTML = `
      <div><b>${r.times}.ª</b><small>vez en esta ruta</small></div>
      <div><b>${mmss(r.mineS)}</b><small>hoy</small></div>
      <div><b>${mmss(r.bestS)}</b><small>${r.isBest ? 'marca anterior' : 'tu mejor'}</small></div>
      <div class="bars" aria-label="Tiempo por tramo frente a la mejor pasada">${bars}</div>
      <p class="bars-cap">Por tramo frente a ${r.isBest ? 'tu marca anterior' : 'tu mejor pasada'}: <span style="color:var(--amber)">■</span> perdiste tiempo · <span style="color:#3ddcff">■</span> ganaste tiempo · <span style="color:rgba(255,255,255,0.35)">■</span> igual.</p>`;
    routeBox.hidden = false;
  } else {
    routeBox.hidden = true;
    routeBox.innerHTML = '';
  }
  $('#report-ideas').innerHTML = rep.ideas.map((i, n) => `
    <li class="k-${i.kind}">
      <span class="ri"><svg viewBox="0 0 24 24" aria-hidden="true">${REPORT_ICONS[i.kind] ?? REPORT_ICONS.next}</svg></span>
      <div><b>${esc(i.title)}</b><p>${esc(i.text)}</p>${i.at != null ? `<button class="go" type="button" data-at="${Math.round(i.at)}">Ver en el mapa →</button>` : ''}</div>
    </li>`).join('');
  $('#report').hidden = false;
}

function closeReport() {
  $('#report').hidden = true;
  reportFor = null;
}

$('#report-ideas').addEventListener('click', (e) => {
  const b = e.target.closest('.go');
  if (!b || !reportFor) return;
  const p = reportFor.pointAt(Number(b.dataset.at));
  $('#report').hidden = true;
  document.body.dataset.mode = 'focus';
  $('#focus-back').hidden = false;
  mapView.focus(p);
});
$('#focus-back').addEventListener('click', () => {
  $('#focus-back').hidden = true;
  document.body.dataset.mode = '';
  if (reportFor) $('#report').hidden = false;
});

function closeStudio() {
  if (!studio) return;
  studio.abort?.abort();
  if (studio.url) URL.revokeObjectURL(studio.url);
  $('#studio-video').removeAttribute('src');
  studio = null;
  $('#studio').hidden = true;
}

// Muestra un video guardado en el estudio, sin volver a renderizarlo.
function openSavedVideo(rec) {
  const ride = getRide(rec.rideId);
  if (!ride) return;
  studio = { ride, result: { blob: rec.blob, fileName: rec.fileName } };
  studio.url = URL.createObjectURL(rec.blob);
  $('#studio-title').textContent = ride.name;
  $('#studio-video').src = studio.url;
  showStudioStep('done');
  $('#studio').hidden = false;
}

async function startVideo() {
  if (!studio) return;
  const format = document.querySelector('input[name="studio-format"]:checked')?.value || 'vertical';
  const rideId = studio.ride.id;
  const saved = (await listVideos(rideId).catch(() => [])).find((v) => v.format === format);
  if (saved && confirm('Ya tienes este video guardado para este ride. ¿Quieres abrir el guardado en vez de crear otro?')) {
    closeStudio();
    openSavedVideo(saved);
    return;
  }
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
    const photos = (await listPhotos(studio.ride.id)).map((p) => ({ ...p, idx: remapIndex(studio.ride, p.idx) }));
    const result = await renderRideVideo({
      ride: displayRide(studio.ride),
      metrics: rideMetrics(studio.ride, { weightKg }),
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
    // queda guardado en el ride: la próxima vez se abre sin volver a renderizar
    saveVideo(rideId, { blob: result.blob, fileName: result.fileName, format, durationS: result.duration })
      .then(() => { if (openId === rideId) renderVideos(rideId); })
      .catch(() => toast('El video se creó, pero no se pudo guardar en el teléfono'));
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

// Lista de videos guardados del ride, en el detalle.
async function renderVideos(rideId) {
  const rows = await listVideos(rideId).catch(() => []);
  if (rideId !== openId) return;
  els.detailVideos.innerHTML = '';
  for (const v of rows) {
    const row = document.createElement('div');
    row.className = 'vid-row';
    const label = v.format === 'horizontal' ? 'Horizontal 16:9' : 'Vertical 9:16';
    const when = new Date(v.createdAt).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' });
    const secs = Math.round(v.durationS || 0);
    const meta = when + (secs ? ' · ' + secs + ' s' : '') + ' · guardado';
    row.innerHTML =
      '<span class="vid-ico"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="6" width="12" height="12" rx="2.5"/><path d="M15.5 10.5l5-3v9l-5-3"/></svg></span>' +
      '<span class="vid-info"><b>' + label + ' · 1080p</b><small>' + meta + '</small></span>' +
      '<button class="vid-go" type="button">Ver</button>' +
      '<button class="vid-del" type="button" aria-label="Quitar video"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M9.5 7V5h5v2M7 7l1 12.5h8L17 7"/></svg></button>';
    row.querySelector('.vid-go').addEventListener('click', () => openSavedVideo(v));
    row.querySelector('.vid-del').addEventListener('click', async () => {
      if (!confirm('¿Quitar este video del ride? Tendrás que crearlo otra vez si lo quieres.')) return;
      await deleteVideo(v.id);
      renderVideos(rideId);
    });
    els.detailVideos.appendChild(row);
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
  const m = rideMetrics(ride, { weightKg });
  const xMoving = m.extra?.movingMs || 0;
  const recEl = $('#detail-records');
  recEl.hidden = !ride.records?.length;
  if (ride.records?.length) recEl.innerHTML = ride.records.map((r) => `<span>${TROPHY}Récord: ${RECORDS[r]?.label || r}</span>`).join('');
  renderMerge(ride);
  const extraEl = $('#detail-extra');
  extraEl.hidden = !m.extra;
  if (m.extra) extraEl.textContent = `Incluye ${fmtKm(m.extra.distanceM)} km completados a mano`;
  const hora = (t) => new Date(t).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  const dia = new Date(ride.startedAt).toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short' });
  els.detailMeta.textContent = `${hora(ride.startedAt)}–${hora(ride.endedAt || ride.startedAt)} · ${dia} · ${weightKg} kg`;
  const rows = [
    [fmtKm(m.distanceM), 'km'],
    [formatDuration((Math.min(ride.activeMs || Infinity, m.movingMs - xMoving) || m.movingMs - xMoving) + xMoving), 'tiempo de entrenamiento'],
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
  // sin altitud real (archivo sin datos de altura) no se dibuja un perfil plano que parece roto
  const profHtml = prof && prof.maxE - prof.minE >= 2
    ? `<div class="pf-head"><span>Altitud</span><span>${Math.round(prof.minE)} a ${Math.round(prof.maxE)} m</span></div>
       <svg class="profile" viewBox="0 0 400 90" preserveAspectRatio="none" role="img" aria-label="Perfil de altitud del recorrido">
         <defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d4ff3c" stop-opacity=".45"/><stop offset="1" stop-color="#d4ff3c" stop-opacity="0"/></linearGradient></defs>
         <path d="${prof.area}" fill="url(#pg)"/>
         <path d="${prof.line}" fill="none" stroke="#d4ff3c" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
       </svg>`
    : '';
  const legendHtml = '<div class="sec-h">Ruta por velocidad</div><div class="legend"><span>5 km/h</span><i></i><span>35+ km/h</span></div>';
  els.detailProfile.innerHTML = rideWeatherHtml(ride) + legendHtml + profHtml + effortHtml(ride, m) + rideAwardsHtml(ride) + rideSegmentsHtml(ride) + fiveKmHtml(ride, m) + splitsHtml(ride.points) + climbsHtml(ride.points);
  bindHrChart(els.detailProfile, ride);
  bindAwards(els.detailProfile);
  els.detailProfile.querySelector('.rpe-edit')?.addEventListener('click', () => openRpeDialog(ride.id));
  els.detail.hidden = false;
  renderPhotos(ride.id);
  renderVideos(ride.id);
  const dp = displayPoints(ride);
  mapView.setTrack(dp);
  mapView.setEnds(dp);
  const extras = showExtras(ride);
  mapView.fitTrack([...dp, ...extras.map((x) => x.dot)]);
  updateStreetChip();
}

function closeDetail() {
  openId = null;
  els.detail.hidden = true;
  mapView.setPhotos([]);
  mapView.setExtras([]);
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
// ---- Compartir: resumen (historia o publicación), logros e ir al video 3D ----
// Se usa la hoja de compartir del teléfono: desde ahí van a Instagram, WhatsApp, Facebook, TikTok, X, Strava…
async function shareImage(blob, name, title) {
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  downloadBlob(blob, file.name);
  toast('Imagen guardada');
}

// La medalla SVG como imagen, para dibujarla en la tarjeta.
async function medalImage(a) {
  const svg = medalSvg(a, { size: 512 }).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    return null;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
}

// Premios y récords ganados en este ride.
function rideAchievements(ride) {
  const awards = earnedAwards(listRides(), { best5k }).filter((e) => e.rideId === ride.id).map((e) => e.award || awardById(e.id)).filter(Boolean);
  const rec = awardById('record');
  const records = (ride.records || []).map((k) => ({ ...rec, title: RECORDS[k]?.label || 'Récord personal', desc: 'Nuevo récord personal en Rodada.' }));
  return [...records, ...awards.filter((a) => a.id !== 'record')];
}

async function achievementsBlob(list, ride) {
  const items = await Promise.all(list.map(async (a) => ({ img: await medalImage(a), title: a.title, desc: a.desc })));
  const m = ride ? rideMetrics(ride, { weightKg }) : null;
  return achievementsCardBlob({ ride, m, items, heading: list.length === 1 ? (list[0].kind === 'special' && list[0].id === 'record' ? 'RÉCORD' : 'NUEVO PREMIO') : 'LOGROS' });
}

async function shareMedalBoard(btn) {
  const earned = [...earnedAwards(listRides(), { best5k })].reverse();
  if (!earned.length) { toast('Aún no tienes premios'); return; }
  if (btn) btn.disabled = true;
  try {
    const items = await Promise.all(earned.map(async (e) => { const aw = awardById(e.id); return { img: await medalImage(aw), title: aw.title }; }));
    await shareImage(await medalBoardBlob({ items, earned: earned.length, total: AWARDS.length }), 'medallero-rodada.png', 'Mi medallero en Rodada');
  } catch {
    toast('No se pudo crear la imagen', 4000);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function shareOpen() {
  const ride = getRide(openId);
  if (!ride) return;
  const n = rideAchievements(ride).length;
  const opt = $('#share-sheet [data-kind="logros"]');
  opt.hidden = !n;
  $('#share-sheet [data-kind="board"]').hidden = !earnedAwards(listRides(), { best5k }).length;
  opt.querySelector('small').textContent = n === 1 ? '1 premio o récord de este ride' : `${n} premios y récords de este ride`;
  $('#share-sheet').hidden = false;
}

$('#share-sheet').addEventListener('click', async (e) => {
  if (e.target === e.currentTarget || e.target.closest('#share-close')) { $('#share-sheet').hidden = true; return; }
  const btn = e.target.closest('[data-kind]');
  if (!btn) return;
  const ride = getRide(openId);
  if (!ride) return;
  const kind = btn.dataset.kind;
  if (kind === 'video') { $('#share-sheet').hidden = true; openStudio(); return; }
  if (kind === 'board') { await shareMedalBoard(btn); $('#share-sheet').hidden = true; return; }
  btn.disabled = true;
  try {
    const m = rideMetrics(ride, { weightKg });
    const blob = kind === 'logros'
      ? await achievementsBlob(rideAchievements(ride), ride)
      : await shareCardBlob(ride, m, { weightKg, format: kind });
    $('#share-sheet').hidden = true;
    await shareImage(blob, shareFileName(`${ride.name}${kind === 'logros' ? '-logros' : kind === 'story' ? '-historia' : ''}`), ride.name);
  } catch {
    toast('No se pudo crear la imagen', 4000);
  } finally {
    btn.disabled = false;
  }
});

// Eliminar tampoco borra de verdad: el ride (y sus fotos) quedan 30 días en Descartados.
async function removeOpen() {
  if (!openId) return;
  if (!confirm('¿Eliminar este ride? Quedará 30 días en Descartados (en Respaldo) por si te equivocas.')) return;
  const id = openId;
  const ride = getRide(id);
  try {
    if (ride) await trashRide(ride);
  } catch {
    toast('No pude mover el ride a Descartados, así que no lo eliminé.', 5000);
    return;
  }
  deleteRideVideos(id).catch(() => {}); // los videos se pueden volver a crear; las fotos se conservan
  deleteRide(id);
  closeDetail();
  renderRides();
  renderTrash();
  toast('Ride movido a Descartados: puedes recuperarlo en Respaldo durante 30 días.', 5000);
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
  if (points.length <= 5000 || points.some((p) => p.t == null)) return points;
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    if (points[i].t - out[out.length - 1].t >= minGapMs) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

// La foto guarda en qué punto del recorrido se tomó: al cambiar los puntos, se busca el de la misma hora.
function photoMover(from, to) {
  return (row) => {
    const t = row.idx == null ? null : from?.[row.idx]?.t;
    if (t == null) return row;
    let best = 0;
    for (let i = 1; i < to.length; i++) if (Math.abs(to[i].t - t) < Math.abs(to[best].t - t)) best = i;
    return { ...row, idx: best };
  };
}

async function importFile(file) {
  let points;
  try {
    const all = await readRideFile(file);
    if (all.length < 2) throw new Error('sin puntos');
    points = thinPoints(all);
  } catch {
    toast('Ese archivo no tiene un recorrido válido (GPX, TCX o FIT con GPS)', 4500);
    return;
  }
  const metrics = rideMetrics({ points }, { weightKg });
  const t0 = points.find((p) => p.t)?.t ?? Date.now();
  const t1 = points.at(-1).t ?? t0;
  // ¿ya hay un ride en ese mismo horario?
  const overlap = (r) => {
    const a0 = r.startedAt;
    const a1 = r.endedAt || r.points?.at(-1)?.t || a0;
    const inter = Math.min(a1, t1) - Math.max(a0, t0);
    return inter > 0 && inter / Math.max(1, Math.min(a1 - a0, t1 - t0)) > 0.5;
  };
  const same = listRides().find(overlap);
  if (same) {
    const dKm = Math.abs((same.metrics?.distanceM || 0) - metrics.distanceM) / 1000;
    if (dKm < 0.3) {
      openRide(same.id);
      toast('Ese ride ya está en tu historial', 4000);
      return;
    }
    if (!confirm(`Ya tienes un ride en ese horario (${fmtKm(same.metrics?.distanceM || 0)} km). ¿Reemplazarlo por el del archivo (${fmtKm(metrics.distanceM)} km)? El actual queda en Descartados 30 días.`)) return;
    try { await trashRide(same); } catch { toast('No se pudo reemplazar: el actual no cupo en Descartados', 4500); return; }
    deleteRide(same.id);
  }
  const ride = {
    id: newRideId(),
    name: file.name.replace(/\.(gpx|tcx|fit)$/i, '') || 'Ride importado',
    startedAt: t0,
    endedAt: t1,
    activeMs: metrics.movingMs,
    metrics,
    metricsV: 2,
    points,
    source: 'imported',
  };
  stashRide(ride);
  if (!saveRide(ride)) { toast('No se pudo guardar: el almacenamiento está lleno', 4500); return; }
  if (same) {
    movePhotos(same.id, ride.id, photoMover(same.points, points)).then((n) => { if (n && openId === ride.id) renderPhotos(ride.id); }).catch(() => {});
    renderTrash();
  }
  rideSaved(ride.id).then((ok) => { if (!ok) toast('El ride quedó a salvo y se terminará de guardar al volver a abrir Rodada.', 6000); });
  try {
    renderRides();
    openRide(ride.id);
    let recs = [];
    try { recs = celebrateRecords(ride); } catch { recs = []; }
    if (!recs.length) toast(`Ride importado: ${fmtKm(metrics.distanceM)} km`);
    celebrateAfterRpe(ride);
    bikeAlerts(ride);
  } catch { /* el ride ya quedó guardado; solo falló una celebración */ }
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
    b.textContent = 'Toca otra vez para descartar (queda 30 días en Descartados)';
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
$('#detail-report').addEventListener('click', openReport);
$('#report-close').addEventListener('click', closeReport);
$('#report').addEventListener('click', (e) => { if (e.target.id === 'report') closeReport(); });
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

// Logo: vuelve directo al inicio de entrenamiento desde cualquier detalle o desplazamiento.
$('#brand').addEventListener('click', () => {
  if (!els.detail.hidden) closeDetail();
  if (els.sheet.classList.contains('collapsed')) {
    els.sheet.classList.remove('collapsed');
    els.grip.setAttribute('aria-expanded', 'true');
  }
  const body = els.sheet.querySelector('.sheet-body');
  body?.scrollTo({ top: 0, behavior: 'smooth' });
  $('#btn-start')?.focus({ preventScroll: true });
});

setControls('idle');
setStatus('idle', 'Listo');
if (document.body.dataset.nomap) setTimeout(() => toast('El mapa no cargó. Puedes grabar igual; revisa la conexión.', 6000), 600);
onStoreError(() => toast('No se pudo guardar en el teléfono. Cierra Rodada y vuelve a abrirla; si sigue, revisa el espacio disponible.', 5000));
const earlyDraft = loadDraftMirror(); // se lee antes de todo: un ride nuevo lo reemplazaría
await initStore();
// fotos tomadas en un ride que quedaron sin mover a su ride (falló el traspaso): se reubican
photoRideIds().then((keys) => {
  for (const k of keys) {
    if (!String(k).startsWith('live-')) continue;
    const ride = listRides().find((r) => `live-${r.startedAt}` === k);
    if (ride) movePhotos(k, ride.id).catch(() => {});
  }
}).catch(() => {});
// copia espejo: si la base perdió rides, vuelven desde la copia; si no, se completa la copia
const mirrorSynced = syncMirror().then((n) => {
  if (!n) return;
  renderRides();
  toast(n === 1 ? 'Recuperé 1 ride desde la copia de seguridad del teléfono.' : `Recuperé ${n} rides desde la copia de seguridad del teléfono.`, 6000);
}).catch(() => {});
if (storeUnavailable()) {
  // no es que no haya rides: el teléfono no dejó leerlos esta vez
  setTimeout(() => toast('No pude abrir tus rides guardados. Cierra Rodada del todo y vuelve a abrirla: tus datos siguen en el teléfono.', 9000), 1200);
}
// pide al navegador no borrar los datos de Rodada aunque falte espacio; si lo acepta, se muestra en Respaldo
navigator.storage?.persist?.().then((ok) => { storageProtected = ok === true; renderBackupInfo(listRides()); }).catch(() => {});
setTimeout(maybeRemindBackup, 3000);
// Descartados: se borra lo que cumplió 30 días (con sus fotos) y se muestra el resto
purgeTrash()
  // las fotos solo se borran si ese ride no está en el historial (pudo recuperarse o restaurarse)
  .then((ids) => ids.filter((id) => !getRide(id)).forEach((id) => deleteRidePhotos(id).catch(() => {})))
  .catch(() => {})
  .finally(renderTrash);
// primera vez con premios: los de rides que ya existían no se celebran como nuevos
if (!localStorage.getItem('ciclo:awards-init')) {
  markAwardsSeen();
  try { localStorage.setItem('ciclo:awards-init', '1'); } catch { /* sin espacio: la app abre igual */ }
}
// Rides guardados con un cálculo anterior: se recalculan una vez con el actual
// (por ejemplo, la versión que no contaba los tramos con la pantalla apagada).
const METRICS_V = 2;
for (const r of listRides()) {
  if ((r.metrics && (r.metricsV || 1) >= METRICS_V) || !(r.points?.length > 1)) continue;
  try {
    r.metrics = rideMetrics(r, { weightKg });
    if (!(r.activeMs >= r.metrics.movingMs)) r.activeMs = Math.round(r.metrics.movingMs);
    r.metricsV = METRICS_V;
    saveRide(r);
  } catch { /* si falla, queda con sus km de antes */ }
}
part('historial', renderRides); // un ride dañado no puede impedir que la app abra
renderStreetsInfo();
// el ride en curso: de localStorage o, si no está ahí, de la copia espejo
if (recorder.state === 'idle') {
  // primero la copia espejo: un ride que solo estaba ahí cuenta como guardado y no se duplica
  await Promise.race([mirrorSynced, new Promise((res) => setTimeout(res, 3000))]);
  const fromMirror = await loadDraftMirror();
  if (fromMirror && (fromMirror.savedAt || 0) > (pendingDraft?.savedAt || 0)) pendingDraft = fromMirror;
  // un borrador cuyo ride ya está guardado no se retoma (evita duplicarlo)
  if (pendingDraft && listRides().some((r) => r.startedAt === pendingDraft.startedAt)) {
    pendingDraft = null;
    clearDraft();
  }
}
if (recorder.state !== 'idle') {
  // se tocó Iniciar mientras la app abría: el ride que había quedado sin terminar pasa al historial
  const d = await earlyDraft;
  if (d && d.startedAt !== startedAt && !listRides().some((r) => r.startedAt === d.startedAt)) {
    const res = archiveDraft(d);
    if (res && !res.stashed) rideSaved(res.ride.id).then((ok) => { if (!ok) retrySave(res.ride, 1, { keepDraft: true }); });
    if (res) {
      renderRides();
      toast(`Guardé tu ride anterior sin terminar (${fmtKm(res.ride.metrics.distanceM)} km). Puedes completarlo desde el historial.`, 5000);
    }
  }
} else if (pendingDraft?.points?.length && Date.now() - (pendingDraft.savedAt || 0) < AUTO_RESUME_MS) recoverDraft({ auto: true });
else showRecover();
renderWeather();
loadWeather();
// al volver a la app, el clima se refresca si tiene más de 30 min
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadWeather(); });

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
