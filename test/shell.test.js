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
const clipList = [...(sw.match(/const RADIO_CLIPS = \[([\s\S]*?)\];/)?.[1] || '').matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('sw.js guarda exactamente las frases de la radio, fuera de SHELL', async () => {
  const { RADIO_IDS } = await import('../src/radio.js');
  assert.deepEqual(clipList, RADIO_IDS.map((id) => `./audio/radio/${id}.wav`));
  assert.ok(!shell.some((f) => f.includes('audio/')));
});

const wavs = existsSync(join(root, 'audio/radio')) ? readdirSync(join(root, 'audio/radio')).filter((f) => f.endsWith('.wav')) : [];
test('los audios existen todos y son WAV', { skip: !wavs.length && 'aún no están los audios' }, () => {
  for (const f of clipList) {
    const b = readFileSync(join(root, f));
    assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12), 'RIFFWAVE', f);
  }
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
  const self = { addEventListener: (n, f) => { on[n] = f; }, skipWaiting: async () => {}, clients: { claim: async () => {} }, location: { origin: 'https://x.io' } };
  runInNewContext(sw, { self, caches, fetch: async (r) => net(urlOf(r)), Request: Req, Response, URL, Promise, Date, console, setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref(); return t; } });
  const life = async (name) => { const w = []; on[name]({ waitUntil: (p) => w.push(p) }); await Promise.all(w); };
  const get = (path, headers = {}) => {
    let out;
    on.fetch({ request: new Req(path, { headers }), respondWith: (p) => { out = p; } });
    return out;
  };
  return { stores, life, get };
}
const CLIP = 'https://x.io/app/audio/radio/meta-0.wav';

test('la app se instala aunque falten los audios o no haya red para ellos', async () => {
  for (const net of [() => new Response('no', { status: 404 }), () => { throw new TypeError('sin red'); }]) {
    const w = await runSw(net);
    await w.life('install');
    assert.equal([...w.stores.keys()].filter((k) => k.startsWith('ciclo-shell-')).length, 1);
    assert.equal(w.stores.get('ciclo-radio-v1')?.size ?? 0, 0); // un 404 no se guarda
    const res = await w.get(CLIP);
    assert.equal(res.ok, false); // nunca index.html en lugar del audio
  }
});

test('los audios guardados suenan sin red y sobreviven a una versión nueva', async () => {
  let online = true;
  const w = await runSw(() => { if (!online) throw new TypeError('sin red'); return new Response('RIFF', { headers: { 'content-type': 'audio/wav' } }); });
  w.stores.set('ciclo-shell-v1', new Map());
  w.stores.set('rodada-copia-1', new Map());
  await w.life('install');
  await w.life('activate');
  online = false;
  assert.ok(!w.stores.has('ciclo-shell-v1') && w.stores.has('rodada-copia-1'));
  assert.equal(await (await w.get(CLIP)).text(), 'RIFF');
  assert.equal(w.get(CLIP, { range: 'bytes=0-1' }), undefined); // por partes: directo a la red
});
