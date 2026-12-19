// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Tarjeta para compartir: el recorrido coloreado por velocidad con las cifras principales.
// Las funciones de cálculo son puras y se prueban en Node; shareCardBlob necesita el navegador.
import { speedSegments } from './analysis.js';
import { formatDuration, fmtPace, haversine } from './metrics.js';

// Paradas de color: lento azul, medio volt, rápido naranja y rojo. Igual que el mapa.
const STOPS = [
  [5, [127, 211, 255]],
  [15, [212, 255, 60]],
  [25, [255, 181, 71]],
  [35, [255, 90, 60]],
];

export function speedColor(kmh) {
  if (kmh <= STOPS[0][0]) return `rgb(${STOPS[0][1].join(',')})`;
  const last = STOPS[STOPS.length - 1];
  if (kmh >= last[0]) return `rgb(${last[1].join(',')})`;
  for (let i = 1; i < STOPS.length; i++) {
    const [k1, c1] = STOPS[i - 1];
    const [k2, c2] = STOPS[i];
    if (kmh <= k2) {
      const t = (kmh - k1) / (k2 - k1);
      const c = c1.map((v, j) => Math.round(v + (c2[j] - v) * t));
      return `rgb(${c.join(',')})`;
    }
  }
  return `rgb(${last[1].join(',')})`;
}

// Recorrido listo para dibujar: tramos continuos con velocidad suavizada, y huecos (GPS cortado,
// pausa o unión de dos rides) aparte, para dibujarlos punteados y no como si se hubieran rodado.
const GAP_M = 250;
const MIN_STEP_M = 12;
export function routeRuns(points) {
  if (!(points?.length > 1)) return { runs: [], gaps: [] };
  const runs = [];
  const gaps = [];
  let cur = null;
  let last = points[0];
  const steps = [];
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const d = haversine(last, p);
    const dt = (p.t - last.t) / 1000;
    const gap = p.seg || (d > GAP_M && dt > 15);
    if (!gap && d < MIN_STEP_M && i < points.length - 1) continue; // simplifica el temblor del GPS
    steps.push({ a: last, b: p, d, kmh: dt > 0 ? Math.min(60, (d / dt) * 3.6) : 0, gap });
    last = p;
  }
  // velocidad suavizada por distancia (~400 m a cada lado), sin mezclar con los huecos
  const ok = steps.filter((x) => !x.gap);
  const smooth = new Map();
  for (let i = 0, lo = 0, hi = 0, sumD = 0, sumK = 0; i < ok.length; i++) {
    while (hi < ok.length && (hi <= i || sumD < 800)) { sumD += ok[hi].d; sumK += ok[hi].kmh * ok[hi].d; hi++; }
    while (lo < i && sumD - ok[lo].d >= 800) { sumD -= ok[lo].d; sumK -= ok[lo].kmh * ok[lo].d; lo++; }
    smooth.set(ok[i], sumD > 0 ? sumK / sumD : ok[i].kmh);
  }
  for (const st of steps) {
    if (st.gap) {
      gaps.push({ a: [st.a.lon, st.a.lat], b: [st.b.lon, st.b.lat] });
      cur = null;
      continue;
    }
    if (!cur) { cur = [{ lon: st.a.lon, lat: st.a.lat, kmh: smooth.get(st) }]; runs.push(cur); }
    cur.push({ lon: st.b.lon, lat: st.b.lat, kmh: smooth.get(st) });
  }
  return { runs, gaps };
}

// Dibuja el recorrido completo como una sola línea continua y suavizada, de inicio a fin:
// contorno oscuro, degradado de color a lo largo del camino (verde agua → volt), brillo suave
// y marcas de inicio y fin. project(lon, lat) → [x, y] en el canvas.
const ROUTE_FROM = [59, 224, 168];
const ROUTE_TO = [212, 255, 60];
export function routePath(points, project, minPx = 3) {
  const out = [];
  for (const p of points) {
    const xy = project(p.lon, p.lat);
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(xy[0] - prev[0], xy[1] - prev[1]) >= minPx) out.push(xy);
  }
  // suavizado de Chaikin (2 pasadas): curvas limpias sin el temblor del GPS
  let pts = out;
  for (let k = 0; k < 2 && pts.length > 2; k++) {
    const nx = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      nx.push([0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1], [0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1]);
    }
    nx.push(pts[pts.length - 1]);
    pts = nx;
  }
  return pts;
}

