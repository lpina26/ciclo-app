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
