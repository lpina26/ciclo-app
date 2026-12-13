import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forecastUrl, roundCoord, describeCode, cardinal, bearing, relativeWind, parseForecast, rideAdvice } from '../src/weather.js';

test('la URL lleva la ubicación redondeada a ~1 km y nada más del rider', () => {
  const u = new URL(forecastUrl(-33.456789, -70.648123));
  assert.equal(u.hostname, 'api.open-meteo.com');
  assert.equal(u.searchParams.get('latitude'), '-33.46');
  assert.equal(u.searchParams.get('longitude'), '-70.65');
  assert.equal(roundCoord(-70.644), -70.64);
});

test('códigos de clima y direcciones', () => {
  assert.deepEqual(describeCode(0), { text: 'Despejado', icon: 'sun' });
  assert.equal(describeCode(1, 0).icon, 'moon');
  assert.equal(describeCode(63).text, 'Lluvia');
  assert.equal(cardinal(0), 'norte');
  assert.equal(cardinal(200), 'sur');
  assert.equal(cardinal(350, true), 'N');
  assert.ok(Math.abs(bearing({ lat: 0, lon: 0 }, { lat: 1, lon: 0 }) - 0) < 0.01);
  assert.ok(Math.abs(bearing({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 90) < 0.01);
});

test('viento relativo: de frente, a favor y lateral', () => {
  // viento del sur (180) y rider yendo al sur (180) → de frente
  assert.equal(relativeWind(180, 20, 180).kind, 'contra');
  assert.ok(Math.abs(relativeWind(180, 20, 180).head - 20) < 1e-9);
  // rider yendo al norte con viento del sur → a favor
  assert.equal(relativeWind(180, 20, 0).kind, 'favor');
  assert.equal(relativeWind(90, 20, 0).kind, 'lateral');
});

const sample = {
  current: { temperature_2m: 9, apparent_temperature: 7, relative_humidity_2m: 80, precipitation: 0, weather_code: 3, wind_speed_10m: 22, wind_direction_10m: 200, wind_gusts_10m: 48, is_day: 1 },
  hourly: {
    time: ['2026-12-13T10:00', '2026-12-13T11:00', '2026-12-13T12:00'],
    temperature_2m: [9, 10, 11], precipitation_probability: [10, 40, 70], weather_code: [3, 61, 63],
    wind_speed_10m: [22, 24, 25], wind_direction_10m: [200, 210, 220],
  },
  daily: { uv_index_max: [9.1], sunset: ['2026-12-13T20:50'] },
};

test('pronóstico y consejos para rodar', () => {
  const now = new Date('2026-12-13T19:30').getTime();
  const w = parseForecast(sample, now);
  assert.equal(w.text, 'Nublado');
  assert.equal(w.hours.length, 3);
  assert.equal(w.hours[2].text, 'Lluvia');
  const kinds = rideAdvice(w, now).map((a) => a.k);
  assert.deepEqual(kinds, ['fresco', 'lluvia', 'viento', 'rafagas', 'uv', 'luz']);
  assert.match(rideAdvice(w, now)[2].text, /sal hacia el sur/);
  const calm = parseForecast({ ...sample, current: { ...sample.current, apparent_temperature: 20, wind_speed_10m: 5, wind_gusts_10m: 10 }, hourly: { ...sample.hourly, precipitation_probability: [0, 0, 0] }, daily: { uv_index_max: [3], sunset: [null] } }, now);
  assert.deepEqual(rideAdvice(calm, now).map((a) => a.k), ['ideal']);
  const night = parseForecast({ ...sample, current: { ...sample.current, is_day: 0 } }, now);
  assert.ok(rideAdvice(night, now).some((a) => a.k === 'luz' && /oscuro/.test(a.text)));
  assert.equal(night.icon, 'cloud');
});
