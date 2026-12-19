import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipIndex, MAX_CLIP_BYTES } from '../src/photos.js';

const pts = Array.from({ length: 100 }, (_, i) => ({ lat: -33.4, lon: -70.6 + i * 0.0001, t: 1000 + i * 1000 }));

test('el clip queda en el punto donde empezó a grabarse', () => {
  // se guardó a los 90 s y duró 30 s: empezó a los 60 s
  assert.equal(clipIndex(pts, 1000 + 90000, 30), 60);
});

test('sin duración conocida, queda donde se guardó', () => {
  assert.equal(clipIndex(pts, 1000 + 42000, null), 42);
});

test('sin puntos no hay ubicación', () => {
  assert.equal(clipIndex([], 5000, 10), null);
});

test('el tope de tamaño deja videos de unos minutos', () => {
  assert.ok(MAX_CLIP_BYTES >= 300 * 1024 * 1024);
});
