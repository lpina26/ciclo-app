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
