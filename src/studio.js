// Estudio de video: dibuja el ride cuadro por cuadro sobre un mapa satelital 3D y lo exporta en MP4 (H.264).
// Cada cuadro espera a que el mapa termine de cargar: el video sale fluido y nítido aunque la red sea lenta.
import { Muxer, ArrayBufferTarget } from '../vendor/mp4-muxer.mjs';
import { buildTimeline, FPS, INTRO_HOLD_S, INTRO_S, PHOTO_S, CALLOUT_S, SUMMARY_S } from './cinema.js';
import { splitReport, clockText } from './training.js';
import { cumulativeM } from './flyover.js';
import { speedSegments, detectClimbs } from './analysis.js';
import { speedColor } from './share.js';

const SAT_TILES = ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'];
const DEM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];
export const ATTRIBUTION = 'Imágenes © Esri, Maxar, Earthstar Geographics · Terreno © Mapzen';

export const FORMATS = {
  vertical: { w: 1080, h: 1920, zoom: 14.2, label: 'Vertical 9:16' },
  horizontal: { w: 1920, h: 1080, zoom: 13.9, label: 'Horizontal 16:9' },
};

const VOLT = '#d4ff3c';
const INK2 = 'rgba(255,255,255,0.72)';
const INK3 = 'rgba(255,255,255,0.55)';
const DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif';
const TEXT = 'Inter, system-ui, sans-serif';
const SPEED_EXPR = ['interpolate', ['linear'], ['get', 'kmh'], 5, '#7fd3ff', 15, VOLT, 25, '#ffb547', 35, '#ff5a3c'];

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const fmt = (n, d = 0) => n.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
const clock = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};
const hoursMin = (ms) => {
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`;
};

function abortError() {
  const e = new Error('Video cancelado');
  e.name = 'AbortError';
  return e;
}

// Busca un codificador H.264 que el equipo soporte: primero 1080p, si no 720p.
async function pickEncoder(w, h) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const sizes = [[w, h], [Math.round((w * 2) / 3 / 2) * 2, Math.round((h * 2) / 3 / 2) * 2]];
  const codecs = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42001f'];
  for (const [cw, ch] of sizes) {
    for (const codec of codecs) {
      const cfg = {
        codec,
        width: cw,
        height: ch,
        bitrate: cw * ch >= 1920 * 1080 ? 10_000_000 : 6_000_000,
        framerate: FPS,
        latencyMode: 'quality',
        avc: { format: 'avc' },
      };
      try {
        const r = await VideoEncoder.isConfigSupported(cfg);
        if (r.supported) return cfg;
      } catch {
        /* probar el siguiente */
      }
    }
  }
  return null;
}

export async function canMakeVideo(format = 'vertical') {
  const f = FORMATS[format];
  return !!(await pickEncoder(f.w, f.h));
}

function makeMap(maplibregl, container) {
  return new Promise((resolve, reject) => {
    const map = new maplibregl.Map({
      container,
      interactive: false,
      attributionControl: false,
      pixelRatio: 1,
      fadeDuration: 0,
      maxPitch: 85,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
      center: [0, 0],
      zoom: 2,
      style: {
        version: 8,
        sources: {
          sat: { type: 'raster', tiles: SAT_TILES, tileSize: 256, maxzoom: 19 },
          dem: { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 13 },
          demhs: { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 13 },
        },
        layers: [
          { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-contrast': 0.08, 'raster-saturation': 0.12, 'raster-brightness-max': 0.97 } },
          {
            id: 'relief',
            type: 'hillshade',
            source: 'demhs',
            paint: {
              'hillshade-exaggeration': 0.24,
              'hillshade-shadow-color': '#06140b',
              'hillshade-highlight-color': '#fff6dc',
              'hillshade-accent-color': '#0d2214',
            },
          },
        ],
        terrain: { source: 'dem', exaggeration: 1.45 },
        sky: {
          'sky-color': '#0c2340',
          'horizon-color': '#a9c9e6',
          'fog-color': '#cfdfec',
          'sky-horizon-blend': 0.55,
          'horizon-fog-blend': 0.6,
          'fog-ground-blend': 0.55,
          'atmosphere-blend': 0.85,
        },
      },
    });
    const timer = setTimeout(() => reject(new Error('El mapa satelital no cargó. Revisa tu conexión.')), 25000);
    map.once('load', () => {
      clearTimeout(timer);
      resolve(map);
    });
  });
}

// Espera a que el mapa termine de dibujar el cuadro (teselas y terreno cargados).
function settle(map, timeout = 9000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      map.off('idle', finish);
      resolve();
    };
    const timer = setTimeout(finish, timeout);
    map.on('idle', finish);
    map.triggerRepaint();
  });
}

function lowerBound(arr, x) {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function font(ctx, weight, size, family, spacing = 0) {
  ctx.font = `${weight} ${size}px ${family}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
}

