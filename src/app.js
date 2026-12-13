// Punto de entrada: conecta la interfaz con grabación, métricas, mapa y almacenamiento.
import { computeMetrics, formatDuration } from './metrics.js';
import { toGpx, parseGpx } from './gpx.js';
import { Recorder } from './recorder.js';
import {
  listRides, getRide, saveRide, deleteRide, newRideId,
  saveDraft, loadDraft, clearDraft,
} from './store.js';
import { createMap } from './map.js';

const $ = (sel) => document.querySelector(sel);
const els = {
  start: $('#btn-start'),
  pause: $('#btn-pause'),
  stop: $('#btn-stop'),
  status: $('#status'),
  statusText: $('#status-text'),
  timer: $('#m-time'),
  dist: $('#m-dist'),
  speed: $('#m-speed'),
  climb: $('#m-climb'),
  accuracy: $('#m-acc'),
  recover: $('#recover'),
  recoverText: $('#recover-text'),
  recoverYes: $('#recover-yes'),
  recoverNo: $('#recover-no'),
  rides: $('#rides'),
  ridesEmpty: $('#rides-empty'),
  detail: $('#detail'),
  detailName: $('#detail-name'),
  detailStats: $('#detail-stats'),
  detailExport: $('#detail-export'),
  detailDelete: $('#detail-delete'),
  detailClose: $('#detail-close'),
  importInput: $('#import-input'),
  toast: $('#toast'),
};

const fmtNum = (n, d = 1) => n.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtKm = (m) => (m / 1000).toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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
let startedAt = 0;
let tickTimer = 0;
let lastRender = 0;
let wakeLock = null;

const mapView = createMap($('#map'), { maplibregl: window.maplibregl });

function currentActiveMs() {
  return activeMs + (recorder.state === 'recording' ? performance.now() - activeSince : 0);
}

// Guarda el ride en curso para no perderlo si la página se cierra o se recarga.
function persistDraft() {
  if (!startedAt || !recorder.points.length) return;
  saveDraft({ startedAt, activeMs: Math.round(currentActiveMs()), points: recorder.points });
}

const recorder = new Recorder({
  onPoint(point, all) {
    mapView.setHere(point);
    if (all.length === 1) mapView.followHere(point);
    const now = performance.now();
    if (now - lastRender > 1000) {
      lastRender = now;
      renderLive(all);
    }
    els.accuracy.textContent = point.acc != null ? `±${Math.round(point.acc)} m` : '—';
    setStatus('ok', 'GPS activo');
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
  const m = computeMetrics(points);
  els.dist.textContent = fmtKm(m.distanceM);
  els.speed.textContent = fmtNum(m.avgKmh > 0 ? m.avgKmh : 0);
  els.climb.textContent = Math.round(m.climbM).toLocaleString('es-CL');
  mapView.setTrack(points);
}

function updateClock() {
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
  els.start.textContent = state === 'paused' ? 'Continuar' : 'Iniciar';
  els.stop.disabled = state === 'idle';
  document.body.dataset.state = state;
}

function startRide() {
  if (recorder.state === 'idle') {
    startedAt = Date.now();
    activeMs = 0;
    renderLive([]);
  }
  if (!recorder.start()) return;
  activeSince = performance.now();
  clearInterval(tickTimer);
  tickTimer = setInterval(updateClock, 250);
  setControls('recording');
  setStatus('wait', 'Buscando señal GPS…');
  keepAwake(true);
  hideRecover();
  toast(recorder.points.length ? 'Ride reanudado' : 'Ride iniciado');
}

function pauseRide() {
  if (recorder.state !== 'recording') return;
  activeMs += performance.now() - activeSince;
  recorder.pause();
  clearInterval(tickTimer);
  updateClock();
  setControls('paused');
  setStatus('idle', 'En pausa');
  keepAwake(false);
  persistDraft();
}

function defaultName(date) {
  const d = date.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'short' });
  const hh = date.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  return `Ride ${d}, ${hh}`;
}

function stopRide() {
  if (recorder.state === 'recording') activeMs += performance.now() - activeSince;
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
  const metrics = computeMetrics(points);
  const ride = {
    id: newRideId(),
    name: defaultName(new Date(startedAt)),
    startedAt,
    endedAt: Date.now(),
    activeMs: Math.round(activeMs),
    metrics,
    points,
    source: 'recorded',
  };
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
    const li = document.createElement('li');
    li.className = 'ride';
    li.dataset.id = r.id;
    const day = new Date(r.startedAt).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' });
    li.innerHTML = `
      <button class="ride-btn" type="button">
        <span class="ride-name"></span>
        <span class="ride-meta">${day} · ${fmtKm(r.metrics.distanceM)} km · ${Math.round(r.metrics.climbM)} m desnivel</span>
      </button>`;
    li.querySelector('.ride-name').textContent = r.name;
    li.querySelector('.ride-btn').addEventListener('click', () => openRide(r.id));
    els.rides.appendChild(li);
  }
}

let openId = null;
function openRide(id) {
  const ride = getRide(id);
  if (!ride) return;
  openId = id;
  const m = ride.metrics;
  els.detailName.textContent = ride.name;
  els.detailStats.innerHTML = `
    <div><b>${fmtKm(m.distanceM)}</b><span>km</span></div>
    <div><b>${formatDuration(ride.activeMs || m.movingMs)}</b><span>tiempo activo</span></div>
    <div><b>${fmtNum(m.avgKmh)}</b><span>km/h promedio</span></div>
    <div><b>${Math.round(m.climbM).toLocaleString('es-CL')}</b><span>m subida</span></div>
    <div><b>${fmtNum(m.maxKmh)}</b><span>km/h máxima</span></div>
    <div><b>${ride.points.length.toLocaleString('es-CL')}</b><span>puntos GPS</span></div>`;
  els.detail.hidden = false;
  mapView.setTrack(ride.points);
  mapView.fitTrack(ride.points);
}

function closeDetail() {
  openId = null;
  els.detail.hidden = true;
}

function exportOpen() {
  const ride = getRide(openId);
  if (!ride) return;
  const gpx = toGpx(ride.points, { name: ride.name });
  const blob = new Blob([gpx], { type: 'application/gpx+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${ride.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'ride'}.gpx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('GPX exportado');
}

function removeOpen() {
  if (!openId) return;
  if (!confirm('¿Eliminar este ride? No se puede deshacer.')) return;
  deleteRide(openId);
  closeDetail();
  renderRides();
  toast('Ride eliminado');
}

async function importFile(file) {
  try {
    const text = await file.text();
    const points = parseGpx(text);
    if (points.length < 2) throw new Error('sin puntos');
    const metrics = computeMetrics(points);
    const t0 = points.find((p) => p.t)?.t ?? Date.now();
    const ride = {
      id: newRideId(),
      name: file.name.replace(/\.gpx$/i, '') || 'Ride importado',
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
    toast('Ese archivo no tiene un recorrido GPX válido', 4000);
  }
}

// --- eventos ----------------------------------------------------------------
els.start.addEventListener('click', startRide);
els.pause.addEventListener('click', pauseRide);
els.stop.addEventListener('click', stopRide);
els.recoverYes.addEventListener('click', recoverDraft);
els.recoverNo.addEventListener('click', discardDraft);
els.detailClose.addEventListener('click', closeDetail);
els.detailExport.addEventListener('click', exportOpen);
els.detailDelete.addEventListener('click', removeOpen);
els.importInput.addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (f) importFile(f);
  e.target.value = '';
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.detail.hidden) closeDetail();
});

setControls('idle');
setStatus('idle', 'Listo');
renderRides();
showRecover();