export function drawRoute(ctx, points, project, { width = 9 } = {}) {
  if (!(points?.length > 1)) return;
  const path = routePath(points, project);
  if (path.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const trace = () => { ctx.beginPath(); path.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); };
  // contorno oscuro y halo
  trace();
  ctx.strokeStyle = 'rgba(3,7,9,0.85)';
  ctx.lineWidth = width + 8;
  ctx.stroke();
  trace();
  ctx.strokeStyle = 'rgba(212,255,60,0.12)';
  ctx.lineWidth = width + 22;
  ctx.stroke();
  // línea con degradado a lo largo del recorrido
  let total = 0;
  const cum = [0];
  for (let i = 1; i < path.length; i++) { total += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]); cum.push(total); }
  const col = (f) => `rgb(${ROUTE_FROM.map((v, j) => Math.round(v + (ROUTE_TO[j] - v) * f)).join(',')})`;
  ctx.lineWidth = width;
  const STEPS = 48; // trozos del degradado: suficiente para que el cambio de color sea continuo
  let i = 1;
  for (let k = 0; k < STEPS; k++) {
    const end = total * ((k + 1) / STEPS);
    ctx.beginPath();
    ctx.moveTo(path[i - 1][0], path[i - 1][1]);
    while (i < path.length && cum[i] <= end) { ctx.lineTo(path[i][0], path[i][1]); i++; }
    if (i < path.length) ctx.lineTo(path[i][0], path[i][1]);
    ctx.strokeStyle = col((k + 0.5) / STEPS);
    ctx.stroke();
    if (i >= path.length) break;
  }
  // brillo fino al centro de la línea
  trace();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = Math.max(1.5, width * 0.22);
  ctx.stroke();
  // inicio y fin reales del ride
  const dot = (xy, color) => {
    ctx.fillStyle = 'rgba(3,7,9,0.6)';
    ctx.beginPath(); ctx.arc(xy[0], xy[1] + 3, width * 1.9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f4f6f2';
    ctx.beginPath(); ctx.arc(xy[0], xy[1], width * 1.7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(xy[0], xy[1], width * 1.1, 0, Math.PI * 2); ctx.fill();
  };
  dot(path[0], col(0));
  dot(path[path.length - 1], '#ff5a3c');
  ctx.restore();
}

// Proyección simple sin mapa (para cuando no hay conexión).
export function plainProjector(points, box) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of points) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
  const cosLat = Math.cos(((s + n) / 2) * Math.PI / 180);
  const pad = 0.1;
  const bw = box.w * (1 - 2 * pad), bh = box.h * (1 - 2 * pad);
  const spanX = Math.max((e - w) * cosLat, 1e-9);
  const spanY = Math.max(n - s, 1e-9);
  const scale = Math.min(bw / spanX, bh / spanY);
  const offX = box.x + (box.w - spanX * scale) / 2;
  const offY = box.y + (box.h - spanY * scale) / 2;
  return (lon, lat) => [offX + (lon - w) * cosLat * scale, offY + (n - lat) * scale];
}

// Proyecta el recorrido dentro de una caja, con proporciones correctas (corrige la longitud de los meridianos).
export function projectSegments(points, box) {
  const segs = speedSegments(points);
  if (!segs.length) return [];
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of points) {
    if (p.lon < w) w = p.lon;
    if (p.lon > e) e = p.lon;
    if (p.lat < s) s = p.lat;
    if (p.lat > n) n = p.lat;
  }
  const cosLat = Math.cos(((s + n) / 2) * Math.PI / 180);
  const spanX = Math.max((e - w) * cosLat, 1e-9);
  const spanY = Math.max(n - s, 1e-9);
  const scale = Math.min(box.w / spanX, box.h / spanY);
  const offX = box.x + (box.w - spanX * scale) / 2;
  const offY = box.y + (box.h - spanY * scale) / 2;
  const px = (lon) => offX + (lon - w) * cosLat * scale;
  const py = (lat) => offY + (n - lat) * scale;
  return segs.map((g) => ({
    x1: px(g.a[0]), y1: py(g.a[1]),
    x2: px(g.b[0]), y2: py(g.b[1]),
    kmh: g.kmh,
  }));
}