// Panel de vidrio: desenfoca el mapa detrás cuando el navegador lo permite.
function glass(ctx, env, x, y, w, h, r, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  rr(ctx, x, y, w, h, r);
  ctx.clip();
  if (env.canBlur) {
    ctx.filter = `blur(${Math.round(22 * env.u)}px)`;
    ctx.drawImage(env.mapCanvas, x - 40, y - 40, w + 80, h + 80, x - 40, y - 40, w + 80, h + 80);
    ctx.filter = 'none';
  }
  ctx.fillStyle = 'rgba(8, 12, 10, 0.58)';
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = alpha;
  rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2 * env.u;
  ctx.stroke();
  ctx.restore();
}

function shadowText(ctx, env, text, x, y) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 24 * env.u;
  ctx.shadowOffsetY = 4 * env.u;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function wrapLines(ctx, text, maxW, maxLines) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width <= maxW || !line) line = test;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last}…`;
    return kept;
  }
  return lines;
}

// --- capas del cuadro ---------------------------------------------------------

function drawGrade(ctx, env) {
  const { w, h } = env;
  const top = ctx.createLinearGradient(0, 0, 0, h * 0.26);
  top.addColorStop(0, 'rgba(0,0,0,0.55)');
  top.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, h * 0.26);
  const bh = env.vertical ? h * 0.42 : h * 0.5;
  const bottom = ctx.createLinearGradient(0, h - bh, 0, h);
  bottom.addColorStop(0, 'rgba(0,0,0,0)');
  bottom.addColorStop(1, 'rgba(0,0,0,0.62)');
  ctx.fillStyle = bottom;
  ctx.fillRect(0, h - bh, w, bh);
  const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.45, w / 2, h / 2, Math.max(w, h) * 0.75);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
}

function drawBrand(ctx, env, alpha) {
  if (alpha <= 0) return;
  const { u, pad, topY } = env;
  ctx.save();
  ctx.globalAlpha = alpha;
  const size = 68 * u;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 20 * u;
  rr(ctx, pad, topY, size, size, size * 0.23);
  ctx.clip();
  ctx.drawImage(env.logo, pad, topY, size, size);
  ctx.restore();
  font(ctx, 700, 36 * u, DISPLAY, 6 * u);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  shadowText(ctx, env, 'RODADA', pad + size + 18 * u, topY + size / 2 + 2 * u);
  font(ctx, 600, 24 * u, TEXT, 3 * u);
  ctx.textAlign = 'right';
  ctx.fillStyle = INK2;
  shadowText(ctx, env, env.dateShort, env.w - pad, topY + size / 2);
  ctx.restore();
}

function statBlock(ctx, env, x, y, value, label, size, alignW, color) {
  const { u } = env;
  font(ctx, 800, size, DISPLAY, 0);
  ctx.fillStyle = color || '#fff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(value, x, y);
  font(ctx, 600, 19 * u, TEXT, 2.5 * u);
  ctx.fillStyle = INK3;
  ctx.fillText(label.toUpperCase(), x, y + 34 * u);
}

function drawIntro(ctx, env, s) {
  const t = s.t;
  const alpha = t < INTRO_HOLD_S + 0.3 ? 1 : 1 - clamp01((t - INTRO_HOLD_S - 0.3) / 0.9);
  if (alpha <= 0) return;
  const { u, w, h, pad, m, vertical } = env;
  const k = easeOut(t / 1.3);
  ctx.save();
  ctx.globalAlpha = alpha;
  const shade = ctx.createLinearGradient(0, h * 0.35, 0, h);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.7)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, h * 0.35, w, h * 0.65);

  const maxW = w - pad * 2;
  const baseY = vertical ? h * 0.62 : h * 0.5;
  ctx.fillStyle = VOLT;
  ctx.fillRect(pad, baseY - 150 * u, 72 * u * k, 8 * u);
  font(ctx, 700, 28 * u, TEXT, 5 * u);
  ctx.fillStyle = VOLT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  shadowText(ctx, env, 'RIDE EN BICICLETA', pad, baseY - 96 * u);
  font(ctx, 800, (vertical ? 128 : 116) * u, DISPLAY, 0);
  ctx.fillStyle = '#fff';
  const lines = wrapLines(ctx, env.title.toUpperCase(), vertical ? maxW : w * 0.62, 2);
  const lh = (vertical ? 118 : 108) * u;
  lines.forEach((ln, i) => shadowText(ctx, env, ln, pad, baseY + 10 * u + i * lh));
  const afterTitle = baseY + 10 * u + (lines.length - 1) * lh;
  font(ctx, 500, 30 * u, TEXT, 0);
  ctx.fillStyle = INK2;
  shadowText(ctx, env, env.dateLong, pad, afterTitle + 62 * u);

  const stats = [
    [fmt((m.distanceM / 1000) * k, 1), 'km'],
    [hoursMin(m.movingMs * k), 'tiempo activo'],
    [`+${fmt(m.climbM * k)}`, 'm de subida'],
    [fmt(m.avgKmh * k, 1), 'km/h prom.'],
  ];
  const sy = afterTitle + 190 * u;
  const colW = (vertical ? maxW : Math.min(maxW, 1100 * u)) / 4;
  stats.forEach(([v, l], i) => statBlock(ctx, env, pad + i * colW, sy, v, l, 62 * u));
  ctx.restore();
}

function drawProfile(ctx, env, x, y, pw, ph, progress, alpha) {
  const { u, tl } = env;
  const vals = tl.profile.values;
  const min = tl.profile.min;
  const range = Math.max(10, tl.profile.max - min);
  const px = (i) => x + (i / (vals.length - 1)) * pw;
  const py = (v) => y + ph - ((v - min) / range) * ph * 0.86 - ph * 0.04;
  const path = new Path2D();
  path.moveTo(x, y + ph);
  vals.forEach((v, i) => path.lineTo(px(i), py(v)));
  path.lineTo(x + pw, y + ph);
  path.closePath();
  const line = new Path2D();
  vals.forEach((v, i) => (i ? line.lineTo(px(i), py(v)) : line.moveTo(px(i), py(v))));

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fill(path);
  const cut = x + pw * progress;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y - 10 * u, cut - x, ph + 20 * u);
  ctx.clip();
  const g = ctx.createLinearGradient(0, y, 0, y + ph);
  g.addColorStop(0, 'rgba(212,255,60,0.75)');
  g.addColorStop(1, 'rgba(212,255,60,0.08)');
  ctx.fillStyle = g;
  ctx.fill(path);
  ctx.strokeStyle = VOLT;
  ctx.lineWidth = 4 * u;
  ctx.lineJoin = 'round';
  ctx.stroke(line);
  ctx.restore();
  // punto actual
  const fi = progress * (vals.length - 1);
  const i0 = Math.floor(fi);
  const v = vals[Math.min(vals.length - 1, i0)] + ((vals[Math.min(vals.length - 1, i0 + 1)] ?? vals[i0]) - vals[Math.min(vals.length - 1, i0)]) * (fi - i0);
  const cy = py(v);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2 * u;
  ctx.beginPath();
  ctx.moveTo(cut, y);
  ctx.lineTo(cut, y + ph);
  ctx.stroke();
  ctx.shadowColor = VOLT;
  ctx.shadowBlur = 22 * u;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(cut, cy, 9 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHud(ctx, env, s, alpha) {
  if (alpha <= 0) return;
  const { u, w, h, pad, vertical, tl } = env;
  const pw = vertical ? w - pad * 2 : Math.min(w - pad * 2, 1040 * u);
  const ph = (tl.hasEle ? 330 : 200) * u;
  const x = pad;
  const y = h - env.bottomSafe - ph;
  ctx.save();
  ctx.translate(0, (1 - alpha) * 40 * u);
  glass(ctx, env, x, y, pw, ph, 40 * u, alpha);
  ctx.globalAlpha = alpha;
  const hud = s.hud;
  const inner = pw - 64 * u;
  const cols = [
    [fmt(hud.km, hud.km < 100 ? 2 : 1), 'km', 1.35],
    [clock(hud.elapsedMs), 'tiempo', 1],
    [hud.ele != null ? `${fmt(hud.ele)}` : '—', 'altitud m', 0.9],
    [fmt(hud.kmh), 'km/h', 0.75],
  ];
  const weights = cols.reduce((a, c) => a + c[2], 0);
  let cx = x + 32 * u;
  const by = y + 104 * u;
  cols.forEach(([v, l, wgt], i) => {
    const size = (i === 0 ? 92 : 64) * u;
    statBlock(ctx, env, cx, by, v, l, size, 0, i === 3 ? speedColor(hud.kmh) : '#fff');
    cx += (inner * wgt) / weights;
  });
  if (tl.hasEle) drawProfile(ctx, env, x + 32 * u, y + 178 * u, pw - 64 * u, ph - 210 * u, s.d / tl.total, 1);
  ctx.restore();
}

const CALLOUT_TEXT = {
  km: (e) => (e.split
    ? [`${clockText(e.split.movingMs || e.split.elapsedMs)} · ${fmt(e.split.avgKmh, 1)} KM/H · ${fmt(e.split.kcal)} KCAL`, `KM ${e.km}`]
    : ['KILÓMETRO', `${e.km}`]),
  climb: (e) => ['SUBIDA', `${fmt(e.lenM / 1000, 1)} km · ${fmt(e.grade * 100, 1)} % · +${fmt(e.gainM)} m`],
  top: (e) => ['CIMA', e.ele != null ? `${fmt(e.ele)} m de altitud` : `+${fmt(e.gainM)} m`],
  max: (e) => ['VELOCIDAD MÁXIMA', `${fmt(e.kmh, 1)} km/h`],
};

function drawCallouts(ctx, env, s) {
  const { u, w } = env;
  for (const c of s.callouts) {
    const [label, value] = CALLOUT_TEXT[c.kind](c);
    const a = clamp01(c.alpha);
    const y = env.calloutY - (1 - a) * 24 * u;
    font(ctx, 800, (c.kind === 'km' ? 76 : 54) * u, DISPLAY, 0);
    const vw = ctx.measureText(value).width;
    font(ctx, 700, 20 * u, TEXT, 4 * u);
    const lw = ctx.measureText(label).width;
    const boxW = Math.max(vw, lw) + 96 * u;
    const boxH = (c.kind === 'km' ? 150 : 128) * u;
    const x = (w - boxW) / 2;
    glass(ctx, env, x, y, boxW, boxH, 32 * u, a);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = c.kind === 'max' ? '#ff5a3c' : c.kind === 'climb' || c.kind === 'top' ? '#ffb547' : VOLT;
    rr(ctx, x + 22 * u, y + 26 * u, 8 * u, boxH - 52 * u, 4 * u);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    font(ctx, 700, 20 * u, TEXT, 4 * u);
    ctx.fillStyle = INK3;
    ctx.fillText(label, x + 52 * u, y + 50 * u);
    font(ctx, 800, (c.kind === 'km' ? 76 : 54) * u, DISPLAY, 0);
    ctx.fillStyle = '#fff';
    ctx.fillText(value, x + 52 * u, y + boxH - 30 * u);
    ctx.restore();
  }
}

function drawRider(ctx, env, s, alpha) {
  if (alpha <= 0) return;
  const p = env.map.project([s.rider.lon, s.rider.lat]);
  if (!(p.x > -50 && p.x < env.w + 50 && p.y > -50 && p.y < env.h + 50)) return;
  const { u } = env;
  const pulse = 0.5 + 0.5 * Math.sin(s.t * 5);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = `rgba(212,255,60,${0.18 + 0.14 * pulse})`;
  ctx.beginPath();
  ctx.arc(p.x, p.y, (30 + 10 * pulse) * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = VOLT;
  ctx.shadowBlur = 30 * u;
  ctx.fillStyle = VOLT;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 17 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(p.x, p.y, 8 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Pines con miniatura de las fotos que vienen adelante en la ruta.
function drawPins(ctx, env, s, alpha) {
  if (alpha <= 0 || !env.photos.length) return;
  const { u } = env;
  for (const ph of env.photos) {
    const ahead = ph.d - s.d;
    if (ahead < -60 || ahead > 3500) continue;
    if (s.scene === 'photo' && s.photo.id === ph.id) continue;
    const p = env.map.project([ph.lon, ph.lat]);
    if (!(p.x > 40 && p.x < env.w - 40 && p.y > 120 * u && p.y < env.h - env.bottomSafe)) continue;
    const r = 40 * u;
    const top = p.y - 92 * u;
    ctx.save();
    ctx.globalAlpha = alpha * clamp01(1 - (ahead - 2500) / 1000);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 4 * u;
    ctx.beginPath();
    ctx.moveTo(p.x, top + r);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 6 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 18 * u;
    ctx.beginPath();
    ctx.arc(p.x, top, r + 5 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, top, r, 0, Math.PI * 2);
    ctx.clip();
    const b = ph.bitmap;
    const sc = Math.max((2 * r) / b.width, (2 * r) / b.height);
    ctx.drawImage(b, p.x - (b.width * sc) / 2, top - (b.height * sc) / 2, b.width * sc, b.height * sc);
    ctx.restore();
    ctx.restore();
  }
}

// Foto a pantalla completa con zoom lento (Ken Burns), entrada y salida suaves.
function drawPhoto(ctx, env, s) {
  if (s.scene !== 'photo') return;
  const ph = env.photos.find((p) => p.id === s.photo.id);
  if (!ph) return;
  const { u, w, h, vertical } = env;
  const tt = s.k * PHOTO_S;
  const inA = easeOut(tt / 0.45);
  const outA = 1 - clamp01((tt - (PHOTO_S - 0.4)) / 0.4);
  const a = Math.min(inA, outA);
  ctx.save();
  ctx.fillStyle = `rgba(0,0,0,${0.5 * a})`;
  ctx.fillRect(0, 0, w, h);
  const b = ph.bitmap;
  const maxW = vertical ? w * 0.82 : w * 0.46;
  const maxH = vertical ? h * 0.5 : h * 0.66;
  const sc0 = Math.min(maxW / b.width, maxH / b.height);
  const cw = b.width * sc0;
  const ch = b.height * sc0;
  const scale = (0.88 + 0.12 * inA) * (1 + 0.03 * (1 - outA));
  const cx = w / 2;
  const cy = vertical ? h * 0.42 : h * 0.44;
  ctx.globalAlpha = a;
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 60 * u;
  ctx.shadowOffsetY = 20 * u;
  rr(ctx, -cw / 2, -ch / 2, cw, ch, 34 * u);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.save();
  rr(ctx, -cw / 2, -ch / 2, cw, ch, 34 * u);
  ctx.clip();
  const kb = 1 + 0.08 * s.k;
  const drift = 0.03 * s.k;
  ctx.drawImage(b, -cw / 2 * kb - cw * drift, -ch / 2 * kb, cw * kb, ch * kb);
  ctx.restore();
  rr(ctx, -cw / 2, -ch / 2, cw, ch, 34 * u);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 6 * u;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = a;
  const label = `KM ${fmt(s.hud.km, 1)} · ${clock(s.hud.elapsedMs)}`;
  font(ctx, 700, 26 * u, TEXT, 3 * u);
  const lw = ctx.measureText(label).width + 56 * u;
  const ly = cy + (ch * scale) / 2 + 36 * u;
  rr(ctx, (w - lw) / 2, ly, lw, 58 * u, 29 * u);
  ctx.fillStyle = 'rgba(8,12,10,0.75)';
  ctx.fill();
  ctx.fillStyle = VOLT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, ly + 30 * u);
  ctx.restore();
}

function drawSummary(ctx, env, s) {
  if (s.scene !== 'summary') return;
  const { u, w, h, pad, m, vertical } = env;
  const a = easeOut(s.k * 2.2);
  const k = easeOut((s.k * SUMMARY_S - 0.3) / 1.4);
  ctx.save();
  ctx.globalAlpha = a;
  if (vertical) {
    const g = ctx.createLinearGradient(0, h * 0.28, 0, h * 0.55);
    g.addColorStop(0, 'rgba(4,7,6,0)');
    g.addColorStop(1, 'rgba(4,7,6,0.86)');
    ctx.fillStyle = g;
    ctx.fillRect(0, h * 0.28, w, h * 0.72);
  } else {
    const g = ctx.createLinearGradient(0, 0, w * 0.6, 0);
    g.addColorStop(0, 'rgba(4,7,6,0.9)');
    g.addColorStop(1, 'rgba(4,7,6,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w * 0.6, h);
  }
  const x = pad;
  let y = vertical ? h * 0.5 : h * 0.2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  font(ctx, 700, 26 * u, TEXT, 5 * u);
  ctx.fillStyle = VOLT;
  ctx.fillText('RIDE COMPLETADO', x, y);
  y += 104 * u;
  font(ctx, 800, 100 * u, DISPLAY, 0);
  ctx.fillStyle = '#fff';
  const lines = wrapLines(ctx, env.title.toUpperCase(), vertical ? w - pad * 2 : w * 0.5, 2);
  lines.forEach((ln, i) => ctx.fillText(ln, x, y + i * 92 * u));
  y += (lines.length - 1) * 92 * u + 52 * u;
  font(ctx, 500, 28 * u, TEXT, 0);
  ctx.fillStyle = INK2;
  ctx.fillText(env.dateLong, x, y);
  y += 100 * u;

  const stats = [
    [fmt((m.distanceM / 1000) * k, 1), 'kilómetros'],
    [hoursMin(m.movingMs * k), 'tiempo activo'],
    [`+${fmt(m.climbM * k)} m`, 'subida'],
    [fmt(m.avgKmh * k, 1), 'km/h promedio'],
    [fmt((m.maxKmh || 0) * k, 1), 'km/h máxima'],
    [m.kcal != null ? fmt(m.kcal * k) : '—', 'kcal activas'],
  ];
  const cols = vertical ? 2 : 3;
  const colW = ((vertical ? w - pad * 2 : w * 0.52) / cols);
  stats.forEach(([v, l], i) => {
    const cx = x + (i % cols) * colW;
    const cy = y + Math.floor(i / cols) * 150 * u;
    statBlock(ctx, env, cx, cy, v, l, 76 * u, 0, i === 0 ? VOLT : '#fff');
  });
  y += Math.ceil(stats.length / cols) * 150 * u + 20 * u;

  const ls = 64 * u;
  const fy = vertical ? h - env.bottomSafe - ls : h - pad - ls;
  rr(ctx, x, fy, ls, ls, ls * 0.23);
  ctx.save();
  ctx.clip();
  ctx.drawImage(env.logo, x, fy, ls, ls);
  ctx.restore();
  font(ctx, 700, 34 * u, DISPLAY, 6 * u);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText('RODADA', x + ls + 18 * u, fy + ls / 2 - 12 * u);
  font(ctx, 500, 20 * u, TEXT, 0);
  ctx.fillStyle = INK3;
  ctx.fillText('Creado con Rodada', x + ls + 18 * u, fy + ls / 2 + 20 * u);
  ctx.restore();
}

function drawAttribution(ctx, env) {
  const { u, w, h } = env;
  ctx.save();
  font(ctx, 500, 15 * u, TEXT, 0);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(ATTRIBUTION, w - 24 * u, h - 14 * u);
  ctx.restore();
}

function drawFrame(ctx, env, s) {
  const { w, h } = env;
  ctx.drawImage(env.mapCanvas, 0, 0, w, h);
  drawGrade(ctx, env);
  const t = s.t;
  const hudA =
    s.scene === 'intro' ? clamp01((t - (INTRO_S - 0.9)) / 0.9)
      : s.scene === 'fly' || s.scene === 'photo' ? 1
        : s.scene === 'outro' ? 1 - clamp01(s.k * 2.5)
          : 0;
  const summaryFade = s.scene === 'summary' ? clamp01(s.k * 3) : 0;
  const riderA = s.scene === 'intro' ? clamp01((t - (INTRO_S - 1)) / 1) : 1 - summaryFade;
  drawPins(ctx, env, s, hudA);
  drawRider(ctx, env, s, riderA);
  drawBrand(ctx, env, 1 - summaryFade);
  if (s.scene === 'intro') drawIntro(ctx, env, s);
  drawHud(ctx, env, s, hudA);
  drawCallouts(ctx, env, s);
  drawPhoto(ctx, env, s);
  drawSummary(ctx, env, s);
  drawAttribution(ctx, env);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
    img.src = src;
  });
}

export function videoFileName(name, format) {
  const slug = (name || 'ride')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'ride';
  return `rodada-${slug}-${format}.mp4`;
}

/**
 * Crea el video del ride.
 * ride: {name, startedAt, points}; metrics: salida de computeMetrics; photos: registros de photos.js
 * onProgress(fracción, canvas) se llama en cada cuadro; signal permite cancelar.
 */
export async function renderRideVideo({ ride, metrics, weightKg, photos = [], format = 'vertical', maplibregl = window.maplibregl, onProgress, signal }) {
  const spec = FORMATS[format] || FORMATS.vertical;
  const config = await pickEncoder(spec.w, spec.h);
  if (!config) throw new Error('Este navegador no puede crear videos. Actualiza Safari o Chrome a la última versión.');
  const w = config.width;
  const h = config.height;
  const vertical = h > w;
  const u = Math.min(w, h) / 1080;
  const points = ride.points;

  await Promise.all([
    document.fonts.load(`800 80px "Barlow Condensed"`),
    document.fonts.load(`700 40px "Barlow Condensed"`),
    document.fonts.load(`500 30px Inter`),
    document.fonts.load(`600 20px Inter`),
    document.fonts.load(`700 26px Inter`),
  ]).catch(() => {});

  const container = document.createElement('div');
  container.style.cssText = `position:fixed;left:-${w + 200}px;top:0;width:${w}px;height:${h}px;pointer-events:none;`;
  document.body.appendChild(container);
  let map;
  const bitmaps = [];
  try {
    map = await makeMap(maplibregl, container);
    if (signal?.aborted) throw abortError();

    const cum = cumulativeM(points);
    const coords = points.map((p) => [p.lon, p.lat]);
    const segs = speedSegments(points).map((sg, i) => ({
      type: 'Feature',
      properties: { i, kmh: sg.kmh },
      geometry: { type: 'LineString', coordinates: [sg.a, sg.b] },
    }));
    map.addSource('ghost', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } } });
    map.addSource('trail', { type: 'geojson', data: { type: 'FeatureCollection', features: segs } });
    map.addSource('head', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const round = { 'line-join': 'round', 'line-cap': 'round' };
    map.addLayer({ id: 'ghost', type: 'line', source: 'ghost', layout: round, paint: { 'line-color': '#ffffff', 'line-opacity': 0.45, 'line-width': 3.4 * u } });
    for (const src of ['trail', 'head']) {
      map.addLayer({ id: `${src}-glow`, type: 'line', source: src, layout: round, paint: { 'line-color': SPEED_EXPR, 'line-width': 22 * u, 'line-blur': 12 * u, 'line-opacity': 0.55 } });
    }
    for (const src of ['trail', 'head']) {
      map.addLayer({ id: `${src}-casing`, type: 'line', source: src, layout: round, paint: { 'line-color': '#04100a', 'line-width': 11 * u, 'line-opacity': 0.9 } });
    }
    for (const src of ['trail', 'head']) {
      map.addLayer({ id: `${src}-line`, type: 'line', source: src, layout: round, paint: { 'line-color': SPEED_EXPR, 'line-width': 6.5 * u } });
    }
    const trailLayers = ['trail-glow', 'trail-casing', 'trail-line'];

    // cámara que muestra la ruta completa, con espacio para los textos
    const lons = points.map((p) => p.lon);
    const lats = points.map((p) => p.lat);
    const bounds = [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]];
    const fit = map.cameraForBounds(bounds, {
      padding: vertical
        ? { top: h * 0.16, bottom: h * 0.42, left: w * 0.12, right: w * 0.12 }
        : { top: h * 0.18, bottom: h * 0.3, left: w * 0.4, right: w * 0.08 },
    });
    const center = fit?.center ? maplibregl.LngLat.convert(fit.center) : { lng: (bounds[0][0] + bounds[1][0]) / 2, lat: (bounds[0][1] + bounds[1][1]) / 2 };
    const zoomAdj = Math.log2(u);
    const overview = { lat: center.lat, lon: center.lng, zoom: Math.min(15, fit?.zoom ?? 12) };

    // fotos: miniatura decodificada y su posición en la ruta
    const usable = photos.filter((p) => Number.isInteger(p.idx) && p.blob);
    const photoEnv = [];
    for (const p of usable) {
      try {
        const bitmap = await createImageBitmap(p.blob);
        bitmaps.push(bitmap);
        photoEnv.push({ id: p.id, bitmap, d: cum[p.idx], lat: points[p.idx].lat, lon: points[p.idx].lon });
      } catch {
        /* una foto ilegible no detiene el video */
      }
    }
    const tl = buildTimeline(points, {
      overview,
      zoom: spec.zoom + zoomAdj,
      photos: usable.filter((p) => photoEnv.some((e) => e.id === p.id)),
      climbs: detectClimbs(points),
    });
    // cada aviso de kilómetro muestra el tramo recién terminado: tiempo, velocidad y calorías
    const kmEvents = tl.events.filter((e) => e.kind === 'km');
    if (kmEvents.length) {
      const unit = kmEvents[0].km * 1000;
      const splits = splitReport(points, { unitM: unit, weightKg });
      for (const e of kmEvents) e.split = splits.find((s) => Math.abs(s.toKm - e.km) < 0.01) || null;
    }

    const logo = await loadImage(new URL('../icon.svg', import.meta.url).href);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    const start = new Date(ride.startedAt);
    const env = {
      w,
      h,
      u,
      vertical,
      pad: (vertical ? 64 : 72) * u,
      topY: (vertical ? 120 : 56) * u,
      bottomSafe: (vertical ? 210 : 64) * u,
      calloutY: (vertical ? 260 : 170) * u,
      map,
      mapCanvas: map.getCanvas(),
      canBlur: 'filter' in ctx,
      logo,
      tl,
      m: metrics,
      photos: photoEnv,
      title: ride.name || 'Ride',
      dateShort: start.toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '').toUpperCase(),
      dateLong: start.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    };

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({ target, video: { codec: 'avc', width: w, height: h, frameRate: FPS }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' });
    let encError = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => {
        encError = e;
      },
    });
    encoder.configure(config);

    let lastSeg = -2;
    for (let f = 0; f < tl.frames; f++) {
      if (signal?.aborted) throw abortError();
      if (encError) throw encError;
      const s = tl.at(f / FPS);
      map.jumpTo({ center: [s.cam.lon, s.cam.lat], zoom: s.cam.zoom, pitch: s.cam.pitch, bearing: s.cam.bearing });

      // recorrido pintado hasta el ciclista: tramos completos + punta parcial
      const i = Math.max(1, lowerBound(cum, s.d));
      const segIdx = s.d >= tl.total ? segs.length : i - 1;
      if (segIdx !== lastSeg) {
        for (const id of trailLayers) map.setFilter(id, ['<', ['get', 'i'], segIdx]);
        lastSeg = segIdx;
      }
      const headFeat = segIdx < segs.length
        ? [{ type: 'Feature', properties: { kmh: segs[segIdx].properties.kmh }, geometry: { type: 'LineString', coordinates: [coords[segIdx], [s.rider.lon, s.rider.lat]] } }]
        : [];
      map.getSource('head').setData({ type: 'FeatureCollection', features: headFeat });

      await settle(map);
      drawFrame(ctx, env, s);
      const frame = new VideoFrame(out, { timestamp: Math.round((f * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      encoder.encode(frame, { keyFrame: f % (FPS * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
      onProgress?.((f + 1) / tl.frames, out);
    }
    await encoder.flush();
    if (encError) throw encError;
    encoder.close();
    muxer.finalize();
    return {
      blob: new Blob([target.buffer], { type: 'video/mp4' }),
      width: w,
      height: h,
      duration: tl.duration,
      fileName: videoFileName(ride.name, vertical ? 'vertical' : 'horizontal'),
    };
  } finally {
    bitmaps.forEach((b) => b.close?.());
    map?.remove();
    container.remove();
  }
}

export { CALLOUT_S };
