import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Evita que un archivo nuevo quede fuera de la caché sin conexión, o que SHELL apunte a algo que no existe.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const block = sw.match(/const SHELL = \[([\s\S]*?)\];/);
const shell = block ? [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : [];

const listDir = (dir, re) => readdirSync(join(root, dir)).filter((f) => re.test(f)).map((f) => `./${dir}/${f}`);
const required = [
  ...listDir('src', /\.js$/),
  ...listDir('vendor', /\.(m?js|css)$/),
  ...listDir('fonts', /\.woff2$/),
];

test('SHELL existe y lista archivos', () => {
  assert.ok(shell.length > 20, 'no se encontró la lista SHELL en sw.js');
});

test('cada archivo de src/, vendor/ y fonts/ está en SHELL', () => {
  const missing = required.filter((f) => !shell.includes(f));
  assert.deepEqual(missing, [], 'faltan en SHELL de sw.js');
});

test('cada entrada de SHELL existe en el proyecto', () => {
  const gone = shell.filter((f) => f !== './' && !existsSync(join(root, f)));
  assert.deepEqual(gone, [], 'SHELL apunta a archivos que no existen');
});

test('la versión visible en la app coincide con la del service worker', async () => {
  const { readFileSync } = await import('node:fs');
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const v = sw.match(/ciclo-shell-(v\d+)/)[1];
  assert.match(html, new RegExp(`id="app-version">${v}<`));
});

// ---------- Audios de la radio: se guardan aparte y nunca impiden instalar la app ----------
const { RADIO, RADIO_IDS, RADIO_VOICES, radioIds } = await import('../src/radio.js');
const clipDirs = Object.keys(RADIO_VOICES).map((v) => `audio/radio/${v}`);
const voiceOf = (dir) => dir.split('/').pop();
const clipsIn = (dir) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir)).filter((f) => f.endsWith('.m4a')) : []);

test('cada voz tiene los audios de sus frases, y son M4A', { skip: !clipDirs.some((d) => clipsIn(d).length) && 'aún no están los audios' }, () => {
  for (const dir of clipDirs) {
    assert.deepEqual(clipsIn(dir).sort(), radioIds(voiceOf(dir)).map((id) => `${id}.m4a`).sort(), dir);
    for (const f of clipsIn(dir)) assert.equal(readFileSync(join(root, dir, f)).toString('latin1', 4, 8), 'ftyp', `${dir}/${f}`);
  }
});

test('en las dos voces, cada momento tiene al menos una frase', () => {
  for (const v of Object.keys(RADIO_VOICES)) for (const [k, list] of Object.entries(RADIO)) assert.ok(list.some((c) => radioIds(v).includes(c.id)), `${v}: ${k}`);
});

test('los audios no van en SHELL, y el selector ofrece las dos voces', () => {
  assert.ok(!shell.some((f) => f.includes('audio/')));
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  for (const [v, name] of Object.entries(RADIO_VOICES)) assert.ok(html.includes(`<option value="${v}">${name}</option>`));
});

