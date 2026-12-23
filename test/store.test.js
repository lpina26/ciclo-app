import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// localStorage en memoria para Node
const mem = new Map();
const memStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
globalThis.localStorage = memStorage;
const store = await import('../src/store.js');

beforeEach(() => {
  mem.clear();
  globalThis.localStorage = memStorage;
});

const ride = (id, startedAt) => ({ id, name: id, startedAt, metrics: {}, points: [] });

test('listRides devuelve los rides del más nuevo al más viejo', () => {
  store.saveRide(ride('a', 1000));
  store.saveRide(ride('b', 3000));
  store.saveRide(ride('c', 2000));
  assert.deepEqual(store.listRides().map((r) => r.id), ['b', 'c', 'a']);
});

test('saveRide reemplaza un ride con el mismo id', () => {
  store.saveRide(ride('a', 1000));
  store.saveRide({ ...ride('a', 1000), name: 'nuevo' });
  const list = store.listRides();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'nuevo');
});

test('se conservan como máximo 60 rides', () => {
  for (let i = 0; i < 65; i++) store.saveRide(ride('r' + i, i));
  assert.equal(store.listRides().length, 60);
});

test('deleteRide quita sólo el ride pedido', () => {
  store.saveRide(ride('a', 1));
  store.saveRide(ride('b', 2));
  store.deleteRide('a');
  assert.deepEqual(store.listRides().map((r) => r.id), ['b']);
  assert.equal(store.getRide('a'), null);
});

test('si localStorage está lleno, saveRide devuelve false sin lanzar error', () => {
  globalThis.localStorage = { getItem: () => null, setItem() { throw new Error('QuotaExceeded'); } };
  assert.equal(store.saveRide(ride('a', 1)), false);
});

test('datos corruptos en localStorage no rompen la lista', () => {
  mem.set('ciclo:rides', '{no es json');
  assert.deepEqual(store.listRides(), []);
});

test('borrador: se guarda, se carga y se limpia', () => {
  assert.equal(store.loadDraft(), null);
  store.saveDraft({ startedAt: 5, activeMs: 1200, points: [{ lat: 1, lon: 2, t: 3 }] });
  const d = store.loadDraft();
  assert.equal(d.startedAt, 5);
  assert.equal(d.points.length, 1);
  assert.ok(d.savedAt > 0);
  store.clearDraft();
  assert.equal(store.loadDraft(), null);
});

test('un borrador sin lista de puntos se ignora', () => {
  mem.set('ciclo:draft', JSON.stringify({ startedAt: 5 }));
  assert.equal(store.loadDraft(), null);
});

// Backend en memoria con la misma forma que el de IndexedDB
function memBackend(seed = []) {
  const m = new Map(seed.map((r) => [r.id, r]));
  return {
    m,
    getAll: async () => [...m.values()],
    put: async (r) => { m.set(r.id, r); },
    putMany: async (list) => { for (const r of list) m.set(r.id, r); },
    remove: async (id) => { m.delete(id); },
  };
}

test('IndexedDB: migra los rides antiguos de localStorage y libera el espacio', async () => {
  store.saveRide(ride('viejo', 1000));
  const b = memBackend([ride('ya', 2000)]);
  assert.equal(await store.initStore({ using: b }), 'idb');
  assert.deepEqual(store.listRides().map((r) => r.id), ['ya', 'viejo']);
  assert.ok(b.m.has('viejo'));
  assert.equal(mem.get('ciclo:rides'), undefined);
  store.resetStore();
});

test('IndexedDB: guarda y borra sin límite de 60 rides', async () => {
  const b = memBackend();
  await store.initStore({ using: b });
  for (let i = 0; i < 80; i++) store.saveRide(ride(`r${i}`, i));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(store.listRides().length, 80);
  assert.equal(b.m.size, 80);
  store.deleteRide('r5');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(store.getRide('r5'), null);
  assert.equal(b.m.has('r5'), false);
  store.resetStore();
});

test('sin IndexedDB disponible se sigue usando localStorage', async () => {
  const roto = { getAll: async () => { throw new Error('bloqueado'); } };
  assert.equal(await store.initStore({ using: roto }), 'local');
  store.saveRide(ride('a', 1));
  assert.equal(store.listRides().length, 1);
});

test('respaldo: exporta y restaura sin duplicar', () => {
  store.saveRide({ ...ride('a', 1), points: [{ lat: 0, lon: 0, t: 1 }] });
  const data = store.backupData({ weightKg: 70 });
  assert.equal(data.app, 'rodada');
  assert.equal(data.rides.length, 1);
  mem.clear();
  const extra = { ...ride('b', 2) };
  const res = store.restoreBackup({ ...JSON.parse(JSON.stringify(data)), rides: [...data.rides, extra, { id: 3 }] });
  assert.deepEqual(res, { added: 2, skipped: 0, invalid: 1 });
  assert.deepEqual(store.restoreBackup(data), { added: 0, skipped: 1, invalid: 0 });
  assert.throws(() => store.restoreBackup({ rides: [] }), /respaldo de Rodada/);
});

test('al abrir, si la base falla una vez, reintenta y muestra los rides (no una lista vacía)', async () => {
  const b = memBackend([ride('guardado', 1000)]);
  const getAll = b.getAll;
  let n = 0;
  b.getAll = async () => { n += 1; if (n === 1) throw new Error('Connection to Indexed Database server lost'); return getAll(); };
  assert.equal(await store.initStore({ using: b }), 'idb');
  assert.deepEqual(store.listRides().map((r) => r.id), ['guardado']);
  assert.equal(store.storeUnavailable(), false);
  store.resetStore();
});