const num = (v, d = 0) => v.toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });

// Las cifras que aparecen en la tarjeta, ya formateadas.
export function cardStats(ride, m) {
  return [
    { value: num(m.distanceM / 1000, 2), unit: 'km', label: 'Distancia' },
    { value: formatDuration(ride.activeMs || m.movingMs), unit: '', label: 'Tiempo activo' },
    { value: num(m.kcal), unit: 'kcal', label: 'Kcal activas' },
    { value: num(m.avgKmh, 1), unit: 'km/h', label: 'Velocidad prom.' },
    { value: `+${num(m.climbM)}`, unit: 'm', label: 'Subida' },
    { value: fmtPace(m.paceMinPerKm), unit: 'min/km', label: 'Ritmo' },
  ];
}

export function shareFileName(name) {
  return `${(name || 'ride').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'ride'}.png`;
}

// Mapa oscuro del recorrido (OpenStreetMap), del tamaño de la caja. Devuelve la imagen y cómo proyectar
// cada punto sobre ella; null si no hay mapa o red (la tarjeta queda con fondo liso).
const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export async function mapSnapshot(points, w, h, maplibregl = globalThis.maplibregl) {
  if (!maplibregl || !(points?.length > 1)) return null;
  const host = document.createElement('div');
  const k = 2; // el mapa se pide a la mitad del tamaño con doble densidad: nombres y calles legibles en la tarjeta
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${w / k}px;height:${h / k}px;pointer-events:none`;
  document.body.appendChild(host);
  let map;
  try {
    map = new maplibregl.Map({
      container: host,
      interactive: false,
      attributionControl: false,
      pixelRatio: k,
      fadeDuration: 0,
      canvasContextAttributes: { preserveDrawingBuffer: true },
      style: {
        version: 8,
        sources: { osm: { type: 'raster', tiles: [OSM_TILES], tileSize: 256, maxzoom: 19 } },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#0b0f13' } },
          { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -1, 'raster-brightness-min': 0, 'raster-brightness-max': 0.34, 'raster-contrast': 0.5, 'raster-opacity': 1 } },
        ],
      },
    });
    let wLon = Infinity, sLat = Infinity, eLon = -Infinity, nLat = -Infinity;
    for (const p of points) { wLon = Math.min(wLon, p.lon); eLon = Math.max(eLon, p.lon); sLat = Math.min(sLat, p.lat); nLat = Math.max(nLat, p.lat); }
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('sin mapa')), 12000); map.once('load', () => { clearTimeout(t); res(); }); });
    map.fitBounds([[wLon, sLat], [eLon, nLat]], { padding: Math.round(Math.min(w, h) / k * 0.12), duration: 0, maxZoom: 16 });
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('sin mapa')), 12000); map.once('idle', () => { clearTimeout(t); res(); }); map.triggerRepaint(); });
    const img = document.createElement('canvas');
    img.width = w;
    img.height = h;
    const ictx = img.getContext('2d');
    ictx.drawImage(map.getCanvas(), 0, 0, w, h);
    // tinte propio: negro verdoso de Rodada sobre el gris del mapa
    ictx.globalCompositeOperation = 'multiply';
    ictx.fillStyle = '#7d958c';
    ictx.fillRect(0, 0, w, h);
    ictx.globalCompositeOperation = 'source-over';
    const project = (lon, lat) => { const p = map.project([lon, lat]); return [p.x * k, p.y * k]; };
    return { img, project };
  } catch {
    return null;
  } finally {
    map?.remove();
    host.remove();
  }
}

// Fondo, brillo, marca y fecha: común a todas las tarjetas.
function drawBase(ctx, W, H, at) {
  // fondo y brillo
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#11151b');
  bg.addColorStop(1, '#07090b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(260, 420, 40, 260, 420, 760);
  glow.addColorStop(0, 'rgba(212,255,60,0.12)');
  glow.addColorStop(1, 'rgba(212,255,60,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // marca y fecha
  ctx.fillStyle = '#0b0f13';
  ctx.beginPath();
  ctx.roundRect(72, 72, 64, 64, 15);
  ctx.fill();
  ctx.save();
  ctx.translate(72, 72);
  ctx.scale(64 / 512, 64 / 512);
  const disc = ctx.createRadialGradient(154, 154, 0, 154, 154, 435);
  disc.addColorStop(0, '#2a4419');
  disc.addColorStop(1, '#14220f');
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(256, 256, 214, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(256, 262);
  ctx.scale(0.84, 0.84);
  ctx.translate(-258, -256);
  ctx.strokeStyle = '#a6ff2e';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 24;
  ctx.stroke(new Path2D("M100 326a60 60 0 1 0 120 0a60 60 0 1 0-120 0M296 326a60 60 0 1 0 120 0a60 60 0 1 0-120 0"));
  ctx.lineWidth = 24;
  ctx.stroke(new Path2D("M193 276L228 222M342 268L338 252"));
  ctx.lineWidth = 56;
  ctx.stroke(new Path2D("M228 222L318 186"));
  ctx.lineWidth = 46;
  ctx.stroke(new Path2D("M228 222L300 262"));
  ctx.lineWidth = 36;
  ctx.stroke(new Path2D("M300 262L258 318"));
  ctx.lineWidth = 34;
  ctx.stroke(new Path2D("M318 186L338 252"));
  ctx.fillStyle = '#a6ff2e';
  ctx.fill(new Path2D("M336 146a32 32 0 1 0 64 0a32 32 0 1 0-64 0"));
  ctx.restore();
  ctx.fillStyle = '#f4f6f2';
  ctx.font = '700 40px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.letterSpacing = '6px';
  ctx.fillText('RODADA', 160, 118);
  ctx.letterSpacing = '0px';
  const day = new Date(at).toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
  ctx.fillStyle = '#a7afa9';
  ctx.font = '500 34px Inter, system-ui, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(day, W - 72, 118);
  ctx.textAlign = 'left';
}

const FONTS = () => Promise.all([
  document.fonts.load('700 80px "Barlow Condensed"'),
  document.fonts.load('800 72px "Barlow Condensed"'),
  document.fonts.load('600 28px Inter'),
  document.fonts.load('500 26px Inter'),
]).catch(() => {});

// Dibuja la tarjeta en un canvas y devuelve un PNG. format: 'post' (4:5, publicaciones) o 'story' (9:16, historias).
export async function shareCardBlob(ride, m, { weightKg, format = 'post', withMap = true }) {
  await Promise.all([
    document.fonts.load('700 80px "Barlow Condensed"'),
    document.fonts.load('800 72px "Barlow Condensed"'),
    document.fonts.load('600 28px Inter'),
    document.fonts.load('500 26px Inter'),
  ]);
  const W = 1080;
  const story = format === 'story';
  const H = story ? 1920 : 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  drawBase(ctx, W, H, ride.startedAt);

  // título
  ctx.fillStyle = '#f4f6f2';
  ctx.font = '700 80px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.fillText(ride.name.toUpperCase().slice(0, 28), 72, 240);

  // recorrido
  const box = { x: 72, y: 290, w: W - 144, h: story ? 1000 : 560 };
  const snap = withMap ? await mapSnapshot(ride.points, box.w, box.h) : null;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, 36);
  ctx.clip();
  if (snap) {
    ctx.drawImage(snap.img, box.x, box.y);
  } else {
    // sin mapa: panel con una trama fina de puntos
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let gx = box.x + 18; gx < box.x + box.w; gx += 36) for (let gy = box.y + 18; gy < box.y + box.h; gy += 36) ctx.fillRect(gx, gy, 2, 2);
  }
  // viñeta para que el recorrido sea lo primero que se ve
  const vg = ctx.createRadialGradient(box.x + box.w / 2, box.y + box.h / 2, Math.min(box.w, box.h) * 0.35, box.x + box.w / 2, box.y + box.h / 2, Math.max(box.w, box.h) * 0.75);
  vg.addColorStop(0, 'rgba(7,9,11,0)');
  vg.addColorStop(1, 'rgba(7,9,11,0.55)');
  ctx.fillStyle = vg;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  const project = snap ? (lon, lat) => { const [x, y] = snap.project(lon, lat); return [x + box.x, y + box.y]; } : plainProjector(ride.points, box);
  drawRoute(ctx, ride.points, project, { width: story ? 9 : 8 });
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, 36);
  ctx.stroke();
  if (snap) {
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '500 20px Inter, system-ui, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('© OpenStreetMap', box.x + box.w - 22, box.y + box.h - 20);
    ctx.textAlign = 'left';
  }

  // cifras
  const stats = cardStats(ride, m);
  stats.forEach((st, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 72 + col * 480;
    const y = (story ? 1400 : 930) + row * (story ? 150 : 132);
    ctx.fillStyle = '#a7afa9';
    ctx.font = '600 28px Inter, system-ui, Arial, sans-serif';
    ctx.fillText(st.label.toUpperCase(), x, y);
    ctx.fillStyle = i === 0 ? '#d4ff3c' : '#f4f6f2';
    ctx.font = '700 72px "Barlow Condensed", "Arial Narrow", sans-serif';
    const value = st.unit ? `${st.value} ${st.unit}` : st.value;
    ctx.fillText(value, x, y + 80);
  });

  // pie
  ctx.fillStyle = '#6c756f';
  ctx.font = '500 26px Inter, system-ui, Arial, sans-serif';
  ctx.fillText(`Peso ${weightKg} kg · estimación de calorías y potencia`, 72, H - 40);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('sin imagen'))), 'image/png');
  });
}

// Tarjeta de logros (9:16): medallas ganadas y récords, con el resumen del ride al pie.
// items: [{ img: HTMLImageElement | null, title, desc }]
export async function achievementsCardBlob({ ride, m, items, heading = 'LOGROS' }) {
  await FONTS();
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  drawBase(ctx, W, H, ride?.startedAt ?? Date.now());
  ctx.fillStyle = '#d4ff3c';
  ctx.font = '800 120px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.fillText(heading, 72, 300);
  if (ride) {
    ctx.fillStyle = '#f4f6f2';
    ctx.font = '700 56px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillText(ride.name.toUpperCase().slice(0, 34), 72, 380);
  }
  const list = items.slice(0, 6);
  const big = list.length === 1;
  const rowH = big ? 900 : Math.min(250, 1080 / list.length);
  let y = big ? 470 : 470;
  for (const it of list) {
    if (big) {
      if (it.img) ctx.drawImage(it.img, (W - 560) / 2, y, 560, 560);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f4f6f2';
      ctx.font = '800 96px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText(it.title.toUpperCase(), W / 2, y + 680);
      ctx.fillStyle = '#a7afa9';
      ctx.font = '500 36px Inter, system-ui, Arial, sans-serif';
      wrap(ctx, it.desc, W / 2, y + 760, W - 200, 48);
      ctx.textAlign = 'left';
    } else {
      const s = rowH - 30;
      if (it.img) ctx.drawImage(it.img, 72, y, s, s);
      ctx.fillStyle = '#f4f6f2';
      ctx.font = '700 60px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText(fit(ctx, it.title.toUpperCase(), W - 72 - (72 + s + 36)), 72 + s + 36, y + s / 2 - 4);
      ctx.fillStyle = '#a7afa9';
      ctx.font = '500 30px Inter, system-ui, Arial, sans-serif';
      wrap(ctx, it.desc, 72 + s + 36, y + s / 2 + 40, W - 72 - (72 + s + 36), 38, 2);
    }
    y += rowH;
  }
  if (ride && m) {
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.roundRect(72, H - 330, W - 144, 200, 28);
    ctx.fill();
    const stats = cardStats(ride, m).filter((x) => ['Distancia', 'Tiempo activo', 'Subida'].includes(x.label));
    stats.forEach((st, i) => {
      const x = 112 + i * 310;
      ctx.fillStyle = '#a7afa9';
      ctx.font = '600 26px Inter, system-ui, Arial, sans-serif';
      ctx.fillText(st.label.toUpperCase(), x, H - 262);
      ctx.fillStyle = i === 0 ? '#d4ff3c' : '#f4f6f2';
      ctx.font = '700 64px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillText(st.unit ? `${st.value} ${st.unit}` : st.value, x, H - 190);
    });
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('sin imagen'))), 'image/png');
  });
}

// Recorta el texto con "…" para que quepa en maxW (sin salirse de la tarjeta).
function fit(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = String(text);
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}

// Párrafo de hasta `max` líneas; la última se recorta con … si aún no cabe.
function wrap(ctx, text, x, y, maxW, lh, max = 99) {
  const words = String(text).split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, max);
  if (lines.length > max) shown[max - 1] = fit(ctx, shown[max - 1] + ' ' + lines.slice(max).join(' '), maxW);
  shown.forEach((l, i) => ctx.fillText(l, x, y + i * lh));
}

// Medallero (9:16): todas las medallas ganadas en una grilla, con el total.
// items: [{ img, title }] ordenados del más reciente al más antiguo.
export async function medalBoardBlob({ items, earned, total, name }) {
  await FONTS();
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  drawBase(ctx, W, H, Date.now());
  ctx.fillStyle = '#d4ff3c';
  ctx.font = '800 120px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.fillText('MEDALLERO', 72, 300);
  ctx.fillStyle = '#f4f6f2';
  ctx.font = '700 56px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.fillText(`${earned} DE ${total} PREMIOS${name ? ' · ' + name.toUpperCase() : ''}`.slice(0, 40), 72, 380);
  // barra de progreso
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath(); ctx.roundRect(72, 420, W - 144, 16, 8); ctx.fill();
  ctx.fillStyle = '#d4ff3c';
  ctx.beginPath(); ctx.roundRect(72, 420, Math.max(16, (W - 144) * (earned / Math.max(1, total))), 16, 8); ctx.fill();
  const list = items.slice(0, 15);
  // pocos premios: medallas más grandes y centradas; muchos: grilla de 3 columnas
  const n = list.length;
  const cols = n <= 3 ? Math.max(1, n) : 3;
  const size = n <= 2 ? 380 : n <= 3 ? 300 : n <= 6 ? 230 : 190;
  const cellW = (W - 144) / cols;
  const cellH = size + 90;
  const rows = Math.ceil(n / cols);
  const top = 500 + Math.max(0, (1380 - rows * cellH) / 2) * (n <= 6 ? 1 : 0);
  list.forEach((it, i) => {
    const inRow = Math.min(cols, n - Math.floor(i / cols) * cols);
    const rowW = inRow * cellW;
    const cx = 72 + (W - 144 - rowW) / 2 + (i % cols) * cellW + cellW / 2;
    const y = top + Math.floor(i / cols) * cellH;
    if (it.img) ctx.drawImage(it.img, cx - size / 2, y, size, size);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f4f6f2';
    ctx.font = `700 ${n <= 3 ? 44 : 34}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    ctx.fillText(it.title.toUpperCase().slice(0, 26), cx, y + size + 52);
    ctx.textAlign = 'left';
  });
  if (items.length > list.length) {
    ctx.fillStyle = '#a7afa9';
    ctx.font = '600 32px Inter, system-ui, Arial, sans-serif';
    ctx.fillText(`y ${items.length - list.length} más`, 72, top + rows * cellH + 40);
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('sin imagen'))), 'image/png');
  });
}