// sw.js corriendo de verdad, con cachés y red de mentira
async function runSw(net) {
  const { runInNewContext } = await import('node:vm');
  const stores = new Map();
  const on = {};
  const urlOf = (r) => new URL(typeof r === 'string' ? r : r.url, 'https://x.io/app/').href;
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      match: async (r) => m.get(urlOf(r))?.clone(),
      put: async (r, res) => { if (res.status === 206) throw new TypeError('206'); m.set(urlOf(r), res); },
      keys: async () => [...m.keys()].map((url) => ({ url })),
      delete: async (r) => m.delete(urlOf(r)),
      addAll: async (list) => { for (const u of list) m.set(urlOf(u), new Response('ok')); },
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (k) => stores.delete(k),
    match: async (r) => { for (const m of stores.values()) { const h = m.get(urlOf(r)); if (h) return h.clone(); } return undefined; },
  };
  class Req extends Request { constructor(u, o) { super(new URL(u, 'https://x.io/app/').href, o); } }
  const self = { addEventListener: (n, f) => { on[n] = f; }, skipWaiting: async () => {}, clients: { claim: async () => {} }, location: { origin: 'https://x.io', href: 'https://x.io/app/sw.js' } };
  runInNewContext(sw, { self, caches, fetch: async (r) => net(urlOf(r)), Request: Req, Response, URL, Promise, Date, console, setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref(); return t; } });
  const life = async (name, ev = {}) => { const w = []; on[name]({ ...ev, waitUntil: (p) => w.push(p) }); await Promise.all(w); };
  const get = (path, headers = {}) => {
    let out;
    on.fetch({ request: new Req(path, { headers }), respondWith: (p) => { out = p; } });
    return out;
  };
  return { stores, life, get };
}
const clipUrls = (v) => RADIO_IDS.map((id) => `https://x.io/app/audio/radio/${v}/${id}.m4a`);
const CLIP = clipUrls('el')[0];
const m4a = () => new Response('ftyp', { headers: { 'content-type': 'audio/mp4' } });
const saved = (w) => [...(w.stores.get('ciclo-radio-v1')?.keys() ?? [])];

test('instalar la app no pide ni espera los audios', async () => {
  let asked = 0;
  const w = await runSw(() => { asked += 1; return new Promise(() => {}); });
  await w.life('install');
  assert.equal(asked, 0);
  assert.equal([...w.stores.keys()].filter((k) => k.startsWith('ciclo-shell-')).length, 1);
});

test('audio que falta o sin red: no se guarda y nunca llega index.html en su lugar', async () => {
  for (const net of [() => new Response('no', { status: 404 }), () => { throw new TypeError('sin red'); }, () => new Response('<html>', { headers: { 'content-type': 'text/html' } })]) {
    const w = await runSw(net);
    await w.life('install');
    await w.life('message', { data: { type: 'radio', urls: clipUrls('el') } });
    assert.deepEqual(saved(w), []);
    const text = await (await w.get(CLIP)).text();
    assert.notEqual(text, 'ok'); // 'ok' es la copia de index.html
  }
});

test('se guarda solo la voz elegida; suena sin red y sobrevive a una versión nueva', async () => {
  let online = true;
  const w = await runSw(() => { if (!online) throw new TypeError('sin red'); return m4a(); });
  w.stores.set('ciclo-shell-v1', new Map());
  w.stores.set('rodada-copia-1', new Map());
  await w.life('install');
  await w.life('message', { data: { type: 'radio', urls: clipUrls('el') } });
  assert.deepEqual(saved(w), clipUrls('el'));
  await w.life('activate');
  assert.ok(!w.stores.has('ciclo-shell-v1') && w.stores.has('rodada-copia-1'));
  online = false;
  assert.equal(await (await w.get(CLIP)).text(), 'ftyp');
  assert.equal(w.get(CLIP, { range: 'bytes=0-1' }), undefined); // por partes: directo a la red
  online = true;
  await w.life('message', { data: { type: 'radio', urls: clipUrls('ella') } });
  assert.deepEqual(saved(w), clipUrls('ella'));
});

test('cambiar de voz dos veces seguidas deja solo la última, y otros mensajes no hacen nada', async () => {
  const w = await runSw(m4a);
  await Promise.all([
    w.life('message', { data: { type: 'radio', urls: clipUrls('ella') } }),
    w.life('message', { data: { type: 'radio', urls: clipUrls('el') } }),
  ]);
  assert.deepEqual(saved(w).sort(), clipUrls('el').sort());
  await w.life('message', { data: null });
  await w.life('message', { data: { type: 'radio', urls: ['https://otro.io/audio/radio/x.m4a', '/app/index.html'] } });
  assert.equal(saved(w).length, RADIO_IDS.length);
});
