import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RadioPlayer } from '../src/radioplayer.js';

const flush = async () => { for (let i = 0; i < 40; i += 1) await null; };

// Teléfono de mentira: reloj, audio, red y toques a mano. `gesture`: el audio parte solo dentro de un toque.
function phone({ gesture = false, ids = () => ['a'], ...over } = {}) {
  const w = { now: 0, talking: false, touching: false, played: [], stopped: 0, decodes: 0, fetches: [], ctxs: [], listeners: new Map(), broken: false };
  class Ctx {
    constructor() { this.state = 'suspended'; this.currentTime = 0; this.destination = {}; w.ctxs.push(this); }
    resume() {
      if (w.broken || (gesture && !w.touching)) return Promise.reject(new Error('NotAllowedError'));
      this.state = 'running';
      return Promise.resolve();
    }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createBuffer() { return { blank: true }; }
    decodeAudioData(data) { w.decodes += 1; return data === 'roto' ? Promise.reject(new Error('EncodingError')) : Promise.resolve({ data, duration: 0.01 }); }
    createGain() { return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }; }
    createBufferSource() {
      const s = { connect() {}, start() { if (!s.buffer.blank) { w.played.push(s); } }, stop() { w.stopped += 1; } };
      return s;
    }
  }
  w.player = new RadioPlayer({
    ids,
    makeContext: () => new Ctx(),
    fetchFn: async (u) => { w.fetches.push(u); return { ok: true, status: 200, arrayBuffer: async () => u }; },
    speaking: () => w.talking,
    target: { addEventListener: (e, f) => w.listeners.set(e, f), removeEventListener: (e) => w.listeners.delete(e) },
    clock: () => w.now,
    sleep: async (ms) => { w.now += ms; w.tick?.(); await flush(); },
    ...over,
  });
  w.touch = async (ev = 'touchend') => { w.touching = true; w.listeners.get(ev)?.(); w.touching = false; await flush(); };
  return w;
}

test('suena tras el toque, y cada clip se descarga y decodifica una sola vez', async () => {
  const w = phone({ ids: () => ['a', 'b'] });
  w.player.unlock();
  await flush();
  assert.equal(w.player.ready(), true);
  assert.equal(await w.player.play('a'), true);
  assert.equal(w.player.busy, true);
  w.played[0].onended();
  assert.equal(w.player.busy, false);
  assert.equal(await w.player.play('a'), true);
  assert.deepEqual(w.fetches, ['./audio/radio/el/a.m4a', './audio/radio/el/b.m4a']);
  assert.equal(w.decodes, 2);
  assert.equal(w.listeners.size, 0); // ya no escucha toques
});

test('clip que falta, sin red o dañado: silencio, sin error, y se reintenta al rato', async () => {
  for (const fetchFn of [
    async () => ({ ok: false, status: 404 }),
    async () => { throw new TypeError('sin red'); },
    async () => ({ ok: true, status: 200, arrayBuffer: async () => 'roto' }),
  ]) {
    let n = 0;
    const w = phone({ fetchFn: (u) => { n += 1; return fetchFn(u); } });
    w.player.unlock();
    await flush();
    assert.equal(w.player.has('a'), false);
    assert.equal(await w.player.play('a'), false);
    assert.equal(w.player.busy, false);
    assert.equal(n, 1); // no insiste cada segundo
    w.now += 61000;
    w.player.has('a');
    await flush();
    assert.equal(n, 2);
    assert.equal(w.played.length, 0);
  }
});

test('teléfono sin Web Audio: nada falla', async () => {
  const w = phone({ makeContext: () => { throw new TypeError('no existe'); } });
  w.player.unlock();
  await flush();
  assert.equal(w.player.ready(), false);
  assert.equal(w.player.has('a'), false);
  assert.equal(await w.player.play('a'), false);
  w.player.hush();
  w.player.stop();
  w.player.rest();
});

test('espera el aviso hablado; si dura más de 8 s, la frase se descarta', async () => {
  const w = phone();
  w.player.unlock();
  await flush();
  w.talking = true;
  w.tick = () => { if (w.now >= 5000) w.talking = false; };
  assert.equal(await w.player.play('a'), true);
  assert.ok(w.now >= 5000 && w.now < 5500);
  w.played[0].onended();
  w.talking = true;
  w.tick = null;
  const t = w.now;
  assert.equal(await w.player.play('a'), false);
  assert.ok(w.now - t <= 8400);
  assert.equal(w.played.length, 1);
});

