import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupDue, backupAgeText, BACKUP_EVERY_MS, REMIND_EVERY_MS } from '../src/backup.js';

const DAY = 24 * 3600000;
const NOW = Date.UTC(2026, 11, 15, 12);

test('sin rides no hay nada que respaldar', () => {
  assert.equal(backupDue({ ridesCount: 0, now: NOW }), false);
});

test('con rides y sin respaldo nunca hecho, avisa', () => {
  assert.equal(backupDue({ ridesCount: 1, now: NOW }), true);
});

test('un respaldo reciente (menos de 7 días) no avisa', () => {
  assert.equal(backupDue({ ridesCount: 5, lastBackupAt: NOW - 6 * DAY, now: NOW }), false);
});

test('pasados 7 días desde el último respaldo, avisa', () => {
  assert.equal(backupDue({ ridesCount: 5, lastBackupAt: NOW - BACKUP_EVERY_MS - 1000, now: NOW }), true);
});

test('no repite el aviso dentro del mismo día', () => {
  const base = { ridesCount: 5, lastBackupAt: 0, now: NOW };
  assert.equal(backupDue({ ...base, lastRemindedAt: NOW - 3600000 }), false);
  assert.equal(backupDue({ ...base, lastRemindedAt: NOW - REMIND_EVERY_MS }), true);
});

test('texto de antigüedad del último respaldo', () => {
  assert.equal(backupAgeText(0, NOW), 'Aún no has descargado un respaldo.');
  assert.equal(backupAgeText(NOW - 1000, NOW), 'Último respaldo: hoy.');
  assert.equal(backupAgeText(NOW - DAY - 1000, NOW), 'Último respaldo: hace 1 día.');
  assert.equal(backupAgeText(NOW - 9 * DAY, NOW), 'Último respaldo: hace 9 días.');
});
