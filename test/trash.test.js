import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expiredIds, TRASH_DAYS } from '../src/trash.js';

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 19, 12);

test('un ride descartado hoy no vence', () => {
  assert.deepEqual(expiredIds([{ id: 'a', trashedAt: NOW - DAY }], NOW), []);
});

test('pasados 30 días el ride descartado vence', () => {
  const list = [
    { id: 'viejo', trashedAt: NOW - (TRASH_DAYS + 1) * DAY },
    { id: 'nuevo', trashedAt: NOW - 2 * DAY },
  ];
  assert.deepEqual(expiredIds(list, NOW), ['viejo']);
});

test('justo en el día 30 todavía se conserva', () => {
  assert.deepEqual(expiredIds([{ id: 'a', trashedAt: NOW - TRASH_DAYS * DAY }], NOW), []);
});
