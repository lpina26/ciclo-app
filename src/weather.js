// Rodada © 2026 L. Pina. Todos los derechos reservados. Prohibida su copia o uso sin autorización (ver LICENSE).
// Clima y viento para el ciclista. Datos de Open-Meteo (gratis, sin cuenta). Lo demás son funciones puras.
// Privacidad: la ubicación se redondea a 2 decimales (~1 km) antes de pedir el pronóstico.

export const roundCoord = (v) => Math.round(v * 100) / 100;

export function forecastUrl(lat, lon) {
  const q = new URLSearchParams({
    latitude: String(roundCoord(lat)),
    longitude: String(roundCoord(lon)),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day',
    hourly: 'temperature_2m,precipitation_probability,weather_code,wind_speed_10m,wind_direction_10m,is_day',
    daily: 'uv_index_max,sunset',
    forecast_hours: '8',
    forecast_days: '1',
    timezone: 'auto',
    wind_speed_unit: 'kmh',
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

// Códigos WMO de Open-Meteo → texto y tipo de ícono.
const WMO = [
  [[0], 'Despejado', 'sun'],
  [[1], 'Mayormente despejado', 'sun'],
  [[2], 'Parcialmente nublado', 'partly'],
  [[3], 'Nublado', 'cloud'],
  [[45, 48], 'Niebla', 'fog'],
  [[51, 53, 55, 56, 57], 'Llovizna', 'rain'],
  [[61, 63, 66, 80, 81], 'Lluvia', 'rain'],
  [[65, 67, 82], 'Lluvia intensa', 'rain'],
  [[71, 73, 75, 77, 85, 86], 'Nieve', 'snow'],
  [[95, 96, 99], 'Tormenta', 'storm'],
];
export function describeCode(code, isDay = 1) {
  const hit = WMO.find(([codes]) => codes.includes(code));
  const [, text, icon] = hit || [null, 'Sin datos', 'cloud'];
  return { text, icon: !isDay && (icon === 'sun' || icon === 'partly') ? 'moon' : icon };
}

const DIRS = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
const DIRS_SHORT = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
/** Dirección cardinal de un rumbo en grados (0 = norte). */
export const cardinal = (deg, short = false) => (short ? DIRS_SHORT : DIRS)[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/** Rumbo de a hacia b, en grados (0 = norte, 90 = este). */
export function bearing(a, b) {
  const rad = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}

/**
 * Viento relativo al rider. windFrom = de dónde viene el viento (como lo da Open-Meteo); heading = hacia dónde va el rider.
 * Devuelve {kind: 'contra'|'favor'|'lateral', head: componente en contra en km/h (negativo = a favor), angle}.
 */
export function relativeWind(windFrom, speed, heading) {
  const diff = ((windFrom - heading + 540) % 360) - 180; // 0 = viene de frente
  const head = speed * Math.cos((diff * Math.PI) / 180);
  const kind = head > speed * 0.5 ? 'contra' : head < -speed * 0.5 ? 'favor' : 'lateral';
  return { kind, head, angle: diff };
}

/** Convierte la respuesta de Open-Meteo en lo que muestra la app. */
export function parseForecast(j, now = Date.now()) {
  const c = j.current;
  const d = describeCode(c.weather_code, c.is_day);
  const hours = (j.hourly?.time || []).map((t, i) => ({
    t: new Date(t).getTime(),
    temp: j.hourly.temperature_2m[i],
    rain: j.hourly.precipitation_probability?.[i] ?? null,
    wind: j.hourly.wind_speed_10m[i],
    windDir: j.hourly.wind_direction_10m[i],
    ...describeCode(j.hourly.weather_code[i], j.hourly.is_day?.[i] ?? 1),
  }));
  return {
    at: now,
    temp: c.temperature_2m,
    feels: c.apparent_temperature,
    humidity: c.relative_humidity_2m,
    precip: c.precipitation,
    code: c.weather_code,
    isDay: c.is_day ?? 1,
    text: d.text,
    icon: d.icon,
    wind: c.wind_speed_10m,
    windDir: c.wind_direction_10m,
    gusts: c.wind_gusts_10m,
    uv: j.daily?.uv_index_max?.[0] ?? null,
    sunset: j.daily?.sunset?.[0] ? new Date(j.daily.sunset[0]).getTime() : null,
    hours,
  };
}

/** Consejos para salir a rodar con este clima: ropa, viento, lluvia, sol y luz. */
export function rideAdvice(w, now = Date.now()) {
  const out = [];
  const t = w.feels ?? w.temp;
  if (t < 5) out.push({ k: 'frio', text: 'Mucho frío: guantes largos, cubrebotas, cortavientos y algo para el cuello.' });
  else if (t < 12) out.push({ k: 'fresco', text: 'Fresco: chaqueta liviana o cortavientos y guantes. Te la puedes sacar al calentar.' });
  else if (t > 30) out.push({ k: 'calor', text: 'Mucho calor: lleva dos caramayolas, sales minerales y evita el mediodía.' });
  else if (t > 25) out.push({ k: 'calido', text: 'Cálido: hidrátate cada 15 minutos y usa protector solar.' });
  const rainSoon = Math.max(0, ...w.hours.slice(0, 4).map((h) => h.rain ?? 0));
  if (w.precip > 0 || rainSoon >= 60) out.push({ k: 'lluvia', text: `Lluvia probable (${Math.round(rainSoon)} %): capa impermeable, luces encendidas y frena antes, que el piso resbala.` });
  else if (rainSoon >= 30) out.push({ k: 'lluvia', text: `Puede llover (${Math.round(rainSoon)} %): lleva una capa liviana.` });
  if (w.wind >= 15) {
    out.push({ k: 'viento', text: `Viento de ${Math.round(w.wind)} km/h del ${cardinal(w.windDir)}: sal hacia el ${cardinal(w.windDir)} con las piernas frescas y vuelve con el viento a favor.` });
  }
  if (w.gusts >= 45) out.push({ k: 'rafagas', text: `Ráfagas de hasta ${Math.round(w.gusts)} km/h: cuidado en bajadas y zonas abiertas.` });
  if (w.uv != null && w.uv >= 8) out.push({ k: 'uv', text: `Radiación UV muy alta (${Math.round(w.uv)}): protector solar y lentes.` });
  if (w.isDay === 0) {
    out.push({ k: 'luz', text: 'Está oscuro: luces delantera y trasera encendidas y algo reflectante.' });
  } else if (w.sunset && w.sunset > now && w.sunset - now < 2 * 3600000) {
    const h = new Date(w.sunset).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    out.push({ k: 'luz', text: `El sol se pone a las ${h}: lleva luces delantera y trasera.` });
  }
  if (!out.length) out.push({ k: 'ideal', text: 'Condiciones ideales para rodar. ¡A disfrutar!' });
  return out;
}
