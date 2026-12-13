// Tarjeta para compartir: el recorrido coloreado por velocidad con las cifras principales.
// Las funciones de cálculo son puras y se prueban en Node; shareCardBlob necesita el navegador.
import { speedSegments } from './analysis.js';
import { formatDuration, fmtPace } from './metrics.js';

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
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${w}px;height:${h}px;pointer-events:none`;
  document.body.appendChild(host);
  let map;
  try {
    map = new maplibregl.Map({
      container: host,
      interactive: false,
      attributionControl: false,
      pixelRatio: 1,
      fadeDuration: 0,
      canvasContextAttributes: { preserveDrawingBuffer: true },
      style: {
        version: 8,
        sources: { osm: { type: 'raster', tiles: [OSM_TILES], tileSize: 256, maxzoom: 19 } },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#0b0f13' } },
          { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -1, 'raster-brightness-max': 0.55, 'raster-contrast': 0.3, 'raster-opacity': 0.9 } },
        ],
      },
    });
    let wLon = Infinity, sLat = Infinity, eLon = -Infinity, nLat = -Infinity;
    for (const p of points) { wLon = Math.min(wLon, p.lon); eLon = Math.max(eLon, p.lon); sLat = Math.min(sLat, p.lat); nLat = Math.max(nLat, p.lat); }
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('sin mapa')), 12000); map.once('load', () => { clearTimeout(t); res(); }); });
    map.fitBounds([[wLon, sLat], [eLon, nLat]], { padding: Math.round(Math.min(w, h) * 0.12), duration: 0, maxZoom: 16 });
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('sin mapa')), 12000); map.once('idle', () => { clearTimeout(t); res(); }); map.triggerRepaint(); });
    const img = document.createElement('canvas');
    img.width = w;
    img.height = h;
    img.getContext('2d').drawImage(map.getCanvas(), 0, 0, w, h);
    const proj = (lon, lat) => { const p = map.project([lon, lat]); return [p.x, p.y]; };
    const project = (pts) => speedSegments(pts).map((g) => { const [x1, y1] = proj(g.a[0], g.a[1]); const [x2, y2] = proj(g.b[0], g.b[1]); return { x1, y1, x2, y2, kmh: g.kmh }; });
    return { img, segs: project(points) };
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
  let segs;
  if (snap) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.w, box.h, 36);
    ctx.clip();
    ctx.drawImage(snap.img, box.x, box.y);
    const fade = ctx.createLinearGradient(0, box.y + box.h - 140, 0, box.y + box.h);
    fade.addColorStop(0, 'rgba(7,9,11,0)');
    fade.addColorStop(1, 'rgba(7,9,11,0.55)');
    ctx.fillStyle = fade;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.w, box.h, 36);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '500 20px Inter, system-ui, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('© OpenStreetMap', box.x + box.w - 20, box.y + box.h - 18);
    ctx.textAlign = 'left';
    segs = snap.segs.map((g) => ({ x1: g.x1 + box.x, y1: g.y1 + box.y, x2: g.x2 + box.x, y2: g.y2 + box.y, kmh: g.kmh }));
    // contorno oscuro para que la línea resalte sobre el mapa
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(4,10,14,0.85)';
    ctx.lineWidth = 22;
    ctx.beginPath();
    for (const g of segs) { ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); }
    ctx.stroke();
  } else {
    segs = projectSegments(ride.points, box);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 14;
  for (const s of segs) {
    ctx.strokeStyle = speedColor(s.kmh);
    ctx.beginPath();
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
    ctx.stroke();
  }
  if (segs.length) {
    const dot = (x, y, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#f4f6f2';
      ctx.stroke();
    };
    dot(segs[0].x1, segs[0].y1, '#3be0a8');
    dot(segs[segs.length - 1].x2, segs[segs.length - 1].y2, '#ff5a3c');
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
      ctx.fillText(it.title.toUpperCase().slice(0, 30), 72 + s + 36, y + s / 2 - 4);
      ctx.fillStyle = '#a7afa9';
      ctx.font = '500 30px Inter, system-ui, Arial, sans-serif';
      ctx.fillText(it.desc.slice(0, 52), 72 + s + 36, y + s / 2 + 42);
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

function wrap(ctx, text, x, y, maxW, lh) {
  const words = String(text).split(' ');
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { ctx.fillText(line, x, y); line = w; y += lh; } else line = t;
  }
  if (line) ctx.fillText(line, x, y);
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
  const cols = 3;
  const cellW = (W - 144) / cols;
  const cellH = 280;
  list.forEach((it, i) => {
    const cx = 72 + (i % cols) * cellW + cellW / 2;
    const y = 500 + Math.floor(i / cols) * cellH;
    if (it.img) ctx.drawImage(it.img, cx - 95, y, 190, 190);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f4f6f2';
    ctx.font = '700 34px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillText(it.title.toUpperCase().slice(0, 22), cx, y + 232);
    ctx.textAlign = 'left';
  });
  if (items.length > list.length) {
    ctx.fillStyle = '#a7afa9';
    ctx.font = '600 32px Inter, system-ui, Arial, sans-serif';
    ctx.fillText(`y ${items.length - list.length} más`, 72, 500 + 5 * cellH + 10);
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('sin imagen'))), 'image/png');
  });
}