test('ride terminado: la copia de seguridad se borra solo cuando la base confirma', async () => {
  const b = memBackend();
  await store.initStore({ using: b });
  const r = { ...ride('hoy', 5000), points: [{ lat: 0, lon: 0, t: 1 }] };
  assert.equal(store.stashRide(r), true);
  store.saveRide(r);
  assert.equal(await store.rideSaved('hoy'), true);
  assert.equal(mem.get('ciclo:unsaved'), undefined);
  store.resetStore();
});

test('si la base falla al guardar, el ride no se pierde: se recupera al volver a abrir', async () => {
  const mala = memBackend();
  mala.put = async () => { throw new Error('Connection to Indexed Database server lost'); };
  await store.initStore({ using: mala });
  const r = { ...ride('hoy', 5000), points: [{ lat: 0, lon: 0, t: 1 }] };
  store.stashRide(r);
  store.saveRide(r);
  assert.equal(await store.rideSaved('hoy'), false);
  store.resetStore();
  // se cierra y se vuelve a abrir Rodada, ya con la base sana
  const buena = memBackend();
  await store.initStore({ using: buena });
  assert.deepEqual(store.listRides().map((x) => x.id), ['hoy']);
  assert.ok(buena.m.has('hoy'));
  assert.equal(mem.get('ciclo:unsaved'), undefined);
  store.resetStore();
});

test('al abrir, si la base no deja escribir lo pendiente, el historial igual aparece completo', async () => {
  // queda un ride terminado sin confirmar y la base se llenó: no se puede escribir
  const r = { ...ride('pendiente', 5000), points: [{ lat: 0, lon: 0, t: 1 }] };
  store.stashRide(r);
  const llena = memBackend([ride('antiguo', 1000)]);
  llena.putMany = async () => { throw new DOMException('QuotaExceededError', 'QuotaExceededError'); };
  assert.equal(await store.initStore({ using: llena }), 'idb');
  assert.equal(store.storeUnavailable(), false);
  assert.deepEqual(store.listRides().map((x) => x.id), ['pendiente', 'antiguo']);
  // la copia aparte se conserva para reintentar al volver a abrir
  assert.ok(mem.get('ciclo:unsaved').includes('pendiente'));
  store.resetStore();
  const sana = memBackend([ride('antiguo', 1000)]);
  await store.initStore({ using: sana });
  assert.ok(sana.m.has('pendiente'));
  assert.equal(mem.get('ciclo:unsaved'), undefined);
  store.resetStore();
});

function memMirror() {
  const m = new Map();
  return { m, put: async (r) => { m.set(r.id, JSON.parse(JSON.stringify(r))); }, remove: async (id) => { m.delete(id); }, ids: async () => [...m.keys()], get: async (id) => m.get(id) ?? null };
}

test('copia espejo: si la base se vacía, los rides vuelven desde la copia', async () => {
  const mir = memMirror();
  store.useMirror(mir);
  await store.initStore({ using: memBackend() });
  store.saveRide({ ...ride('lunes', 1000), points: [{ lat: 0, lon: 0, t: 1 }] });
  store.saveRide({ ...ride('domingo', 2000), points: [{ lat: 0, lon: 0, t: 2 }] });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(mir.m.size, 2);
  store.resetStore();
  // la base del teléfono aparece vacía
  const vacia = memBackend();
  await store.initStore({ using: vacia });
  assert.equal(store.listRides().length, 0);
  assert.equal(await store.syncMirror(), 2);
  assert.deepEqual(store.listRides().map((r) => r.id), ['domingo', 'lunes']);
  assert.ok(vacia.m.has('domingo'));
  store.resetStore();
  store.useMirror(null);
});

test('copia espejo: un ride borrado no revive, y los rides sin copia se copian', async () => {
  const mir = memMirror();
  store.useMirror(mir);
  const b = memBackend([{ ...ride('viejo', 500), points: [] }]);
  await store.initStore({ using: b });
  assert.equal(await store.syncMirror(), 0);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(mir.m.has('viejo'));
  store.deleteRide('viejo');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(mir.m.has('viejo'), false);
  assert.equal(await store.syncMirror(), 0);
  assert.equal(store.getRide('viejo'), null);
  store.resetStore();
  store.useMirror(null);
});

test('ride en curso: si localStorage se llena, queda en la copia espejo y se recupera', async () => {
  const mir = memMirror();
  let draft = null;
  mir.putDraft = async (d) => { draft = JSON.parse(JSON.stringify(d)); };
  mir.getDraft = async () => draft;
  mir.removeDraft = async () => { draft = null; };
  store.useMirror(mir);
  globalThis.localStorage = { getItem: () => null, setItem() { throw new Error('QuotaExceeded'); }, removeItem() {} };
  const ok = store.saveDraft({ startedAt: 1, points: [{ lat: 0, lon: 0, t: 1 }, { lat: 0, lon: 0.001, t: 2 }] });
  assert.equal(ok, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(store.loadDraft(), null);
  const d = await store.loadDraftMirror();
  assert.equal(d.points.length, 2);
  store.clearDraft();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(await store.loadDraftMirror(), null);
  store.useMirror(null);
});
