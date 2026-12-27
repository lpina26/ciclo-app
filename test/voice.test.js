import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickVoice, spanishVoices, voiceLabel } from '../src/voice.js';

// Voces típicas de un iPhone: la de España suele venir primero en la lista.
const iphone = [
  { name: 'Mónica', lang: 'es-ES', localService: true },
  { name: 'Jorge', lang: 'es-ES', localService: true },
  { name: 'Eddy (Español (México))', lang: 'es-MX', localService: true },
  { name: 'Paulina', lang: 'es-MX', localService: true },
  { name: 'Samantha', lang: 'en-US', localService: true },
];

test('elige una voz latinoamericana aunque la de España venga primero', () => {
  assert.equal(pickVoice(iphone).name, 'Paulina');
  assert.equal(spanishVoices(iphone).at(-1).lang, 'es-ES');
  assert.ok(!spanishVoices(iphone).some((v) => v.lang === 'en-US'));
});

test('Chile y Latinoamérica antes que México; la elegida por el rider manda', () => {
  const v = [...iphone, { name: 'Lupe', lang: 'es-US' }, { name: 'Ana', lang: 'es_CL' }];
  assert.equal(pickVoice(v).name, 'Ana');
  assert.equal(pickVoice(v, 'Jorge').name, 'Jorge');
  assert.equal(pickVoice(v, 'No existe').name, 'Ana');
});

test('si solo hay voz de España, la usa; sin voces en español, null', () => {
  assert.equal(pickVoice(iphone.slice(0, 1)).name, 'Mónica');
  assert.equal(pickVoice([{ name: 'Samantha', lang: 'en-US' }]), null);
});

test('etiqueta con nombre y país', () => {
  assert.equal(voiceLabel(iphone[3]), 'Paulina · México');
  assert.equal(voiceLabel(iphone[2]), 'Eddy · México');
  assert.equal(voiceLabel({ name: 'Mónica', lang: 'es-ES' }), 'Mónica · España');
  assert.equal(voiceLabel({ name: 'Microsoft Helena - Spanish (Spain)', lang: 'es-ES' }), 'Helena · España');
});