test('si empieza un aviso, la frase se corta; pausar cancela también la que espera', async () => {
  const w = phone();
  w.player.unlock();
  await flush();
  await w.player.play('a');
  w.player.hush();
  assert.equal(w.stopped, 1);
  assert.equal(w.player.busy, false);
  w.talking = true;
  w.tick = () => { w.player.stop(); w.talking = false; };
  assert.equal(await w.player.play('a'), false);
  assert.equal(w.played.length, 1);
});

test('una frase a la vez, y se revisa el momento justo antes de sonar', async () => {
  const w = phone();
  w.player.unlock();
  await flush();
  await w.player.play('a');
  assert.equal(await w.player.play('a'), false);
  w.player.stop();
  assert.equal(await w.player.play('a', { ok: () => false }), false);
  assert.equal(await w.player.play('a', { ok: () => { throw new Error('x'); } }), false);
  assert.equal(w.player.busy, false);
});

test('ride recuperado sin toque: calla, y el primer toque la habilita', async () => {
  const w = phone({ gesture: true });
  w.player.unlock();
  await flush();
  assert.equal(w.player.ready(), false);
  assert.ok(!w.listeners.has('pointerdown')); // apoyar el dedo no habilita el audio en iPhone
  await w.touch();
  assert.equal(w.player.ready(), true);
  assert.equal(await w.player.play('a'), true);
  assert.equal(w.listeners.size, 0);
});

test('tras una llamada retoma el audio; si iOS no deja, espera otro toque', async () => {
  const w = phone();
  w.player.unlock();
  await flush();
  w.ctxs[0].state = 'interrupted';
  w.now = 10000;
  assert.equal(w.player.ready(), false);
  await flush();
  assert.equal(w.player.ready(), true);
  w.broken = true;
  w.ctxs[0].state = 'interrupted';
  w.now = 20000;
  assert.equal(w.player.ready(), false);
  await flush();
  assert.equal(w.player.ready(), false);
  assert.ok(w.listeners.size > 0);
  w.broken = false;
  await w.touch('click');
  assert.equal(w.player.ready(), true);
  assert.equal(w.ctxs.length, 1);
});

test('si iOS no avisa el final, la radio se libera sola y renueva un audio pegado', async () => {
  const w = phone();
  w.player.unlock();
  await flush();
  await w.player.play('a');
  await new Promise((ok) => { setTimeout(ok, 2100); });
  assert.equal(w.player.busy, false);
  assert.equal(w.ctxs[0].state, 'closed'); // su reloj no avanzó
  w.now += 5000;
  w.player.ready();
  await flush();
  assert.equal(await w.player.play('a'), true); // el clip decodificado sirve en el audio nuevo
  assert.equal(w.decodes, 1);
  w.player.rest();
  assert.equal(w.ctxs[1].state, 'suspended');
});

test('al cambiar de voz nunca suena la otra, ni la que venía cargándose', async () => {
  let free;
  const slow = new Promise((ok) => { free = ok; });
  const w = phone({ ids: () => ['a', 'b'], fetchFn: async (u) => { if (u.includes('/el/b')) await slow; return { ok: !u.includes('/ella/a'), arrayBuffer: async () => u }; } });
  w.player.unlock();
  await flush();
  assert.equal(w.player.has('a'), true);
  w.player.setVoice('ella');
  w.player.unlock();
  free();
  await flush();
  assert.equal(w.player.has('a'), false); // falta en esta voz: no se usa la otra
  assert.equal(await w.player.play('a'), false);
  assert.equal(await w.player.play('b'), true);
  assert.equal(w.played[0].buffer.data, './audio/radio/ella/b.m4a');
});

test('saludo al partir: suena enseguida o avisa rápido que no', async () => {
  const w = phone();
  assert.equal(w.player.has('a'), false); // se deja listo antes del toque, sin sonar
  await flush();
  assert.equal(w.ctxs[0].state, 'suspended');
  w.player.unlock();
  assert.equal(await w.player.play('a', { waitMs: 1200 }), true);
  assert.ok(w.now <= 200);
  const mute = phone({ fetchFn: () => new Promise(() => {}) });
  mute.player.unlock();
  assert.equal(await mute.player.play('a', { waitMs: 1200 }), false);
  assert.ok(mute.now <= 1400);
});
