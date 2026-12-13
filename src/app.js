// Punto de entrada: conecta la interfaz con grabación, métricas, mapa y almacenamiento.
import { computeMetrics, formatDuration, fmtPace, haversine, DEFAULT_WEIGHT_KG } from './metrics.js';
import { elevationPath } from './profile.js';
import { splitsFor, detectClimbs } from './analysis.js';
import { LEVELS } from './workshop.js';
import { cameraAt, cumulativeM, durationForKm, nearestIndex } from './flyover.js';
import { addPhotos, listPhotos, deletePhoto, deleteRidePhotos } from './photos.js';
import { toGpx, parseGpx } from './gpx.js';
import { Recorder } from './recorder.js';
import {
  listRides, getRide, saveRide, deleteRide, newRideId,
  saveDraft, loadDraft, clearDraft, getWeight, setWeight,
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
  els.startLabel.textContent = state === 'paused' ? 'Continuar' : 'Iniciar';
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
    [formatDuration(ride.activeMs || m.movingMs), 'tiempo activo'],
    [fmtNum(m.avgKmh), 'km/h promedio'],
    [Math.round(m.kcal).toLocaleString('es-CL'), 'kcal activas'],
    [Math.round(m.kcalTotal).toLocaleString('es-CL'), 'kcal totales'],
    [m.minEle != null ? `${Math.round(m.minEle)}–${Math.round(m.maxEle)} m` : '—', 'altitud'],
    [fmtNum(m.maxKmh), 'km/h máxima'],
    [fmtPace(m.paceMinPerKm), 'min/km'],
    [m.avgPowerW != null ? `${Math.round(m.avgPowerW)} W` : '—', 'potencia estimada'],
    [`+${Math.round(m.climbM)} m`, 'subida'],
    [`${m.descentM >= 0.5 ? '−' : ''}${Math.round(m.descentM)} m`, 'bajada'],
    [m.avgAccuracyM != null ? `±${Math.round(m.avgAccuracyM)} m` : '—', 'precisión GPS'],
    [formatDuration(m.elapsedMs), 'tiempo total'],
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
  els.detailProfile.innerHTML = legendHtml + profHtml + splitsHtml(ride.points) + climbsHtml(ride.points);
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
els.detailShare.addEventListener('click', shareOpen);
els.detailFly.addEventListener('click', openFlyover);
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
